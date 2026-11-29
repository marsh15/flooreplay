"""Index the latest evaluation and material evidence lookup."""

import sqlalchemy as sa
from alembic import op

revision = "20261129_order_replay_reads"
down_revision = "20261126_decision_replay_keys"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index(
        "ix_decision_evaluations_latest_order", "decision_evaluations",
        ["workspace_id", "order_id", "created_at", "id"],
    )
    op.create_index(
        "ix_facts_workspace_kind_quality", "facts",
        ["workspace_id", "kind", sa.text("(payload ->> 'fabric_quality')")],
    )


def downgrade() -> None:
    op.drop_index("ix_facts_workspace_kind_quality", table_name="facts")
    op.drop_index("ix_decision_evaluations_latest_order", table_name="decision_evaluations")
