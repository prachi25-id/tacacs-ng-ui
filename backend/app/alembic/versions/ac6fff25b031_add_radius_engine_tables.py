"""add radius engine tables

Revision ID: ac6fff25b031
Revises: 7c4d9e2b1f30
Create Date: 2026-11-26 12:30:30.123327

"""
from alembic import op
import sqlalchemy as sa
import sqlmodel.sql.sqltypes


# revision identifiers, used by Alembic.
revision = 'ac6fff25b031'
down_revision = '7c4d9e2b1f30'
branch_labels = None
depends_on = None


def _ensure_index(inspector: sa.Inspector, table: str, index_name: str, cols: list[str], *, unique: bool = False) -> None:
    existing = {idx["name"] for idx in inspector.get_indexes(table)}
    if index_name not in existing:
        op.create_index(index_name, table, cols, unique=unique)


def _drop_table_if_exists(inspector: sa.Inspector, table: str, indexes: list[str]) -> None:
    if not inspector.has_table(table):
        return
    existing = {idx["name"] for idx in inspector.get_indexes(table)}
    for idx in indexes:
        if idx in existing:
            op.drop_index(idx, table_name=table)
    op.drop_table(table)


def upgrade():
    inspector = sa.inspect(op.get_bind())

    if not inspector.has_table('radiusgroup'):
        op.create_table('radiusgroup',
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.Column('updated_at', sa.DateTime(), nullable=False),
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('name', sqlmodel.sql.sqltypes.AutoString(length=255), nullable=False),
        sa.Column('description', sqlmodel.sql.sqltypes.AutoString(length=1024), nullable=True),
        sa.Column('enabled', sa.Boolean(), nullable=False),
        sa.PrimaryKeyConstraint('id')
        )
    _ensure_index(inspector, 'radiusgroup', op.f('ix_radiusgroup_name'), ['name'], unique=True)

    if not inspector.has_table('radiusnasclient'):
        op.create_table('radiusnasclient',
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.Column('updated_at', sa.DateTime(), nullable=False),
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('name', sqlmodel.sql.sqltypes.AutoString(length=255), nullable=False),
        sa.Column('ip_address', sqlmodel.sql.sqltypes.AutoString(length=45), nullable=False),
        sa.Column('vendor', sqlmodel.sql.sqltypes.AutoString(length=100), nullable=True),
        sa.Column('description', sqlmodel.sql.sqltypes.AutoString(length=1024), nullable=True),
        sa.Column('encrypted_secret', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
        sa.Column('enabled', sa.Boolean(), nullable=False),
        sa.PrimaryKeyConstraint('id')
        )
    _ensure_index(inspector, 'radiusnasclient', op.f('ix_radiusnasclient_ip_address'), ['ip_address'], unique=True)
    _ensure_index(inspector, 'radiusnasclient', op.f('ix_radiusnasclient_name'), ['name'], unique=False)

    if not inspector.has_table('radiususer'):
        op.create_table('radiususer',
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.Column('updated_at', sa.DateTime(), nullable=False),
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('username', sqlmodel.sql.sqltypes.AutoString(length=255), nullable=False),
        sa.Column('encrypted_password', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
        sa.Column('description', sqlmodel.sql.sqltypes.AutoString(length=1024), nullable=True),
        sa.Column('enabled', sa.Boolean(), nullable=False),
        sa.PrimaryKeyConstraint('id')
        )
    _ensure_index(inspector, 'radiususer', op.f('ix_radiususer_username'), ['username'], unique=True)

    if not inspector.has_table('radiuscheckattribute'):
        op.create_table('radiuscheckattribute',
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.Column('updated_at', sa.DateTime(), nullable=False),
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('user_id', sa.Uuid(), nullable=True),
        sa.Column('group_id', sa.Uuid(), nullable=True),
        sa.Column('attribute', sqlmodel.sql.sqltypes.AutoString(length=255), nullable=False),
        sa.Column('operator', sqlmodel.sql.sqltypes.AutoString(length=2), nullable=False),
        sa.Column('value', sa.Text(), nullable=False),
        sa.CheckConstraint('(user_id IS NOT NULL AND group_id IS NULL) OR (user_id IS NULL AND group_id IS NOT NULL)', name='ck_radius_check_attribute_single_owner'),
        sa.ForeignKeyConstraint(['group_id'], ['radiusgroup.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['user_id'], ['radiususer.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
        )
    _ensure_index(inspector, 'radiuscheckattribute', op.f('ix_radiuscheckattribute_group_id'), ['group_id'], unique=False)
    _ensure_index(inspector, 'radiuscheckattribute', op.f('ix_radiuscheckattribute_user_id'), ['user_id'], unique=False)

    if not inspector.has_table('radiusreplyattribute'):
        op.create_table('radiusreplyattribute',
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.Column('updated_at', sa.DateTime(), nullable=False),
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('user_id', sa.Uuid(), nullable=True),
        sa.Column('group_id', sa.Uuid(), nullable=True),
        sa.Column('attribute', sqlmodel.sql.sqltypes.AutoString(length=255), nullable=False),
        sa.Column('operator', sqlmodel.sql.sqltypes.AutoString(length=2), nullable=False),
        sa.Column('value', sa.Text(), nullable=False),
        sa.CheckConstraint('(user_id IS NOT NULL AND group_id IS NULL) OR (user_id IS NULL AND group_id IS NOT NULL)', name='ck_radius_reply_attribute_single_owner'),
        sa.ForeignKeyConstraint(['group_id'], ['radiusgroup.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['user_id'], ['radiususer.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
        )
    _ensure_index(inspector, 'radiusreplyattribute', op.f('ix_radiusreplyattribute_group_id'), ['group_id'], unique=False)
    _ensure_index(inspector, 'radiusreplyattribute', op.f('ix_radiusreplyattribute_user_id'), ['user_id'], unique=False)

    if not inspector.has_table('radiususergroup'):
        op.create_table('radiususergroup',
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.Column('updated_at', sa.DateTime(), nullable=False),
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('user_id', sa.Uuid(), nullable=False),
        sa.Column('group_id', sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(['group_id'], ['radiusgroup.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['user_id'], ['radiususer.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('user_id', 'group_id', name='uq_radius_user_group_membership')
        )
    _ensure_index(inspector, 'radiususergroup', op.f('ix_radiususergroup_group_id'), ['group_id'], unique=False)
    _ensure_index(inspector, 'radiususergroup', op.f('ix_radiususergroup_user_id'), ['user_id'], unique=False)


def downgrade():
    inspector = sa.inspect(op.get_bind())
    _drop_table_if_exists(inspector, 'radiususergroup', [op.f('ix_radiususergroup_user_id'), op.f('ix_radiususergroup_group_id')])
    _drop_table_if_exists(inspector, 'radiusreplyattribute', [op.f('ix_radiusreplyattribute_user_id'), op.f('ix_radiusreplyattribute_group_id')])
    _drop_table_if_exists(inspector, 'radiuscheckattribute', [op.f('ix_radiuscheckattribute_user_id'), op.f('ix_radiuscheckattribute_group_id')])
    _drop_table_if_exists(inspector, 'radiususer', [op.f('ix_radiususer_username')])
    _drop_table_if_exists(inspector, 'radiusnasclient', [op.f('ix_radiusnasclient_name'), op.f('ix_radiusnasclient_ip_address')])
    _drop_table_if_exists(inspector, 'radiusgroup', [op.f('ix_radiusgroup_name')])
