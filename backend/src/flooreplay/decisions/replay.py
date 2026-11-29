"""Pure replay of a frozen snapshot under a versioned policy."""

from collections.abc import Mapping

from flooreplay.decisions.constraints import ConstraintResult, evaluate_constraints
from flooreplay.decisions.facts import (
    BomPayload,
    FabricLotPayload,
    OrderRequestPayload,
    parse_payload,
)
from flooreplay.decisions.gate import CoverageDecl, GateResult, evaluate_gate, newest_erp_coverage
from flooreplay.decisions.policy import (
    CURRENT_ENGINE_VERSION,
    PREDICATES_BY_ENGINE,
    PolicyDocument,
    policy_digest,
)
from flooreplay.decisions.recommend import RecommendationView, recommend
from flooreplay.decisions.snapshot import COMPETING_REPLACEMENT, Snapshot, current
from flooreplay.decisions.types import (
    ConstraintId,
    FactKind,
    FrozenModel,
    Recommendation,
    decision_digest,
)


class ReplayResult(FrozenModel):
    order_id: str
    snapshot_digest: str
    policy_digest: str
    engine_version: str
    gate: GateResult
    constraints: tuple[ConstraintResult, ...]
    recommendation: RecommendationView
    decision_digest: str


def _stock_for_order(
    snapshot: Snapshot, order_id: str, coverage: Mapping[str, CoverageDecl]
) -> tuple[Snapshot, Mapping[str, CoverageDecl]]:
    order = current(snapshot, FactKind.ORDER_REQUEST, f"order:{order_id}").fact
    request = parse_payload(order) if order is not None else None
    if not isinstance(request, OrderRequestPayload):
        return snapshot, {}
    bom = current(snapshot, FactKind.BOM, f"bom:{request.style_id}").fact
    material = parse_payload(bom) if bom is not None else None
    if not isinstance(material, BomPayload):
        return snapshot, {}

    quality = material.fabric_quality
    used = newest_erp_coverage(
        {key: value for key, value in coverage.items() if quality in value.qualities}, snapshot.cutoff
    )
    if used is None:
        return snapshot, {}
    artifact_id, declaration = used
    removed = set()
    for fact in snapshot.facts:
        if fact.kind is FactKind.FABRIC_LOT and fact.valid_from < declaration.as_of:
            lot = parse_payload(fact)
            if isinstance(lot, FabricLotPayload) and lot.fabric_quality == quality:
                removed.add(fact.id)
    # Keep the ledger digest. Only the inputs to the gate and constraints change.
    return snapshot.model_copy(update={
        "facts": tuple(fact for fact in snapshot.facts if fact.id not in removed),
        "findings": tuple(
            finding for finding in snapshot.findings
            if finding.code != COMPETING_REPLACEMENT or not removed.issuperset(finding.fact_ids)
        ),
    }), {artifact_id: declaration}


def replay(
    snapshot: Snapshot,
    order_id: str,
    policy: PolicyDocument,
    coverage: Mapping[str, CoverageDecl] | None = None,
) -> ReplayResult:
    version = policy.engine_version
    if version not in PREDICATES_BY_ENGINE:
        raise ValueError(f"Unsupported engine version: {policy.engine_version}")
    evidence = snapshot
    if version == CURRENT_ENGINE_VERSION:
        evidence, coverage = _stock_for_order(snapshot, order_id, coverage or {})
    gate = evaluate_gate(evidence, order_id, policy, coverage)
    constraints = evaluate_constraints(evidence, order_id, policy, gate)
    recommendation = recommend(gate, constraints)
    if set(policy.enabled_constraints) != set(ConstraintId):
        recommendation = RecommendationView(
            outcome=Recommendation.NEEDS_REVIEW,
            reasons=("Policy does not enable every required constraint",),
        )
    body = {
        "order_id": order_id,
        "snapshot_digest": snapshot.digest,
        "policy_digest": policy_digest(policy),
        "engine_version": version,
        "gate": gate,
        "constraints": constraints,
        "recommendation": recommendation,
    }
    return ReplayResult(
        order_id=order_id,
        snapshot_digest=snapshot.digest,
        policy_digest=policy_digest(policy),
        engine_version=version,
        gate=gate,
        constraints=constraints,
        recommendation=recommendation,
        decision_digest=decision_digest(body),
    )
