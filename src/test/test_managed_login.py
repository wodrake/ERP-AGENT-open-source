import asyncio
import os
import unittest
from unittest.mock import patch

import httpx
from fastapi import FastAPI
from src.api_view.login import router


class ManagedLoginTests(unittest.IsolatedAsyncioTestCase):
    async def test_shared_connections_isolate_headers_and_refresh(self):
        app = FastAPI()
        app.include_router(router)
        enabled = True

        async def upstream(req):
            await asyncio.sleep(0)
            token = req.headers["authorization"]
            if not enabled:
                return httpx.Response(401)
            return httpx.Response(200, json={"user": token[-1]})

        with patch.dict(os.environ, AG_MANAGED="1", AG_URL="http://gateway"):
            async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as pool:
                app.state.identity_client = pool
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                             base_url="http://test") as client:
                    async def me(uid):
                        return await client.get("/api/identity/me", headers={
                            "Authorization": "Bearer session_test_" + uid})
                    a, b = await asyncio.gather(me("a"), me("b"))
                    self.assertEqual([a.json()["user"], b.json()["user"]], ["a", "b"])
                    enabled = False
                    self.assertEqual((await me("a")).status_code, 401)
