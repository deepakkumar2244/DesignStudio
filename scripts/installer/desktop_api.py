"""Installed desktop entry point; never binds anything beyond loopback."""
from __future__ import annotations

import sys
from pathlib import Path

import uvicorn

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "workers" / "ai"))
from app.main import app
from desktop_models import router as models_router

app.include_router(models_router)

WEB_ORIGIN = b"http://127.0.0.1:18418"
API_HOST = b"127.0.0.1:18419"


async def desktop_app(scope, receive, send):
    if scope["type"] in {"http", "websocket"}:
        headers = dict(scope["headers"])
        origin = headers.get(b"origin")
        host = headers.get(b"host")
        same_host = host == API_HOST
        origin_ok = origin == WEB_ORIGIN or (
            origin is None
            and scope["type"] == "http"
            and scope["method"] in {"GET", "HEAD"}
            and headers.get(b"sec-fetch-site") in {None, b"none", b"same-origin"}
        )
        if not same_host or not origin_ok:
            if scope["type"] == "websocket":
                await send({"type": "websocket.close", "code": 1008})
            else:
                await send({"type": "http.response.start", "status": 403, "headers": []})
                await send({"type": "http.response.body", "body": b"Local editor origin required"})
            return
    await app(scope, receive, send)


if __name__ == "__main__":
    uvicorn.run(desktop_app, host="127.0.0.1", port=18419, access_log=False)

