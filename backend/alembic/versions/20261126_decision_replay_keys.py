"""Distinguish replay results and make final-decision retries idempotent."""

import sqlalchemy as sa
from alembic import op

revision = "20261126_decision_replay_keys"
down_revision = "20261024_decisions_review"
branch_labels = None
depends_on = None

EVALUATIONS = "decision_evaluations"
RECORDS = "decision_records"
REPLAY_KEY = "uq_decision_evaluations_replay_key"
RECORD_KEY = "uq_decision_records_retry_key"
OLD_REPLAY_COLUMNS = (
    "workspace_id",
    "order_id",
    "cutoff",
    "policy_digest",
    "engine_version",
    "snapshot_digest",
)


def upgrade() -> None:
    op.drop_constraint(REPLAY_KEY, EVALUATIONS, type_="unique")
    op.create_unique_constraint(REPLAY_KEY, EVALUATIONS, (*OLD_REPLAY_COLUMNS, "decision_digest"))
    op.add_column(RECORDS, sa.Column("idempotency_key", sa.String(36), nullable=True))
    op.create_unique_constraint(RECORD_KEY, RECORDS, ("workspace_id", "actor", "idempotency_key"))


def downgrade() -> None:
    # Restoring the old key fails atomically if multiple results exist for one old key.
    op.drop_constraint(REPLAY_KEY, EVALUATIONS, type_="unique")
    op.create_unique_constraint(REPLAY_KEY, EVALUATIONS, OLD_REPLAY_COLUMNS)
    op.drop_constraint(RECORD_KEY, RECORDS, type_="unique")
    op.drop_column(RECORDS, "idempotency_key")
