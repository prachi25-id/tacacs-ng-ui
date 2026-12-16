from datetime import datetime, timezone
from uuid import UUID

from sqlmodel import Session, func, select

from app.core.security import encrypt_secret
from app.models import (
    RadiusUser,
    RadiusUserCreate,
    RadiusUserPublic,
    RadiusUserUpdate,
)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def get_user(*, session: Session, user_id: UUID) -> RadiusUser | None:
    return session.get(RadiusUser, user_id)


def get_user_by_username(*, session: Session, username: str) -> RadiusUser | None:
    return session.exec(
        select(RadiusUser).where(RadiusUser.username == username.strip())
    ).first()


def get_users(
    *,
    session: Session,
    skip: int = 0,
    limit: int = 100,
    search: str | None = None,
) -> tuple[list[RadiusUser], int]:
    count_statement = select(func.count()).select_from(RadiusUser)
    statement = select(RadiusUser)

    if search:
        pattern = f"%{search.strip()}%"
        filters = RadiusUser.username.ilike(pattern) | RadiusUser.description.ilike(pattern)
        count_statement = count_statement.where(filters)
        statement = statement.where(filters)

    count = session.exec(count_statement).one()
    rows = session.exec(
        statement.order_by(RadiusUser.username).offset(skip).limit(limit)
    ).all()
    return list(rows), count


def create_user(*, session: Session, user_create: RadiusUserCreate) -> RadiusUser:
    db_obj = RadiusUser(
        username=user_create.username.strip(),
        encrypted_password=encrypt_secret(user_create.password),
        description=user_create.description,
        enabled=user_create.enabled,
    )
    session.add(db_obj)
    session.flush()
    return db_obj


def update_user(
    *, session: Session, db_user: RadiusUser, user_update: RadiusUserUpdate
) -> RadiusUser:
    update_data = user_update.model_dump(exclude_unset=True)
    if "password" in update_data and update_data["password"]:
        db_user.encrypted_password = encrypt_secret(update_data.pop("password"))
    if "username" in update_data and update_data["username"]:
        db_user.username = update_data["username"].strip()
    if "description" in update_data:
        db_user.description = update_data["description"]
    if "enabled" in update_data and update_data["enabled"] is not None:
        db_user.enabled = update_data["enabled"]

    db_user.updated_at = _utc_now()
    session.add(db_user)
    session.flush()
    return db_user


def delete_user(*, session: Session, db_user: RadiusUser) -> None:
    session.delete(db_user)
    session.flush()


def to_public(db_user: RadiusUser) -> RadiusUserPublic:
    return RadiusUserPublic(
        id=db_user.id,
        username=db_user.username,
        description=db_user.description,
        enabled=db_user.enabled,
        password_is_set=bool(db_user.encrypted_password),
        created_at=db_user.created_at,
        updated_at=db_user.updated_at,
    )
