from typing import Any

from fastapi import APIRouter, Depends, Query

from app.crud.radius_event_ingestion import ingest_radius_events
from app.api.deps import (
    SessionDep,
    get_current_active_superuser,
)
from app.crud import radius_accounting as acct_crud
from app.models import RadiusAccountingSessionsPublic

router = APIRouter(prefix="/radius/accounting", tags=["radius-accounting"])


@router.get(
    "/",
    response_model=RadiusAccountingSessionsPublic,
    dependencies=[Depends(get_current_active_superuser)],
)
def read_accounting_sessions(
    session: SessionDep,
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    username: str | None = None,
    nas_ip: str | None = None,
    status: str | None = None,
    is_active: bool | None = None,
    search: str | None = None,
) -> Any:
    """Retrieve RADIUS accounting sessions (active and historic)."""
    ingest_radius_events(session)
    sessions, count = acct_crud.get_accounting_sessions(
        session=session,
        skip=skip,
        limit=limit,
        username=username,
        nas_ip=nas_ip,
        status=status,
        is_active=is_active,
        search=search,
    )
    return RadiusAccountingSessionsPublic(
        data=[acct_crud.to_public(s) for s in sessions],
        count=count,
    )
