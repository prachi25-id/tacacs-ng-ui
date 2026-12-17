import json
import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlmodel import func, select

from app.api.deps import (
    SessionDep,
    SuperUser,
    get_client_ip,
    get_current_user,
    require_primary_node,
)
from app.crud import audit_logs as audit_logs_crud
from app.crud import config_sync, tacacs_groups
from app.crud import tacacs_configs as tacacs_configs_crud
from app.crud.tacacs_ldap_sync import (
    TacacsLdapConfigValidationError,
    TacacsLdapDiscoveryError,
    delete_group_authorization_rules,
    sync_tacacs_ldap_groups as sync_tacacs_ldap_groups_crud,
)
from app.models import (
    Message,
    RulesetScript,
    TacacsGroup,
    TacacsGroupCreate,
    TacacsGroupPublic,
    TacacsGroupsPublic,
    TacacsGroupUpdate,
)

router = APIRouter(prefix="/tacacs_groups", tags=["tacacs_groups"])

_SENSITIVE = audit_logs_crud._SENSITIVE


@router.get(
    "/",
    dependencies=[Depends(get_current_user)],
    response_model=TacacsGroupsPublic,
)
def read_tacacs_groups(
    session: SessionDep, skip: int = 0, limit: int = 100, search: str | None = None
) -> Any:
    """
    Retrieve groups.
    """

    count_statement = select(func.count()).select_from(TacacsGroup)
    statement = select(TacacsGroup)
    if search:
        f = TacacsGroup.group_name.ilike(f"%{search}%") | TacacsGroup.description.ilike(
            f"%{search}%"
        )
        count_statement = count_statement.where(f)
        statement = statement.where(f)
    count = session.exec(count_statement).one()
    groups = session.exec(statement.offset(skip).limit(limit)).all()

    return TacacsGroupsPublic(data=groups, count=count)


@router.post(
    "/",
    dependencies=[Depends(require_primary_node)],
    response_model=TacacsGroupPublic,
)
def create_tacacs_group(
    *,
    session: SessionDep,
    current_user: SuperUser,
    request: Request,
    group_in: TacacsGroupCreate,
) -> Any:
    """
    Create new group.
    """

    group = tacacs_groups.get_tacacs_group_by_group_name(
        session=session, group_name=group_in.group_name
    )
    if group:
        raise HTTPException(
            status_code=400,
            detail="The group with this group name already exists in the system.",
        )

    group = tacacs_groups.create_tacacs_group(session=session, group_create=group_in)
    audit_logs_crud.log_entity_action(
        session=session,
        action="CREATE",
        entity_type="TacacsGroup",
        entity_id=str(group.id),
        user_id=current_user.id,
        user_email=current_user.email,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
        new_values=group.model_dump_json(exclude=_SENSITIVE),
    )
    config_sync.ensure_sync_or_raise(
        config_sync.sync_tacacs_config(session=session, trigger="tacacs_group:create")
    )
    return group




@router.post(
    "/sync-ldap",
    dependencies=[Depends(require_primary_node)],
)
def sync_tacacs_ldap_groups(
    *,
    session: SessionDep,
    current_user: SuperUser,
    request: Request,
) -> dict[str, Any]:
    """Reconcile TACACS+ groups with LDAP and apply validated configuration."""
    ip_address = get_client_ip(request)
    user_agent = request.headers.get("user-agent")
    try:
        result = sync_tacacs_ldap_groups_crud(
            session=session,
            actor_user_id=current_user.id,
            actor_email=current_user.email,
            actor_ip=ip_address,
            actor_user_agent=user_agent,
        )
    except TacacsLdapDiscoveryError:
        session.rollback()
        raise HTTPException(
            status_code=502,
            detail="LDAP group discovery failed. Check TACACS LDAP/MAVIS settings and backend logs.",
        )
    except TacacsLdapConfigValidationError as exc:
        session.rollback()
        raise HTTPException(
            status_code=422,
            detail={
                "message": "Generated TACACS configuration failed validation. No LDAP group changes were saved.",
                "line": exc.validation.get("line"),
                "validation_message": exc.validation.get("message"),
            },
        )
    except tacacs_configs_crud.ConfigCheckError:
        session.rollback()
        raise HTTPException(
            status_code=500,
            detail="The TACACS configuration validator could not run. No LDAP group changes were saved.",
        )
    except Exception:
        session.rollback()
        raise HTTPException(
            status_code=500,
            detail="LDAP group synchronization failed before database commit.",
        )

    new_names = result["created_groups"]
    deleted_names = result["deleted_groups"]
    if new_names or deleted_names:
        audit_logs_crud.log_entity_action(
            session=session,
            action="SYNC",
            entity_type="TacacsGroup",
            entity_id=None,
            user_id=current_user.id,
            user_email=current_user.email,
            ip_address=ip_address,
            user_agent=user_agent,
            new_values=json.dumps(
                {
                    "source": "LDAP",
                    "created_count": len(new_names),
                    "created_groups": new_names,
                    "retained_count": result["retained_count"],
                    "deleted_count": len(deleted_names),
                    "deleted_groups": deleted_names,
                }
            ),
            description=(
                f"Synchronized TACACS groups from LDAP "
                f"(created={len(new_names)}, deleted={len(deleted_names)})."
            ),
        )

    return result


@router.get(
    "/{id}", dependencies=[Depends(get_current_user)], response_model=TacacsGroupPublic
)
def read_tacacs_group_by_id(
    id: uuid.UUID,
    session: SessionDep,
) -> Any:
    """
    Get a specific group by id.
    """
    group = session.get(TacacsGroup, id)

    if not group:
        raise HTTPException(status_code=404, detail="Group not found")
    return group


@router.put(
    "/{id}",
    dependencies=[Depends(require_primary_node)],
    response_model=TacacsGroupPublic,
)
def update_tacacs_group(
    *,
    session: SessionDep,
    current_user: SuperUser,
    request: Request,
    id: uuid.UUID,
    group_in: TacacsGroupUpdate,
) -> Any:
    """
    Update a group.
    """

    db_tacacs_group = session.get(TacacsGroup, id)
    if not db_tacacs_group:
        raise HTTPException(
            status_code=404,
            detail="The group with this id does not exist in the system",
        )

    old_name = db_tacacs_group.group_name
    old_values = db_tacacs_group.model_dump_json(exclude=_SENSITIVE)
    db_tacacs_group = tacacs_groups.update_tacacs_group(
        session=session, db_tacacs_group=db_tacacs_group, group_in=group_in
    )
    if db_tacacs_group.group_name != old_name:
        for script in session.exec(
            select(RulesetScript).where(
                RulesetScript.key == "group",
                RulesetScript.value == old_name,
            )
        ).all():
            script.value = db_tacacs_group.group_name
            session.add(script)
        session.commit()
    audit_logs_crud.log_entity_action(
        session=session,
        action="UPDATE",
        entity_type="TacacsGroup",
        entity_id=str(db_tacacs_group.id),
        user_id=current_user.id,
        user_email=current_user.email,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
        old_values=old_values,
        new_values=db_tacacs_group.model_dump_json(exclude=_SENSITIVE),
    )
    config_sync.ensure_sync_or_raise(
        config_sync.sync_tacacs_config(session=session, trigger="tacacs_group:update")
    )
    return db_tacacs_group


@router.delete(
    "/{id}",
    dependencies=[Depends(require_primary_node)],
)
def delete_tacacs_group(
    session: SessionDep, current_user: SuperUser, request: Request, id: uuid.UUID
) -> Message:
    """
    Delete a group.
    """

    tacacs_group = session.get(TacacsGroup, id)
    if not tacacs_group:
        raise HTTPException(status_code=404, detail="Group not found")
    old_values = tacacs_group.model_dump_json(exclude=_SENSITIVE)
    delete_group_authorization_rules(session=session, group_name=tacacs_group.group_name)
    session.delete(tacacs_group)
    session.commit()
    audit_logs_crud.log_entity_action(
        session=session,
        action="DELETE",
        entity_type="TacacsGroup",
        entity_id=str(id),
        user_id=current_user.id,
        user_email=current_user.email,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
        old_values=old_values,
    )
    config_sync.ensure_sync_or_raise(
        config_sync.sync_tacacs_config(session=session, trigger="tacacs_group:delete")
    )
    return Message(message="Group deleted successfully")
