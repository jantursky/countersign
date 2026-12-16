"""FastAPI router implementing the protocol in ``protocol/``."""

import asyncio
import logging
from collections.abc import AsyncIterator, Callable
from typing import TYPE_CHECKING, Annotated, Any

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field
from starlette.responses import Response

from ._core.errors import Conflict, InvalidEdit, NotFound
from ._core.models import Approval, Status

if TYPE_CHECKING:
    from ._countersign import Countersign

logger = logging.getLogger("langgraph_countersign")


class ApproveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: int = Field(ge=1)
    edits: dict[str, dict[str, Any]] = {}


class RejectRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: int = Field(ge=1)
    reason: str = Field(default="", max_length=4000)


_ERRORS: dict[type[Exception], int] = {NotFound: 404, Conflict: 409, InvalidEdit: 422}


class _Route(APIRoute):
    # Exception handlers belong to the app, but a router should work with include_router alone.
    def get_route_handler(self) -> Callable[[Request], Any]:
        handle = super().get_route_handler()

        async def wrapped(request: Request) -> Response:
            try:
                response: Response = await handle(request)
                return response
            except tuple(_ERRORS) as e:
                status = next(code for kind, code in _ERRORS.items() if isinstance(e, kind))
                return JSONResponse({"detail": str(e)}, status)

        return wrapped


async def change_events(
    cs: "Countersign",
    is_disconnected: Callable[[], Any],
    poll: float,
    keepalive: float = 15,
) -> AsyncIterator[str]:
    seen = await asyncio.to_thread(cs.store.revision)
    yield ": connected\n\n"
    quiet = 0.0
    while not await is_disconnected():
        await asyncio.sleep(poll)
        # Expiry is a change too, and nobody else may be reading the store to notice it.
        await asyncio.to_thread(cs.expire_due)
        current = await asyncio.to_thread(cs.store.revision)
        if current != seen:
            seen, quiet = current, 0.0
            yield "event: changed\ndata: {}\n\n"
        elif (quiet := quiet + poll) >= keepalive:
            quiet = 0.0
            yield ": ping\n\n"


def build_router(
    cs: "Countersign", authorize: Callable[..., Any], graph: Any, poll: float
) -> APIRouter:
    if not callable(authorize):
        raise TypeError("authorize must be a FastAPI dependency that returns the reviewer's name")

    router = APIRouter(route_class=_Route, dependencies=[Depends(authorize)])
    Reviewer = Annotated[Any, Depends(authorize)]

    async def resume(thread_id: str) -> None:
        try:
            try:
                await cs.aresume(graph, thread_id)
            except NotImplementedError:
                # Sync-only checkpointers such as SqliteSaver.
                await asyncio.to_thread(cs.resume, graph, thread_id)
        except Exception:
            logger.exception("resuming thread %s after a decision failed", thread_id)

    def decided(approval: Approval, tasks: BackgroundTasks) -> dict[str, Any]:
        if graph is not None and approval.thread_id:
            tasks.add_task(resume, approval.thread_id)
        return approval.public()

    def visible(id: str) -> Approval:
        approval = cs.get(id)
        if approval.auto:
            raise NotFound(f"no approval {id!r}")
        return approval

    def name_of(reviewer: Any) -> str:
        if not isinstance(reviewer, str) or not reviewer:
            raise TypeError("authorize must return the reviewer's name as a non-empty string")
        return reviewer

    @router.get("")
    def list_approvals(
        status: Annotated[list[Status] | None, Query()] = None,
        limit: Annotated[int, Query(ge=1, le=500)] = 100,
    ) -> dict[str, Any]:
        return {"items": [a.public() for a in cs.list(status, limit)]}

    @router.get("/events")
    async def events(request: Request) -> StreamingResponse:
        return StreamingResponse(
            change_events(cs, request.is_disconnected, poll),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    @router.get("/{id}")
    def get_approval(id: str) -> dict[str, Any]:
        return visible(id).public()

    @router.post("/{id}/approve")
    def approve(
        id: str, body: ApproveRequest, tasks: BackgroundTasks, reviewer: Reviewer
    ) -> dict[str, Any]:
        visible(id)
        approval = cs.approve(id, version=body.version, edits=body.edits, by=name_of(reviewer))
        return decided(approval, tasks)

    @router.post("/{id}/reject")
    def reject(
        id: str, body: RejectRequest, tasks: BackgroundTasks, reviewer: Reviewer
    ) -> dict[str, Any]:
        visible(id)
        approval = cs.reject(id, version=body.version, reason=body.reason, by=name_of(reviewer))
        return decided(approval, tasks)

    return router
