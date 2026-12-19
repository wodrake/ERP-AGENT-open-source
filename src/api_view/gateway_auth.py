"""Authenticate ERP API callers independently from the gateway virtual keys."""
import hmac
from hashlib import sha256

from fastapi import HTTPException, Request

from ..agent.gateway import enabled, identities


async def check_identity(request: Request):
    if not enabled():
        return
    scheme, _, secret = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not secret:
        raise HTTPException(401, "Missing ERP credential")
    from ..agent import gateway
    if gateway.managed():
        from .login import call
        profile = await call(request, "me", secret)
        uid = profile["user"]
        gateway.identity.set((profile, secret))
    else:
        digest = sha256(secret.encode()).hexdigest()
        uid = next((k for k, v in identities()[0].items()
                    if hmac.compare_digest(v["sha256"], digest)), None)
    if not uid:
        raise HTTPException(401, "Unknown ERP credential")
    from .agent_loader import agent_loader
    thread = request.path_params.get("thread_id")
    if thread:
        if await agent_loader.get_conversation_user_id(thread) != uid:
            raise HTTPException(403, "Thread owner mismatch")
        return
    inputs = request.query_params
    if request.method == "POST":
        if "multipart/form-data" in request.headers.get("content-type", ""):
            inputs = await request.form()
        else:
            try:
                inputs = await request.json()
            except ValueError as exc:
                raise HTTPException(400, "Invalid JSON") from exc
        if not hasattr(inputs, "get"):
            raise HTTPException(400, "Invalid request")
        if request.url.path.endswith("/stream") and isinstance(inputs.get("thread_id"), str) and inputs["thread_id"]:
            owner = await agent_loader.get_conversation_user_id(inputs["thread_id"])
            if owner and owner != uid:
                raise HTTPException(403, "Thread owner mismatch")
    if inputs.get("user_id", "default_user") != uid:
        raise HTTPException(403, "User mismatch")
