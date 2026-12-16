from datetime import datetime, timezone
from uuid import UUID

from sqlmodel import Session, func, select

from app.models import (
    RadiusAuthEvent,
    RadiusAuthEventCreate,
    RadiusAuthEventPublic,
)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def get_auth_event(*, session: Session, event_id: UUID) -> RadiusAuthEvent | None:
    return session.get(RadiusAuthEvent, event_id)


def get_auth_events(
    *,
    session: Session,
    skip: int = 0,
    limit: int = 100,
    username: str | None = None,
    nas_ip: str | None = None,
    result: str | None = None,
    start_time: datetime | None = None,
    end_time: datetime | None = None,
    search: str | None = None,
) -> tuple[list[RadiusAuthEvent], int]:
    count_statement = select(func.count()).select_from(RadiusAuthEvent)
    statement = select(RadiusAuthEvent)

    conditions = []
    if username:
        conditions.append(RadiusAuthEvent.username == username.strip())
    if nas_ip:
        conditions.append(RadiusAuthEvent.nas_ip == nas_ip.strip())
    if result:
        conditions.append(RadiusAuthEvent.result == result.strip().lower())
    if start_time:
        conditions.append(RadiusAuthEvent.timestamp >= start_time)
    if end_time:
        conditions.append(RadiusAuthEvent.timestamp <= end_time)
    if search:
        pattern = f"%{search.strip()}%"
        conditions.append(
            RadiusAuthEvent.username.ilike(pattern)
            | RadiusAuthEvent.nas_ip.ilike(pattern)
            | RadiusAuthEvent.reason.ilike(pattern)
        )

    for condition in conditions:
        count_statement = count_statement.where(condition)
        statement = statement.where(condition)

    count = session.exec(count_statement).one()
    rows = session.exec(
        statement.order_by(RadiusAuthEvent.timestamp.desc()).offset(skip).limit(limit)
    ).all()
    return list(rows), count


def create_auth_event(
    *, session: Session, event_in: RadiusAuthEventCreate
) -> RadiusAuthEvent:
    db_obj = RadiusAuthEvent(
        timestamp=event_in.timestamp or _utc_now(),
        username=event_in.username.strip(),
        nas_ip=event_in.nas_ip.strip(),
        client_ip=event_in.client_ip.strip() if event_in.client_ip else None,
        result=event_in.result.strip().lower(),
        auth_type=event_in.auth_type,
        reason=event_in.reason,
        reply_message=event_in.reply_message,
    )
    session.add(db_obj)
    session.flush()
    return db_obj


def to_public(event: RadiusAuthEvent) -> RadiusAuthEventPublic:
    return RadiusAuthEventPublic(
        id=event.id,
        timestamp=event.timestamp,
        username=event.username,
        nas_ip=event.nas_ip,
        client_ip=event.client_ip,
        result=event.result,
        auth_type=event.auth_type,
        reason=event.reason,
        reply_message=event.reply_message,
        created_at=event.created_at,
        updated_at=event.updated_at,
    )
