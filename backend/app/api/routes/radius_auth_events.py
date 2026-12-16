from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query

from app.crud.radius_event_ingestion import ingest_radius_events
from app.api.deps import (
    SessionDep,
    get_current_active_superuser,
)
from app.crud import radius_auth_events as events_crud
from app.models import RadiusAuthEventsPublic

router = APIRouter(prefix="/radius/auth-events", tags=["radius-auth-events"])


@router.get(
    "/",
    response_model=RadiusAuthEventsPublic,
    dependencies=[Depends(get_current_active_superuser)],
)
def read_auth_events(
    session: SessionDep,
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    username: str | None = None,
    nas_ip: str | None = None,
    result: str | None = None,
    start_time: datetime | None = None,
    end_time: datetime | None = None,
    search: str | None = None,
) -> Any:
    """Retrieve RADIUS authentication events with filtering and search."""
    ingest_radius_events(session)
    events, count = events_crud.get_auth_events(
        session=session,
        skip=skip,
        limit=limit,
        username=username,
        nas_ip=nas_ip,
        result=result,
        start_time=start_time,
        end_time=end_time,
        search=search,
    )
    return RadiusAuthEventsPublic(
        data=[events_crud.to_public(e) for e in events],
        count=count,
    )
