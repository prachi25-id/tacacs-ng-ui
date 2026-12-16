import os
from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel

from app.api.deps import get_current_active_superuser

router = APIRouter(prefix="/radius/logs", tags=["radius-logs"])

RADIUS_DEVICE_EVENT_LOG_FILE = os.environ.get(
    "RADIUS_DEVICE_EVENT_LOG_FILE",
    "/var/log/radius-events/device-events.log",
)


class RadiusLogLine(BaseModel):
    line_number: int
    timestamp: str
    username: str
    nas_ip: str
    device_name: str
    activity: str
    result: str
    client_id: str
    session_id: str
    session_time: str
    text: str


class RadiusLogsResponse(BaseModel):
    data: list[RadiusLogLine]
    count: int
    file_path: str


def parse_event(raw: str, line_number: int) -> RadiusLogLine | None:
    parts = raw.rstrip("\r\n").split("|")

    if not parts:
        return None

    if parts[0] == "AUTH" and len(parts) >= 7:
        _, timestamp, packet_type, username, nas_ip, nas_name, client_id = parts[:7]

        if packet_type == "Access-Accept":
            result = "Accepted"
        elif packet_type == "Access-Reject":
            result = "Rejected"
        else:
            result = packet_type or "Unknown"

        return RadiusLogLine(
            line_number=line_number,
            timestamp=timestamp,
            username=username,
            nas_ip=nas_ip,
            device_name=nas_name,
            activity="Authentication",
            result=result,
            client_id=client_id,
            session_id="",
            session_time="",
            text=raw.rstrip("\r\n"),
        )

    if parts[0] == "AUTHZ" and len(parts) >= 8:
        (
            _, timestamp, username, nas_ip, nas_name,
            client_id, service_type, aruba_privilege
        ) = parts[:8]

        attributes = []
        if service_type:
            attributes.append(f"Service-Type={service_type}")
        if aruba_privilege:
            attributes.append(f"Aruba-Priv-Admin-User={aruba_privilege}")

        result = "Authorized"
        if attributes:
            result += " (" + ", ".join(attributes) + ")"

        return RadiusLogLine(
            line_number=line_number,
            timestamp=timestamp,
            username=username,
            nas_ip=nas_ip,
            device_name=nas_name,
            activity="Authorization",
            result=result,
            client_id=client_id,
            session_id="",
            session_time="",
            text=raw.rstrip("\r\n"),
        )

    if parts[0] == "ACCT" and len(parts) >= 9:
        (
            _, timestamp, status, username, nas_ip, nas_name,
            client_id, session_id, session_time
        ) = parts[:9]

        return RadiusLogLine(
            line_number=line_number,
            timestamp=timestamp,
            username=username,
            nas_ip=nas_ip,
            device_name=nas_name,
            activity=f"Session {status.title()}",
            result="Recorded",
            client_id=client_id,
            session_id=session_id,
            session_time=session_time,
            text=raw.rstrip("\r\n"),
        )

    return None


@router.get(
    "/",
    response_model=RadiusLogsResponse,
    dependencies=[Depends(get_current_active_superuser)],
)
def read_radius_logs(
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    search: str | None = None,
) -> Any:
    """Read structured switch authentication and accounting events."""
    log_path = RADIUS_DEVICE_EVENT_LOG_FILE

    if not os.path.exists(log_path):
        return RadiusLogsResponse(data=[], count=0, file_path=log_path)

    try:
        with open(log_path, "r", encoding="utf-8", errors="replace") as f:
            all_lines = f.readlines()
    except OSError:
        return RadiusLogsResponse(data=[], count=0, file_path=log_path)

    matching = []
    search_lower = search.strip().lower() if search else None

    for idx, raw_line in enumerate(reversed(all_lines)):
        line_num = len(all_lines) - idx
        event = parse_event(raw_line, line_num)

        if event is None:
            continue

        searchable = " ".join([
            event.timestamp,
            event.username,
            event.nas_ip,
            event.device_name,
            event.activity,
            event.result,
            event.client_id,
            event.session_id,
        ]).lower()

        if search_lower and search_lower not in searchable:
            continue

        matching.append(event)

    total = len(matching)

    return RadiusLogsResponse(
        data=matching[skip : skip + limit],
        count=total,
        file_path=log_path,
    )
