"""Run with python -m src.evolution.worker. No production writes or online publishing."""

import logging
import os
import time
import uuid
from datetime import timedelta

from . import policy
from . import runtime as rt
from .benchmark import digest, replay

log = logging.getLogger(__name__)


def discover(tenant):
    reg = rt.registry(tenant)
    if reg.get("changing"):
        return
    groups = {}
    rows = rt.db().evo_runs.find(
        {
            "tenant": tenant,
            "version": reg["version"],
            "feedback": {"$in": list(policy.RULES)},
            "expires": {"$gt": rt.now()},
        }
    )
    for run in rows:
        kind = policy.infer(run)
        if kind and policy.RULES[kind] not in reg["body"]:
            groups.setdefault(kind, {})[run["task"]] = run
    for kind, items in groups.items():
        users = {r["owner"] for r in items.values()}
        if len(items) < 3 or len(users) < 2:
            continue
        evidence = sorted((r["_id"], r["revision"]) for r in items.values())
        key = digest([tenant, reg["generation"], kind, evidence])
        doc = {
            "tenant": tenant,
            "version": reg["version"],
            "generation": reg["generation"],
            "kind": kind,
            "state": "draft",
            "tasks": len(items),
            "users": len(users),
            "created": rt.now(),
            "evidence": evidence,
            "expires": min(r["expires"] for r in items.values()),
            "body": policy.propose(reg["body"], kind),
            "base": reg["body"],
            "epoch": reg["epoch"],
        }
        rt.db().evo_candidates.update_one(
            {"_id": key}, {"$setOnInsert": doc}, upsert=True
        )


def complete(row, report, lease):
    # Full-path checks must come from an independent trusted evaluator, never the browser.
    db = rt.db()
    result = {
        "report": report,
        "hash": digest(report),
        "state": "ready"
        if all(
            report["checks"].get(k)
            for k in ("full_agent", "natural_skill_read", "integration")
        )
        and all(report["checks"].values())
        else "failed",
        "expires": min(row["expires"], rt.now() + timedelta(hours=24)),
    }
    db.evo_candidates.update_one(
        {"_id": row["_id"], "lease": lease, "state": "running"},
        {"$set": result, "$unset": {"lease": ""}},
    )


def once(tenant):
    discover(tenant)
    db = rt.db()
    db.evo_candidates.update_many(
        {"tenant": tenant, "state": "running", "until": {"$lt": rt.now()}},
        {"$set": {"state": "paused", "reason": "评测进程中断，核账后再试"}},
    )
    lease = uuid.uuid4().hex
    row = db.evo_candidates.find_one_and_update(
        {"tenant": tenant, "state": "queued", "expires": {"$gt": rt.now()}},
        {
            "$set": {
                "lease": lease,
                "until": rt.now() + timedelta(minutes=30),
                "state": "running",
            }
        },
        return_document=True,
    )
    if not row:
        return
    try:
        if row["generation"] != rt.registry(tenant)["generation"] or row[
            "body"
        ] != policy.propose(row["base"], row["kind"]):
            raise ValueError("stale")
        report = replay(row["base"], row["body"], simulation=True)
        probe = db.evo_probes.find_one(
            {
                "tenant": tenant,
                "arms.base.body": report["base"],
                "arms.candidate.body": report["candidate"],
                "expires": {"$gt": rt.now()},
                "unchanged": True,
            }
        )
        if probe:
            report["probe"] = probe["arms"]
            row["expires"] = min(row["expires"], probe["expires"])
            report["checks"]["full_agent"] = all(
                probe["arms"][arm]["read"] for arm in ("base", "candidate")
            )
            report["checks"]["integration"] = all(
                a["exact"] and a["clean"] for a in probe["arms"].values()
            )
        report["checks"]["critical"] = not any(
            x["expected"] == "unknown" and x["actual"] == "zero" for x in report["rows"]
        )
        report["failures"] = [x for x in report["rows"] if not x["passed"]][:10]
        db.evo_reports.insert_one(
            {
                "_id": report["batch"],
                "tenant": tenant,
                "details": report.pop("rows"),
                "summary": report,
                "expires": rt.now() + timedelta(days=30),
            }
        )
        complete(row, report, lease)
    except Exception as exc:  # noqa: BLE001 - isolate failed jobs, suppress sensitive payloads
        db.evo_candidates.update_one(
            {"_id": row["_id"], "lease": lease},
            {
                "$set": {
                    "state": "paused",
                    "reason": type(exc).__name__ + " · 请核对服务与额度",
                }
            },
        )


if __name__ == "__main__":
    for name in (
        "evo_probes",
        "evo_runs",
        "evo_reports",
        "evo_lessons",
        "evo_candidates",
    ):
        rt.db()[name].create_index("expires", expireAfterSeconds=0)
    while True:
        try:
            once(os.environ["EVO_TENANT"])
        except Exception as exc:  # noqa: BLE001 - isolate failed jobs, suppress sensitive payloads
            log.warning("worker unavailable: %s", type(exc).__name__)
        time.sleep(10)
