"""Create the initial schema from the SQLAlchemy metadata.

create_all keeps dialect-specific partial indexes and check constraints on both
SQLite and PostgreSQL.

Revision ID: 0001_initial
Revises:
Create Date: 2026-12-12
"""

from alembic import op

from app.database.base import Base
import app.database.models  # noqa: F401

revision = "0001_initial"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    Base.metadata.create_all(bind=op.get_bind())


def downgrade() -> None:
    Base.metadata.drop_all(bind=op.get_bind())
