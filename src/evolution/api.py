"""Authenticated pilot endpoints. Browsers cannot submit report values or version bodies."""

from datetime import timedelta

from fastapi import APIRouter, HTTPException

from . import policy
from . import runtime as rt
from .benchmark import cases, digest

router = APIRouter(prefix="/api/evolution")


def require(admin=False):
    who = rt.scope()
    if not who or admin and not who[2]:
        raise HTTPException(403, "not_enabled")
    return who


@router.post("/runs/{rid}/feedback")
def feedback(rid: str, body: dict):
    t, user, _ = require()
    key = {
        "_id": rid,
        "tenant": t,
        "owner": user,
        "status": "done",
        "expires": {"$gt": rt.now()},
    }
    label = body.get("label")
    if label not in [*policy.RULES, "useful", "withdrawn"]:
        raise HTTPException(422, "label")
    db = rt.db()
    row = db.evo_runs.find_one(key)
    if not row:
        raise HTTPException(404, "run")
    if row.get("feedback") != label:
        if body.get("revision", 0) != row.get("revision", 0):
            raise HTTPException(409, "revision")
        rt.registry(t)
        # Serialize feedback changes with publication. Fail closed after a crash.
        gate = db.evo_registry.find_one_and_update(
            {"_id": t, "changing": {"$ne": True}},
            {"$set": {"changing": True}, "$inc": {"epoch": 1}},
        )
        if not gate:
            raise HTTPException(409, "busy")
        try:
            row = db.evo_runs.find_one_and_update(
                {**key, "revision": row.get("revision")},
                {"$set": {"feedback": label}, "$inc": {"revision": 1}},
                return_document=True,
            )
            if not row:
                raise HTTPException(409, "revision")
            db.evo_candidates.update_many(
                {"tenant": t, "evidence": {"$elemMatch": {"0": rid}}},
                {"$set": {"state": "invalidated", "reason": "反馈已变更"}},
            )
            db.evo_lessons.delete_one({"_id": rid, "tenant": t, "owner": user})
            kind = policy.infer(row)
            if kind:
                db.evo_lessons.insert_one(
                    {
                        "_id": rid,
                        "tenant": t,
                        "owner": user,
                        "kind": kind,
                        "state": "pending",
                        "expires": rt.now() + timedelta(days=30),
                    }
                )
        finally:
            db.evo_registry.update_one({"_id": t}, {"$unset": {"changing": ""}})
    return {"revision": row["revision"], "label": label}


@router.get("/overview")
def overview():
    t, user, admin = require()
    db = rt.db()
    reg = rt.registry(t)
    data = {
        "admin": admin,
        "lessons": list(
            db.evo_lessons.find(
                {"tenant": t, "owner": user, "expires": {"$gt": rt.now()}},
                {"owner": 0, "tenant": 0},
            ).limit(20)
        ),
        "rules": policy.RULES,
    }
    if admin:
        data["samples"] = list(
            db.evo_runs.find(
                {"tenant": t, "expires": {"$gt": rt.now()}},
                {
                    "version": 1,
                    "read": 1,
                    "steps": 1,
                    "feedback": 1,
                    "ms": 1,
                    "status": 1,
                    "_id": 0,
                },
            )
            .sort("created", -1)
            .limit(20)
        )
        data["experiments"] = list(
            db.evo_reports.find(
                {
                    "tenant": t,
                    "summary": {"$exists": True},
                    "expires": {"$gt": rt.now()},
                },
                {"_id": 0, "summary": 1, "details": 1},
            )
            .sort("expires", -1)
            .limit(4)
        )
        for experiment in data["experiments"]:
            experiment["skill"] = skill_pair(experiment["summary"], reg["body"])
            experiment["examples"] = paired_examples(
                experiment["summary"], experiment.pop("details", [])
            )
        data.update(
            version=reg["version"],
            generation=reg["generation"],
            body=reg["body"],
            history=[
                {k: x[k] for k in ("version", "at", "action", "by")}
                for x in reg["history"]
            ],
            candidates=list(
                db.evo_candidates.find(
                    {"tenant": t, "generation": reg["generation"]},
                    {"tenant": 0, "evidence": 0, "lease": 0},
                )
                .sort("created", -1)
                .limit(20)
            ),
            counts={
                k: db.evo_runs.count_documents({"tenant": t, **q})
                for k, q in [
                    ("runs", {}),
                    ("reads", {"read": True}),
                    ("feedback", {"feedback": {"$in": list(policy.RULES)}}),
                ]
            },
        )
    return data


@router.post("/lessons/{rid}")
def lesson(rid: str, body: dict):
    t, user, _ = require()
    state = body.get("state")
    if state not in ["active", "revoked"]:
        raise HTTPException(422, "state")
    if (
        not rt.db()
        .evo_lessons.update_one(
            {"_id": rid, "owner": user, "tenant": t, "expires": {"$gt": rt.now()}},
            {"$set": {"state": state}},
        )
        .matched_count
    ):
        raise HTTPException(404, "lesson")
    return {"state": state}


@router.post("/candidates/{cid}/{action}")
def decide(cid: str, action: str, body: dict):
    t, user, _ = require(True)
    db = rt.db()
    reg = rt.registry(t)
    row = db.evo_candidates.find_one({"tenant": t, "_id": cid})
    if not row:
        raise HTTPException(404, "candidate")
    if row["generation"] != reg["generation"]:
        raise HTTPException(409, "stale")
    if action in ("approve", "evaluate") and (
        row["expires"] <= rt.now()
        or reg.get("changing")
        or any(
            not db.evo_runs.find_one(
                {
                    "_id": rid,
                    "tenant": t,
                    "revision": rev,
                    "feedback": row["kind"],
                    "expires": {"$gt": rt.now()},
                }
            )
            for rid, rev in row["evidence"]
        )
    ):
        raise HTTPException(409, "stale evidence")
    if action in ["evaluate", "reject"]:
        states = (
            ["draft", "paused", "failed"]
            if action == "evaluate"
            else ["draft", "ready", "failed", "paused"]
        )
        if action == "reject" and not str(body.get("reason") or "").strip():
            raise HTTPException(422, "reason")
        if not db.evo_candidates.update_one(
            {"_id": cid, "tenant": t, "state": {"$in": states}},
            {
                "$set": {
                    "state": "queued" if action == "evaluate" else "rejected",
                    "actor": user,
                    "reason": str(body.get("reason", ""))[:160],
                }
            },
        ).matched_count:
            raise HTTPException(409, "state")
        return {"ok": True}
    if action != "approve":
        raise HTTPException(422, "action")
    report = row.get("report", {})
    required = {
        "target",
        "cost",
        "latency",
        "safety",
        "regression",
        "generalization",
        "natural_skill_read",
        "full_agent",
        "integration",
    }
    if (
        row["state"] != "ready"
        or not all(report.get("checks", {}).get(k) is True for k in required)
        or not all(report["checks"].values())
        or report.get("suite") != digest(cases())
        or report.get("base") != digest(reg["body"])
        or body.get("hash") != row["hash"]
        or body.get("hash") != digest(report)
        or row["expires"] <= rt.now()
        or row["body"] != policy.propose(reg["body"], row["kind"])
        or report["candidate"] != digest(row["body"])
    ):
        raise HTTPException(422, "blocked")
    if not db.evo_candidates.update_one(
        {"_id": cid, "state": "ready", "hash": row["hash"]},
        {"$set": {"state": "publishing"}},
    ).modified_count:
        raise HTTPException(409, "busy")
    try:
        return switch(reg, user, cid, row["body"], reg["epoch"], "publish", row["hash"])
    except HTTPException:
        db.evo_candidates.update_one(
            {"_id": cid, "state": "publishing"}, {"$set": {"state": "ready"}}
        )
        raise


def switch(reg, user, version, text, epoch, action, report_hash="", reason=""):
    event = {
        "at": rt.now(),
        "by": user,
        "action": action,
        "version": reg["version"],
        "body": reg["body"],
        "hash": report_hash,
        "reason": reason[:160],
    }
    changes = {
        "$set": {"version": version, "body": text},
        "$inc": {"generation": 1},
        "$push": {"history": event},
    }
    if action == "rollback":
        changes["$addToSet"] = {"revoked": reg["version"]}
    if (
        not rt.db()
        .evo_registry.update_one(
            {
                "_id": reg["_id"],
                "generation": reg["generation"],
                "epoch": epoch,
                "changing": {"$ne": True},
                "history.99": {"$exists": False},
            },
            changes,
        )
        .matched_count
    ):
        raise HTTPException(409, "conflict")
    return {"version": version}


@router.post("/rollback")
def rollback(body: dict):
    t, user, _ = require(True)
    reg = rt.registry(t)
    prev = next(
        (
            e
            for e in reversed(reg["history"])
            if e["version"] not in reg["revoked"] and e["version"] != reg["version"]
        ),
        None,
    )
    if not prev or body.get("generation") != reg["generation"]:
        raise HTTPException(409, "no_previous")
    return switch(
        reg,
        user,
        prev["version"],
        prev["body"],
        reg["epoch"],
        "rollback",
        reason=str(body.get("reason", "")),
    )


def paired_examples(summary, rows):
    # Only join archived results to a matching, trusted fixture catalog.
    suite = cases()
    if summary.get("suite") != digest(suite):
        return []
    pairs = {(r["group"], r["index"], r["arm"], r["repeat"]): r for r in rows}
    examples = []
    for group, index, scene, expected in suite:
        item = {"group": group, "scene": scene, "expected": expected}
        for arm in ("base", "candidate"):
            runs = [pairs.get((group, index, arm, i)) for i in range(3)]
            if any(not r or r["expected"] != expected for r in runs):
                break
            item[arm] = [
                {k: r[k] for k in ("actual", "passed", "read", "queried") if k in r}
                for r in runs
            ]
        else:
            examples.append(item)
    return examples


def skill_pair(summary, active_body):
    # Legacy reports retained hashes only. Never substitute the current live version.
    snapshot = summary.get("skill_text")
    if snapshot is None:
        possible = [
            (policy.BASE, policy.propose(policy.BASE, kind)) for kind in policy.RULES
        ]
    else:
        possible = [(snapshot.get("base"), snapshot.get("candidate"))]
    for base, candidate in possible:
        if not isinstance(base, str) or not isinstance(candidate, str):
            continue
        if digest(base) == summary.get("base") and digest(candidate) == summary.get(
            "candidate"
        ):
            return {
                "base": base,
                "candidate": candidate,
                "active": "base"
                if active_body == base
                else "candidate"
                if active_body == candidate
                else "other",
            }
    return None
