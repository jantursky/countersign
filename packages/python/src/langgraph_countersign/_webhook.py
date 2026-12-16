"""Notify another system when an approval is waiting."""

import hashlib
import hmac
import json
import logging
import threading
import urllib.request

from ._core.engine import EventListener
from ._core.models import Approval, AuditEvent

logger = logging.getLogger("langgraph_countersign")


def webhook(
    url: str,
    *,
    secret: str | None = None,
    events: tuple[str, ...] = ("proposed",),
    timeout: float = 10,
) -> EventListener:
    """An ``on_event`` listener that POSTs ``{"event", "approval"}`` as JSON to ``url``.

    Delivery happens on a background thread and is best effort: a failure is logged and
    never affects the approval. With ``secret``, the request carries
    ``X-Countersign-Signature: sha256=<HMAC-SHA256 of the body>``.
    """
    if not url.startswith(("http://", "https://")):
        raise ValueError("webhook url must be http(s)")

    def deliver(body: bytes) -> None:
        headers = {"Content-Type": "application/json"}
        if secret is not None:
            mac = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
            headers["X-Countersign-Signature"] = f"sha256={mac}"
        request = urllib.request.Request(url, body, headers, method="POST")
        try:
            with urllib.request.urlopen(request, timeout=timeout):
                pass
        except Exception:
            logger.warning("countersign webhook delivery failed", exc_info=True)

    def listener(event: AuditEvent, approval: Approval) -> None:
        if event.type not in events:
            return
        body = json.dumps({"event": event.type, "approval": approval.public()}).encode()
        threading.Thread(target=deliver, args=(body,), daemon=True).start()

    return listener
