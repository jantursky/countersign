"""An in-memory store that "Start over" can empty."""

from collections.abc import Collection

from langgraph_countersign import Approval, MemoryStore, Status


class ResettableStore:
    def __init__(self) -> None:
        self._inner = MemoryStore()
        self._earlier = 0

    def reset(self) -> None:
        # The revision has to keep growing, or open event streams would miss the reset.
        self._earlier = self.revision() + 1
        self._inner = MemoryStore()

    def insert(self, approval: Approval) -> Approval:
        return self._inner.insert(approval)

    def get(self, id: str) -> Approval | None:
        return self._inner.get(id)

    def replace(self, approval: Approval, expected_version: int) -> bool:
        return self._inner.replace(approval, expected_version)

    def list(
        self, statuses: Collection[Status] | None = None, limit: int | None = None
    ) -> list[Approval]:
        return self._inner.list(statuses, limit)

    def revision(self) -> int:
        return self._earlier + self._inner.revision()
