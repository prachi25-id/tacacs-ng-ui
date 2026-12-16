"""add independent radius ldap configuration

Revision ID: d91e6f3a7b20
Revises: ac6fff25b031
"""

from alembic import op
import sqlalchemy as sa
import sqlmodel.sql.sqltypes


revision = "d91e6f3a7b20"
down_revision = "ac6fff25b031"
branch_labels = None
depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table("radiusldapconfig"):
        op.create_table(
            "radiusldapconfig",
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.Column("id", sa.Integer(), nullable=False),
            sa.Column(
                "ldap_url",
                sqlmodel.sql.sqltypes.AutoString(length=512),
                nullable=False,
            ),
            sa.Column(
                "bind_dn",
                sqlmodel.sql.sqltypes.AutoString(length=512),
                nullable=False,
            ),
            sa.Column("encrypted_bind_password", sqlmodel.sql.sqltypes.AutoString(), nullable=False),
            sa.Column(
                "base_dn",
                sqlmodel.sql.sqltypes.AutoString(length=512),
                nullable=False,
            ),
            sa.Column(
                "user_search_base",
                sqlmodel.sql.sqltypes.AutoString(length=512),
                nullable=False,
            ),
            sa.Column(
                "user_filter",
                sqlmodel.sql.sqltypes.AutoString(length=1024),
                nullable=False,
            ),
            sa.Column(
                "username_attribute",
                sqlmodel.sql.sqltypes.AutoString(length=255),
                nullable=False,
            ),
            sa.Column(
                "group_search_base",
                sqlmodel.sql.sqltypes.AutoString(length=512),
                nullable=False,
            ),
            sa.Column(
                "group_filter",
                sqlmodel.sql.sqltypes.AutoString(length=1024),
                nullable=False,
            ),
            sa.Column(
                "group_member_attribute",
                sqlmodel.sql.sqltypes.AutoString(length=255),
                nullable=False,
            ),
            sa.Column(
                "group_name_attribute",
                sqlmodel.sql.sqltypes.AutoString(length=255),
                nullable=False,
            ),
            sa.Column("use_ssl", sa.Boolean(), nullable=False),
            sa.Column("start_tls", sa.Boolean(), nullable=False),
            sa.Column("enabled", sa.Boolean(), nullable=False),
            sa.PrimaryKeyConstraint("id"),
        )


def downgrade():
    inspector = sa.inspect(op.get_bind())
    if inspector.has_table("radiusldapconfig"):
        op.drop_table("radiusldapconfig")
