"""add is_ldap_managed to tacacsgroup

Revision ID: f2b3c4d5e6a7
Revises: f1a2b3c4d5e6
Create Date: 2026-12-16 17:40:00.000000

"""

from alembic import op
import sqlalchemy as sa

revision = "f2b3c4d5e6a7"
down_revision = "f1a2b3c4d5e6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    cols = {c["name"] for c in inspector.get_columns("tacacsgroup")}
    if "is_ldap_managed" not in cols:
        op.add_column(
            "tacacsgroup",
            sa.Column(
                "is_ldap_managed",
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            ),
        )


def downgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    cols = {c["name"] for c in inspector.get_columns("tacacsgroup")}
    if "is_ldap_managed" in cols:
        op.drop_column("tacacsgroup", "is_ldap_managed")
