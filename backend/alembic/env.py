"""Alembic migration environment, wired to the application metadata."""

from logging.config import fileConfig

from alembic import context
from sqlalchemy import engine_from_config, pool

from flooreplay.config import settings
from flooreplay.models import Base
import flooreplay.ai_evaluation  # register claim review metadata
import flooreplay.operations  # register safe operational receipt metadata
import flooreplay.workspaces  # register factory boundaries
import flooreplay.auth  # register account metadata
import flooreplay.incident_workflow  # register assigned check metadata
import flooreplay.semantic_review  # register shared review and assessment metadata
import flooreplay.paid_models  # register provider and retrieval metadata
import flooreplay.decisions.models  # register append-only decision facts and source artifacts

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

# ConfigParser reads % as interpolation, and an encoded password contains it.
config.set_main_option("sqlalchemy.url", settings.database_url.replace("%", "%%"))
target_metadata = Base.metadata


def run_migrations_offline() -> None:
    context.configure(
        url=settings.database_url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    with connectable.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata)
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
