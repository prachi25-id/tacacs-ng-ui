import ipaddress
from datetime import datetime, timezone
from typing import Any
from uuid import UUID

from sqlmodel import Session, func, select

from app.core.security import encrypt_secret
from app.models import (
    RadiusNasClient,
    RadiusNasClientCreate,
    RadiusNasClientUpdate,
)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _normalize_ip(value: str) -> str:
    """Accept one IPv4 or IPv6 address, not a CIDR network."""
    try:
        return str(ipaddress.ip_address(value.strip()))
    except ValueError as exc:
        raise ValueError("Enter a valid IPv4 or IPv6 address, not a CIDR range.") from exc


def get_nas_client(
    *, session: Session, client_id: UUID
) -> RadiusNasClient | None:
    return session.get(RadiusNasClient, client_id)


def get_nas_client_by_ip(
    *, session: Session, ip_address: str
) -> RadiusNasClient | None:
    return session.exec(
        select(RadiusNasClient).where(
            RadiusNasClient.ip_address == _normalize_ip(ip_address)
        )
    ).first()


def get_nas_clients(
    *,
    session: Session,
    skip: int = 0,
    limit: int = 100,
    search: str | None = None,
) -> tuple[list[RadiusNasClient], int]:
    count_statement = select(func.count()).select_from(RadiusNasClient)
    statement = select(RadiusNasClient)

    if search:
        pattern = f"%{search.strip()}%"
        filters = (
            RadiusNasClient.name.ilike(pattern)
            | RadiusNasClient.ip_address.ilike(pattern)
            | RadiusNasClient.vendor.ilike(pattern)
            | RadiusNasClient.description.ilike(pattern)
        )
        count_statement = count_statement.where(filters)
        statement = statement.where(filters)

    count = session.exec(count_statement).one()
    rows = session.exec(
        statement.order_by(RadiusNasClient.name).offset(skip).limit(limit)
    ).all()

    return list(rows), count


def create_nas_client(
    *, session: Session, client_in: RadiusNasClientCreate
) -> RadiusNasClient:
    data = client_in.model_dump(exclude={"shared_secret"})
    data["ip_address"] = _normalize_ip(data["ip_address"])

    db_obj = RadiusNasClient(
        **data,
        encrypted_secret=encrypt_secret(client_in.shared_secret),
    )
    session.add(db_obj)
    session.flush()
    return db_obj


def update_nas_client(
    *,
    session: Session,
    db_client: RadiusNasClient,
    client_in: RadiusNasClientUpdate,
) -> RadiusNasClient:
    data: dict[str, Any] = client_in.model_dump(exclude_unset=True)

    shared_secret = data.pop("shared_secret", None)

    if "ip_address" in data and data["ip_address"] is not None:
        data["ip_address"] = _normalize_ip(data["ip_address"])

    if shared_secret is not None:
        db_client.encrypted_secret = encrypt_secret(shared_secret)

    for field, value in data.items():
        setattr(db_client, field, value)

    db_client.updated_at = _utc_now()
    session.add(db_client)
    session.flush()
    return db_client


def delete_nas_client(
    *, session: Session, db_client: RadiusNasClient
) -> None:
    session.delete(db_client)
    session.flush()


def to_public(db_client: RadiusNasClient) -> dict[str, Any]:
    """Return safe NAS data; never expose the encrypted or plaintext secret."""
    return {
        "id": db_client.id,
        "name": db_client.name,
        "ip_address": db_client.ip_address,
        "vendor": db_client.vendor,
        "description": db_client.description,
        "enabled": db_client.enabled,
        "secret_is_set": bool(db_client.encrypted_secret),
        "created_at": db_client.created_at,
        "updated_at": db_client.updated_at,
    }
