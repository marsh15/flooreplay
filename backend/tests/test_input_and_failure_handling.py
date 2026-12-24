"""Bad input is the caller's error, and one failure does not spread to other requests."""

from __future__ import annotations

import asyncio
import json
import os
import subprocess
import sys
import time
import uuid
from collections import Counter
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier

import httpx
import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient
from sqlalchemy.engine import make_url

from flooreplay import openai_provider, operations, service
from flooreplay.api import app
from flooreplay.config import Settings, settings
from flooreplay.db import session_scope
from flooreplay.decisions.policy import DEFAULT_POLICY_V3
from flooreplay.paid_models import AIRun
from flooreplay.seeding import run_seed

BACKEND = Path(__file__).parents[1]
ATTENDANCE = "operator_id,status,observed_at\nO204,P,2026-09-22T07:50:00+05:30"
SCOPE = {"factory": "F", "line_id": "L1", "order_id": "O1", "style_id": "S1", "stage": "sewing", "unit": "good_units"}


@pytest.fixture(scope="module", autouse=True)
def seeded() -> None:
    run_seed()


@pytest.fixture
def client(owner_headers) -> TestClient:
    return TestClient(app, headers=owner_headers, raise_server_exceptions=False)


@pytest.mark.parametrize("send", [
    lambda c: c.post("/api/v1/auth/login", json={"username": "ab\x00cd", "password": "x"}),
    lambda c: c.get("/api/v1/incidents/search", params={"q": "a\x00b"}),
    lambda c: c.get("/api/v1/incidents/INC-001/revisions/99999999999"),
    lambda c: c.get("/api/v1/scenarios/X/revisions/99999999999"),
    lambda c: c.get("/api/v1/decisions/orders/%00?workspace_id=public-demo"),
], ids=["login", "search", "incident-revision", "scenario-revision", "order"])
def test_a_value_postgresql_cannot_take_is_a_422(send: Callable[[TestClient], httpx.Response]) -> None:
    response = send(TestClient(app, raise_server_exceptions=False))
    assert (response.status_code, response.json()["code"]) == (422, "INVALID_INPUT")


@pytest.mark.parametrize("text", ["\\u0000", "\\ud800"], ids=["nul", "lone-surrogate"])
@pytest.mark.parametrize("route", ["evaluate", "policy-label"])
def test_text_that_cannot_be_stored_is_a_422_for_signed_in_writes(client: TestClient, route: str, text: str) -> None:
    workspace = client.post("/api/v1/workspaces", json={"name": "Input"}).json()["id"]
    path, body = "evaluate", json.dumps({"order_id": "@", "cutoff": "2026-03-02T09:00:00+00:00"})
    if route == "policy-label":
        path, body = "policies", json.dumps({**DEFAULT_POLICY_V3.model_dump(mode="json"), "label": "@"})
    response = client.post(f"/api/v1/decisions/{path}?workspace_id={workspace}",
                           content=body.replace("@", text), headers={"Content-Type": "application/json"})
    assert response.status_code == 422, response.text


def _attendance(client: TestClient, text: str) -> httpx.Response:
    return client.post("/api/v1/imports/preview", json={
        "profile_id": "attendance-v1", "declared_evidence_at": "2026-09-22T07:55:00+05:30",
        "coverage_complete": False, "csv_text": text,
    })


@pytest.mark.parametrize("text", [ATTENDANCE + ",", ATTENDANCE + "x" * 140_000], ids=["extra-cell", "huge-cell"])
def test_an_unreadable_archive_row_is_a_422(client: TestClient, text: str) -> None:
    assert _attendance(client, ATTENDANCE).status_code == 200
    response = _attendance(client, text)
    assert (response.status_code, response.json()["code"]) == (422, "BAD_ROW")


@pytest.mark.parametrize("change", [
    {"linked_categories": [{}]},
    {"hypothesis_links": [{"category": [], "relation": "SUPPORTS"}]},
    {"hypothesis_links": [{"category": "materials", "relation": {}}]},
    {"occurred_at": "0001-01-01T00:00:00"},
], ids=["category", "link-category", "link-relation", "year-1"])
def test_a_bad_value_in_an_incident_record_is_reported_on_its_row(client: TestClient, change: dict) -> None:
    record = {
        "id": "E1", "record_type": "machine_interruption", "available_at": "2026-09-22T08:00:00+05:30",
        "line_id": "L1", "summary": "Needle bar jam", "occurred_at": "2026-09-22T08:00:00+05:30", **change,
    }
    response = client.post("/api/v1/incidents/imports/preview", json={
        "incident_id": "x", "base_revision": 0, "cutoff": "2026-09-22T08:00:00+05:30",
        "raw_text": json.dumps([record]), "profile": "operations-v1", "source_system": "s",
        "timezone": "Asia/Kolkata", "filename": "a.json",
    })
    assert response.status_code == 200, response.text
    assert [issue["code"] for issue in response.json()["issues"]] == ["INVALID_RECORD"]


def _incident(client: TestClient, end: str) -> httpx.Response:
    raw = (
        "id,record_type,available_at,factory,line_id,order_id,style_id,stage,start,end,quantity,unit\n"
        "P1,baseline_plan,2026-09-22T07:00:00+05:30,F,L1,O1,S1,sewing,"
        "2026-09-22T08:00:00+05:30,2026-09-22T08:15:00+05:30,10,good_units\n"
    )
    source = {
        "incident_id": "input-" + uuid.uuid4().hex[:12], "raw_text": raw, "source_system": "s",
        "timezone": "Asia/Kolkata", "filename": "a.csv", "cutoff": "2026-09-22T08:15:00+05:30",
    }
    preview = client.post("/api/v1/incidents/imports/preview", json={
        **source, "base_revision": 0, "profile": "production-v1", "unit": "good_units", "scope": SCOPE,
    })
    return client.post("/api/v1/incidents", json={
        **source, "title": "Window", "scope": SCOPE,
        "window": {"start": "2026-09-22T08:00:00+05:30", "end": end},
        "preview_digest": preview.json()["preview_digest"], "idempotency_key": uuid.uuid4().hex,
    })


def test_an_investigation_window_has_a_maximum_length(client: TestClient) -> None:
    typo = _incident(client, "2126-09-22T09:00:00+05:30")
    assert (typo.status_code, typo.json()["code"]) == (422, "INVALID_WINDOW")
    assert "7 days" in typo.json()["message"]
    assert _incident(client, "2026-09-29T08:00:00+05:30").status_code == 200


def test_a_draft_over_too_many_events_says_so_and_reserves_nothing(client: TestClient, monkeypatch) -> None:
    monkeypatch.setattr(settings, "openai_api_key", "not-a-key")
    monkeypatch.setattr(openai_provider, "generate", lambda *_a, **_k: pytest.fail("the provider was called"))
    incident = _incident(client, "2026-09-22T09:00:00+05:30").json()["id"]
    events = json.dumps([{
        "id": f"E{n}", "record_type": "machine_interruption", "available_at": "2026-09-22T08:20:00+05:30",
        "line_id": "L1", "summary": "Needle bar jam", "occurred_at": "2026-09-22T08:10:00+05:30",
    } for n in range(40)])
    source = {
        "incident_id": incident, "base_revision": 1, "cutoff": "2026-09-22T08:30:00+05:30", "raw_text": events,
        "profile": "operations-v1", "source_system": "ops", "timezone": "Asia/Kolkata", "filename": "e.json",
    }
    preview = client.post("/api/v1/incidents/imports/preview", json=source).json()
    published = client.post("/api/v1/incidents/imports/publish", json={
        **source, "preview_digest": preview["preview_digest"], "idempotency_key": uuid.uuid4().hex,
    })
    assert published.status_code == 200, published.text
    analysis = client.post(f"/api/v1/incidents/{incident}/analyses", json={
        "revision": 2, "idempotency_key": uuid.uuid4().hex,
    }).json()["id"]
    key = uuid.uuid4().hex
    response = client.post(f"/api/v1/analyses/{analysis}/ai-runs", json={"task": "summary", "idempotency_key": key})
    assert (response.status_code, response.json()["code"]) == (422, "PACKET_TOO_LARGE")
    with session_scope() as session:
        assert session.query(AIRun).filter(AIRun.request_key == key).count() == 0


def test_a_note_needs_a_real_time_before_it_becomes_a_revision(client: TestClient) -> None:
    def revisions() -> int:
        items = client.get("/api/v1/scenarios").json()["items"]
        return sum(item["scenario_id"] == "SCEN-REVIEW-LATER" for item in items)

    body = {
        "scenario_id": "SCEN-REVIEW-LATER", "scenario_revision": 1, "subject_operator_id": "O204",
        "summary": "Operator left the line", "source_kind": "manual",
    }
    before = revisions()
    for bad in ("yesterday", "2026-09-22T07:50:00"):
        response = client.post("/api/v1/notes/confirm", json={**body, "observed_at": bad})
        assert (response.status_code, response.json()["code"]) == (422, "VALIDATION")
    assert revisions() == before


def test_a_replay_that_fails_unexpectedly_is_not_left_running(client: TestClient, monkeypatch) -> None:
    def broken(*_args: object) -> None:
        raise RuntimeError("simulated")

    monkeypatch.setattr(service, "run_replay", broken)
    body = {
        "scenario_id": "SCEN-HERO", "scenario_revision": 1, "configuration_id": "CFG-IMPROVED-V1",
        "idempotency_key": f"broken-{uuid.uuid4().hex}",
    }
    assert client.post("/api/v1/replays", json=body).status_code == 503
    stored = client.post("/api/v1/replays", json=body).json()
    assert stored["lifecycle"] == "ERRORED"
    assert stored["result"]["execution_error"]["code"] == "UNEXPECTED_ERROR"


def _together(send: Callable[[], httpx.Response], count: int = 5) -> list[httpx.Response]:
    barrier = Barrier(count)

    def go(_: int) -> httpx.Response:
        barrier.wait()
        return send()

    with ThreadPoolExecutor(count) as pool:
        return list(pool.map(go, range(count)))


def test_simultaneous_archive_publishes_and_forks_all_succeed(client: TestClient) -> None:
    second = uuid.uuid4().int % 60
    body = {
        "profile_id": "attendance-v1", "coverage_complete": False,
        "declared_evidence_at": f"2026-09-22T07:55:{second:02}.{uuid.uuid4().int % 10**6:06}+05:30",
        "csv_text": ATTENDANCE,
    }
    digest = client.post("/api/v1/imports/preview", json=body).json()["preview_digest"]
    published = _together(lambda: client.post("/api/v1/imports/publish", json={**body, "preview_digest": digest}))
    assert Counter(r.status_code for r in published) == {200: 5}
    [snapshot] = {r.json()["snapshot_id"] for r in published}
    forks = _together(lambda: client.post(
        "/api/v1/scenarios/SCEN-REVIEW-LATER/revisions/1/fork", json={"snapshot_id": snapshot},
    ))
    assert Counter(r.status_code for r in forks) == {200: 5}
    assert len({r.json()["revision"] for r in forks}) == 5


def test_a_slow_receipt_does_not_hold_up_other_requests(monkeypatch) -> None:
    monkeypatch.setattr(operations, "_store_receipt", lambda **_fields: time.sleep(2))
    slow = FastAPI()
    operations.install_operational_monitoring(slow)

    @slow.get("/signed-in")
    async def signed_in(request: Request) -> dict[str, bool]:
        request.state.actor_id = "someone"
        return {"ok": True}

    @slow.get("/live")
    async def live() -> dict[str, bool]:
        return {"ok": True}

    async def both() -> tuple[float, bool]:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=slow), base_url="http://test") as http:
            receipt = asyncio.create_task(http.get("/signed-in"))
            await asyncio.sleep(0.2)
            started = time.monotonic()
            assert (await http.get("/live")).status_code == 200
            elapsed, waiting = time.monotonic() - started, not receipt.done()
            await receipt
            return elapsed, waiting

    elapsed, waiting = asyncio.run(both())
    assert waiting and elapsed < 1.5


def test_migrations_accept_a_database_url_with_an_encoded_option() -> None:
    url = make_url(settings.database_url).render_as_string(hide_password=False)
    encoded = url + ("&" if "?" in url else "?") + "options=-csearch_path%3Dpublic"
    result = subprocess.run(
        [sys.executable, "-m", "alembic", "current"], cwd=BACKEND, capture_output=True, text=True, timeout=120,
        env={**os.environ, "FLOORREPLAY_DATABASE_URL": encoded},
    )
    assert result.returncode == 0, result.stderr[-500:]
    assert "(head)" in result.stdout


def test_a_removed_setting_left_in_the_env_file_does_not_stop_startup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # CI sets the build id in the environment, which takes priority over the file.
    monkeypatch.delenv("FLOORREPLAY_BUILD_ID", raising=False)
    env_file = tmp_path / ".env"
    env_file.write_text("FLOORREPLAY_REPLAY_BUDGET_SECONDS=5\nFLOORREPLAY_BUILD_ID=from-file\n")
    assert Settings(_env_file=env_file).build_id == "from-file"
