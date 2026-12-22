"""Settle a conflict between a QC claim and the lot it concerns.

A gate rule using `qc_claims_against_lot` holds an order at CONFLICTING until a reviewer states
how much of the lot is usable. That statement is a new `resolution` fact naming the rule and both
facts, so replays before it still show the conflict. Nothing is edited: a revised answer
supersedes the previous one.

The stated quantity answers this one claim. The engine deducts what every other claim on the lot
withholds, answered or not (see `constraints`).
"""

from __future__ import annotations

import unicodedata
import uuid
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Any

from pydantic import AfterValidator, BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from flooreplay.auth import Account
from flooreplay.decisions import service
from flooreplay.decisions.facts import FabricLotPayload, ResolutionPayload, parse_payload
from flooreplay.decisions.snapshot import CurrentStatus, current, events, snapshot_at
from flooreplay.decisions.types import Fact, FactKind, Quantity, SourceProfile
from flooreplay.errors import ServiceError

PREDICATE = "qc_claims_against_lot"


def _no_nul(value: str) -> str:
    if "\x00" in value:
        raise ValueError("must not contain NUL characters")
    return value


FactId = Annotated[str, Field(min_length=1, max_length=300), AfterValidator(_no_nul)]


class ResolveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rule_id: FactId
    left_fact_id: FactId = Field(description="The lot fact named by the conflict")
    right_fact_id: FactId = Field(description="The QC fact named by the conflict")
    usable_qty: Decimal = Field(
        ge=0, allow_inf_nan=False, max_digits=18, decimal_places=3,
        description="Usable quantity of the lot considering only this claim, in the lot's own unit",
    )
    reason: Annotated[str, Field(min_length=1, max_length=2000), AfterValidator(_no_nul)]


class ResolutionView(BaseModel):
    fact_id: str
    entity_key: str
    usable_qty: Quantity
    reviewer: str
    known_at: datetime
    usable_from: datetime = Field(description="First cutoff at which a replay with this answer can be saved")


def _view(fact: Fact) -> ResolutionView:
    payload = parse_payload(fact)
    assert isinstance(payload, ResolutionPayload)
    return ResolutionView(
        fact_id=fact.id,
        entity_key=fact.entity_key,
        usable_qty=Quantity.model_validate(dict(payload.resolved_payload["usable_qty"])),
        reviewer=payload.reviewer,
        known_at=fact.known_at,
        usable_from=fact.known_at + service.SETTLE_HORIZON,
    )


def resolve_conflict(session: Session, workspace_id: str, body: ResolveRequest, reviewer: Account) -> ResolutionView:
    """Append the reviewer's answer. Repeating the same answer returns the stored one."""
    if not body.reason.strip():
        raise ServiceError("REASON_REQUIRED", "A written reason is required", 422)
    # Held through commit, so the lot, the claim and any earlier answer cannot change below us.
    service.lock_knowledge_write(session, workspace_id)
    policy = service.adopted_policy(session, workspace_id)
    rule = next((r for r in policy.conflict_rules if r.id == body.rule_id and r.predicate == PREDICATE), None)
    if rule is None:
        raise ServiceError("RULE_NOT_RESOLVABLE", "The adopted policy has no such lot and QC rule", 422)

    named = service.facts_by_id(session, workspace_id, {body.left_fact_id, body.right_fact_id})
    lot, claim = named.get(body.left_fact_id), named.get(body.right_fact_id)
    if lot is None or claim is None:
        raise ServiceError("FACT_UNKNOWN", "A named fact is not in this workspace", 404)
    if lot.kind is not FactKind.FABRIC_LOT or claim.kind is not FactKind.FABRIC_QC or lot.entity_key != claim.entity_key:
        raise ServiceError("NOT_A_CONFLICT", "Name one lot fact and one QC fact of that same lot", 422)

    now = service.db_now(session)
    snapshot = snapshot_at(
        service.load_facts(
            session, workspace_id, entity_keys=[lot.entity_key],
            kinds=[FactKind.FABRIC_LOT, FactKind.FABRIC_QC, FactKind.RESOLUTION],
        ),
        now,
    )
    latest = current(snapshot, FactKind.FABRIC_LOT, lot.entity_key)
    claims = {fact.id for fact in events(snapshot, FactKind.FABRIC_QC, lot.entity_key)}
    if latest.status is not CurrentStatus.FOUND or latest.fact is None or latest.fact.id != lot.id or claim.id not in claims:
        raise ServiceError("CONFLICT_CHANGED", "Newer evidence replaced this conflict. Reload the order.", 409)
    if not policy.predicate_for(rule)(lot, claim):
        raise ServiceError("NOT_A_CONFLICT", "These facts do not conflict under the rule", 422)

    stock = parse_payload(lot)
    assert isinstance(stock, FabricLotPayload)
    if body.usable_qty > stock.qty.value:
        raise ServiceError("USABLE_EXCEEDS_LOT", f"Usable quantity cannot exceed the lot's {stock.qty.value} {stock.qty.unit.value}", 422)

    answer = {
        "usable_qty": Quantity(value=body.usable_qty, unit=stock.qty.unit).model_dump(mode="json"),
        "reason": unicodedata.normalize("NFC", body.reason.strip()),
        "reviewer_id": reviewer.id,
    }
    previous = _previous(snapshot_events=events(snapshot, FactKind.RESOLUTION, lot.entity_key), body=body)
    if previous is not None and _same_answer(previous, answer):
        return _view(previous)
    fact = Fact(
        id=f"resolution-{uuid.uuid4()}",
        kind=FactKind.RESOLUTION,
        entity_key=lot.entity_key,
        payload={
            "rule_id": rule.id,
            "left_fact_id": lot.id,
            "right_fact_id": claim.id,
            "resolved_payload": answer,
            "reviewer": reviewer.display_name.strip() or reviewer.username,
        },
        # A correction keeps the valid time of the answer it replaces.
        valid_from=now if previous is None else previous.valid_from,
        valid_to=None,
        known_at=now,
        supersedes_id=None if previous is None else previous.id,
        source=SourceProfile.REVIEW_QUEUE,
        artifact_id=None,
    )
    service.append_fact(session, fact, workspace_id=workspace_id)
    return _view(service.facts_by_id(session, workspace_id, {fact.id})[fact.id])


def _same_answer(previous: Fact, answer: dict[str, Any]) -> bool:
    """An earlier answer whose quantity cannot be read is not the same, so the new one replaces it."""
    stored = parse_payload(previous)
    assert isinstance(stored, ResolutionPayload)
    try:
        quantity = Quantity.model_validate(stored.resolved_payload.get("usable_qty"))
    except ValueError:
        return False
    return quantity == Quantity.model_validate(answer["usable_qty"]) and stored.resolved_payload.get("reason") == answer["reason"]


def _previous(*, snapshot_events: list[Fact], body: ResolveRequest) -> Fact | None:
    """The newest live answer to this exact rule and pair."""
    matching = []
    for fact in snapshot_events:
        payload = parse_payload(fact)
        assert isinstance(payload, ResolutionPayload)
        if fact.source is SourceProfile.REVIEW_QUEUE and (payload.rule_id, payload.left_fact_id, payload.right_fact_id) == (
            body.rule_id, body.left_fact_id, body.right_fact_id
        ):
            matching.append(fact)
    return max(matching, key=lambda fact: (fact.known_at, fact.id), default=None)
