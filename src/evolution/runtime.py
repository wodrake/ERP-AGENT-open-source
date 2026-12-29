"""Request-scoped skill and bounded, content-free telemetry."""

import asyncio
import hmac
import logging
import os
import time
import uuid
from contextvars import ContextVar
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from queue import Full, Queue
from threading import Lock, Thread

from pymongo import MongoClient

from . import policy

active = ContextVar("evolution", default=None)
log = logging.getLogger(__name__)
pending = Queue(512)
lock = Lock()
writer = None


def now():
    return datetime.now(UTC)


@lru_cache
def db():
    from src.api_view.web_config import MONGODB_DB_NAME, MONGODB_URI

    return MongoClient(
        MONGODB_URI, serverSelectionTimeoutMS=900, timeoutMS=2500, tz_aware=True
    )[MONGODB_DB_NAME]


def ref(*values):
    return hmac.new(
        os.environ["EVO_KEY"].encode(), repr(values).encode(), "sha256"
    ).hexdigest()


def scope():
    from src.agent import gateway

    identity = gateway.identity.get()
    if not (
        gateway.managed()
        and identity
        and os.getenv("ERP_SOURCE") == "parts"
        and len(os.getenv("EVO_KEY", "")) >= 32
    ):
        return None
    profile = identity[0]
    tenant = profile.get("tenant")
    user = profile.get("user")
    if tenant and user and tenant == os.getenv("EVO_TENANT"):
        return (
            tenant,
            ref(tenant, user),
            user in os.getenv("EVO_REVIEWERS", "").split(","),
        )


def registry(tenant):
    return db().evo_registry.find_one_and_update(
        {"_id": tenant},
        {
            "$setOnInsert": {
                "generation": 1,
                "version": "v1",
                "body": policy.BASE,
                "revoked": [],
                "history": [],
                "epoch": 0,
            }
        },
        upsert=True,
        return_document=True,
    )


def begin(thread, resume=False):
    who = scope()
    if not who:
        return
    tenant, owner, _ = who
    reg = registry(tenant)
    pin = db().evo_pins.find_one_and_update(
        {"_id": ref(tenant, owner, thread)},
        {"$setOnInsert": {"body": reg["body"], "version": reg["version"]}},
        upsert=True,
        return_document=True,
    )
    if pin["version"] in reg["revoked"]:
        return {"blocked": True}
    body = pin["body"]
    if os.getenv("EVO_PERSONAL") == "1":
        for item in (
            db()
            .evo_lessons.find(
                {
                    "tenant": tenant,
                    "owner": owner,
                    "state": "active",
                    "expires": {"$gt": now()},
                }
            )
            .sort("expires", -1)
            .limit(2)
        ):
            body += "\n个人参考：" + policy.RULES[item["kind"]][:200]
    return {
        "body": body,
        "version": pin["version"],
        "id": uuid.uuid4().hex,
        "tenant": tenant,
        "owner": owner,
        "task": ref(owner, thread),
        "read": False,
        "steps": [],
        "resume": resume,
        "started": time.monotonic(),
        "status": "interrupted",
    }


async def bind(thread, resume):
    try:
        return await asyncio.wait_for(
            asyncio.to_thread(begin, thread, resume), timeout=3
        )
    except Exception:  # noqa: BLE001 - telemetry must not break request cleanup
        log.warning("evolution snapshot unavailable")
        return {"blocked": True} if scope() else None


def tool(name, result, failed):
    run = active.get()
    if not run or run.get("blocked"):
        return
    if len(run["steps"]) >= 64:
        run["incomplete"] = True
        return
    kind = (
        "denied"
        if any(s in result for s in ("权限", "403", "401"))
        else (
            "failed" if failed or "isError=True" in result or "超时" in result else "ok"
        )
    )
    if name == "read_skill" and run["read"] and not failed:
        kind = "ok"
    run["steps"].append([name if name in policy.TOOLS else "other", kind])


def drain():
    while True:
        item = pending.get()
        try:
            db().evo_runs.insert_one(item)
        except Exception:  # noqa: BLE001 - telemetry must not break request cleanup
            log.warning("evolution sample dropped")
        finally:
            pending.task_done()


def finish(run):
    global writer
    if not run or run.get("blocked"):
        return
    try:
        record = {
            k: run[k]
            for k in (
                "tenant",
                "owner",
                "task",
                "status",
                "read",
                "version",
                "steps",
                "resume",
            )
        }
        record.update(
            _id=run["id"],
            incomplete=run.get("incomplete", False),
            ms=round((time.monotonic() - run["started"]) * 1000),
            created=now(),
            expires=now() + timedelta(days=14),
        )
        with lock:
            if writer is None:
                writer = Thread(target=drain, daemon=True)
                writer.start()
        pending.put_nowait(record)
    except Full:
        log.warning("evolution queue full")
    except Exception:  # noqa: BLE001 - telemetry must not break request cleanup
        log.warning("evolution collection unavailable")
