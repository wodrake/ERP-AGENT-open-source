import asyncio
import os
import unittest
from hashlib import sha256
from unittest.mock import patch

import httpx

from src.agent import gateway


class GatewayTests(unittest.IsolatedAsyncioTestCase):
    async def test_concurrent_threads(self):
        users = {"a": {"role": "read"}, "b": {"role": "write"}}
        with patch.object(gateway, "identities", return_value=(users, {"read":"K1","write":"K2"})), \
             patch.dict(os.environ, K1="one", K2="two"):
            async def run(uid, expected):
                marker = gateway.session.set((uid, "same"))
                try:
                    await asyncio.sleep(0)
                    req = httpx.Request("POST","http://localhost")
                    await gateway.attach_async(req)
                    self.assertEqual(req.headers["Authorization"], "Bearer " + expected)
                    return req.headers["X-Session-Id"]
                finally:
                    gateway.session.reset(marker)
            a,b = await asyncio.gather(run("a","one"), run("b","two"))
            self.assertNotEqual(a,b)
            self.assertEqual(a,gateway.session_id("a","same"))
            with self.assertRaises(RuntimeError):
                gateway.attach(httpx.Request("POST","http://localhost"))

    async def test_verified_user(self):
        from src.api_view.gateway_auth import check_identity
        from fastapi import HTTPException
        from starlette.requests import Request
        users = {"alex":{"sha256":sha256(b"token").hexdigest()}}
        with patch.object(gateway,"identities",return_value=(users,{})), \
             patch("src.api_view.gateway_auth.identities",return_value=(users,{})), \
             patch.dict(os.environ, AG_IDENTITY_FILE="enabled"):
            for user in ("alex","other"):
                req = Request({"type":"http","method":"GET","path":"/api/history",
                               "query_string":("user_id="+user).encode(),
                               "headers":[(b"authorization",b"Bearer token")]})
                if user=="other":
                    with self.assertRaises(HTTPException):
                        await check_identity(req)
                else:
                    await check_identity(req)
