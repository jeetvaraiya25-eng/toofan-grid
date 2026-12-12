"""Store solver objectives that do not fit in a 32-bit integer.

SQLite INTEGER already holds these values. PostgreSQL Integer does not.
Downgrade is refused while a stored objective is outside the 32-bit range.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy import text

revision = "0004_objective_bigint"
down_revision = "0003_android_sms_source"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.alter_column(
            "allocation_runs",
            "objective_value",
            existing_type=sa.Integer(),
            type_=sa.BigInteger(),
            existing_nullable=True,
            postgresql_using="objective_value::bigint",
        )
    else:
        with op.batch_alter_table("allocation_runs") as batch:
            batch.alter_column(
                "objective_value",
                existing_type=sa.Integer(),
                type_=sa.BigInteger(),
                existing_nullable=True,
            )


def downgrade() -> None:
    bind = op.get_bind()
    overflow = bind.execute(
        text(
            "SELECT COUNT(*) FROM allocation_runs "
            "WHERE objective_value > 2147483647 OR objective_value < -2147483648"
        )
    ).scalar()
    if overflow:
        raise RuntimeError("Cannot downgrade objective_value while a stored objective exceeds a 32-bit integer.")
    if bind.dialect.name == "postgresql":
        op.alter_column(
            "allocation_runs",
            "objective_value",
            existing_type=sa.BigInteger(),
            type_=sa.Integer(),
            existing_nullable=True,
        )
    else:
        with op.batch_alter_table("allocation_runs") as batch:
            batch.alter_column(
                "objective_value",
                existing_type=sa.BigInteger(),
                type_=sa.Integer(),
                existing_nullable=True,
            )
