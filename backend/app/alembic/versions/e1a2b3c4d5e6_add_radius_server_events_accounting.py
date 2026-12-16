"""add radius server settings, auth events, and accounting sessions

Revision ID: e1a2b3c4d5e6
Revises: d91e6f3a7b20
"""
from alembic import op
import sqlalchemy as sa
import sqlmodel.sql.sqltypes


revision = "e1a2b3c4d5e6"
down_revision = "d91e6f3a7b20"
branch_labels = None
depends_on = None


def _ensure_index(inspector: sa.Inspector, table: str, index_name: str, cols: list[str], *, unique: bool = False) -> None:
    existing = {idx["name"] for idx in inspector.get_indexes(table)}
    if index_name not in existing:
        op.create_index(index_name, table, cols, unique=unique)


def upgrade():
    inspector = sa.inspect(op.get_bind())

    # 1. radiusserversetting
    if not inspector.has_table("radiusserversetting"):
        op.create_table(
            "radiusserversetting",
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.Column("id", sa.Integer(), nullable=False),
            sa.Column("auth_port", sa.Integer(), nullable=False, server_default="1812"),
            sa.Column("acct_port", sa.Integer(), nullable=False, server_default="1813"),
            sa.Column("auth_methods", sqlmodel.sql.sqltypes.AutoString(), nullable=False, server_default="PAP,CHAP,MS-CHAPv2"),
            sa.Column("interim_interval", sa.Integer(), nullable=False, server_default="600"),
            sa.Column("max_requests", sa.Integer(), nullable=False, server_default="1024"),
            sa.Column("log_auth", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("log_auth_badpass", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("log_auth_goodpass", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("log_level", sqlmodel.sql.sqltypes.AutoString(), nullable=False, server_default="info"),
            sa.PrimaryKeyConstraint("id"),
        )

    # 2. radiusauthevent
    if not inspector.has_table("radiusauthevent"):
        op.create_table(
            "radiusauthevent",
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("timestamp", sa.DateTime(), nullable=False),
            sa.Column("username", sqlmodel.sql.sqltypes.AutoString(length=255), nullable=False),
            sa.Column("nas_ip", sqlmodel.sql.sqltypes.AutoString(length=45), nullable=False),
            sa.Column("client_ip", sqlmodel.sql.sqltypes.AutoString(length=45), nullable=True),
            sa.Column("result", sqlmodel.sql.sqltypes.AutoString(length=20), nullable=False),
            sa.Column("auth_type", sqlmodel.sql.sqltypes.AutoString(length=50), nullable=True),
            sa.Column("reason", sqlmodel.sql.sqltypes.AutoString(length=512), nullable=True),
            sa.Column("reply_message", sqlmodel.sql.sqltypes.AutoString(length=512), nullable=True),
            sa.PrimaryKeyConstraint("id"),
        )
    _ensure_index(inspector, "radiusauthevent", op.f("ix_radiusauthevent_username"), ["username"])
    _ensure_index(inspector, "radiusauthevent", op.f("ix_radiusauthevent_nas_ip"), ["nas_ip"])
    _ensure_index(inspector, "radiusauthevent", op.f("ix_radiusauthevent_result"), ["result"])
    _ensure_index(inspector, "radiusauthevent", op.f("ix_radiusauthevent_timestamp"), ["timestamp"])

    # 3. radiusaccountingsession
    if not inspector.has_table("radiusaccountingsession"):
        op.create_table(
            "radiusaccountingsession",
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("session_id", sqlmodel.sql.sqltypes.AutoString(length=255), nullable=False),
            sa.Column("unique_id", sqlmodel.sql.sqltypes.AutoString(length=255), nullable=True),
            sa.Column("username", sqlmodel.sql.sqltypes.AutoString(length=255), nullable=False),
            sa.Column("nas_ip", sqlmodel.sql.sqltypes.AutoString(length=45), nullable=False),
            sa.Column("nas_port", sqlmodel.sql.sqltypes.AutoString(length=50), nullable=True),
            sa.Column("framed_ip", sqlmodel.sql.sqltypes.AutoString(length=45), nullable=True),
            sa.Column("calling_station_id", sqlmodel.sql.sqltypes.AutoString(length=50), nullable=True),
            sa.Column("status", sqlmodel.sql.sqltypes.AutoString(length=20), nullable=False),
            sa.Column("session_time", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("input_octets", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("output_octets", sa.BigInteger(), nullable=False, server_default="0"),
            sa.Column("terminate_cause", sqlmodel.sql.sqltypes.AutoString(length=100), nullable=True),
            sa.Column("start_time", sa.DateTime(), nullable=True),
            sa.Column("stop_time", sa.DateTime(), nullable=True),
            sa.Column("last_update", sa.DateTime(), nullable=False),
            sa.PrimaryKeyConstraint("id"),
        )
    _ensure_index(inspector, "radiusaccountingsession", op.f("ix_radiusaccountingsession_session_id"), ["session_id"])
    _ensure_index(inspector, "radiusaccountingsession", op.f("ix_radiusaccountingsession_unique_id"), ["unique_id"])
    _ensure_index(inspector, "radiusaccountingsession", op.f("ix_radiusaccountingsession_username"), ["username"])
    _ensure_index(inspector, "radiusaccountingsession", op.f("ix_radiusaccountingsession_nas_ip"), ["nas_ip"])
    _ensure_index(inspector, "radiusaccountingsession", op.f("ix_radiusaccountingsession_status"), ["status"])


def downgrade():
    inspector = sa.inspect(op.get_bind())
    for tbl in ("radiusaccountingsession", "radiusauthevent", "radiusserversetting"):
        if inspector.has_table(tbl):
            op.drop_table(tbl)
