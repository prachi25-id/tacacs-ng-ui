import json
import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field as PydanticField
from sqlmodel import func, select

from app.api.deps import (
    SessionDep,
    SuperUser,
    get_client_ip,
    get_current_user,
    require_primary_node,
)
from app.crud import audit_logs as audit_logs_crud
from app.crud import config_sync, mavises, tacacs_ldap_sync
from app.models import (
    Mavis,
    MavisCreate,
    MavisesPublic,
    MavisPreviewPublic,
    MavisPublic,
    MavisUpdate,
    Message,
)

router = APIRouter(prefix="/mavises", tags=["mavises"])

_SENSITIVE = audit_logs_crud._SENSITIVE


class TacacsLDAPConfigRequest(BaseModel):
    ldap_url: str = PydanticField(min_length=1, max_length=512)
    bind_dn: str = PydanticField(min_length=1, max_length=512)
    bind_password: str | None = PydanticField(default=None, max_length=2048)
    base_dn: str = PydanticField(min_length=1, max_length=512)
    user_search_base: str = PydanticField(min_length=1, max_length=512)
    user_filter: str = PydanticField(default="(uid={username})", max_length=1024)
    username_attribute: str = PydanticField(default="uid", max_length=255)
    group_search_base: str = PydanticField(min_length=1, max_length=512)
    group_filter: str = PydanticField(
        default="(objectClass=groupOfNames)", max_length=1024
    )
    group_member_attribute: str = PydanticField(default="member", max_length=255)
    group_name_attribute: str = PydanticField(default="cn", max_length=255)
    use_ssl: bool = False
    start_tls: bool = False
    enabled: bool = False


class TacacsLDAPConfigPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    configured: bool
    ldap_url: str | None = None
    bind_dn: str | None = None
    base_dn: str | None = None
    user_search_base: str | None = None
    user_filter: str | None = None
    username_attribute: str | None = None
    group_search_base: str | None = None
    group_filter: str | None = None
    group_member_attribute: str | None = None
    group_name_attribute: str | None = None
    use_ssl: bool = False
    start_tls: bool = False
    enabled: bool = False
    password_is_set: bool = False


@router.get(
    "/",
    dependencies=[Depends(get_current_user)],
    response_model=MavisesPublic,
)
def read_mavises(
    session: SessionDep, skip: int = 0, limit: int = 100, search: str | None = None
) -> Any:
    """
    Retrieve mavises.
    """

    count_statement = select(func.count()).select_from(Mavis)
    statement = select(Mavis)
    if search:
        f = Mavis.mavis_key.ilike(f"%{search}%") | Mavis.mavis_value.ilike(
            f"%{search}%"
        )
        count_statement = count_statement.where(f)
        statement = statement.where(f)
    count = session.exec(count_statement).one()
    mavises = session.exec(statement.offset(skip).limit(limit)).all()

    return MavisesPublic(data=mavises, count=count)


@router.post(
    "/",
    dependencies=[Depends(require_primary_node)],
    response_model=MavisPublic,
)
def create_mavis(
    *,
    session: SessionDep,
    current_user: SuperUser,
    request: Request,
    mavis_in: MavisCreate,
) -> Any:
    """
    Create new mavis.
    """
    mavis = mavises.get_mavis_by_key(session=session, mavis_key=mavis_in.mavis_key)
    if mavis:
        raise HTTPException(
            status_code=400,
            detail=f"The mavis with this mavis key {mavis_in.mavis_key} already exists in the system.",
        )

    mavis = mavises.create_mavis(session=session, mavis_create=mavis_in)
    audit_logs_crud.log_entity_action(
        session=session,
        action="CREATE",
        entity_type="Mavis",
        entity_id=str(mavis.id),
        user_id=current_user.id,
        user_email=current_user.email,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
        new_values=mavis.model_dump_json(exclude=_SENSITIVE),
    )
    config_sync.ensure_sync_or_raise(
        config_sync.sync_tacacs_config(session=session, trigger="mavis:create")
    )
    return mavis


@router.get(
    "/preview",
    dependencies=[Depends(get_current_user)],
    response_model=MavisPreviewPublic,
)
def preview_mavis(session: SessionDep) -> Any:
    """
    Preview mavis configuration.
    """
    statement = select(Mavis)
    mavises = session.exec(statement).all()

    if not mavises:
        return MavisPreviewPublic(data=None, created_at=None, updated_at=None)

    data = "\n".join([f'setenv {m.mavis_key}="{m.mavis_value}"' for m in mavises])

    created_at = min(m.created_at for m in mavises)
    updated_at = max(m.updated_at for m in mavises)

    return MavisPreviewPublic(
        data=data,
        created_at=created_at,
        updated_at=updated_at,
    )


@router.get("/ldap/config", response_model=TacacsLDAPConfigPublic)
def read_tacacs_ldap_config(
    session: SessionDep,
    current_user: SuperUser,
) -> Any:
    """Return structured TACACS LDAP configuration mapped from MAVIS settings."""
    _ = current_user
    return tacacs_ldap_sync.get_tacacs_ldap_config(session=session)


@router.put(
    "/ldap/config",
    response_model=TacacsLDAPConfigPublic,
    dependencies=[Depends(require_primary_node)],
)
def save_tacacs_ldap_config(
    *,
    payload: TacacsLDAPConfigRequest,
    session: SessionDep,
    current_user: SuperUser,
    request: Request,
) -> Any:
    """Validate, persist, audit, and apply TACACS LDAP settings to MAVIS & tac_plus-ng."""
    old_config = tacacs_ldap_sync.get_tacacs_ldap_config(session=session)
    try:
        saved = tacacs_ldap_sync.save_tacacs_ldap_config(
            session=session,
            payload=payload.model_dump(),
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    audit_logs_crud.log_entity_action(
        session=session,
        action="UPDATE",
        entity_type="Mavis",
        entity_id="tacacs-ldap-config",
        user_id=current_user.id,
        user_email=current_user.email,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
        old_values=json.dumps(old_config),
        new_values=json.dumps(saved),
    )
    config_sync.ensure_sync_or_raise(
        config_sync.sync_tacacs_config(session=session, trigger="tacacs_ldap:config")
    )
    return saved


@router.post("/ldap/test")
def test_tacacs_ldap_connection(
    session: SessionDep,
    current_user: SuperUser,
) -> dict[str, str]:
    """Test connectivity, bind, and group base verification for TACACS LDAP."""
    _ = current_user
    config = tacacs_ldap_sync.get_tacacs_ldap_config(session=session)
    if not config.get("configured"):
        raise HTTPException(status_code=404, detail="TACACS LDAP has not been configured")
    try:
        return tacacs_ldap_sync.test_tacacs_ldap_connection(session=session)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except tacacs_ldap_sync.TacacsLdapDiscoveryError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.get("/ldap/users")
def read_tacacs_ldap_users(
    session: SessionDep,
    current_user: SuperUser,
    skip: int = 0,
    limit: int = 100,
    search: str | None = None,
) -> dict[str, Any]:
    """Browse directory users configured under TACACS LDAP."""
    _ = current_user
    if skip < 0 or limit < 1 or limit > 500:
        raise HTTPException(status_code=422, detail="Invalid pagination values")
    config = tacacs_ldap_sync.get_tacacs_ldap_config(session=session)
    if not config.get("configured") or not config.get("enabled"):
        raise HTTPException(
            status_code=409,
            detail="Configure and enable TACACS LDAP first",
        )
    try:
        data, count = tacacs_ldap_sync.search_tacacs_ldap_users(
            session=session, skip=skip, limit=limit, search=search
        )
        return {"data": data, "count": count}
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except tacacs_ldap_sync.TacacsLdapDiscoveryError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.get("/ldap/groups")
def read_tacacs_ldap_groups(
    session: SessionDep,
    current_user: SuperUser,
    skip: int = 0,
    limit: int = 100,
) -> dict[str, Any]:
    """Browse directory groups configured under TACACS LDAP."""
    _ = current_user
    if skip < 0 or limit < 1 or limit > 500:
        raise HTTPException(status_code=422, detail="Invalid pagination values")
    config = tacacs_ldap_sync.get_tacacs_ldap_config(session=session)
    if not config.get("configured") or not config.get("enabled"):
        raise HTTPException(
            status_code=409,
            detail="Configure and enable TACACS LDAP first",
        )
    try:
        data, count = tacacs_ldap_sync.search_tacacs_ldap_groups_directory(
            session=session, skip=skip, limit=limit
        )
        return {"data": data, "count": count}
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except tacacs_ldap_sync.TacacsLdapDiscoveryError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.get(
    "/{id}", dependencies=[Depends(get_current_user)], response_model=MavisPublic
)
def read_mavis_by_id(
    id: uuid.UUID,
    session: SessionDep,
) -> Any:
    """
    Get a specific mavis by id.
    """
    mavis = session.get(Mavis, id)
    if not mavis:
        raise HTTPException(status_code=404, detail="Mavis not found")
    return mavis


@router.put(
    "/{id}",
    dependencies=[Depends(require_primary_node)],
    response_model=MavisPublic,
)
def update_mavis(
    *,
    session: SessionDep,
    current_user: SuperUser,
    request: Request,
    id: uuid.UUID,
    mavis_in: MavisUpdate,
) -> Any:
    """
    Update a mavis.
    """
    db_mavis = session.get(Mavis, id)
    if not db_mavis:
        raise HTTPException(
            status_code=404,
            detail="The mavis with this id does not exist in the system",
        )
    old_values = db_mavis.model_dump_json(exclude=_SENSITIVE)
    db_mavis = mavises.update_mavis(
        session=session, db_mavis=db_mavis, mavis_in=mavis_in
    )
    audit_logs_crud.log_entity_action(
        session=session,
        action="UPDATE",
        entity_type="Mavis",
        entity_id=str(db_mavis.id),
        user_id=current_user.id,
        user_email=current_user.email,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
        old_values=old_values,
        new_values=db_mavis.model_dump_json(exclude=_SENSITIVE),
    )
    config_sync.ensure_sync_or_raise(
        config_sync.sync_tacacs_config(session=session, trigger="mavis:update")
    )
    return db_mavis


@router.delete(
    "/{id}",
    dependencies=[Depends(require_primary_node)],
)
def delete_mavis(
    session: SessionDep, current_user: SuperUser, request: Request, id: uuid.UUID
) -> Message:
    """
    Delete a mavis.
    """
    mavis = session.get(Mavis, id)
    if not mavis:
        raise HTTPException(status_code=404, detail="Mavis not found")

    old_values = mavis.model_dump_json(exclude=_SENSITIVE)
    session.delete(mavis)
    session.commit()
    audit_logs_crud.log_entity_action(
        session=session,
        action="DELETE",
        entity_type="Mavis",
        entity_id=str(id),
        user_id=current_user.id,
        user_email=current_user.email,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
        old_values=old_values,
    )
    config_sync.ensure_sync_or_raise(
        config_sync.sync_tacacs_config(session=session, trigger="mavis:delete")
    )
    return Message(message="Mavis deleted successfully")
