"""Operator-only paired smoke test against two isolated local deployments."""

import json
import os
import re
import time
import uuid
from datetime import timedelta
from pathlib import Path

import httpx

from . import runtime as rt
from .benchmark import digest


def probe():
    tenant = os.environ["EVO_TENANT"]
    test_db = os.environ["EVO_CANDIDATE_DB"]
    if not test_db.startswith("evo_live_") or test_db == rt.db().name:
        raise ValueError("isolated candidate DB required")
    headers = {
        "Authorization": "Bearer "
        + Path(os.environ["EVO_SESSION_FILE"]).read_text().strip()
    }
    gate = os.environ["AG_URL"]

    def stock():
        res = httpx.post(
            gate + "/mcp",
            headers=headers,
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {
                    "name": "replenishment_suggest",
                    "arguments": {"part_id": 41},
                },
            },
        )
        data = json.loads(
            res.raise_for_status().json()["result"]["content"][0]["text"]
        )["data"][0]
        if data["id"] != 41:
            raise ValueError("unexpected material")
        return [
            data[k]
            for k in (
                "currentQuantity",
                "suggestedQty",
                "pendingDemandQty",
                "confirmedOpenQty",
            )
        ]

    user = (
        httpx.get(gate + "/identity/me", headers=headers)
        .raise_for_status()
        .json()["user"]
    )
    before = stock()
    evidence = {}
    for arm, db, port in [
        ("base", rt.db(), 18089),
        ("candidate", rt.db().client[test_db], 18090),
    ]:
        reg = db.evo_registry.find_one({"_id": tenant})
        thread = uuid.uuid4().hex
        response = httpx.post(
            f"http://127.0.0.1:{port}/api/chat/stream",
            headers=headers,
            json={
                "user_id": user,
                "thread_id": thread,
                "message": "只读查询物料ID 41 的补货建议，不要创建申请。仅回答库存和建议补货量。",
            },
            timeout=90,
        )
        answer = ""
        rid = None
        for frame in response.raise_for_status().text.split("\n\n"):
            if frame.startswith("event: token"):
                answer += json.loads(frame.split("data: ")[1])["content"]
            if frame.startswith("event: evolution"):
                rid = json.loads(frame.split("data: ")[1])["run_id"]
        for _ in range(20):
            run = db.evo_runs.find_one(
                {
                    "_id": rid,
                    "tenant": tenant,
                    "version": reg["version"],
                    "status": "done",
                }
            )
            if run:
                break
            time.sleep(0.1)
        if not run:
            raise ValueError("missing evidence")
        facts = [
            re.findall(label + r"[^0-9\n]{0,15}(\d+)", answer)
            for label in ("库存", "建议补货量")
        ]
        evidence[arm] = {
            "body": digest(reg["body"]),
            "read": run["read"],
            "steps": run["steps"],
            "ms": run["ms"],
            "exact": facts == [[str(x)] for x in before[:2]],
            "clean": not run.get("incomplete")
            and ["replenishment_suggest", "ok"] in run["steps"]
            and all(
                name in ("read_skill", "part_query", "replenishment_suggest")
                and status == "ok"
                for name, status in run["steps"]
            ),
        }
    result = {
        "arms": evidence,
        "unchanged": stock() == before,
        "quantities": before[:2],
    }
    print(json.dumps(result))
    if result["unchanged"] and all(
        a["read"] and a["exact"] and a["clean"] for a in evidence.values()
    ):
        rt.db().evo_probes.insert_one(
            dict(tenant=tenant, **result, expires=rt.now() + timedelta(hours=24))
        )


if __name__ == "__main__":
    probe()
