import hashlib
import hmac
import json
import logging
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any

import pytest

from langgraph_countersign import Action, Countersign, webhook


@pytest.fixture
def server():
    received: list[tuple[dict[str, str], bytes]] = []
    arrived = threading.Event()

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            received.append(
                (dict(self.headers), self.rfile.read(int(self.headers["Content-Length"])))
            )
            self.send_response(204)
            self.end_headers()
            arrived.set()

        def log_message(self, *_: Any) -> None:
            pass

    httpd = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{httpd.server_port}/hook", received, arrived
    httpd.shutdown()


@pytest.mark.parametrize("secret", [None, "s3cret"])
def test_posts_new_approvals(server, secret):
    url, received, arrived = server
    cs = Countersign(on_event=webhook(url, secret=secret))
    cs.propose("a1", [Action("refund", {"amount": 180})], title="Refund")
    assert arrived.wait(5)
    headers, body = received[0]
    payload = json.loads(body)
    assert payload["event"] == "proposed" and payload["approval"]["id"] == "a1"
    signature = headers.get("X-Countersign-Signature")
    if secret:
        assert signature == "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    else:
        assert signature is None
    cs.reject("a1", version=1)
    time.sleep(0.1)
    assert len(received) == 1


def test_delivery_failure_is_logged_and_harmless(caplog):
    cs = Countersign(on_event=webhook("http://127.0.0.1:1/nope", timeout=1))
    with caplog.at_level(logging.WARNING, "langgraph_countersign"):
        cs.propose("a1", [Action("x", {})], title="x")
        for _ in range(50):
            if "delivery failed" in caplog.text:
                break
            time.sleep(0.05)
    assert "delivery failed" in caplog.text
    assert cs.get("a1").status == "pending"


def test_only_http_urls():
    with pytest.raises(ValueError, match="http"):
        webhook("file:///etc/passwd")
