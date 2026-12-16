from datetime import datetime, timezone
from uuid import UUID

from sqlmodel import Session, select

from app.models import (
    RadiusAttributeCreate,
    RadiusAttributePublic,
    RadiusAttributeUpdate,
    RadiusCheckAttribute,
    RadiusReplyAttribute,
)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


# -- Check Attributes --

def get_check_attribute(*, session: Session, attribute_id: UUID) -> RadiusCheckAttribute | None:
    return session.get(RadiusCheckAttribute, attribute_id)


def get_check_attributes(
    *, session: Session, user_id: UUID | None = None, group_id: UUID | None = None
) -> list[RadiusCheckAttribute]:
    statement = select(RadiusCheckAttribute)
    if user_id is not None:
        statement = statement.where(RadiusCheckAttribute.user_id == user_id)
    if group_id is not None:
        statement = statement.where(RadiusCheckAttribute.group_id == group_id)
    return list(session.exec(statement).all())


def create_check_attribute(
    *, session: Session, attr_in: RadiusAttributeCreate
) -> RadiusCheckAttribute:
    db_obj = RadiusCheckAttribute(
        user_id=attr_in.user_id,
        group_id=attr_in.group_id,
        attribute=attr_in.attribute.strip(),
        operator=attr_in.operator.strip(),
        value=attr_in.value,
    )
    session.add(db_obj)
    session.flush()
    return db_obj


def update_check_attribute(
    *, session: Session, db_attr: RadiusCheckAttribute, attr_update: RadiusAttributeUpdate
) -> RadiusCheckAttribute:
    data = attr_update.model_dump(exclude_unset=True)
    if "attribute" in data and data["attribute"]:
        db_attr.attribute = data["attribute"].strip()
    if "operator" in data and data["operator"]:
        db_attr.operator = data["operator"].strip()
    if "value" in data and data["value"] is not None:
        db_attr.value = data["value"]

    db_attr.updated_at = _utc_now()
    session.add(db_attr)
    session.flush()
    return db_attr


def delete_check_attribute(*, session: Session, db_attr: RadiusCheckAttribute) -> None:
    session.delete(db_attr)
    session.flush()


# -- Reply Attributes --

def get_reply_attribute(*, session: Session, attribute_id: UUID) -> RadiusReplyAttribute | None:
    return session.get(RadiusReplyAttribute, attribute_id)


def get_reply_attributes(
    *, session: Session, user_id: UUID | None = None, group_id: UUID | None = None
) -> list[RadiusReplyAttribute]:
    statement = select(RadiusReplyAttribute)
    if user_id is not None:
        statement = statement.where(RadiusReplyAttribute.user_id == user_id)
    if group_id is not None:
        statement = statement.where(RadiusReplyAttribute.group_id == group_id)
    return list(session.exec(statement).all())


def create_reply_attribute(
    *, session: Session, attr_in: RadiusAttributeCreate
) -> RadiusReplyAttribute:
    db_obj = RadiusReplyAttribute(
        user_id=attr_in.user_id,
        group_id=attr_in.group_id,
        attribute=attr_in.attribute.strip(),
        operator=attr_in.operator.strip(),
        value=attr_in.value,
    )
    session.add(db_obj)
    session.flush()
    return db_obj


def update_reply_attribute(
    *, session: Session, db_attr: RadiusReplyAttribute, attr_update: RadiusAttributeUpdate
) -> RadiusReplyAttribute:
    data = attr_update.model_dump(exclude_unset=True)
    if "attribute" in data and data["attribute"]:
        db_attr.attribute = data["attribute"].strip()
    if "operator" in data and data["operator"]:
        db_attr.operator = data["operator"].strip()
    if "value" in data and data["value"] is not None:
        db_attr.value = data["value"]

    db_attr.updated_at = _utc_now()
    session.add(db_attr)
    session.flush()
    return db_attr


def delete_reply_attribute(*, session: Session, db_attr: RadiusReplyAttribute) -> None:
    session.delete(db_attr)
    session.flush()


def check_to_public(db_attr: RadiusCheckAttribute) -> RadiusAttributePublic:
    return RadiusAttributePublic(
        id=db_attr.id,
        user_id=db_attr.user_id,
        group_id=db_attr.group_id,
        attribute=db_attr.attribute,
        operator=db_attr.operator,
        value=db_attr.value,
        created_at=db_attr.created_at,
        updated_at=db_attr.updated_at,
    )


def reply_to_public(db_attr: RadiusReplyAttribute) -> RadiusAttributePublic:
    return RadiusAttributePublic(
        id=db_attr.id,
        user_id=db_attr.user_id,
        group_id=db_attr.group_id,
        attribute=db_attr.attribute,
        operator=db_attr.operator,
        value=db_attr.value,
        created_at=db_attr.created_at,
        updated_at=db_attr.updated_at,
    )
