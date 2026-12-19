"""Real read-only smoke test. Use an account whose gateway allows only part_search."""
import ast
import json
import os
import uuid

import httpx


def normalize(value):
    return "".join(str(value).split()).casefold()


def verify(events):
    answer = ""
    rows = None
    finished = False
    for event in events.replace("\r\n", "\n").split("\n\n"):
        if not event.startswith("event: ") or "\ndata: " not in event:
            continue
        name, body = event.split("\ndata: ", 1)
        data = json.loads(body)
        if name in ("event: error", "event: interrupt"):
            raise RuntimeError("Unexpected error or interruption")
        if name == "event: done":
            finished = not data["interrupted"]
        if name == "event: token":
            answer += data["content"]
        if name == "event: tool_result" and data["name"] == "part_search":
            text = data["content"]
            if text.startswith("["):
                text = ast.literal_eval(text)[0]["text"]
            rows = json.loads(text)["data"]
    if not finished or not rows:
        raise RuntimeError("Missing final event or part_search rows")
    for field in ("name", "partCode"):
        if not rows[0][field] or normalize(rows[0][field]) not in normalize(answer):
            raise RuntimeError("Answer mismatch: " + field)
    return {"done": True, "rows": len(rows), "matched": ["name", "partCode"]}


if __name__ == "__main__":
    res = httpx.post(os.getenv("ERP_AGENT_URL", "http://127.0.0.1:8000") + "/api/chat/stream",
                     headers={"Authorization": "Bearer " + os.environ["ERP_BEARER"]},
                     json={"thread_id": uuid.uuid4().hex, "user_id": os.environ["ERP_USER"],
                           "message": "请直接调用一次 part_search，name 参数为刹车片。仅返回命中的第一个零件的名称和编号。不要执行其他操作。"},
                     timeout=160)
    res.raise_for_status()
    print(json.dumps(verify(res.text)))
