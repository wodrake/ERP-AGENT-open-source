"""ERP login exchanges a personal key for a revocable, short-lived session."""
import os
import re
import httpx
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from ..agent import gateway

router = APIRouter(prefix="/api/identity")


class Login(BaseModel):
    user: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")
    credential: str = Field(min_length=1, max_length=256)


async def call(request: Request, action, token, user=""):
    if not gateway.managed():
        raise HTTPException(404)
    if not re.fullmatch(r"[A-Za-z0-9_-]{10,256}", token):
        raise HTTPException(401, "Invalid credential")
    try:
        # Reuse connections, never share Authorization or cache a profile between requests.
        r = await request.app.state.identity_client.request(
            "GET" if action == "me" else "POST",
            os.environ["AG_URL"].rstrip("/") + "/identity/" + action,
            headers={"Authorization": "Bearer " + token, "X-ERP-User": user},
        )
    except httpx.HTTPError as exc:
        raise HTTPException(503, "Identity service unavailable") from exc
    if r.status_code != 200:
        raise HTTPException(r.status_code, "Identity validation failed")
    return r.json()


@router.post("/login")
async def login(data: Login, request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    return await call(request, "login", data.credential, data.user)


@router.get("/me")
async def me(request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    if not gateway.managed():
        return {"managed": False}
    return {"managed": True, **await call(request, "me", request.headers.get("authorization", "")[7:])}


@router.post("/logout")
async def logout(request: Request):
    return await call(request, "logout", request.headers.get("authorization", "")[7:])
