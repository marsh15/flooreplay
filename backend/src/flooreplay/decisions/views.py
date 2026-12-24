"""Read models for the order decision screens.

These compose what the pure engine and the stores already hold into the shapes the screens
render: an order summary, one replayed decision with the facts it cites, the knowledge
timeline and the human records. A read never stores anything: the decision view replays the
snapshot in memory and only *looks up* an evaluation that a person already stored.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from pydantic import BaseModel, Field
from sqlalchemy import func, select, true
from sqlalchemy.orm import Session

from flooreplay.auth import Account
from flooreplay.decisions import service
from flooreplay.decisions import snapshot as snapshots
from flooreplay.decisions.constraints import ConstraintResult
from flooreplay.decisions.facts import OrderRequestPayload, parse_payload
from flooreplay.decisions.gate import GateResult
from flooreplay.decisions.models import DecisionEvaluation, DecisionRecord, FactRow
from flooreplay.decisions.policy import (
    CURRENT_ENGINE_VERSION,
    STOCK_EXPORT_ENGINES,
    PolicyDocument,
    policy_digest,
)
from flooreplay.decisions.recommend import RecommendationView
from flooreplay.decisions.replay import ReplayResult, replay
from flooreplay.decisions.types import Fact, FactKind, GateState, Recommendation
from flooreplay.errors import ServiceError

TIMELINE_EVENT_LIMIT = 500
"""A timeline is bounded; an order that cites more facts than this shows its newest."""

_SUMMARY_KEYS = ("qty", "issue", "usable_qty", "on_hand", "inbound_qty", "eta", "available_minutes")


class SavedEvaluation(BaseModel):
    evaluation_id: str
    cutoff: datetime
    policy_digest: str


class LatestOutcome(SavedEvaluation):
    outcome: Recommendation
    gate_state: GateState
    outdated: bool = Field(
        description="Evidence was added to the workspace, or another policy adopted, since this evaluation"
    )


class OrderSummary(BaseModel):
    order_id: str
    buyer: str | None = None
    style_id: str | None = None
    ship_date: str | None = None
    total_qty: str | None = None
    latest: LatestOutcome | None = None


class PolicyRef(BaseModel):
    digest: str
    label: str
    engine_version: str


class RecordedDecision(BaseModel):
    id: str
    evaluation_id: str
    recorded_at: datetime
    reviewer: str
    engine_outcome: Recommendation
    final_outcome: Recommendation
    reason: str
    override: bool


class DecisionView(BaseModel):
    order_id: str
    evaluation_id: str | None = None
    recordable: bool = True
    ship_date: date | None = None
    cutoff: datetime
    settled: bool
    policy: PolicyRef
    snapshot_digest: str
    decision_digest: str
    gate: GateResult
    constraints: list[ConstraintResult]
    recommendation: RecommendationView
    facts: list[Fact]
    records: list[RecordedDecision]
    saved_evaluations: list[SavedEvaluation] = Field(default_factory=list)


class TimelineEvent(BaseModel):
    known_at: datetime
    fact_id: str
    kind: FactKind
    entity_key: str
    source: str
    summary: str


class TimelineCursor(BaseModel):
    known_at: datetime
    fact_id: str


class Timeline(BaseModel):
    knowledge_times: list[datetime]
    events: list[TimelineEvent]
    next_before: TimelineCursor | None = None


def _utc(moment: datetime) -> datetime:
    return moment.astimezone(UTC)


def _order_request(snapshot: snapshots.Snapshot, order_id: str) -> OrderRequestPayload | None:
    found = snapshots.current(snapshot, FactKind.ORDER_REQUEST, service.ORDER_KEY_PREFIX + order_id)
    parsed = parse_payload(found.fact) if found.fact is not None else None
    return parsed if isinstance(parsed, OrderRequestPayload) else None


def order_summaries(session: Session, workspace_id: str) -> list[OrderSummary]:
    """One summary per order that has an order_request fact, with its newest stored outcome."""
    when = service.latest_replay_cutoff(session)
    histories: dict[str, list[Fact]] = defaultdict(list)
    for fact in service.load_facts(session, workspace_id, kinds=[FactKind.ORDER_REQUEST], known_by=when):
        histories[fact.entity_key.removeprefix(service.ORDER_KEY_PREFIX)].append(fact)
    order_ids = select(func.substr(FactRow.entity_key, len(service.ORDER_KEY_PREFIX) + 1).label("order_id")).where(
        FactRow.workspace_id == workspace_id, FactRow.kind == FactKind.ORDER_REQUEST.value,
        FactRow.known_at <= when,
    ).distinct().cte()
    latest = select(
        DecisionEvaluation.id, DecisionEvaluation.cutoff, DecisionEvaluation.outcome,
        DecisionEvaluation.policy_digest, DecisionEvaluation.result["gate"]["state"].astext.label("gate"),
    ).where(
        DecisionEvaluation.workspace_id == workspace_id, DecisionEvaluation.order_id == order_ids.c.order_id,
    ).order_by(DecisionEvaluation.created_at.desc(), DecisionEvaluation.id.desc()).limit(1).lateral()
    newest = session.scalar(select(func.max(FactRow.known_at)).where(
        FactRow.workspace_id == workspace_id, FactRow.known_at <= when,
    ))
    adopted = service.adopted_policy_digest(session, workspace_id)
    summaries: list[OrderSummary] = []
    for order_id, evaluation_id, cutoff, outcome, digest, gate in session.execute(
        select(order_ids.c.order_id, latest).select_from(order_ids).outerjoin(latest, true()).order_by(order_ids.c.order_id)
    ):
        snapshot = snapshots.snapshot_at(histories[order_id], cutoff or when)
        order = _order_request(snapshot, order_id)
        summary = OrderSummary(order_id=order_id)
        if order is not None:
            summary.buyer = order.buyer
            summary.style_id = order.style_id
            summary.ship_date = order.ship_date.isoformat()
            summary.total_qty = str(sum((Decimal(c.qty_pcs) for c in order.colours), Decimal(0)))
        if evaluation_id is not None:
            summary.latest = LatestOutcome(
                evaluation_id=evaluation_id, outcome=Recommendation(outcome), gate_state=GateState(gate),
                cutoff=_utc(cutoff), policy_digest=digest,
                outdated=digest != adopted or (newest is not None and newest > cutoff),
            )
        summaries.append(summary)
    return summaries


def _cited_ids(order_id: str, snapshot: snapshots.Snapshot, gate: GateResult, constraints: list[ConstraintResult]) -> set[str]:
    cited: set[str] = set()
    for finding in gate.findings:
        cited.update(finding.fact_ids)
    for result in constraints:
        cited.update(result.fact_ids)
        cited.update(result.consumed_by)
        cited.update(result.pending_review_fact_ids)
    own = service.ORDER_KEY_PREFIX + order_id
    cited.update(fact.id for fact in snapshot.facts if fact.entity_key == own)
    return cited


def _with_history(cited: set[str], known: list[Fact]) -> set[str]:
    """Close a set of fact ids over supersession in both directions, competing branches included."""
    by_id = {fact.id: fact for fact in known}
    adjacent: dict[str, list[str]] = defaultdict(list)
    for fact in known:
        parent = fact.supersedes_id
        if parent is not None and parent in by_id:
            adjacent[fact.id].append(parent)
            adjacent[parent].append(fact.id)
    shown: set[str] = set()
    pending = list(cited.intersection(by_id))
    while pending:
        fid = pending.pop()
        if fid not in shown:
            shown.add(fid)
            pending.extend(adjacent[fid])
    return shown


def _ordered(order_id: str, facts: list[Fact]) -> list[Fact]:
    own = service.ORDER_KEY_PREFIX + order_id
    return sorted(facts, key=lambda f: (f.entity_key != own, f.known_at, f.id))


def _reviewer(session: Session, actor: str) -> str:
    account = session.get(Account, actor)
    return account.display_name if account is not None and account.display_name else actor


def recorded_decision(session: Session, row: DecisionRecord) -> RecordedDecision:
    return RecordedDecision(
        id=row.id,
        evaluation_id=row.evaluation_id,
        recorded_at=_utc(row.created_at),
        reviewer=_reviewer(session, row.actor),
        engine_outcome=Recommendation(row.recommended_outcome),
        final_outcome=Recommendation(row.decision),
        reason=row.reason,
        override=row.override,
    )


def recorded_decisions(session: Session, workspace_id: str, evaluation_id: str) -> list[RecordedDecision]:
    rows = session.scalars(
        select(DecisionRecord)
        .where(DecisionRecord.workspace_id == workspace_id, DecisionRecord.evaluation_id == evaluation_id)
        .order_by(DecisionRecord.created_at, DecisionRecord.id)
    ).all()
    return [recorded_decision(session, row) for row in rows]


def decision_view(
    session: Session,
    workspace_id: str,
    order_id: str,
    cutoff: datetime | None,
    policy: PolicyDocument,
    *,
    evidence_id: str | None = None,
) -> DecisionView:
    """Replay one order as known at `cutoff`, or use the default knowledge cutoff."""
    when = _utc(cutoff) if cutoff is not None else service.latest_replay_cutoff(session)
    settled = service.is_settled(session, workspace_id, when)
    known = service.replay_evidence(session, workspace_id, order_id, when, policy)
    snapshot = snapshots.snapshot_at(known, when)
    coverage = service.load_coverage(session, workspace_id, when)
    result = replay(snapshot, order_id, policy, coverage)
    stored = service.find_evaluation(session, workspace_id, result, order_id, when)
    evidence_id = _order_evidence_id(session, workspace_id, order_id, when, policy, evidence_id)
    return _decision_view(session, workspace_id, policy, snapshot, known, result, settled, stored, evidence_id)


def saved_decision_view(
    session: Session, workspace_id: str, order_id: str, evaluation_id: str, *, evidence_id: str | None = None,
) -> DecisionView:
    stored = service.load_evaluation(session, workspace_id, evaluation_id)
    if stored.order_id != order_id:
        raise ServiceError("EVALUATION_NOT_FOUND", "evaluation not found for this order", 404)
    policy = PolicyDocument.model_validate(stored.policy)
    known = service.replay_evidence(session, workspace_id, order_id, stored.cutoff, policy)
    snapshot = snapshots.snapshot_at(known, stored.cutoff)
    result = ReplayResult.model_validate(stored.result)
    evidence_id = _order_evidence_id(session, workspace_id, order_id, stored.cutoff, policy, evidence_id)
    return _decision_view(session, workspace_id, policy, snapshot, known, result, True, stored, evidence_id)


def saved_evaluation_id(
    session: Session, workspace_id: str, order_id: str, cutoff: datetime, policy_digest: str,
) -> str | None:
    """Resolve old workbench links that only named a cutoff and policy."""
    return session.scalar(select(DecisionRecord.evaluation_id).join(
        DecisionEvaluation,
        (DecisionEvaluation.workspace_id == DecisionRecord.workspace_id)
        & (DecisionEvaluation.id == DecisionRecord.evaluation_id),
    ).where(
        DecisionRecord.workspace_id == workspace_id, DecisionEvaluation.order_id == order_id,
        DecisionEvaluation.cutoff == cutoff, DecisionEvaluation.policy_digest == policy_digest,
    ).order_by(DecisionRecord.created_at.desc(), DecisionRecord.id.desc()).limit(1))


def _order_evidence_id(
    session: Session, workspace_id: str, order_id: str, cutoff: datetime, policy: PolicyDocument,
    evidence_id: str | None,
) -> str | None:
    # Legacy replay loads the whole workspace, including facts outside this order's history.
    if evidence_id and policy.engine_version not in STOCK_EXPORT_ENGINES:
        related = service.load_order_evidence(session, workspace_id, order_id, cutoff, policy)
        if all(fact.id != evidence_id for fact in related):
            return None
    return evidence_id


def _decision_view(
    session: Session, workspace_id: str, policy: PolicyDocument, snapshot: snapshots.Snapshot,
    known: list[Fact], result: ReplayResult, settled: bool, stored: DecisionEvaluation | None,
    evidence_id: str | None = None,
) -> DecisionView:
    order_id = result.order_id
    cited = _cited_ids(order_id, snapshot, result.gate, list(result.constraints))
    if evidence_id is not None:
        cited.add(evidence_id)
    shown = _with_history(cited, known)
    order = _order_request(snapshot, order_id)
    has_record = select(DecisionRecord.id).where(
        DecisionRecord.workspace_id == workspace_id, DecisionRecord.evaluation_id == DecisionEvaluation.id,
    ).exists()
    saved = session.execute(select(
        DecisionEvaluation.id, DecisionEvaluation.cutoff, DecisionEvaluation.policy_digest,
    ).where(
        DecisionEvaluation.workspace_id == workspace_id, DecisionEvaluation.order_id == order_id, has_record,
    ).order_by(DecisionEvaluation.created_at.desc(), DecisionEvaluation.id.desc()))
    return DecisionView(
        order_id=order_id,
        evaluation_id=stored.id if stored is not None else None,
        recordable=policy.engine_version == CURRENT_ENGINE_VERSION,
        ship_date=order.ship_date if order is not None else None,
        cutoff=_utc(snapshot.cutoff),
        settled=settled,
        policy=PolicyRef(digest=policy_digest(policy), label=policy.label, engine_version=policy.engine_version),
        snapshot_digest=result.snapshot_digest,
        decision_digest=result.decision_digest,
        gate=result.gate,
        constraints=list(result.constraints),
        recommendation=result.recommendation,
        facts=_ordered(order_id, [fact for fact in known if fact.id in shown]),
        records=recorded_decisions(session, workspace_id, stored.id) if stored is not None else [],
        saved_evaluations=[
            SavedEvaluation(evaluation_id=evaluation_id, cutoff=_utc(cutoff), policy_digest=digest)
            for evaluation_id, cutoff, digest in saved
        ],
    )


def _summary(fact: Fact) -> str:
    parts = [f"{fact.kind.value.replace('_', ' ')} {fact.entity_key}"]
    for key in _SUMMARY_KEYS:
        value: Any = fact.payload.get(key)
        if value is None:
            continue
        if isinstance(value, dict) and "value" in value:
            value = f"{value['value']} {value.get('unit', '')}".strip()
        parts.append(f"{key.replace('_', ' ')} {value}")
    if fact.supersedes_id:
        parts.append(f"replaces {fact.supersedes_id}")
    return ", ".join(parts)


def timeline(
    session: Session, workspace_id: str, order_id: str, policy: PolicyDocument,
    before: TimelineCursor | None = None,
) -> Timeline:
    """Page through evidence for all known order revisions under the requested policy."""
    known = service.load_order_evidence(session, workspace_id, order_id, service.latest_replay_cutoff(session), policy)
    chosen = sorted(
        (f for f in known if before is None or (f.known_at, f.id) < (before.known_at, before.fact_id)),
        key=lambda f: (f.known_at, f.id),
    )
    more = len(chosen) > TIMELINE_EVENT_LIMIT
    chosen = chosen[-TIMELINE_EVENT_LIMIT:]
    return Timeline(
        knowledge_times=sorted({_utc(fact.known_at) for fact in chosen}),
        next_before=TimelineCursor(known_at=_utc(chosen[0].known_at), fact_id=chosen[0].id) if more else None,
        events=[
            TimelineEvent(
                known_at=_utc(fact.known_at),
                fact_id=fact.id,
                kind=fact.kind,
                entity_key=fact.entity_key,
                source=fact.source.value,
                summary=_summary(fact),
            )
            for fact in chosen
        ],
    )
