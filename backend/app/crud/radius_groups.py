from datetime import datetime, timezone
from uuid import UUID

from sqlmodel import Session, func, select

from app.models import (
    RadiusGroup,
    RadiusGroupCreate,
    RadiusGroupPublic,
    RadiusGroupUpdate,
    RadiusMembershipPublic,
    RadiusUserGroup,
)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def get_group(*, session: Session, group_id: UUID) -> RadiusGroup | None:
    return session.get(RadiusGroup, group_id)


def get_group_by_name(*, session: Session, name: str) -> RadiusGroup | None:
    return session.exec(
        select(RadiusGroup).where(RadiusGroup.name == name.strip())
    ).first()


def get_groups(
    *,
    session: Session,
    skip: int = 0,
    limit: int = 100,
    search: str | None = None,
) -> tuple[list[RadiusGroup], int]:
    count_statement = select(func.count()).select_from(RadiusGroup)
    statement = select(RadiusGroup)

    if search:
        pattern = f"%{search.strip()}%"
        filters = RadiusGroup.name.ilike(pattern) | RadiusGroup.description.ilike(pattern)
        count_statement = count_statement.where(filters)
        statement = statement.where(filters)

    count = session.exec(count_statement).one()
    rows = session.exec(
        statement.order_by(RadiusGroup.name).offset(skip).limit(limit)
    ).all()
    return list(rows), count


def create_group(*, session: Session, group_create: RadiusGroupCreate) -> RadiusGroup:
    db_obj = RadiusGroup(
        name=group_create.name.strip(),
        description=group_create.description,
        enabled=group_create.enabled,
    )
    session.add(db_obj)
    session.flush()
    return db_obj


def update_group(
    *, session: Session, db_group: RadiusGroup, group_update: RadiusGroupUpdate
) -> RadiusGroup:
    update_data = group_update.model_dump(exclude_unset=True)
    if "name" in update_data and update_data["name"]:
        db_group.name = update_data["name"].strip()
    if "description" in update_data:
        db_group.description = update_data["description"]
    if "enabled" in update_data and update_data["enabled"] is not None:
        db_group.enabled = update_data["enabled"]

    db_group.updated_at = _utc_now()
    session.add(db_group)
    session.flush()
    return db_group


def delete_group(*, session: Session, db_group: RadiusGroup) -> None:
    session.delete(db_group)
    session.flush()


def to_public(db_group: RadiusGroup) -> RadiusGroupPublic:
    return RadiusGroupPublic(
        id=db_group.id,
        name=db_group.name,
        description=db_group.description,
        enabled=db_group.enabled,
        created_at=db_group.created_at,
        updated_at=db_group.updated_at,
    )


# -- User / Group Memberships --

def get_memberships(
    *, session: Session, user_id: UUID | None = None, group_id: UUID | None = None
) -> list[RadiusUserGroup]:
    statement = select(RadiusUserGroup)
    if user_id is not None:
        statement = statement.where(RadiusUserGroup.user_id == user_id)
    if group_id is not None:
        statement = statement.where(RadiusUserGroup.group_id == group_id)
    return list(session.exec(statement).all())


def get_membership(*, session: Session, membership_id: UUID) -> RadiusUserGroup | None:
    return session.get(RadiusUserGroup, membership_id)


def get_membership_by_user_and_group(
    *, session: Session, user_id: UUID, group_id: UUID
) -> RadiusUserGroup | None:
    return session.exec(
        select(RadiusUserGroup).where(
            RadiusUserGroup.user_id == user_id,
            RadiusUserGroup.group_id == group_id,
        )
    ).first()


def create_membership(
    *, session: Session, user_id: UUID, group_id: UUID
) -> RadiusUserGroup:
    db_obj = RadiusUserGroup(user_id=user_id, group_id=group_id)
    session.add(db_obj)
    session.flush()
    return db_obj


def delete_membership(*, session: Session, db_membership: RadiusUserGroup) -> None:
    session.delete(db_membership)
    session.flush()


def membership_to_public(db_membership: RadiusUserGroup) -> RadiusMembershipPublic:
    return RadiusMembershipPublic(
        id=db_membership.id,
        user_id=db_membership.user_id,
        group_id=db_membership.group_id,
        created_at=db_membership.created_at,
        updated_at=db_membership.updated_at,
    )
