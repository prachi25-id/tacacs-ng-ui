"""add LDAP group check and reply attributes

Revision ID: e2f3a4b5c6d7
Revises: e1a2b3c4d5e6
"""

from alembic import op
import sqlalchemy as sa


revision = "e2f3a4b5c6d7"
down_revision = "e1a2b3c4d5e6"
branch_labels = None
depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table("radiusldapgroupcheckattribute"):
        op.create_table(
            "radiusldapgroupcheckattribute",
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("group_dn", sa.String(length=2048), nullable=False),
            sa.Column("attribute", sa.String(length=255), nullable=False),
            sa.Column("operator", sa.String(length=2), nullable=False, server_default="=="),
            sa.Column("value", sa.Text(), nullable=False),
            sa.PrimaryKeyConstraint("id"),
        )
    chk_indexes = {idx["name"] for idx in inspector.get_indexes("radiusldapgroupcheckattribute")}
    if "ix_radiusldapgroupcheckattribute_group_dn" not in chk_indexes:
        op.create_index(
            "ix_radiusldapgroupcheckattribute_group_dn",
            "radiusldapgroupcheckattribute",
            ["group_dn"],
            unique=False,
        )

    if not inspector.has_table("radiusldapgroupreplyattribute"):
        op.create_table(
            "radiusldapgroupreplyattribute",
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("group_dn", sa.String(length=2048), nullable=False),
            sa.Column("attribute", sa.String(length=255), nullable=False),
            sa.Column("operator", sa.String(length=2), nullable=False, server_default="="),
            sa.Column("value", sa.Text(), nullable=False),
            sa.PrimaryKeyConstraint("id"),
        )
    rep_indexes = {idx["name"] for idx in inspector.get_indexes("radiusldapgroupreplyattribute")}
    if "ix_radiusldapgroupreplyattribute_group_dn" not in rep_indexes:
        op.create_index(
            "ix_radiusldapgroupreplyattribute_group_dn",
            "radiusldapgroupreplyattribute",
            ["group_dn"],
            unique=False,
        )


def downgrade():
    inspector = sa.inspect(op.get_bind())
    if inspector.has_table("radiusldapgroupreplyattribute"):
        rep_indexes = {idx["name"] for idx in inspector.get_indexes("radiusldapgroupreplyattribute")}
        if "ix_radiusldapgroupreplyattribute_group_dn" in rep_indexes:
            op.drop_index(
                "ix_radiusldapgroupreplyattribute_group_dn",
                table_name="radiusldapgroupreplyattribute",
            )
        op.drop_table("radiusldapgroupreplyattribute")

    if inspector.has_table("radiusldapgroupcheckattribute"):
        chk_indexes = {idx["name"] for idx in inspector.get_indexes("radiusldapgroupcheckattribute")}
        if "ix_radiusldapgroupcheckattribute_group_dn" in chk_indexes:
            op.drop_index(
                "ix_radiusldapgroupcheckattribute_group_dn",
                table_name="radiusldapgroupcheckattribute",
            )
        op.drop_table("radiusldapgroupcheckattribute")
