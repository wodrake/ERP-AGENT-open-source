"""Optional AgentGate integration. Never accept a role/key from a chat body."""
import json
import os
from contextvars import ContextVar
from functools import lru_cache
from hashlib import sha256
from pathlib import Path

import httpx

session = ContextVar("ag_session", default=None)


identity = ContextVar("ag_identity", default=None)


def managed():
    return os.getenv("AG_MANAGED") == "1"


def binding_id():
    current = identity.get()
    if not current:
        return ""
    return sha256(json.dumps(current, sort_keys=True).encode()).hexdigest()


def enabled():
    return managed() or bool(os.getenv("AG_IDENTITY_FILE"))


@lru_cache(maxsize=1)
def identities():
    doc = json.loads(Path(os.environ["AG_IDENTITY_FILE"]).read_text(encoding="utf-8"))
    users, keys = doc["users"], doc["roles"]
    if not users or len({u["sha256"] for u in users.values()}) != len(users):
        raise ValueError("Missing or duplicate ERP credentials")
    for user in users.values():
        if len(user["sha256"]) != 64 or not os.environ[keys[user["role"]]]:
            raise ValueError("Invalid AgentGate mapping")
    return users, keys


def credential(uid):
    if managed():
        current = identity.get()
        if not current or current[0]["user"] != uid:
            raise RuntimeError("Missing verified AgentGate identity")
        return current[1]
    users, keys = identities()
    return os.environ[keys[users[uid]["role"]]]


def session_id(uid, thread):
    if not thread:
        raise ValueError("thread_id required")
    return sha256(json.dumps([uid, thread], separators=(",", ":")).encode()).hexdigest()


def attach(request):
    binding = session.get()
    if not binding:
        raise RuntimeError("AgentGate model calls require a bound user and thread")
    uid, thread = binding
    request.headers["Authorization"] = "Bearer " + credential(uid)
    request.headers["X-Session-Id"] = session_id(uid, thread)
    request.headers["X-Cache-Control"] = "bypass"


async def attach_async(request):
    attach(request)


def model_options():
    base = os.environ["AG_URL"].rstrip("/")
    return dict(base_url=base + "/v1", api_key="gateway-injected",
                http_client=httpx.Client(event_hooks={"request": [attach]}),
                http_async_client=httpx.AsyncClient(event_hooks={"request": [attach_async]}))


def connection(uid):
    return {"transport": "sse", "url": os.environ["AG_URL"].rstrip("/") + "/mcp/sse",
            "headers": {"Authorization": "Bearer " + credential(uid)}}
