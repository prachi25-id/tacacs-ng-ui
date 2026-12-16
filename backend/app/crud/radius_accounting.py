from datetime import datetime, timezone
from uuid import UUID

from sqlmodel import Session, func, select

from app.models import (
    RadiusAccountingSession,
    RadiusAccountingSessionCreate,
    RadiusAccountingSessionPublic,
    RadiusAccountingSessionUpdate,
)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def get_accounting_session(*, session: Session, session_id: UUID) -> RadiusAccountingSession | None:
    return session.get(RadiusAccountingSession, session_id)


def get_accounting_sessions(
    *,
    session: Session,
    skip: int = 0,
    limit: int = 100,
    username: str | None = None,
    nas_ip: str | None = None,
    status: str | None = None,
    is_active: bool | None = None,
    search: str | None = None,
) -> tuple[list[RadiusAccountingSession], int]:
    count_statement = select(func.count()).select_from(RadiusAccountingSession)
    statement = select(RadiusAccountingSession)

    conditions = []
    if username:
        conditions.append(RadiusAccountingSession.username == username.strip())
    if nas_ip:
        conditions.append(RadiusAccountingSession.nas_ip == nas_ip.strip())
    if status:
        conditions.append(RadiusAccountingSession.status == status.strip().lower())
    if is_active is True:
        conditions.append(RadiusAccountingSession.status.in_(["start", "interim"]))
    elif is_active is False:
        conditions.append(RadiusAccountingSession.status == "stop")
    if search:
        pattern = f"%{search.strip()}%"
        conditions.append(
            RadiusAccountingSession.username.ilike(pattern)
            | RadiusAccountingSession.nas_ip.ilike(pattern)
            | RadiusAccountingSession.session_id.ilike(pattern)
            | RadiusAccountingSession.framed_ip.ilike(pattern)
        )

    for condition in conditions:
        count_statement = count_statement.where(condition)
        statement = statement.where(condition)

    count = session.exec(count_statement).one()
    rows = session.exec(
        statement.order_by(RadiusAccountingSession.last_update.desc()).offset(skip).limit(limit)
    ).all()
    return list(rows), count


def create_or_update_session(
    *, session: Session, session_in: RadiusAccountingSessionCreate
) -> RadiusAccountingSession:
    """Handle RADIUS accounting packet (Start, Interim-Update, Stop)."""
    now = _utc_now()
    existing = session.exec(
        select(RadiusAccountingSession).where(
            RadiusAccountingSession.session_id == session_in.session_id,
            RadiusAccountingSession.nas_ip == session_in.nas_ip,
        )
    ).first()

    if existing:
        existing.status = session_in.status.lower()
        if session_in.session_time:
            existing.session_time = session_in.session_time
        if session_in.input_octets:
            existing.input_octets = session_in.input_octets
        if session_in.output_octets:
            existing.output_octets = session_in.output_octets
        if session_in.terminate_cause:
            existing.terminate_cause = session_in.terminate_cause
        if session_in.framed_ip:
            existing.framed_ip = session_in.framed_ip
        if existing.status == "stop":
            existing.stop_time = session_in.stop_time or now
        existing.last_update = now
        session.add(existing)
        session.flush()
        return existing

    db_obj = RadiusAccountingSession(
        session_id=session_in.session_id,
        unique_id=session_in.unique_id,
        username=session_in.username,
        nas_ip=session_in.nas_ip,
        nas_port=session_in.nas_port,
        framed_ip=session_in.framed_ip,
        calling_station_id=session_in.calling_station_id,
        status=session_in.status.lower(),
        session_time=session_in.session_time,
        input_octets=session_in.input_octets,
        output_octets=session_in.output_octets,
        terminate_cause=session_in.terminate_cause,
        start_time=session_in.start_time or now,
        stop_time=session_in.stop_time if session_in.status.lower() == "stop" else None,
        last_update=now,
    )
    session.add(db_obj)
    session.flush()
    return db_obj


def count_active_sessions(*, session: Session) -> int:
    statement = select(func.count()).select_from(RadiusAccountingSession).where(
        RadiusAccountingSession.status.in_(["start", "interim"])
    )
    return session.exec(statement).one()


def to_public(session_obj: RadiusAccountingSession) -> RadiusAccountingSessionPublic:
    return RadiusAccountingSessionPublic(
        id=session_obj.id,
        session_id=session_obj.session_id,
        unique_id=session_obj.unique_id,
        username=session_obj.username,
        nas_ip=session_obj.nas_ip,
        nas_port=session_obj.nas_port,
        framed_ip=session_obj.framed_ip,
        calling_station_id=session_obj.calling_station_id,
        status=session_obj.status,
        session_time=session_obj.session_time,
        input_octets=session_obj.input_octets,
        output_octets=session_obj.output_octets,
        terminate_cause=session_obj.terminate_cause,
        start_time=session_obj.start_time,
        stop_time=session_obj.stop_time,
        last_update=session_obj.last_update,
        created_at=session_obj.created_at,
        updated_at=session_obj.updated_at,
    )
