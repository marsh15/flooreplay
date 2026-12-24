"""`decision-v3`: supply, claims and the schedule are judged against the decision day.

Each rule is checked beside `decision-v2`, whose stored decisions must keep reproducing.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, date, datetime, timedelta

import pytest

from decisions.worlds import (
    AS_OF,
    CUTOFF,
    ERP_ARTIFACT,
    QUALITY,
    World,
    allocation_fact,
    capacity_fact,
    commitment_fact,
    cover,
    inbound_fact,
    kg,
    lot_fact,
    qc_fact,
    ready_world,
    resolution_fact,
    trim_fact,
)
from flooreplay.decisions.policy import (
    DEFAULT_POLICY_V1,
    DEFAULT_POLICY_V2,
    DEFAULT_POLICY_V3,
    PolicyDocument,
    cut_date,
    decision_day,
)
from flooreplay.decisions.replay import ReplayResult, replay
from flooreplay.decisions.types import ConstraintId, ConstraintStatus, GateState, Recommendation

ACCEPT, REVIEW = Recommendation.ACCEPT, Recommendation.NEEDS_REVIEW
SHORT_NAVY = "150"  # NAVY needs 220.5 kg, so a delivery of 200 decides it


def run(world: World, policy: PolicyDocument = DEFAULT_POLICY_V3) -> ReplayResult:
    return replay(world.snapshot(), world.order_id, policy, world.coverage)


def outcomes(world: World) -> tuple[Recommendation, Recommendation]:
    return (run(world, DEFAULT_POLICY_V2).recommendation.outcome, run(world).recommendation.outcome)


def step(result: ReplayResult, constraint: ConstraintId, subject: str, label: str) -> tuple[str, str]:
    found = next(r for r in result.constraints if r.constraint is constraint and r.subject == subject)
    match = next(s for s in found.steps if s.label == label)
    return match.value, match.expression


def short_of_navy(*extra: object) -> World:
    world = ready_world().replace_fact("w-lot-navy", payload=lot_fact("x", "LOT-N1", "NAVY", SHORT_NAVY).payload)
    return world.with_facts(*extra)  # type: ignore[arg-type]


def test_a_ready_world_is_still_accepted() -> None:
    assert outcomes(ready_world()) == (ACCEPT, ACCEPT)


@pytest.mark.parametrize(("hours", "gate"), [(72, GateState.READY), (73, GateState.STALE)])
def test_a_delivery_that_is_counted_must_be_a_recent_update(hours: int, gate: GateState) -> None:
    world = short_of_navy(inbound_fact("ib", "R1", valid_from=CUTOFF - timedelta(hours=hours)))
    result = run(world)
    assert result.gate.state is gate
    assert result.recommendation.outcome is (ACCEPT if gate is GateState.READY else REVIEW)
    assert run(world, DEFAULT_POLICY_V2).recommendation.outcome is ACCEPT


@pytest.mark.parametrize("eta", [date(2026, 3, 1), date(2026, 3, 25)])
def test_a_delivery_that_is_not_counted_cannot_make_the_evidence_stale(eta: date) -> None:
    world = ready_world().with_facts(inbound_fact("ib", "R1", eta=eta, valid_from=CUTOFF - timedelta(days=60)))
    assert run(world).gate.state is GateState.READY


def test_an_overdue_delivery_is_not_counted_but_one_due_today_is() -> None:
    overdue = short_of_navy(inbound_fact("ib", "R1", eta=date(2026, 3, 1)))
    assert outcomes(overdue) == (ACCEPT, REVIEW)
    value, expression = step(run(overdue), ConstraintId.FABRIC, "NAVY", "inbound")
    assert value == "0 kg"
    assert "eta 2026-03-01 has passed" in expression
    assert outcomes(short_of_navy(inbound_fact("ib", "R1", eta=date(2026, 3, 2)))) == (ACCEPT, ACCEPT)


def test_an_overdue_trim_delivery_is_not_counted() -> None:
    def world(eta: date) -> World:
        late = trim_fact("w-trim-ZIP", "ZIP", "0", inbound_qty="100000", eta=eta)
        return ready_world().without(fact_id="w-trim-ZIP").with_facts(late)

    assert outcomes(world(date(2026, 3, 1))) == (ACCEPT, REVIEW)
    assert outcomes(world(date(2026, 3, 2))) == (ACCEPT, ACCEPT)


def test_old_allocations_and_commitments_of_other_orders_are_stale() -> None:
    old = AS_OF - timedelta(days=2)
    day = date(2026, 3, 10)
    for fact in (
        allocation_fact("al", "O9", "NAVY", "10", valid_from=old),
        commitment_fact("cm", "O9", "L1", day, "10", valid_from=old),
    ):
        world = ready_world().with_facts(fact)
        assert outcomes(world) == (ACCEPT, REVIEW)
        assert run(world).gate.state is GateState.STALE
    # The order's own rows are never subtracted, so their age does not matter.
    own = ready_world().with_facts(
        allocation_fact("al", "O1", "NAVY", "10", valid_from=old),
        commitment_fact("cm", "O1", "L1", day, "10", valid_from=old),
    )
    assert run(own).gate.state is GateState.READY


def test_an_order_whose_cutting_had_to_start_in_the_past_needs_a_person() -> None:
    today = decision_day(CUTOFF)
    capacity = DEFAULT_POLICY_V3.capacity
    on_time = today + timedelta(days=capacity.cut_to_ship_days)
    assert cut_date(capacity, on_time) == today
    assert outcomes(ready_world(ship_date=on_time)) == (ACCEPT, ACCEPT)
    for late in (on_time - timedelta(days=1), today - timedelta(days=30)):
        world = ready_world(ship_date=late)
        assert outcomes(world) == (ACCEPT, REVIEW)
        result = next(r for r in run(world).constraints if r.constraint is ConstraintId.CAPACITY)
        assert result.status is ConstraintStatus.NOT_EVALUATED
        assert "before the decision day 2026-03-02" in result.detail


def test_the_decision_day_is_the_factory_calendar_date() -> None:
    assert decision_day(datetime(2026, 3, 1, 18, 29, tzinfo=UTC)) == date(2026, 3, 1)
    assert decision_day(datetime(2026, 3, 1, 18, 30, tzinfo=UTC)) == date(2026, 3, 2)


def test_a_corrected_claim_is_still_a_claim() -> None:
    claim = qc_fact("q", "LOT-N1", "350", review_state="corrected")
    world = ready_world().with_facts(claim)
    assert outcomes(world) == (ACCEPT, REVIEW)
    assert run(world).gate.state is GateState.CONFLICTING
    assert step(run(world), ConstraintId.FABRIC, "NAVY", "usable_onhand")[0] == "150 kg"
    settled = world.with_facts(resolution_fact(
        "res", "lot:LOT-N1", rule_id="qc_claims_against_lot", left_fact_id="w-lot-navy",
        right_fact_id="q", usable_qty=kg("400"),
    ))
    assert run(settled).recommendation.outcome is ACCEPT
    assert step(run(settled), ConstraintId.FABRIC, "NAVY", "usable_onhand")[0] == "400 kg"


def test_an_export_that_lists_allocations_releases_the_ones_it_omits() -> None:
    earlier = AS_OF - timedelta(hours=2)
    world = ready_world().with_facts(
        allocation_fact("released", "O9", "NAVY", "400", valid_from=earlier, artifact_id="earlier"),
        allocation_fact("other", "O9", "NAVY", "7", quality="OTHER", valid_from=earlier, artifact_id="earlier"),
        allocation_fact("kept", "O8", "NAVY", "20"),
    )
    listed = replace(world, coverage={
        key: value.model_copy(update={"lists_allocations": True}) for key, value in cover(QUALITY).items()
    })
    assert step(run(listed), ConstraintId.FABRIC, "NAVY", "committed")[0] == "20 kg"
    assert outcomes(listed) == (REVIEW, ACCEPT)
    # An export without allocation columns says nothing about them, so they still hold stock.
    assert step(run(world), ConstraintId.FABRIC, "NAVY", "committed")[0] == "420 kg"


def test_a_later_export_without_allocation_columns_does_not_bring_a_released_one_back() -> None:
    listing, silent = AS_OF - timedelta(hours=2), AS_OF
    world = replace(
        ready_world().with_facts(
            allocation_fact("released", "O9", "NAVY", "400", valid_from=AS_OF - timedelta(hours=4)),
            allocation_fact("newer", "O8", "NAVY", "20", valid_from=AS_OF - timedelta(hours=1)),
        ),
        coverage={
            **cover(QUALITY, as_of=silent),
            "listing": cover(QUALITY, as_of=listing)[ERP_ARTIFACT].model_copy(update={"lists_allocations": True}),
        },
    )
    result = run(world)
    assert result.gate.coverage_used is not None
    assert result.gate.coverage_used.artifact_id == ERP_ARTIFACT
    assert step(result, ConstraintId.FABRIC, "NAVY", "committed")[0] == "20 kg"


def test_a_newer_capacity_export_that_lists_commitments_releases_the_ones_it_omits() -> None:
    old = AS_OF - timedelta(days=2)
    day = date(2026, 3, 10)
    held = ready_world().with_facts(commitment_fact("cm", "O9", "L1", day, "10", valid_from=old))
    assert run(held).gate.state is GateState.STALE  # this export has no commitment columns
    key = f"line:L1:{day.isoformat()}"
    capacity = next(f for f in held.facts if f.entity_key == key)
    listed = held.replace_fact(capacity.id, payload={**capacity.payload, "lists_commitments": True})
    assert outcomes(listed) == (ACCEPT, ACCEPT)
    assert "− 10" not in step(run(listed), ConstraintId.CAPACITY, "order", "available:L1")[1]
    # A later export without commitment columns does not bring the released one back.
    silent = listed.with_facts(capacity_fact("silent", "L1", day, valid_from=AS_OF + timedelta(minutes=1)))
    assert run(silent).recommendation.outcome is ACCEPT
    # A commitment as new as the capacity row is on the export, so it still takes line time.
    current = listed.with_facts(commitment_fact("now", "O8", "L1", day, "30"))
    assert "− 30" in step(run(current), ConstraintId.CAPACITY, "order", "available:L1")[1]


def test_a_delivery_that_changed_colour_cannot_make_the_evidence_stale() -> None:
    old = CUTOFF - timedelta(hours=100)
    world = ready_world().with_facts(
        inbound_fact("before", "R1", valid_from=old - timedelta(hours=1)),
        inbound_fact("after", "R1", colour="RED", valid_from=old),
    )
    assert run(world).gate.state is GateState.READY
    # Nor can its unit, although no lot gives the GSM and width of the other colour.
    metres = world.replace_fact("after", payload={**inbound_fact("x", "R1", colour="RED", unit="m").payload})
    assert run(metres).gate.state is GateState.READY


def test_stored_decisions_of_earlier_engines_keep_their_digests() -> None:
    """Changing one of these breaks the reconstruction of every decision already recorded."""
    world = short_of_navy(
        inbound_fact("ib", "R1", eta=date(2026, 3, 1), valid_from=AS_OF - timedelta(days=9)),
        allocation_fact("al", "O9", "NAVY", "12", valid_from=AS_OF - timedelta(days=9)),
        qc_fact("q", "LOT-W1", "20", review_state="corrected"),
    )
    assert run(world, DEFAULT_POLICY_V1).decision_digest == (
        "sha256:a1b8e99a3674f9b076f7e56510f1949a5185598273d201793b773010e733baad"
    )
    assert run(world, DEFAULT_POLICY_V2).decision_digest == (
        "sha256:4bb5c48b0ed21518efbe5ea38197406cf8ed4bb184a126f0fcb952a5265193a0"
    )
