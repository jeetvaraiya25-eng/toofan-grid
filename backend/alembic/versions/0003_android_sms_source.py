"""Allow SMS Gateway for Android as a message source.

Existing simulator, Twilio, and Exotel rows stay valid. Downgrade restores
the previous check and fails if an android_sms row is still present.
"""

from alembic import op

revision = "0003_android_sms_source"
down_revision = "0002_required_columns"
branch_labels = None
depends_on = None

_NEW = "source IN ('simulator', 'twilio', 'exotel', 'android_sms')"
_OLD = "source IN ('simulator', 'twilio', 'exotel')"


def upgrade() -> None:
    with op.batch_alter_table("incoming_messages") as batch:
        batch.drop_constraint("ck_message_source", type_="check")
        batch.create_check_constraint("ck_message_source", _NEW)


def downgrade() -> None:
    bind = op.get_bind()
    remaining = bind.exec_driver_sql(
        "SELECT COUNT(*) FROM incoming_messages WHERE source = 'android_sms'"
    ).scalar()
    if remaining:
        raise RuntimeError("Cannot downgrade while an android_sms message is stored.")
    with op.batch_alter_table("incoming_messages") as batch:
        batch.drop_constraint("ck_message_source", type_="check")
        batch.create_check_constraint("ck_message_source", _OLD)
