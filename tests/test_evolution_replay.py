"""Offline integration of real captured model decisions with isolated synthetic feedback."""

import json
from datetime import timedelta
from pathlib import Path

from test_evolution import env, seed  # noqa: F401

from src.evolution import api, worker
from src.evolution import runtime as rt


def test_recorded_evidence(env, monkeypatch):  # noqa: F811
    db, _ = env
    root = Path(__file__).resolve().parents[1] / "reports"
    evidence = json.loads((root / "evolution-v2-probe.json").read_text())
    result = json.loads((root / "evolution-v2-simulation.json").read_text())
    row = seed(env)
    cid = row["_id"]
    assert row["kind"] == "failure"
    db.evo_probes.insert_one(
        dict(tenant="local", **evidence, expires=rt.now() + timedelta(hours=1))
    )
    monkeypatch.setattr(worker, "replay", lambda *a, **kw: result)
    api.decide(cid, "evaluate", {})
    worker.once("local")
    record = db.evo_candidates.find_one({"_id": cid})
    assert record["state"] == "ready"
    assert rt.registry("local")["version"] == "v1"
    assert api.decide(cid, "approve", {"hash": record["hash"]})["version"] == cid
    assert rt.begin("fresh")["body"] == row["body"]
    assert api.rollback({"generation": 2, "reason": "exercise"})["version"] == "v1"
