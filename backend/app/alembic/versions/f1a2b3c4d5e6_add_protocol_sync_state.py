"""add protocol sync state table

Revision ID: f1a2b3c4d5e6
Revises: e2f3a4b5c6d7
"""

from alembic import op
import sqlalchemy as sa


revision = "f1a2b3c4d5e6"
down_revision = "e2f3a4b5c6d7"
branch_labels = None
depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table("protocolsyncstate"):
        op.create_table(
            "protocolsyncstate",
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.Column("protocol", sa.String(length=32), nullable=False),
            sa.Column(
                "status", sa.String(length=32), nullable=False, server_default="pending"
            ),
            sa.Column(
                "pending_sync", sa.Boolean(), nullable=False, server_default=sa.true()
            ),
            sa.Column("last_synced_at", sa.DateTime(), nullable=True),
            sa.Column("last_attempt_at", sa.DateTime(), nullable=True),
            sa.Column("validation_status", sa.String(length=32), nullable=True),
            sa.Column("validation_error", sa.Text(), nullable=True),
            sa.Column("reload_status", sa.String(length=32), nullable=True),
            sa.Column(
                "rolled_back", sa.Boolean(), nullable=False, server_default=sa.false()
            ),
            sa.Column("error_message", sa.Text(), nullable=True),
            sa.Column("active_config_hash", sa.String(length=64), nullable=True),
            sa.Column("last_trigger", sa.String(length=128), nullable=True),
            sa.PrimaryKeyConstraint("protocol"),
        )


def downgrade():
    inspector = sa.inspect(op.get_bind())
    if inspector.has_table("protocolsyncstate"):
        op.drop_table("protocolsyncstate")
