"""Run one phase against a test ERP stack. Saves only labels and timing, never tokens."""
import argparse
import json
import os
import time
import uuid
from pathlib import Path

import httpx

TERMS = ["采购订单", "采购申请", "安全库存", "再订货点", "采购提前期", "经济订货量"]


def run(url, uid, token, phase, output):
    prompts = [f"什么是{x}" for x in TERMS] + [f"{x}的英文缩写是什么" for x in TERMS[:2]]
    prompts += [f"{x}是什么" for x in TERMS]
    with httpx.Client(base_url=url, headers={"Authorization": "Bearer " + token},
                      timeout=90, trust_env=False) as client, Path(output).open("x") as out:
        answers = {}
        for i in range(101):
            # Separate process warmup. Never prime a measured key.
            k = (i - 1) % len(prompts)
            text = prompts[k] if i else "采购申请的英文缩写是什么？"
            group = k if k < 8 else k - 8
            start = time.perf_counter()
            r = client.post("/api/chat/stream", json={"message": text, "user_id": uid,
                                                      "thread_id": uuid.uuid4().hex})
            elapsed = round(1000 * (time.perf_counter() - start), 2)
            r.raise_for_status()
            events = [(e.splitlines()[0], json.loads(e.split("data: ", 1)[1]))
                      for e in r.text.replace("\r", "").split("\n\n") if "data: " in e]
            status = next((d["status"] for e, d in events if e == "event: cache"), None)
            answer = "".join(d["content"] for e, d in events if e == "event: token")
            if not status or not answer or events[-1][0] != "event: done" or any(
                    e == "event: error" for e, _ in events):
                raise RuntimeError(f"Incomplete SSE at {i}")
            if not i:
                continue
            if (status == "BYPASS") != (phase == "off"):
                raise RuntimeError("Check AG_FAQ_CACHE setting")
            hit = status.startswith("HIT-")
            if hit and group not in answers:
                raise RuntimeError("No reference for hit. Use an isolated, empty response cache.")
            wrong = hit and answer not in answers.get(group, set())
            if not hit:
                answers.setdefault(group, set()).add(answer)
            print(json.dumps(dict(n=i, prompt=k, status=status, ms=elapsed, mismatch=wrong)),
                  file=out, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("phase", choices=["off", "on"])
    parser.add_argument("output")
    args = parser.parse_args()
    run(os.environ["ERP_URL"], os.environ["ERP_USER"], os.environ["ERP_SESSION"],
        args.phase, args.output)
