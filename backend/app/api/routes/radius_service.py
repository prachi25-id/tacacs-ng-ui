from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from app.api.deps import (
    SessionDep,
    SuperUser,
    get_client_ip,
    get_current_active_superuser,
    require_primary_node,
)
from app.crud import audit_logs as audit_logs_crud
from app.crud import config_sync
from app.crud import radius_configs as config_crud
from app.models import (
    Message,
    ProtocolSyncStatusPublic,
    RadiusServiceStatusPublic,
    RadiusServiceValidatePublic,
)

router = APIRouter(prefix="/radius/service", tags=["radius-service"])


@router.get(
    "/status",
    response_model=RadiusServiceStatusPublic,
    dependencies=[Depends(get_current_active_superuser)],
)
def get_service_status(session: SessionDep) -> Any:
    """Get the runtime status of the FreeRADIUS service."""
    return config_crud.get_radius_service_status(session=session)


@router.get(
    "/sync-status",
    response_model=ProtocolSyncStatusPublic,
    dependencies=[Depends(get_current_active_superuser)],
)
def get_sync_status(session: SessionDep) -> Any:
    """Get live FreeRADIUS synchronization status."""
    return config_sync.get_protocol_sync_status(session=session, protocol="radius")


@router.get(
    "/preview",
    dependencies=[Depends(get_current_active_superuser)],
)
def get_config_preview(session: SessionDep) -> dict[str, str]:
    """Generate and preview the compiled FreeRADIUS configuration files."""
    return config_crud.generate_radius_preview(session=session)


@router.post(
    "/validate",
    response_model=RadiusServiceValidatePublic,
    dependencies=[Depends(get_current_active_superuser)],
)
def validate_config(session: SessionDep) -> Any:
    """Validate current FreeRADIUS configuration syntax."""
    preview = config_crud.generate_radius_preview(session=session)
    return config_crud.validate_radius_config(preview)


@router.post(
    "/reload",
    response_model=Message,
    dependencies=[Depends(require_primary_node)],
)
def reload_service(
    session: SessionDep,
    current_user: SuperUser,
    request: Request,
) -> Any:
    """Compile configuration to disk and reload the FreeRADIUS service."""
    result = config_sync.sync_radius_config(
        session=session,
        trigger="manual_reload",
        restart=True,
        force_reload=True,
    )
    config_sync.ensure_sync_or_raise(result)
    msg = result.message

    audit_logs_crud.log_entity_action(
        session=session,
        action="ACTIVATE",
        entity_type="RadiusService",
        entity_id="1",
        user_id=current_user.id,
        user_email=current_user.email,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
        new_values=msg,
    )
    session.commit()
    return Message(message=msg)
