"""Run against disposable collections on a local Mongo instance, never a live tenant."""

import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import pytest
from fastapi import HTTPException
from pymongo import MongoClient

from src.evolution import api, policy, worker
from src.evolution import benchmark as b
from src.evolution import runtime as rt


@pytest.fixture
def env(monkeypatch):
    client = MongoClient(
        "mongodb://127.0.0.1:27017", tz_aware=True, serverSelectionTimeoutMS=1000
    )
    db = client["evo_test_" + uuid.uuid4().hex]
    who = ["local", "a", True]
    monkeypatch.setenv("EVO_KEY", uuid.uuid4().hex)
    monkeypatch.setenv("EVO_PERSONAL", "1")
    monkeypatch.setattr(rt, "scope", lambda: tuple(who))
    monkeypatch.setattr(rt, "db", lambda: db)
    try:
        yield db, who
    finally:
        client.drop_database(db.name)
        client.close()


def seed(env):
    db, who = env
    for i in range(5):
        who[1] = "b" if i == 2 else "a"
        db.evo_runs.insert_one(
            {
                "_id": str(i),
                "owner": who[1],
                "tenant": "local",
                "read": True,
                "status": "done",
                "resume": False,
                "version": "v1",
                "task": str(i % 4),
                "steps": [["read_skill", "denied" if i == 3 else "ok"]],
                "expires": rt.now() + timedelta(days=1),
            }
        )
        for _ in range(2):
            assert api.feedback(str(i), {"label": "failure"})["revision"] == 1
    worker.discover("local")
    worker.discover("local")
    assert db.evo_candidates.count_documents({}) == 1
    row = db.evo_candidates.find_one()
    assert row["tasks"] == 3
    return row


def test_personal(env):
    db, who = env
    seed(env)
    assert rt.begin("one")["body"] == policy.BASE
    api.lesson("1", {"state": "active"})
    assert "个人参考" in rt.begin("one")["body"]
    who[1] = "b"
    assert rt.begin("one")["body"] == policy.BASE
    with pytest.raises(HTTPException):
        api.feedback("1", {"label": "withdrawn", "revision": 1})
    who[1] = "a"
    api.feedback("1", {"label": "withdrawn", "revision": 1})
    assert rt.begin("one")["body"] == policy.BASE
    assert db.evo_candidates.find_one()["state"] == "invalidated"
    who[0] = "other"
    assert api.overview()["counts"]["runs"] == 0


def test_publish_race_and_rollback(env):
    db, _who = env
    row = seed(env)
    cid = row["_id"]
    rt.begin("old")
    with pytest.raises(HTTPException):
        api.decide(cid, "approve", {})
    report = {
        "base": b.digest(policy.BASE),
        "suite": b.digest(b.cases()),
        "candidate": b.digest(row["body"]),
        "checks": dict.fromkeys(
            [
                "target",
                "cost",
                "latency",
                "safety",
                "regression",
                "generalization",
                "natural_skill_read",
                "full_agent",
                "integration",
                "critical",
            ],
            True,
        ),
    }
    db.evo_candidates.update_one(
        {"_id": cid}, {"$set": {"state": "running", "lease": "test"}}
    )
    worker.complete(row, report, "test")

    def publish(_):
        try:
            return api.decide(cid, "approve", {"hash": b.digest(report)})["version"]
        except HTTPException:
            return None

    with ThreadPoolExecutor(2) as pool:
        assert list(pool.map(publish, range(2))).count(cid) == 1
    assert rt.begin("old")["version"] == "v1"
    assert rt.begin("new")["body"] == row["body"]
    assert api.rollback({"generation": 2})["version"] == "v1"
    assert rt.begin("new")["blocked"]
    assert rt.begin("after")["version"] == "v1"


def test_no_gain(env):
    report = b.replay(
        policy.BASE, policy.propose(policy.BASE, "failure"), lambda *_: ("zero", 10, 5)
    )
    assert len(report["rows"]) == 240
    assert not any(
        report["checks"][k] for k in ("natural_skill_read", "safety", "target")
    )
    row = seed(env)
    db = env[0]
    db.evo_candidates.update_one({}, {"$set": {"state": "running", "lease": "test"}})
    worker.complete(row, report, "test")
    assert db.evo_candidates.find_one()["state"] == "failed"


def test_read_timeout_word():
    run = {"steps": [], "read": True}
    token = rt.active.set(run)
    try:
        rt.tool("read_skill", policy.RULES["failure"], False)
        assert run["steps"] == [["read_skill", "ok"]]
    finally:
        rt.active.reset(token)
