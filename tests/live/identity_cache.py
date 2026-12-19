"""Local read-only integration. Creates a dedicated role/user and leaves audit history."""
import json
import os
import time
import uuid

import httpx
from gateway_readonly import verify


def run():
    gate = os.environ["AG_URL"].rstrip("/")
    erp = os.environ["ERP_AGENT_URL"].rstrip("/") + "/api"
    uid = "probe_" + uuid.uuid4().hex[:12]
    result = {}
    with httpx.Client(timeout=160, trust_env=False) as c:
        def admin(action, target=uid, **kw):
            response = c.post(gate + "/admin/identity",
                              headers={"Authorization": "Bearer " + os.environ["AG_ADMIN"]},
                              json=dict(action=action, id=target, **kw))
            response.raise_for_status()
            return response.json()

        def role(grant):
            tools = ["part_search"] + (["inventory_warning"] if grant else [])
            admin("role", tenant=os.environ["AG_TEST_TENANT"], tools=tools)

        def login(secret):
            return c.post(erp + "/identity/login", json={"user": uid, "credential": secret})

        def probe(label, expected):
            start = time.perf_counter()
            r = c.post(gate + "/mcp", headers=headers, json={
                "jsonrpc": "2.0", "id": 1, "method": "tools/call",
                "params": {"name": "inventory_warning", "arguments": {}}})
            result[label] = dict(status=r.status_code, elapsed_ms=round((time.perf_counter()-start)*1000, 2))
            assert r.status_code == expected, label
            if expected == 200:
                assert "result" in r.json() and not r.json()["result"].get("isError")

        role(False)
        admin("create", name="Read-only IAM test", role=uid)
        try:
            personal = admin("issue", days=1)["secret"]
            response = login(personal)
            response.raise_for_status()
            headers = {"Authorization": "Bearer " + response.json()["session"]}
            probe("initial", 403)
            role(True)
            probe("first_after_grant", 200)
            assert "inventory_warning" in c.get(erp+"/identity/me", headers=headers).json()["tools"]
            role(False)
            probe("first_after_remove", 403)
            assert "inventory_warning" not in c.get(erp+"/identity/me", headers=headers).json()["tools"]
            body = dict(user_id=uid, thread_id=uuid.uuid4().hex, message="请直接调用一次 part_search，name 参数为刹车片。仅返回命中的第一个零件的名称和编号。不要执行其他操作。")
            chat = c.post(erp + "/chat/stream", headers=headers, json=body)
            chat.raise_for_status()
            result["chat"] = verify(chat.text)
            state = c.get(gate+"/admin/identity", headers={"Authorization":"Bearer "+os.environ["AG_ADMIN"]}).json()
            cid = next(x["id"] for x in state["credentials"] if x["user_id"] == uid)
            admin("revoke", cid)
            probe("first_after_revoke", 401)
            result["me_after_revoke"] = c.get(erp+"/identity/me", headers=headers).status_code
            result["login_after_revoke"] = login(personal).status_code
            result["chat_after_revoke"] = c.post(erp+"/chat/stream", headers=headers, json=body).status_code
            assert all(result[k] == 401 for k in ("me_after_revoke","login_after_revoke","chat_after_revoke"))
        finally:
            admin("status", enabled=False)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    run()
