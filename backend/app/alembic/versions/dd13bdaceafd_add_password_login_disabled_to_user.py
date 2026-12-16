"""add_password_login_disabled_to_user

Revision ID: dd13bdaceafd
Revises: c3e7f8a91b02
Create Date: 2026-04-18 12:25:29.292535

"""
from alembic import op
import sqlalchemy as sa
import sqlmodel.sql.sqltypes

# revision identifiers, used by Alembic.
revision = 'dd13bdaceafd'
down_revision = 'c3e7f8a91b02'
branch_labels = None
depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    user_cols = {c["name"] for c in inspector.get_columns("user")}
    if "password_login_disabled" not in user_cols:
        op.add_column('user', sa.Column('password_login_disabled', sa.Boolean(), nullable=False, server_default=sa.text('false')))
    op.alter_column('authproviderconfig', 'config_json',
               existing_type=sa.TEXT(),
               type_=sqlmodel.sql.sqltypes.AutoString(),
               existing_nullable=False,
               existing_server_default=sa.text("'{}'::text"))
    op.alter_column('authproviderconfig', 'encrypted_secret',
               existing_type=sa.TEXT(),
               type_=sqlmodel.sql.sqltypes.AutoString(),
               existing_nullable=True)
    webauth_indexes = {idx["name"] for idx in inspector.get_indexes("webauthchallenge")}
    expires_idx = op.f('ix_webauthchallenge_expires_at')
    if expires_idx in webauth_indexes:
        op.drop_index(expires_idx, table_name='webauthchallenge')


def downgrade():
    inspector = sa.inspect(op.get_bind())
    webauth_indexes = {idx["name"] for idx in inspector.get_indexes("webauthchallenge")}
    expires_idx = op.f('ix_webauthchallenge_expires_at')
    if expires_idx not in webauth_indexes:
        op.create_index(expires_idx, 'webauthchallenge', ['expires_at'], unique=False)
    op.alter_column('authproviderconfig', 'encrypted_secret',
               existing_type=sqlmodel.sql.sqltypes.AutoString(),
               type_=sa.TEXT(),
               existing_nullable=True)
    op.alter_column('authproviderconfig', 'config_json',
               existing_type=sqlmodel.sql.sqltypes.AutoString(),
               type_=sa.TEXT(),
               existing_nullable=False,
               existing_server_default=sa.text("'{}'::text"))
    user_cols = {c["name"] for c in inspector.get_columns("user")}
    if "password_login_disabled" in user_cols:
        op.drop_column('user', 'password_login_disabled')
