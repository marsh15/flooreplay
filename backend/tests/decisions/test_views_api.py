"""HTTP tests for the order views the frontend reads: summaries, the decision view, the
timeline, recording by order, the adopted policy, stored runs and anonymous demo reads.

Worlds are written into uuid workspaces (the facts trigger forbids cleanup). The public demo
workspace is only read here, never written.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from decisions.test_api import (
    KNOWN_AT,
    ROUTE,
    add_suite,
    candidate_policy,
    client_for,
    evaluate_body,
    owner_workspace,
    seed_world,
    uid,
)
from decisions.worlds import (
    AS_OF,
    ERP_ARTIFACT,
    QUALITY,
    allocation_fact,
    cover,
    lot_fact,
    order_fact,
    qc_fact,
    ready_world,
)
from flooreplay.api import app
from flooreplay.db import session_scope
from flooreplay.decisions import service
from flooreplay.decisions.models import DecisionEvaluation, DecisionSourceArtifact
from flooreplay.decisions.policy import DEFAULT_POLICY_V1, DEFAULT_POLICY_V3, policy_digest
from flooreplay.decisions.replay import replay
from flooreplay.decisions.types import FactKind, Recommendation

CUTOFF = "2026-03-02T09:00:00%2B00:00"
DEFAULT_DIGEST = policy_digest(DEFAULT_POLICY_V3)


def test_order_summaries_carry_the_order_request_and_latest_outcome() -> None:
    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    seed_world(ws)
    [summary] = owner.get(f"{ROUTE}/orders?workspace_id={ws}").json()["items"]
    assert summary["order_id"] == "O1"
    assert summary["buyer"] == "BUYER-1"
    assert summary["style_id"] == "S1"
    assert summary["ship_date"] == "2026-03-30"
    assert summary["total_qty"] == "1000"
    assert summary["latest"] is None

    owner.post(f"{ROUTE}/evaluate?workspace_id={ws}", json=evaluate_body())
    [after] = owner.get(f"{ROUTE}/orders?workspace_id={ws}").json()["items"]
    assert after["latest"]["outcome"] == "ACCEPT"
    assert after["latest"]["gate_state"] == "READY"
    assert after["latest"]["cutoff"].startswith("2026-03-02T09:00:00")
    assert after["latest"]["outdated"] is False

    with session_scope() as session:  # evidence learned after the evaluation's cutoff
        later = datetime(2026, 3, 2, 10, tzinfo=UTC)
        service.append_facts(session, [qc_fact("late-qc", "LOT-N1", valid_from=later, known_at=later)],
                             workspace_id=ws, trusted_known_at=later)
    [outdated] = owner.get(f"{ROUTE}/orders?workspace_id={ws}").json()["items"]
    assert outdated["latest"]["outdated"] is True
    assert outdated["latest"]["outcome"] == "ACCEPT"


def test_decision_view_replays_without_storing_anything() -> None:
    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    seed_world(ws)
    response = owner.get(f"{ROUTE}/orders/O1?workspace_id={ws}&cutoff={CUTOFF}")
    assert response.status_code == 200, response.text
    view = response.json()
    assert view["order_id"] == "O1"
    assert view["settled"] is True
    assert view["policy"] == {
        "digest": DEFAULT_DIGEST,
        "label": DEFAULT_POLICY_V3.label,
        "engine_version": DEFAULT_POLICY_V3.engine_version,
    }
    assert view["gate"]["state"] == "READY"
    assert view["recommendation"]["outcome"] == "ACCEPT"
    assert {c["constraint"] for c in view["constraints"]} >= {"FABRIC", "TRIMS", "CAPACITY", "APPROVAL"}
    assert view["facts"][0]["entity_key"] == "order:O1"
    assert view["records"] == []
    assert view["decision_digest"] and view["snapshot_digest"]
    # A read stores no evaluation: the order has no latest outcome afterwards.
    [summary] = owner.get(f"{ROUTE}/orders?workspace_id={ws}").json()["items"]
    assert summary["latest"] is None


def test_decision_view_lists_the_facts_its_findings_and_constraints_cite() -> None:
    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    seed_world(ws)
    view = owner.get(f"{ROUTE}/orders/O1?workspace_id={ws}&cutoff={CUTOFF}").json()
    shown = {fact["id"] for fact in view["facts"]}
    cited = {fid for c in view["constraints"] for fid in c["fact_ids"]}
    assert cited and cited <= shown
    # Every shown fact carries the fields the fact drawer needs.
    for fact in view["facts"]:
        assert set(fact) >= {"id", "kind", "entity_key", "payload", "valid_from", "known_at", "source"}


def test_decision_view_uses_the_order_revision_visible_at_each_cutoff() -> None:
    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    seed_world(ws)
    saved = owner.post(f"{ROUTE}/evaluate?workspace_id={ws}", json=evaluate_body()).json()
    corrected_at = KNOWN_AT + timedelta(days=1)
    with session_scope() as session:
        original, = service.load_facts(session, ws, kinds=[FactKind.ORDER_REQUEST])
        service.append_fact(
            session,
            original.model_copy(update={
                "id": uid(), "supersedes_id": original.id,
                "payload": {**original.payload, "ship_date": "2026-03-28"},
            }),
            workspace_id=ws, trusted_known_at=corrected_at,
        )
    url = f"{ROUTE}/orders/O1"
    earlier = owner.get(url, params={"workspace_id": ws, "cutoff": KNOWN_AT.isoformat()}).json()
    later = owner.get(url, params={"workspace_id": ws, "cutoff": corrected_at.isoformat()}).json()
    assert earlier["ship_date"] == "2026-03-30"
    assert later["ship_date"] == "2026-03-28"
    assert original.id in {fact["id"] for fact in later["facts"]}
    [summary] = owner.get(f"{ROUTE}/orders", params={"workspace_id": ws}).json()["items"]
    assert summary["ship_date"] == "2026-03-30"
    assert summary["latest"]["evaluation_id"] == saved["id"]


def test_new_replay_digest_is_independent_of_unrelated_workspace_orders() -> None:
    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    seed_world(ws)
    path = f"{ROUTE}/evaluate?workspace_id={ws}"
    previous = owner.post(path, json=evaluate_body()).json()
    with session_scope() as session:
        service.append_fact(session, order_fact("unrelated", order_id="O2"),
                            workspace_id=ws, trusted_known_at=KNOWN_AT)
    repeated = owner.post(path, json=evaluate_body()).json()
    assert repeated["id"] == previous["id"]
    assert repeated["decision_digest"] == previous["decision_digest"]


def test_timeline_keeps_old_material_and_uses_the_requested_policy(monkeypatch: pytest.MonkeyPatch) -> None:
    from flooreplay.decisions import views

    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    world = seed_world(ws)
    line = DEFAULT_POLICY_V3.capacity.eligible_lines[0]
    narrow = DEFAULT_POLICY_V3.model_copy(update={
        "capacity": DEFAULT_POLICY_V3.capacity.model_copy(update={"eligible_lines": (line,)}),
    })
    at = KNOWN_AT + timedelta(minutes=30)
    bom = world.get("w-bom")
    with session_scope() as session:
        policy = service.store_policy(session, ws, narrow)
        service.append_facts(session, [
            bom.model_copy(update={"id": "new-bom", "valid_from": at,
                                   "payload": {**bom.payload, "fabric_quality": "NEW"}}),
            lot_fact("new-lot", "LOT-NEW", "NAVY", quality="NEW", valid_from=at),
        ], workspace_id=ws, trusted_known_at=at)

    endpoint = f"{ROUTE}/orders/O1/timeline"
    params = {"workspace_id": ws, "policy": policy}
    history = owner.get(endpoint, params=params).json()["events"]
    assert {"w-lot-navy", "new-lot"} <= {event["fact_id"] for event in history}
    assert {event["entity_key"].split(":")[1] for event in history if event["kind"] == "line_capacity"} == {line}
    monkeypatch.setattr(views, "TIMELINE_EVENT_LIMIT", 2)
    page = owner.get(endpoint, params=params).json()
    cursor = page["next_before"]
    earlier = owner.get(endpoint, params={**params, "before": cursor["known_at"], "before_id": cursor["fact_id"]}).json()
    assert [event["fact_id"] for event in earlier["events"] + page["events"]] == [
        event["fact_id"] for event in history[-4:]
    ]


def test_decision_view_matches_the_stored_evaluation_and_lists_records() -> None:
    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    seed_world(ws)
    evaluation = owner.post(f"{ROUTE}/evaluate?workspace_id={ws}", json=evaluate_body()).json()
    view = owner.get(f"{ROUTE}/orders/O1?workspace_id={ws}&cutoff={CUTOFF}").json()
    assert view["decision_digest"] == evaluation["decision_digest"]
    assert view["records"] == []

    recorded = owner.post(
        f"{ROUTE}/orders/O1/records?workspace_id={ws}",
        json={
            "cutoff": "2026-03-02T09:00:00Z",
            "policy_digest": DEFAULT_DIGEST,
            "final_outcome": "ACCEPT",
            "reason": "Stock and capacity confirmed with the store.",
        },
    )
    assert recorded.status_code == 200, recorded.text
    body = recorded.json()
    assert body["engine_outcome"] == "ACCEPT"
    assert body["final_outcome"] == "ACCEPT"
    assert body["override"] is False
    assert body["reason"] == "Stock and capacity confirmed with the store."
    assert body["reviewer"] and body["recorded_at"] and body["id"]

    again = owner.get(f"{ROUTE}/orders/O1?workspace_id={ws}&cutoff={CUTOFF}").json()
    assert [r["id"] for r in again["records"]] == [body["id"]]


def test_recording_an_override_needs_a_reason_and_is_marked() -> None:
    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    seed_world(ws)
    url = f"{ROUTE}/orders/O1/records?workspace_id={ws}"
    base = {"cutoff": "2026-03-02T09:00:00Z", "policy_digest": DEFAULT_DIGEST, "final_outcome": "DECLINE"}
    refused = owner.post(url, json={**base, "reason": "  "})
    assert refused.status_code == 422
    assert refused.json()["code"] == "OVERRIDE_REASON_REQUIRED"
    overridden = owner.post(url, json={**base, "reason": "Buyer wants a price we cannot meet."})
    assert overridden.status_code == 200, overridden.text
    assert overridden.json()["override"] is True
    assert overridden.json()["engine_outcome"] == "ACCEPT"


def test_recording_for_an_unknown_order_or_policy_is_not_found() -> None:
    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    seed_world(ws)
    base = {"cutoff": "2026-03-02T09:00:00Z", "policy_digest": DEFAULT_DIGEST, "final_outcome": "ACCEPT", "reason": "x"}
    assert owner.post(f"{ROUTE}/orders/NOPE/records?workspace_id={ws}", json=base).status_code == 404
    unknown_policy = owner.post(f"{ROUTE}/orders/O1/records?workspace_id={ws}", json={**base, "policy_digest": "sha256:" + "f" * 64})
    assert unknown_policy.status_code == 404
    assert unknown_policy.json()["code"] == "POLICY_UNKNOWN"


def test_decision_view_without_a_cutoff_uses_the_latest_settled_time() -> None:
    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    seed_world(ws)
    response = owner.get(f"{ROUTE}/orders/O1?workspace_id={ws}")
    assert response.status_code == 200, response.text
    view = response.json()
    assert view["settled"] is True
    assert datetime.fromisoformat(view["cutoff"].replace("Z", "+00:00")) > KNOWN_AT
    # Months after the exports, their freshness windows have lapsed.
    assert view["gate"]["state"] == "STALE"


def test_decision_view_with_an_unknown_order_or_policy_is_not_found() -> None:
    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    seed_world(ws)
    assert owner.get(f"{ROUTE}/orders/NOPE?workspace_id={ws}&cutoff={CUTOFF}").status_code == 404
    bad = owner.get(f"{ROUTE}/orders/O1?workspace_id={ws}&cutoff={CUTOFF}&policy=sha256:{'f' * 64}")
    assert bad.status_code == 404
    assert bad.json()["code"] == "POLICY_UNKNOWN"


def test_timeline_lists_what_became_known_and_when() -> None:
    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    seed_world(ws)
    timeline = owner.get(f"{ROUTE}/orders/O1/timeline?workspace_id={ws}")
    assert timeline.status_code == 200, timeline.text
    body = timeline.json()
    assert body["knowledge_times"] == sorted(set(body["knowledge_times"]))
    assert body["knowledge_times"][0] == KNOWN_AT.isoformat().replace("+00:00", "Z")
    ids = {event["fact_id"] for event in body["events"]}
    assert "w-order" in ids
    first = body["events"][0]
    assert set(first) == {"known_at", "fact_id", "kind", "entity_key", "source", "summary"}
    assert first["summary"]
    times = [event["known_at"] for event in body["events"]]
    assert times == sorted(times)
    assert set(times) == set(body["knowledge_times"])
    assert owner.get(f"{ROUTE}/orders/NOPE/timeline?workspace_id={ws}").status_code == 404


def test_policy_list_always_offers_the_default_and_names_the_adopted_one() -> None:
    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    listed = owner.get(f"{ROUTE}/policies?workspace_id={ws}").json()
    assert listed["adopted"] == DEFAULT_DIGEST
    assert [item["policy_digest"] for item in listed["items"]] == [DEFAULT_DIGEST]

    seed_world(ws)
    add_suite(ws)
    candidate = candidate_policy()
    run = owner.post(
        f"{ROUTE}/regression-runs?workspace_id={ws}",
        json={"baseline": DEFAULT_POLICY_V3.model_dump(mode="json"), "candidate": candidate.model_dump(mode="json")},
    ).json()
    after_run = owner.get(f"{ROUTE}/policies?workspace_id={ws}").json()
    assert after_run["adopted"] == DEFAULT_DIGEST
    assert {item["policy_digest"] for item in after_run["items"]} == {DEFAULT_DIGEST, policy_digest(candidate)}

    case_id = run["cases"][0]["case_id"]
    adopted = owner.post(
        f"{ROUTE}/regression-runs/{run['id']}/adopt?workspace_id={ws}",
        json={"acknowledgements": {case_id: "The candidate drops a constraint on purpose."}},
    )
    assert adopted.status_code == 200, adopted.text
    assert owner.get(f"{ROUTE}/policies?workspace_id={ws}").json()["adopted"] == policy_digest(candidate)


def test_regression_run_views_name_each_case_and_the_engine_version() -> None:
    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    seed_world(ws)
    case_id = add_suite(ws)
    candidate = candidate_policy()
    run = owner.post(
        f"{ROUTE}/regression-runs?workspace_id={ws}",
        json={"baseline": DEFAULT_POLICY_V3.model_dump(mode="json"), "candidate": candidate.model_dump(mode="json")},
    ).json()
    assert run["engine_version"] == DEFAULT_POLICY_V3.engine_version
    assert [(c["case_id"], c["title"]) for c in run["cases"]] == [(case_id, "ready case")]

    listed = owner.get(
        f"{ROUTE}/regression-runs?workspace_id={ws}&candidate={policy_digest(candidate)}"
    ).json()
    assert [item["id"] for item in listed["items"]] == [run["id"]]
    other = owner.get(f"{ROUTE}/regression-runs?workspace_id={ws}&candidate=sha256:{'e' * 64}").json()
    assert other["items"] == []


def test_stored_coverage_lets_a_known_zero_colour_through_the_gate() -> None:
    """A colour with no lot is a known zero only when a stock export declared the quality covered."""
    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    world = ready_world().without(entity_key="lot:LOT-W1")
    declared = {"profile": "erp_fabric_stock", "as_of": AS_OF.isoformat(), "qualities": ["SJ180"]}
    cutoff = datetime(2026, 3, 2, 9, tzinfo=UTC)
    with session_scope() as session:
        session.add(
            DecisionSourceArtifact(
                id=ERP_ARTIFACT,
                workspace_id=ws,
                profile="erp_fabric_stock",
                filename="stock.csv",
                raw_bytes=b"lot,qty\nL1,10\n",
                raw_digest="sha256:" + "0" * 64,
                as_of=AS_OF,
                known_at=KNOWN_AT,
                coverage=declared,
                idempotency_key=uid(),
                preview_digest="sha256:" + "1" * 64,
            )
        )
        service.append_facts(session, world.facts, workspace_id=ws, trusted_known_at=KNOWN_AT)
        # A replay stored before the gate began loading published coverage.
        old_result = replay(service.snapshot_at(session, ws, cutoff), "O1", DEFAULT_POLICY_V1)
        old = DecisionEvaluation(
            workspace_id=ws,
            order_id="O1",
            cutoff=cutoff,
            policy_digest=old_result.policy_digest,
            policy=DEFAULT_POLICY_V1.model_dump(mode="json"),
            engine_version=old_result.engine_version,
            snapshot_digest=old_result.snapshot_digest,
            decision_digest=old_result.decision_digest,
            outcome=old_result.recommendation.outcome.value,
            result=old_result.model_dump(mode="json"),
        )
        session.add(old)
        session.flush()
        old_id = old.id
        service.record_decision(
            session, ws, old_id, Recommendation.NEEDS_REVIEW, "Stock coverage unconfirmed.", "reviewer"
        )

    view = owner.get(f"{ROUTE}/orders/O1?workspace_id={ws}&cutoff={CUTOFF}").json()
    assert view["gate"]["state"] == "READY"
    assert view["gate"]["coverage_used"]["artifact_id"] == ERP_ARTIFACT
    white = [c for c in view["constraints"] if c["constraint"] == "FABRIC" and "WHITE" in c["subject"]]
    assert white and white[0]["status"] == "FAIL"

    assert view["records"] == []
    old_detail = owner.get(f"{ROUTE}/evaluations/{old_id}?workspace_id={ws}").json()
    assert [item["evaluation_id"] for item in view["saved_evaluations"]] == [old_id]
    assert old_detail["reconstruction"]["matches"] is True
    assert old_detail["reconstruction"]["result"]["gate"]["state"] == "INCOMPLETE"
    assert [record["reason"] for record in old_detail["records"]] == ["Stock coverage unconfirmed."]
    params = {"workspace_id": ws, "evaluation": old_id}
    pinned = owner.get(f"{ROUTE}/orders/O1", params=params).json()
    assert pinned["decision_digest"] == old_result.decision_digest
    assert pinned["policy"]["engine_version"] == "decision-v1"
    assert pinned["recordable"] is False
    assert [record["reason"] for record in pinned["records"]] == ["Stock coverage unconfirmed."]
    old_link = owner.get(f"{ROUTE}/orders/O1", params={
        "workspace_id": ws, "cutoff": cutoff.isoformat(), "policy": old_result.policy_digest,
    }).json()
    assert old_link["evaluation_id"] == old_id
    assert owner.get(f"{ROUTE}/orders/OTHER", params=params).status_code == 404
    stranger, _ = client_for("reviewer")
    assert stranger.get(f"{ROUTE}/orders/O1", params=params).status_code == 404

    evaluation = owner.post(f"{ROUTE}/evaluate?workspace_id={ws}", json=evaluate_body()).json()
    assert evaluation["id"] != old_id
    detail = owner.get(f"{ROUTE}/evaluations/{evaluation['id']}?workspace_id={ws}").json()
    assert detail["reconstruction"]["matches"] is True
    assert evaluation["decision_digest"] == view["decision_digest"]
    repeat = owner.post(f"{ROUTE}/evaluate?workspace_id={ws}", json=evaluate_body())
    assert repeat.json()["id"] == evaluation["id"]


def test_a_decision_that_used_an_older_export_for_allocations_can_be_reconstructed() -> None:
    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    held = allocation_fact("held", "O9", "NAVY", "400", valid_from=AS_OF - timedelta(hours=4))
    world = ready_world().with_facts(held)
    with session_scope() as session:
        for artifact_id, as_of, lists in (
            (ERP_ARTIFACT, AS_OF, False), ("listing", AS_OF - timedelta(hours=2), True),
        ):
            declared = cover(QUALITY, as_of=as_of)[ERP_ARTIFACT].model_copy(update={"lists_allocations": lists})
            session.add(DecisionSourceArtifact(
                id=artifact_id, workspace_id=ws, profile="erp_fabric_stock", filename="stock.csv",
                raw_bytes=b"lot,qty\nL1,10\n", raw_digest="sha256:" + "0" * 64, as_of=as_of,
                known_at=KNOWN_AT, coverage=declared.model_dump(mode="json"), idempotency_key=uid(),
                preview_digest="sha256:" + "1" * 64,
            ))
        session.flush()
        service.append_facts(session, world.facts, workspace_id=ws, trusted_known_at=KNOWN_AT)

    evaluation = owner.post(f"{ROUTE}/evaluate?workspace_id={ws}", json=evaluate_body()).json()
    detail = owner.get(f"{ROUTE}/evaluations/{evaluation['id']}?workspace_id={ws}").json()
    assert detail["reconstruction"]["matches"] is True
    # Holding 400 kg for O9 would have left too little.
    assert detail["reconstruction"]["result"]["recommendation"]["outcome"] == "ACCEPT"


def test_recording_rejects_a_changed_replay_and_deduplicates_retries() -> None:
    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    seed_world(ws)
    order = f"{ROUTE}/orders/O1"
    view = owner.get(f"{order}?workspace_id={ws}&cutoff={CUTOFF}").json()
    path = f"{order}/records?workspace_id={ws}"
    body = {
        "cutoff": view["cutoff"],
        "policy_digest": view["policy"]["digest"],
        "decision_digest": view["decision_digest"],
        "final_outcome": "ACCEPT",
        "reason": "Original decision",
        "idempotency_key": str(uuid4()),
    }

    stale = owner.post(path, json={**body, "decision_digest": "sha256:" + "0" * 64})
    assert stale.status_code == 409
    assert stale.json()["code"] == "REPLAY_CHANGED"
    assert owner.get(f"{ROUTE}/orders?workspace_id={ws}").json()["items"][0]["latest"] is None

    with ThreadPoolExecutor(max_workers=2) as pool:
        first, duplicate = pool.map(lambda _: owner.post(path, json=body), range(2))
    assert first.status_code == 200, first.text
    assert duplicate.status_code == 200, duplicate.text
    assert duplicate.json()["id"] == first.json()["id"]
    revision = owner.post(path, json={
        **body,
        "reason": "Updated decision",
        "idempotency_key": str(uuid4()),
    })
    assert revision.status_code == 200, revision.text
    retry = owner.post(path, json=body)
    assert retry.status_code == 200, retry.text
    assert retry.json()["id"] == first.json()["id"]
    conflict = owner.post(path, json={**body, "reason": "Another decision"})
    assert conflict.status_code == 409
    assert conflict.json()["code"] == "IDEMPOTENCY_CONFLICT"
    records = owner.get(f"{order}?workspace_id={ws}&cutoff={CUTOFF}").json()["records"]
    assert [record["id"] for record in records] == [first.json()["id"], revision.json()["id"]]


@pytest.mark.parametrize("artifact_visible", [False, True])
def test_coverage_waits_for_the_whole_export(artifact_visible: bool) -> None:
    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    world = ready_world().without(entity_key="lot:LOT-W1")
    declared = {"profile": "erp_fabric_stock", "as_of": AS_OF.isoformat(), "qualities": ["SJ180"]}
    later = datetime(2026, 3, 2, 12, tzinfo=UTC)
    with session_scope() as session:
        session.add(
            DecisionSourceArtifact(
                id=ERP_ARTIFACT,
                workspace_id=ws,
                profile="erp_fabric_stock",
                filename="stock.csv",
                raw_bytes=b"x",
                raw_digest="sha256:" + "0" * 64,
                as_of=AS_OF,
                known_at=KNOWN_AT if artifact_visible else later,
                coverage=declared,
                idempotency_key=uid(),
                preview_digest="sha256:" + "1" * 64,
            )
        )
        service.append_facts(session, world.facts, workspace_id=ws, trusted_known_at=KNOWN_AT)
        if artifact_visible:
            service.append_fact(
                session, lot_fact("late-stock-row", "LOT-LATE", "NAVY", "1"),
                workspace_id=ws, trusted_known_at=later,
            )
    view = owner.get(f"{ROUTE}/orders/O1?workspace_id={ws}&cutoff={CUTOFF}").json()
    assert view["gate"]["state"] == "INCOMPLETE"
    assert view["gate"]["coverage_used"] is None
    complete = owner.get(
        f"{ROUTE}/orders/O1", params={"workspace_id": ws, "cutoff": later.isoformat()}
    ).json()
    assert complete["gate"]["coverage_used"]["artifact_id"] == ERP_ARTIFACT


def test_the_public_demo_workspace_is_readable_without_signing_in() -> None:
    anonymous = TestClient(app)
    listed = anonymous.get(f"{ROUTE}/orders?workspace_id=public-demo")
    assert listed.status_code == 200, listed.text
    assert "items" in listed.json()
    assert anonymous.get(f"{ROUTE}/policies?workspace_id=public-demo").status_code == 200
    assert anonymous.get(f"{ROUTE}/regression-runs?workspace_id=public-demo").status_code == 200
    assert anonymous.get(f"{ROUTE}/snapshot?workspace_id=public-demo&cutoff={CUTOFF}").status_code == 200


def test_anonymous_callers_cannot_read_private_workspaces_or_write_anywhere() -> None:
    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    seed_world(ws)
    anonymous = TestClient(app)
    for path in (f"/orders?workspace_id={ws}", f"/orders/O1?workspace_id={ws}&cutoff={CUTOFF}", f"/orders/O1/timeline?workspace_id={ws}"):
        denied = anonymous.get(ROUTE + path)
        assert denied.status_code == 401, path
        assert denied.json()["code"] == "SIGN_IN_REQUIRED"
    body = {"cutoff": "2026-03-02T09:00:00Z", "policy_digest": DEFAULT_DIGEST, "final_outcome": "ACCEPT", "reason": "x"}
    for workspace in (ws, "public-demo"):
        write = anonymous.post(f"{ROUTE}/orders/O1/records?workspace_id={workspace}", json=body)
        assert write.status_code == 401, workspace
    # A signed-in caller cannot write to the demo workspace either.
    assert owner.post(f"{ROUTE}/orders/O1/records?workspace_id=public-demo", json=body).status_code == 404


def test_order_summaries_only_list_orders_with_an_order_request() -> None:
    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    with session_scope() as session:
        assert service.list_order_ids(session, ws) == []
    assert owner.get(f"{ROUTE}/orders?workspace_id={ws}").json() == {"items": []}
    assert FactKind.ORDER_REQUEST.value == "order_request"


def load_demo(workspace: str) -> None:
    """What the `decisions-demo` command does: seeding authors known_at, so it never runs over HTTP."""
    from flooreplay.decisions import demo

    with session_scope() as session:
        demo.seed_demo(session, workspace)


def test_a_private_workspace_loaded_with_the_demo_supports_the_whole_write_path() -> None:
    from flooreplay.decisions import demo

    owner, _ = client_for("owner")
    ws = owner_workspace(owner)
    load_demo(ws)
    with session_scope() as session:
        assert set(demo.seed_demo(session, ws).values()) == {0}

    orders = {o["order_id"]: o for o in owner.get(f"{ROUTE}/orders?workspace_id={ws}").json()["items"]}
    assert orders["POLO-221"]["latest"]["outcome"] == "ACCEPT"
    recorded = owner.post(
        f"{ROUTE}/orders/POLO-221/records?workspace_id={ws}",
        json={
            "cutoff": orders["POLO-221"]["latest"]["cutoff"],
            "policy_digest": DEFAULT_DIGEST,
            "final_outcome": "ACCEPT",
            "reason": "QA resolved the stock conflict.",
        },
    )
    assert recorded.status_code == 200, recorded.text
    policies = owner.get(f"{ROUTE}/policies?workspace_id={ws}").json()
    candidate = next(p for p in policies["items"] if p["policy_digest"] != policies["adopted"])
    run = owner.get(f"{ROUTE}/regression-runs?workspace_id={ws}&candidate={candidate['policy_digest']}").json()["items"][0]
    adopted = owner.post(
        f"{ROUTE}/regression-runs/{run['id']}/adopt?workspace_id={ws}",
        json={"acknowledgements": {"case-03-overtime-covers": "Overtime cap of one hour is acceptable."}},
    )
    assert adopted.status_code == 200, adopted.text
    assert owner.get(f"{ROUTE}/policies?workspace_id={ws}").json()["adopted"] == candidate["policy_digest"]

    [saved_order] = [
        item for item in owner.get(f"{ROUTE}/orders?workspace_id={ws}").json()["items"]
        if item["order_id"] == "POLO-221"
    ]
    latest = saved_order["latest"]
    replay = owner.get(
        f"{ROUTE}/orders/POLO-221",
        params={"workspace_id": ws, "cutoff": latest["cutoff"], "policy": latest["policy_digest"]},
    )
    assert replay.status_code == 200, replay.text
    assert replay.json()["policy"]["digest"] == DEFAULT_DIGEST
    assert [item["id"] for item in replay.json()["records"]] == [recorded.json()["id"]]


def test_anonymous_demo_reads_are_throttled_per_client_but_signed_in_reads_are_not(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from flooreplay import decisions_api, ratelimit
    from flooreplay.ratelimit import SlidingWindowLimiter

    assert decisions_api.anonymous_reads.max_events == 120
    assert decisions_api.anonymous_reads.window_seconds == 60.0
    monkeypatch.setattr(ratelimit, "time", SimpleNamespace(monotonic=lambda: 100.0))
    monkeypatch.setattr(decisions_api, "anonymous_reads", SlidingWindowLimiter(2, 60.0))
    fresh = TestClient(app)
    url = f"{ROUTE}/orders?workspace_id=public-demo"
    assert fresh.get(url).status_code == 200
    assert fresh.get(url).status_code == 200
    limited = fresh.get(url)
    assert limited.status_code == 429
    assert limited.json()["code"] == "RATE_LIMITED"
    assert int(limited.headers["retry-after"]) >= 1
    assert TestClient(app, client=("other-client", 50000)).get(url).status_code == 200

    # A signed-in caller reading the same workspace is not counted against the anonymous budget.
    name = "reader-" + uid()
    from flooreplay.auth import create_account, sign_in

    create_account(name, "reader-test-password", "reviewer")
    token = sign_in(name, "reader-test-password", name)["token"]
    signed_in = TestClient(fresh.app, headers={"Authorization": "Bearer " + token})
    assert signed_in.get(url).status_code == 200
