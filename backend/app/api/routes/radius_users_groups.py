import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field as PydanticField
from sqlalchemy.exc import IntegrityError
from sqlmodel import select

from app.api.deps import SessionDep, SuperUser, require_primary_node
from app.core.security import encrypt_secret
from app.crud import config_sync
from app.models import RadiusUser, RadiusGroup, RadiusUserGroup


router = APIRouter(prefix="/radius", tags=["radius-users-groups"])


# ---------- Request and response schemas ----------

class RadiusUserCreateRequest(BaseModel):
    username: str = PydanticField(min_length=1, max_length=255)
    password: str = PydanticField(min_length=1, max_length=255)
    description: str | None = None
    enabled: bool = True


class RadiusUserUpdateRequest(BaseModel):
    username: str | None = PydanticField(default=None, min_length=1, max_length=255)
    password: str | None = PydanticField(default=None, min_length=1, max_length=255)
    description: str | None = None
    enabled: bool | None = None


class RadiusUserPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    username: str
    description: str | None
    enabled: bool
    created_at: object
    updated_at: object
    password_is_set: bool = True


class RadiusUsersPublic(BaseModel):
    data: list[RadiusUserPublic]
    count: int


class RadiusGroupCreateRequest(BaseModel):
    name: str = PydanticField(min_length=1, max_length=255)
    description: str | None = None
    enabled: bool = True


class RadiusGroupUpdateRequest(BaseModel):
    name: str | None = PydanticField(default=None, min_length=1, max_length=255)
    description: str | None = None
    enabled: bool | None = None


class RadiusGroupPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    description: str | None
    enabled: bool
    created_at: object
    updated_at: object


class RadiusGroupsPublic(BaseModel):
    data: list[RadiusGroupPublic]
    count: int


class RadiusMembershipCreateRequest(BaseModel):
    user_id: uuid.UUID
    group_id: uuid.UUID


class RadiusMembershipPublic(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    group_id: uuid.UUID


def _user_public(user: RadiusUser) -> RadiusUserPublic:
    return RadiusUserPublic(
        id=user.id,
        username=user.username,
        description=user.description,
        enabled=user.enabled,
        created_at=user.created_at,
        updated_at=user.updated_at,
        password_is_set=bool(user.encrypted_password),
    )


def _group_public(group: RadiusGroup) -> RadiusGroupPublic:
    return RadiusGroupPublic.model_validate(group)


# ---------- Users ----------

@router.get("/users/", response_model=RadiusUsersPublic)
def read_radius_users(
    session: SessionDep,
    current_user: SuperUser,
    skip: int = 0,
    limit: int = 100,
    search: str | None = None,
):
    limit = min(max(limit, 1), 500)
    skip = max(skip, 0)

    statement = select(RadiusUser)
    if search:
        statement = statement.where(RadiusUser.username.contains(search))

    users = session.exec(
        statement.order_by(RadiusUser.username).offset(skip).limit(limit)
    ).all()

    count_statement = select(RadiusUser)
    if search:
        count_statement = count_statement.where(
            RadiusUser.username.contains(search)
        )
    count = len(session.exec(count_statement).all())

    return RadiusUsersPublic(
        data=[_user_public(user) for user in users],
        count=count,
    )


@router.post(
    "/users/",
    response_model=RadiusUserPublic,
    status_code=201,
    dependencies=[Depends(require_primary_node)],
)
def create_radius_user(
    payload: RadiusUserCreateRequest,
    session: SessionDep,
    current_user: SuperUser,
    auto_sync: bool = True,
):
    existing = session.exec(
        select(RadiusUser).where(RadiusUser.username == payload.username)
    ).first()
    if existing:
        raise HTTPException(status_code=409, detail="RADIUS username already exists")

    user = RadiusUser(
        username=payload.username,
        encrypted_password=encrypt_secret(payload.password),
        description=payload.description,
        enabled=payload.enabled,
    )
    session.add(user)

    try:
        session.commit()
        session.refresh(user)
    except IntegrityError:
        session.rollback()
        raise HTTPException(status_code=409, detail="RADIUS username already exists")

    if auto_sync:
        config_sync.ensure_sync_or_raise(
            config_sync.sync_radius_config(session=session, trigger="radius_user:create")
        )
    return _user_public(user)


@router.get("/users/{user_id}", response_model=RadiusUserPublic)
def read_radius_user(
    user_id: uuid.UUID,
    session: SessionDep,
    current_user: SuperUser,
):
    user = session.get(RadiusUser, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="RADIUS user not found")
    return _user_public(user)


@router.put(
    "/users/{user_id}",
    response_model=RadiusUserPublic,
    dependencies=[Depends(require_primary_node)],
)
def update_radius_user(
    user_id: uuid.UUID,
    payload: RadiusUserUpdateRequest,
    session: SessionDep,
    current_user: SuperUser,
    auto_sync: bool = True,
):
    user = session.get(RadiusUser, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="RADIUS user not found")

    changes = payload.model_dump(exclude_unset=True)

    if "username" in changes and changes["username"] != user.username:
        duplicate = session.exec(
            select(RadiusUser).where(RadiusUser.username == changes["username"])
        ).first()
        if duplicate:
            raise HTTPException(status_code=409, detail="RADIUS username already exists")
        user.username = changes["username"]

    if changes.get("password"):
        user.encrypted_password = encrypt_secret(changes["password"])

    if "description" in changes:
        user.description = changes["description"]

    if "enabled" in changes and changes["enabled"] is not None:
        user.enabled = changes["enabled"]

    session.add(user)
    session.commit()
    session.refresh(user)
    if auto_sync:
        config_sync.ensure_sync_or_raise(
            config_sync.sync_radius_config(session=session, trigger="radius_user:update")
        )
    return _user_public(user)


@router.delete(
    "/users/{user_id}",
    status_code=204,
    dependencies=[Depends(require_primary_node)],
)
def delete_radius_user(
    user_id: uuid.UUID,
    session: SessionDep,
    current_user: SuperUser,
    auto_sync: bool = True,
):
    user = session.get(RadiusUser, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="RADIUS user not found")

    session.delete(user)
    session.commit()
    if auto_sync:
        config_sync.ensure_sync_or_raise(
            config_sync.sync_radius_config(session=session, trigger="radius_user:delete")
        )


# ---------- Groups ----------

@router.get("/groups/", response_model=RadiusGroupsPublic)
def read_radius_groups(
    session: SessionDep,
    current_user: SuperUser,
    skip: int = 0,
    limit: int = 100,
    search: str | None = None,
):
    limit = min(max(limit, 1), 500)
    skip = max(skip, 0)

    statement = select(RadiusGroup)
    if search:
        statement = statement.where(RadiusGroup.name.contains(search))

    groups = session.exec(
        statement.order_by(RadiusGroup.name).offset(skip).limit(limit)
    ).all()

    count_statement = select(RadiusGroup)
    if search:
        count_statement = count_statement.where(
            RadiusGroup.name.contains(search)
        )
    count = len(session.exec(count_statement).all())

    return RadiusGroupsPublic(
        data=[_group_public(group) for group in groups],
        count=count,
    )


@router.post(
    "/groups/",
    response_model=RadiusGroupPublic,
    status_code=201,
    dependencies=[Depends(require_primary_node)],
)
def create_radius_group(
    payload: RadiusGroupCreateRequest,
    session: SessionDep,
    current_user: SuperUser,
    auto_sync: bool = True,
):
    existing = session.exec(
        select(RadiusGroup).where(RadiusGroup.name == payload.name)
    ).first()
    if existing:
        raise HTTPException(status_code=409, detail="RADIUS group already exists")

    group = RadiusGroup(
        name=payload.name,
        description=payload.description,
        enabled=payload.enabled,
    )
    session.add(group)

    try:
        session.commit()
        session.refresh(group)
    except IntegrityError:
        session.rollback()
        raise HTTPException(status_code=409, detail="RADIUS group already exists")

    if auto_sync:
        config_sync.ensure_sync_or_raise(
            config_sync.sync_radius_config(session=session, trigger="radius_group:create")
        )
    return _group_public(group)


@router.get("/groups/{group_id}", response_model=RadiusGroupPublic)
def read_radius_group(
    group_id: uuid.UUID,
    session: SessionDep,
    current_user: SuperUser,
):
    group = session.get(RadiusGroup, group_id)
    if not group:
        raise HTTPException(status_code=404, detail="RADIUS group not found")
    return _group_public(group)


@router.put(
    "/groups/{group_id}",
    response_model=RadiusGroupPublic,
    dependencies=[Depends(require_primary_node)],
)
def update_radius_group(
    group_id: uuid.UUID,
    payload: RadiusGroupUpdateRequest,
    session: SessionDep,
    current_user: SuperUser,
    auto_sync: bool = True,
):
    group = session.get(RadiusGroup, group_id)
    if not group:
        raise HTTPException(status_code=404, detail="RADIUS group not found")

    changes = payload.model_dump(exclude_unset=True)

    if "name" in changes and changes["name"] != group.name:
        duplicate = session.exec(
            select(RadiusGroup).where(RadiusGroup.name == changes["name"])
        ).first()
        if duplicate:
            raise HTTPException(status_code=409, detail="RADIUS group already exists")
        group.name = changes["name"]

    if "description" in changes:
        group.description = changes["description"]

    if "enabled" in changes and changes["enabled"] is not None:
        group.enabled = changes["enabled"]

    session.add(group)
    session.commit()
    session.refresh(group)
    if auto_sync:
        config_sync.ensure_sync_or_raise(
            config_sync.sync_radius_config(session=session, trigger="radius_group:update")
        )
    return _group_public(group)


@router.delete(
    "/groups/{group_id}",
    status_code=204,
    dependencies=[Depends(require_primary_node)],
)
def delete_radius_group(
    group_id: uuid.UUID,
    session: SessionDep,
    current_user: SuperUser,
    auto_sync: bool = True,
):
    group = session.get(RadiusGroup, group_id)
    if not group:
        raise HTTPException(status_code=404, detail="RADIUS group not found")

    session.delete(group)
    session.commit()
    if auto_sync:
        config_sync.ensure_sync_or_raise(
            config_sync.sync_radius_config(session=session, trigger="radius_group:delete")
        )


# ---------- User/group memberships ----------

@router.get("/memberships/")
def read_radius_memberships(
    session: SessionDep,
    current_user: SuperUser,
    user_id: uuid.UUID | None = None,
    group_id: uuid.UUID | None = None,
):
    statement = select(RadiusUserGroup)
    if user_id:
        statement = statement.where(RadiusUserGroup.user_id == user_id)
    if group_id:
        statement = statement.where(RadiusUserGroup.group_id == group_id)

    memberships = session.exec(statement).all()
    return [
        {
            "id": membership.id,
            "user_id": membership.user_id,
            "group_id": membership.group_id,
        }
        for membership in memberships
    ]


@router.post(
    "/memberships/",
    status_code=201,
    dependencies=[Depends(require_primary_node)],
)
def create_radius_membership(
    payload: RadiusMembershipCreateRequest,
    session: SessionDep,
    current_user: SuperUser,
    auto_sync: bool = True,
):
    user = session.get(RadiusUser, payload.user_id)
    group = session.get(RadiusGroup, payload.group_id)

    if not user:
        raise HTTPException(status_code=404, detail="RADIUS user not found")
    if not group:
        raise HTTPException(status_code=404, detail="RADIUS group not found")

    existing = session.exec(
        select(RadiusUserGroup).where(
            RadiusUserGroup.user_id == payload.user_id,
            RadiusUserGroup.group_id == payload.group_id,
        )
    ).first()
    if existing:
        raise HTTPException(status_code=409, detail="Membership already exists")

    membership = RadiusUserGroup(
        user_id=payload.user_id,
        group_id=payload.group_id,
    )
    session.add(membership)

    try:
        session.commit()
        session.refresh(membership)
    except IntegrityError:
        session.rollback()
        raise HTTPException(status_code=409, detail="Membership already exists")

    if auto_sync:
        config_sync.ensure_sync_or_raise(
            config_sync.sync_radius_config(session=session, trigger="radius_membership:create")
        )
    return {
        "id": membership.id,
        "user_id": membership.user_id,
        "group_id": membership.group_id,
    }


@router.delete(
    "/memberships/{membership_id}",
    status_code=204,
    dependencies=[Depends(require_primary_node)],
)
def delete_radius_membership(
    membership_id: uuid.UUID,
    session: SessionDep,
    current_user: SuperUser,
    auto_sync: bool = True,
):
    membership = session.get(RadiusUserGroup, membership_id)
    if not membership:
        raise HTTPException(status_code=404, detail="Membership not found")

    session.delete(membership)
    session.commit()
    if auto_sync:
        config_sync.ensure_sync_or_raise(
            config_sync.sync_radius_config(session=session, trigger="radius_membership:delete")
        )

# ---------- Check and reply attributes ----------

from app.models import RadiusCheckAttribute, RadiusReplyAttribute


class RadiusAttributeCreateRequest(BaseModel):
    user_id: uuid.UUID | None = None
    group_id: uuid.UUID | None = None
    attribute: str = PydanticField(min_length=1, max_length=255)
    operator: str = PydanticField(min_length=1, max_length=2)
    value: str = PydanticField(min_length=1, max_length=1024)


class RadiusAttributeUpdateRequest(BaseModel):
    attribute: str | None = PydanticField(default=None, min_length=1, max_length=255)
    operator: str | None = PydanticField(default=None, min_length=1, max_length=2)
    value: str | None = PydanticField(default=None, min_length=1, max_length=1024)


def _validate_attribute_owner(user_id, group_id):
    if (user_id is None) == (group_id is None):
        raise HTTPException(
            status_code=422,
            detail="Exactly one of user_id or group_id is required",
        )


def _attribute_public(item):
    return {
        "id": item.id,
        "user_id": item.user_id,
        "group_id": item.group_id,
        "attribute": item.attribute,
        "operator": item.operator,
        "value": item.value,
    }


@router.get("/check-attributes/")
def read_check_attributes(
    session: SessionDep,
    current_user: SuperUser,
    user_id: uuid.UUID | None = None,
    group_id: uuid.UUID | None = None,
):
    statement = select(RadiusCheckAttribute)
    if user_id is not None:
        statement = statement.where(RadiusCheckAttribute.user_id == user_id)
    if group_id is not None:
        statement = statement.where(RadiusCheckAttribute.group_id == group_id)

    return [_attribute_public(item) for item in session.exec(statement).all()]


@router.post(
    "/check-attributes/",
    status_code=201,
    dependencies=[Depends(require_primary_node)],
)
def create_check_attribute(
    payload: RadiusAttributeCreateRequest,
    session: SessionDep,
    current_user: SuperUser,
    auto_sync: bool = True,
):
    _validate_attribute_owner(payload.user_id, payload.group_id)

    if payload.user_id and not session.get(RadiusUser, payload.user_id):
        raise HTTPException(status_code=404, detail="RADIUS user not found")
    if payload.group_id and not session.get(RadiusGroup, payload.group_id):
        raise HTTPException(status_code=404, detail="RADIUS group not found")

    item = RadiusCheckAttribute(**payload.model_dump())
    session.add(item)
    session.commit()
    session.refresh(item)
    if auto_sync:
        config_sync.ensure_sync_or_raise(
            config_sync.sync_radius_config(session=session, trigger="radius_check_attr:create")
        )
    return _attribute_public(item)


@router.put(
    "/check-attributes/{attribute_id}",
    dependencies=[Depends(require_primary_node)],
)
def update_check_attribute(
    attribute_id: uuid.UUID,
    payload: RadiusAttributeUpdateRequest,
    session: SessionDep,
    current_user: SuperUser,
    auto_sync: bool = True,
):
    item = session.get(RadiusCheckAttribute, attribute_id)
    if not item:
        raise HTTPException(status_code=404, detail="Check attribute not found")

    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(item, key, value)

    session.add(item)
    session.commit()
    session.refresh(item)
    if auto_sync:
        config_sync.ensure_sync_or_raise(
            config_sync.sync_radius_config(session=session, trigger="radius_check_attr:update")
        )
    return _attribute_public(item)


@router.delete(
    "/check-attributes/{attribute_id}",
    status_code=204,
    dependencies=[Depends(require_primary_node)],
)
def delete_check_attribute(
    attribute_id: uuid.UUID,
    session: SessionDep,
    current_user: SuperUser,
    auto_sync: bool = True,
):
    item = session.get(RadiusCheckAttribute, attribute_id)
    if not item:
        raise HTTPException(status_code=404, detail="Check attribute not found")
    session.delete(item)
    session.commit()
    if auto_sync:
        config_sync.ensure_sync_or_raise(
            config_sync.sync_radius_config(session=session, trigger="radius_check_attr:delete")
        )


@router.get("/reply-attributes/")
def read_reply_attributes(
    session: SessionDep,
    current_user: SuperUser,
    user_id: uuid.UUID | None = None,
    group_id: uuid.UUID | None = None,
):
    statement = select(RadiusReplyAttribute)
    if user_id is not None:
        statement = statement.where(RadiusReplyAttribute.user_id == user_id)
    if group_id is not None:
        statement = statement.where(RadiusReplyAttribute.group_id == group_id)

    return [_attribute_public(item) for item in session.exec(statement).all()]


@router.post(
    "/reply-attributes/",
    status_code=201,
    dependencies=[Depends(require_primary_node)],
)
def create_reply_attribute(
    payload: RadiusAttributeCreateRequest,
    session: SessionDep,
    current_user: SuperUser,
    auto_sync: bool = True,
):
    _validate_attribute_owner(payload.user_id, payload.group_id)

    if payload.user_id and not session.get(RadiusUser, payload.user_id):
        raise HTTPException(status_code=404, detail="RADIUS user not found")
    if payload.group_id and not session.get(RadiusGroup, payload.group_id):
        raise HTTPException(status_code=404, detail="RADIUS group not found")

    item = RadiusReplyAttribute(**payload.model_dump())
    session.add(item)
    session.commit()
    session.refresh(item)
    if auto_sync:
        config_sync.ensure_sync_or_raise(
            config_sync.sync_radius_config(session=session, trigger="radius_reply_attr:create")
        )
    return _attribute_public(item)


@router.put(
    "/reply-attributes/{attribute_id}",
    dependencies=[Depends(require_primary_node)],
)
def update_reply_attribute(
    attribute_id: uuid.UUID,
    payload: RadiusAttributeUpdateRequest,
    session: SessionDep,
    current_user: SuperUser,
    auto_sync: bool = True,
):
    item = session.get(RadiusReplyAttribute, attribute_id)
    if not item:
        raise HTTPException(status_code=404, detail="Reply attribute not found")

    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(item, key, value)

    session.add(item)
    session.commit()
    session.refresh(item)
    if auto_sync:
        config_sync.ensure_sync_or_raise(
            config_sync.sync_radius_config(session=session, trigger="radius_reply_attr:update")
        )
    return _attribute_public(item)


@router.delete(
    "/reply-attributes/{attribute_id}",
    status_code=204,
    dependencies=[Depends(require_primary_node)],
)
def delete_reply_attribute(
    attribute_id: uuid.UUID,
    session: SessionDep,
    current_user: SuperUser,
    auto_sync: bool = True,
):
    item = session.get(RadiusReplyAttribute, attribute_id)
    if not item:
        raise HTTPException(status_code=404, detail="Reply attribute not found")
    session.delete(item)
    session.commit()
    if auto_sync:
        config_sync.ensure_sync_or_raise(
            config_sync.sync_radius_config(session=session, trigger="radius_reply_attr:delete")
        )
