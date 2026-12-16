import json
import logging
import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.exc import IntegrityError

from app.api.deps import (
    SessionDep,
    SuperUser,
    get_client_ip,
    get_current_active_superuser,
    require_primary_node,
)
from app.crud import audit_logs as audit_logs_crud
from app.crud import config_sync
from app.crud import radius_nas_clients as nas_crud
from app.models import (
    Message,
    RadiusNasClientPublic,
    RadiusNasClientsPublic,
    RadiusNasClientCreate,
    RadiusNasClientUpdate,
    AuditLog,
)

router = APIRouter(prefix="/radius/nas-clients", tags=["radius"])
logger = logging.getLogger(__name__)


def _audit(
    *,
    session: SessionDep,
    action: str,
    client_id: uuid.UUID,
    current_user: SuperUser,
    request: Request,
    old_values: dict[str, Any] | None = None,
    new_values: dict[str, Any] | None = None,
) -> AuditLog:
    audit_entry = AuditLog(
            action=action,
            entity_type="RadiusNasClient",
            entity_id=str(client_id),
            user_id=current_user.id,
            user_email=current_user.email,
            ip_address=get_client_ip(request),
            user_agent=request.headers.get("user-agent"),
            old_values=json.dumps(old_values, default=str) if old_values else None,
            new_values=json.dumps(new_values, default=str) if new_values else None,
        )
    session.add(audit_entry)
    return audit_entry


def _commit_audit(session: SessionDep, audit_entry: AuditLog) -> None:
    session.commit()
    session.refresh(audit_entry)

    try:
        audit_logs_crud._forward_to_siem(audit_entry)
    except Exception:
        logger.warning(
            "Failed to queue RADIUS NAS audit event for SIEM",
            exc_info=True,
        )


def _activate_radius_config(session: SessionDep, *, trigger: str) -> None:
    res = config_sync.sync_radius_config(session=session, trigger=trigger)
    config_sync.ensure_sync_or_raise(res)


@router.get(
    "/",
    response_model=RadiusNasClientsPublic,
    dependencies=[Depends(get_current_active_superuser)],
)
def read_nas_clients(
    session: SessionDep,
    skip: int = 0,
    limit: int = 100,
    search: str | None = None,
) -> Any:
    if skip < 0 or limit < 1 or limit > 500:
        raise HTTPException(status_code=422, detail="Invalid pagination values")

    rows, count = nas_crud.get_nas_clients(
        session=session,
        skip=skip,
        limit=limit,
        search=search,
    )
    return RadiusNasClientsPublic(
        data=[nas_crud.to_public(row) for row in rows],
        count=count,
    )


@router.post(
    "/",
    response_model=RadiusNasClientPublic,
    status_code=201,
    dependencies=[Depends(require_primary_node)],
)
def create_nas_client(
    *,
    session: SessionDep,
    current_user: SuperUser,
    request: Request,
    client_in: RadiusNasClientCreate,
) -> Any:
    try:
        normalized_ip = nas_crud._normalize_ip(client_in.ip_address)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    existing = nas_crud.get_nas_client_by_ip(
        session=session,
        ip_address=normalized_ip,
    )
    if existing:
        raise HTTPException(
            status_code=409,
            detail="A NAS client with this IP address already exists.",
        )

    try:
        client = nas_crud.create_nas_client(
            session=session,
            client_in=client_in,
        )
        audit_entry = _audit(
            session=session,
            action="CREATE",
            client_id=client.id,
            current_user=current_user,
            request=request,
            new_values=nas_crud.to_public(client),
        )
        _commit_audit(session, audit_entry)
        _activate_radius_config(session, trigger="radius_nas:create")

    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(
            status_code=409,
            detail="A NAS client with this IP address already exists.",
        ) from exc
    except Exception:
        session.rollback()
        raise

    session.refresh(client)
    return nas_crud.to_public(client)


@router.get(
    "/{client_id}",
    response_model=RadiusNasClientPublic,
    dependencies=[Depends(get_current_active_superuser)],
)
def read_nas_client(
    client_id: uuid.UUID,
    session: SessionDep,
) -> Any:
    client = nas_crud.get_nas_client(
        session=session,
        client_id=client_id,
    )
    if not client:
        raise HTTPException(status_code=404, detail="NAS client not found")
    return nas_crud.to_public(client)


@router.put(
    "/{client_id}",
    response_model=RadiusNasClientPublic,
    dependencies=[Depends(require_primary_node)],
)
def update_nas_client(
    *,
    session: SessionDep,
    current_user: SuperUser,
    request: Request,
    client_id: uuid.UUID,
    client_in: RadiusNasClientUpdate,
) -> Any:
    client = nas_crud.get_nas_client(
        session=session,
        client_id=client_id,
    )
    if not client:
        raise HTTPException(status_code=404, detail="NAS client not found")

    old_values = nas_crud.to_public(client)

    if client_in.ip_address is not None:
        try:
            normalized_ip = nas_crud._normalize_ip(client_in.ip_address)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        duplicate = nas_crud.get_nas_client_by_ip(
            session=session,
            ip_address=normalized_ip,
        )
        if duplicate and duplicate.id != client.id:
            raise HTTPException(
                status_code=409,
                detail="A NAS client with this IP address already exists.",
            )

    try:
        client = nas_crud.update_nas_client(
            session=session,
            db_client=client,
            client_in=client_in,
        )
        audit_entry = _audit(
            session=session,
            action="UPDATE",
            client_id=client.id,
            current_user=current_user,
            request=request,
            old_values=old_values,
            new_values=nas_crud.to_public(client),
        )
        _commit_audit(session, audit_entry)
        _activate_radius_config(session, trigger="radius_nas:update")

    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(
            status_code=409,
            detail="A NAS client with this IP address already exists.",
        ) from exc
    except Exception:
        session.rollback()
        raise

    session.refresh(client)
    return nas_crud.to_public(client)


@router.delete(
    "/{client_id}",
    dependencies=[Depends(require_primary_node)],
)
def delete_nas_client(
    *,
    session: SessionDep,
    current_user: SuperUser,
    request: Request,
    client_id: uuid.UUID,
) -> Message:
    client = nas_crud.get_nas_client(
        session=session,
        client_id=client_id,
    )
    if not client:
        raise HTTPException(status_code=404, detail="NAS client not found")

    old_values = nas_crud.to_public(client)

    try:
        nas_crud.delete_nas_client(session=session, db_client=client)
        audit_entry = _audit(
            session=session,
            action="DELETE",
            client_id=client_id,
            current_user=current_user,
            request=request,
            old_values=old_values,
        )
        _commit_audit(session, audit_entry)
        _activate_radius_config(session, trigger="radius_nas:delete")
    except Exception:
        session.rollback()
        raise

    return Message(message="NAS client deleted successfully")
