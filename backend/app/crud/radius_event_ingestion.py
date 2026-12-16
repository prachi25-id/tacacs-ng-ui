"""Import structured FreeRADIUS device events into the RADIUS database."""

import os
from datetime import datetime, timezone

from sqlmodel import Session, select

from app.models import (
    RadiusAuthEvent,
    RadiusAuthEventCreate,
    RadiusAccountingSessionCreate,
)
from app.crud.radius_auth_events import create_auth_event
from app.crud.radius_accounting import create_or_update_session


LOG_FILE = os.environ.get(
    "RADIUS_DEVICE_EVENT_LOG_FILE",
    "/var/log/radius-events/device-events.log",
)


def _event_time(value: str) -> datetime:
    parsed = datetime.strptime(value, "%Y-%m-%d-%H.%M.%S.%f")
    return parsed.replace(tzinfo=timezone.utc)


def ingest_radius_events(session: Session) -> None:
    """Import current log contents; repeated reads do not duplicate auth rows."""
    if not os.path.isfile(LOG_FILE):
        return

    try:
        with open(LOG_FILE, "r", encoding="utf-8", errors="replace") as handle:
            lines = handle.readlines()
    except OSError:
        return

    changed = False

    for raw in lines:
        parts = raw.rstrip("\r\n").split("|")
        if len(parts) < 2:
            continue

        try:
            timestamp = _event_time(parts[1])
        except (ValueError, TypeError):
            continue

        if parts[0] == "AUTH" and len(parts) >= 7:
            _, _, packet_type, username, nas_ip, _nas_name, client_id = parts[:7]

            if packet_type not in ("Access-Accept", "Access-Reject"):
                continue

            result = "accept" if packet_type == "Access-Accept" else "reject"
            client_ip = client_id if client_id and client_id != "unknown" else None

            existing = session.exec(
                select(RadiusAuthEvent).where(
                    RadiusAuthEvent.timestamp == timestamp,
                    RadiusAuthEvent.username == username,
                    RadiusAuthEvent.nas_ip == nas_ip,
                    RadiusAuthEvent.result == result,
                    RadiusAuthEvent.client_ip == client_ip,
                )
            ).first()

            if existing:
                continue

            create_auth_event(
                session=session,
                event_in=RadiusAuthEventCreate(
                    timestamp=timestamp,
                    username=username or "unknown",
                    nas_ip=nas_ip or "unknown",
                    client_ip=client_ip,
                    result=result,
                    auth_type=None,
                    reason=None,
                    reply_message=None,
                ),
            )
            changed = True

        elif parts[0] == "ACCT" and len(parts) >= 9:
            (
                _, _, raw_status, username, nas_ip, _nas_name,
                client_id, session_id, raw_session_time,
            ) = parts[:9]

            status_value = raw_status.strip().lower()
            if status_value == "interim-update":
                status_value = "interim"

            if status_value not in ("start", "interim", "stop"):
                continue

            if not session_id or session_id == "unknown":
                continue

            try:
                session_time = max(0, int(raw_session_time or "0"))
            except ValueError:
                session_time = 0

            create_or_update_session(
                session=session,
                session_in=RadiusAccountingSessionCreate(
                    session_id=session_id,
                    unique_id=None,
                    username=username or "unknown",
                    nas_ip=nas_ip or "unknown",
                    nas_port=None,
                    framed_ip=None,
                    calling_station_id=client_id or None,
                    status=status_value,
                    session_time=session_time,
                    input_octets=0,
                    output_octets=0,
                    terminate_cause=None,
                    start_time=timestamp if status_value == "start" else None,
                    stop_time=timestamp if status_value == "stop" else None,
                    last_update=timestamp,
                ),
            )
            changed = True

    if changed:
        session.commit()
