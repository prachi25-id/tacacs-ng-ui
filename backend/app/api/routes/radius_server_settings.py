from typing import Any

from fastapi import APIRouter, Depends, Request

from app.api.deps import (
    SessionDep,
    SuperUser,
    get_client_ip,
    get_current_active_superuser,
    require_primary_node,
)
from app.crud import audit_logs as audit_logs_crud
from app.crud import radius_server_settings as settings_crud
from app.models import (
    RadiusServerSettingPublic,
    RadiusServerSettingUpdate,
)

router = APIRouter(prefix="/radius/server-settings", tags=["radius-server-settings"])
_SENSITIVE = audit_logs_crud._SENSITIVE


@router.get(
    "/",
    response_model=RadiusServerSettingPublic,
    dependencies=[Depends(get_current_active_superuser)],
)
def read_server_settings(session: SessionDep) -> Any:
    """Read RADIUS server listener, protocol, and timeout settings."""
    setting = settings_crud.get_server_settings(session=session)
    return settings_crud.to_public(setting)


@router.put(
    "/",
    response_model=RadiusServerSettingPublic,
    dependencies=[Depends(require_primary_node)],
)
def update_server_settings(
    *,
    session: SessionDep,
    current_user: SuperUser,
    request: Request,
    payload: RadiusServerSettingUpdate,
) -> Any:
    """Update RADIUS server settings."""
    setting = settings_crud.get_server_settings(session=session)
    old_values = setting.model_dump_json(exclude=_SENSITIVE)

    setting = settings_crud.update_server_settings(
        session=session, settings_in=payload
    )
    audit_logs_crud.log_entity_action(
        session=session,
        action="UPDATE",
        entity_type="RadiusServerSetting",
        entity_id=str(setting.id),
        user_id=current_user.id,
        user_email=current_user.email,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
        old_values=old_values,
        new_values=setting.model_dump_json(exclude=_SENSITIVE),
    )
    session.commit()
    session.refresh(setting)
    return settings_crud.to_public(setting)
