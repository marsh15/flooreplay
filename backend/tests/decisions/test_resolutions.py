"""Settling a lot and QC conflict over HTTP, and closing review items by recording a decision."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from decisions.test_api import client_for, owner_workspace, seed_world, uid
from flooreplay.db import session_scope
from flooreplay.decisions import gate, review_service, service
from flooreplay.decisions.models import DecisionEvaluation
from flooreplay.decisions.policy import DEFAULT_POLICY_V2
from flooreplay.decisions.snapshot import snapshot_at
from flooreplay.decisions.types import Fact, FactKind, SourceProfile
from flooreplay.workspaces import DEMO, WorkspaceMember

ROUTE = "/api/v1/decisions"
CLAIM_KNOWN_AT = datetime(2026, 3, 2, 8, 30, tzinfo=UTC)
RULE = "qc_claims_against_lot"


def conflicted(ws: str) -> tuple[Fact, Fact]:
    """The ready world plus a QC claim of 5 on its lot."""
    world = seed_world(ws)
    lot = next(fact for fact in world.facts if fact.kind is FactKind.FABRIC_LOT)
    claim = Fact(
        id="qc-" + uid(), kind=FactKind.FABRIC_QC, entity_key=lot.entity_key,
        payload={"issue": "shade_fail", "qty": {"value": "5", "unit": lot.payload["qty"]["unit"]},
                 "review_state": "checks_passed", "origin": "supplier_updates"},
        valid_from=CLAIM_KNOWN_AT, valid_to=None, known_at=CLAIM_KNOWN_AT, supersedes_id=None,
        source=SourceProfile.SUPPLIER_UPDATES, artifact_id=None,
    )
    with session_scope() as session:
        service.append_fact(session, claim, workspace_id=ws, trusted_known_at=CLAIM_KNOWN_AT)
    return lot, claim


def body(lot: Fact, claim: Fact, usable: str = "1", **changes: Any) -> dict[str, Any]:
    return {"rule_id": RULE, "left_fact_id": lot.id, "right_fact_id": claim.id, "usable_qty": usable,
            "reason": "Re-inspected the rolls", **changes}


def post(client: TestClient, ws: str, payload: dict[str, Any]) -> Any:
    return client.post(f"{ROUTE}/resolutions", params={"workspace_id": ws}, json=payload)


def finding_codes(ws: str, cutoff: datetime) -> set[str]:
    with session_scope() as session:
        snapshot = snapshot_at(service.load_facts(session, ws, known_by=cutoff), cutoff)
        result = gate.evaluate_gate(snapshot, "O1", DEFAULT_POLICY_V2, {})
    return {finding.code for finding in result.findings if finding.rule_id == RULE}


@pytest.fixture
def owner() -> tuple[TestClient, str]:
    client, _ = client_for("owner")
    return client, owner_workspace(client)


def test_a_resolution_settles_the_conflict_from_when_it_is_known(owner: tuple[TestClient, str]) -> None:
    client, ws = owner
    lot, claim = conflicted(ws)
    response = post(client, ws, body(lot, claim, "1.5"))
    assert response.status_code == 200, response.text
    view = response.json()
    assert view["usable_qty"] == {"value": "1.5", "unit": lot.payload["qty"]["unit"]}
    known_at = datetime.fromisoformat(view["known_at"])
    assert datetime.fromisoformat(view["usable_from"]) == known_at + timedelta(seconds=120)
    assert finding_codes(ws, known_at - timedelta(microseconds=1)) == {gate.CONFLICT_RULE}
    assert finding_codes(ws, known_at) == {gate.CONFLICT_RESOLVED}


def test_repeating_an_answer_returns_it_and_a_new_answer_supersedes_it(owner: tuple[TestClient, str]) -> None:
    client, ws = owner
    lot, claim = conflicted(ws)
    first = post(client, ws, body(lot, claim, "1")).json()
    assert post(client, ws, body(lot, claim, "1.000")).json() == first
    revised = post(client, ws, body(lot, claim, "2")).json()
    assert revised["fact_id"] != first["fact_id"]
    with session_scope() as session:
        stored = {fact.id: fact for fact in service.load_facts(session, ws, kinds=[FactKind.RESOLUTION])}
    assert set(stored) == {first["fact_id"], revised["fact_id"]}
    assert stored[revised["fact_id"]].supersedes_id == first["fact_id"]
    assert finding_codes(ws, datetime.fromisoformat(revised["known_at"])) == {gate.CONFLICT_RESOLVED}


@pytest.mark.parametrize(
    ("changes", "status", "code"),
    [
        ({"usable_qty": "99999999"}, 422, "USABLE_EXCEEDS_LOT"),
        ({"reason": "   "}, 422, "REASON_REQUIRED"),
        ({"rule_id": "inbound_eta_disagrees"}, 422, "RULE_NOT_RESOLVABLE"),
        ({"left_fact_id": "missing"}, 404, "FACT_UNKNOWN"),
    ],
)
def test_invalid_answers_are_refused(owner: tuple[TestClient, str], changes: dict[str, Any], status: int, code: str) -> None:
    client, ws = owner
    lot, claim = conflicted(ws)
    response = post(client, ws, body(lot, claim, **changes))
    assert (response.status_code, response.json()["code"]) == (status, code)


@pytest.mark.parametrize("value", ["-1", "NaN", "1.0001", "x"])
def test_the_usable_quantity_must_be_a_plain_amount(owner: tuple[TestClient, str], value: str) -> None:
    client, ws = owner
    lot, claim = conflicted(ws)
    assert post(client, ws, body(lot, claim, value)).status_code == 422


def test_swapped_facts_and_a_replaced_lot_are_refused(owner: tuple[TestClient, str]) -> None:
    client, ws = owner
    lot, claim = conflicted(ws)
    swapped = post(client, ws, body(claim, lot))
    assert (swapped.status_code, swapped.json()["code"]) == (422, "NOT_A_CONFLICT")
    with session_scope() as session:
        newer = lot.model_copy(update={"id": "lot-" + uid(), "valid_from": CLAIM_KNOWN_AT, "artifact_id": None})
        service.append_fact(session, newer, workspace_id=ws, trusted_known_at=CLAIM_KNOWN_AT)
    changed = post(client, ws, body(lot, claim))
    assert (changed.status_code, changed.json()["code"]) == (409, "CONFLICT_CHANGED")


def test_only_members_of_a_private_workspace_can_resolve(owner: tuple[TestClient, str]) -> None:
    client, ws = owner
    lot, claim = conflicted(ws)
    outsider, outsider_id = client_for("reviewer")
    assert post(outsider, ws, body(lot, claim)).status_code == 404
    assert post(client, DEMO, body(lot, claim)).status_code == 404
    assert post(TestClient(client.app), ws, body(lot, claim)).status_code == 401
    with session_scope() as session:
        session.add(WorkspaceMember(workspace_id=ws, account_id=outsider_id, role="member"))
    assert post(outsider, ws, body(lot, claim)).status_code == 200


def queue(client: TestClient, ws: str) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = client.get(f"{ROUTE}/review-items", params={"workspace_id": ws}).json()["items"]
    return items


def queue_states(client: TestClient, ws: str) -> list[str]:
    assert client.post(f"{ROUTE}/review-items/sync", params={"workspace_id": ws}).status_code == 200
    return [item["state"] for item in queue(client, ws)]


def record(client: TestClient, ws: str, cutoff: str, outcome: str, engine: str = "NEEDS_REVIEW") -> None:
    digest = client.get(f"{ROUTE}/policies", params={"workspace_id": ws}).json()["adopted"]
    response = client.post(
        f"{ROUTE}/orders/O1/records", params={"workspace_id": ws},
        json={"cutoff": cutoff, "policy_digest": digest, "final_outcome": outcome, "reason": "Checked with the floor"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["engine_outcome"] == engine


def test_an_order_waits_in_the_queue_until_a_final_outcome_is_recorded(owner: tuple[TestClient, str]) -> None:
    client, ws = owner
    conflicted(ws)
    record(client, ws, "2026-03-02T09:00:00+00:00", "NEEDS_REVIEW")
    assert queue_states(client, ws) == ["OPEN"]
    record(client, ws, "2026-03-02T09:05:00+00:00", "DECLINE")
    assert queue_states(client, ws) == ["CONFIRMED"]
    item = queue(client, ws)[0]["id"]
    late = client.post(f"{ROUTE}/review-items/{item}/assign", params={"workspace_id": ws}, json={"assignee_id": None})
    assert (late.status_code, late.json()["code"]) == (409, "REVIEW_ALREADY_DECIDED")
    # The newest decision counts, so sending the order back to review reopens it.
    record(client, ws, "2026-03-02T09:05:00+00:00", "NEEDS_REVIEW")
    assert queue_states(client, ws) == ["OPEN", "OPEN"]


def test_an_earlier_decision_does_not_close_a_later_review(owner: tuple[TestClient, str]) -> None:
    client, ws = owner
    conflicted(ws)
    record(client, ws, "2026-03-02T09:05:00+00:00", "NEEDS_REVIEW")
    record(client, ws, "2026-03-02T09:00:00+00:00", "DECLINE")
    assert queue_states(client, ws) == ["OPEN"]


def test_an_item_queued_after_the_decision_is_not_left_waiting(owner: tuple[TestClient, str]) -> None:
    """A sync that read the evaluation before the decision may insert the item after it."""
    client, ws = owner
    conflicted(ws)
    record(client, ws, "2026-03-02T09:00:00+00:00", "DECLINE")
    assert queue_states(client, ws) == []
    with session_scope() as session:
        evaluation = session.scalars(select(DecisionEvaluation.id).where(DecisionEvaluation.workspace_id == ws)).one()
        review_service.enqueue_needs_review(session, ws, evaluation)
    assert queue_states(client, ws) == ["CONFIRMED"]


def test_a_person_can_send_an_accepted_order_to_review(owner: tuple[TestClient, str]) -> None:
    client, ws = owner
    seed_world(ws)
    record(client, ws, "2026-03-02T09:00:00+00:00", "NEEDS_REVIEW", engine="ACCEPT")
    assert queue_states(client, ws) == ["OPEN"]
    record(client, ws, "2026-03-02T09:00:00+00:00", "ACCEPT", engine="ACCEPT")
    assert queue_states(client, ws) == ["CONFIRMED"]


def test_an_unreadable_earlier_answer_is_replaced(owner: tuple[TestClient, str]) -> None:
    client, ws = owner
    lot, claim = conflicted(ws)
    old = Fact(
        id="res-" + uid(), kind=FactKind.RESOLUTION, entity_key=lot.entity_key,
        payload={"rule_id": RULE, "left_fact_id": lot.id, "right_fact_id": claim.id,
                 "resolved_payload": {"usable_qty": "some"}, "reviewer": "earlier"},
        valid_from=CLAIM_KNOWN_AT, valid_to=None, known_at=CLAIM_KNOWN_AT, supersedes_id=None,
        source=SourceProfile.REVIEW_QUEUE, artifact_id=None,
    )
    with session_scope() as session:
        service.append_fact(session, old, workspace_id=ws, trusted_known_at=CLAIM_KNOWN_AT)
    response = post(client, ws, body(lot, claim))
    assert response.status_code == 200, response.text
    with session_scope() as session:
        stored = service.facts_by_id(session, ws, {response.json()["fact_id"]})
    assert [fact.supersedes_id for fact in stored.values()] == [old.id]
