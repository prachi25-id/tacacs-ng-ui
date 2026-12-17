import re
import ssl
from urllib.parse import urlparse
from typing import Any
import uuid

from fastapi import APIRouter, Depends, HTTPException
from ldap3 import (
    AUTO_BIND_TLS_BEFORE_BIND,
    BASE,
    NONE,
    SUBTREE,
    Connection,
    Server,
    Tls,
)
from ldap3.core.exceptions import LDAPException
from ldap3.utils.conv import escape_filter_chars
from pydantic import BaseModel, ConfigDict, Field as PydanticField

from app.api.deps import SessionDep, SuperUser, require_primary_node
from app.core.security import decrypt_secret, encrypt_secret
from app.crud import config_sync
from sqlmodel import select

from app.models import (
    RadiusLDAPConfig,
    RadiusLDAPGroupCheckAttribute,
    RadiusLDAPGroupReplyAttribute,
)


router = APIRouter(prefix="/radius/ldap", tags=["radius-ldap"])


class RadiusLDAPConfigRequest(BaseModel):
    ldap_url: str = PydanticField(min_length=1, max_length=512)
    bind_dn: str = PydanticField(min_length=1, max_length=512)
    bind_password: str | None = PydanticField(default=None, max_length=2048)
    base_dn: str = PydanticField(min_length=1, max_length=512)
    user_search_base: str = PydanticField(min_length=1, max_length=512)
    user_filter: str = PydanticField(
        default="(uid={username})", max_length=1024
    )
    username_attribute: str = PydanticField(default="uid", max_length=255)
    group_search_base: str = PydanticField(min_length=1, max_length=512)
    group_filter: str = PydanticField(
        default="(objectClass=groupOfNames)", max_length=1024
    )
    group_member_attribute: str = PydanticField(
        default="member", max_length=255
    )
    group_name_attribute: str = PydanticField(default="cn", max_length=255)
    use_ssl: bool = False
    start_tls: bool = False
    enabled: bool = False


class RadiusLDAPConfigPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    configured: bool
    ldap_url: str | None = None
    bind_dn: str | None = None
    base_dn: str | None = None
    user_search_base: str | None = None
    user_filter: str | None = None
    username_attribute: str | None = None
    group_search_base: str | None = None
    group_filter: str | None = None
    group_member_attribute: str | None = None
    group_name_attribute: str | None = None
    use_ssl: bool = False
    start_tls: bool = False
    enabled: bool = False
    password_is_set: bool = False


def _public_config(config: RadiusLDAPConfig | None) -> dict[str, Any]:
    if config is None:
        return {"configured": False, "password_is_set": False}

    return {
        "configured": True,
        "ldap_url": config.ldap_url,
        "bind_dn": config.bind_dn,
        "base_dn": config.base_dn,
        "user_search_base": config.user_search_base,
        "user_filter": config.user_filter,
        "username_attribute": config.username_attribute,
        "group_search_base": config.group_search_base,
        "group_filter": config.group_filter,
        "group_member_attribute": config.group_member_attribute,
        "group_name_attribute": config.group_name_attribute,
        "use_ssl": config.use_ssl,
        "start_tls": config.start_tls,
        "enabled": config.enabled,
        "password_is_set": bool(config.encrypted_bind_password),
    }


def _validate_config(payload: RadiusLDAPConfigRequest) -> None:
    parsed = urlparse(payload.ldap_url)

    if (
        parsed.scheme not in ("ldap", "ldaps")
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
        or parsed.path not in ("", "/")
    ):
        raise HTTPException(
            status_code=422,
            detail="Enter a valid LDAP URL, such as ldap://server:389 or ldaps://server:636",
        )

    if payload.use_ssl and payload.start_tls:
        raise HTTPException(
            status_code=422,
            detail="Use either implicit TLS or StartTLS, not both",
        )

    if parsed.scheme == "ldaps" and payload.start_tls:
        raise HTTPException(
            status_code=422,
            detail="StartTLS cannot be used with an ldaps:// URL",
        )

    for attribute in (
        payload.username_attribute,
        payload.group_member_attribute,
        payload.group_name_attribute,
    ):
        if not re.fullmatch(r"[A-Za-z][A-Za-z0-9;-]*", attribute):
            raise HTTPException(
                status_code=422,
                detail="Invalid LDAP attribute name",
            )


def _connect(
    config: RadiusLDAPConfig,
    password: str,
) -> Connection:
    parsed = urlparse(config.ldap_url)
    use_ssl = config.use_ssl or parsed.scheme == "ldaps"
    default_port = 636 if parsed.scheme == "ldaps" else 389
    port = parsed.port or default_port

    tls = Tls(validate=ssl.CERT_REQUIRED)

    server = Server(
        parsed.hostname,
        port=port,
        use_ssl=use_ssl,
        tls=tls,
        get_info=NONE,
        connect_timeout=8,
    )

    connection = Connection(
        server,
        user=config.bind_dn,
        password=password,
        auto_bind=(
            AUTO_BIND_TLS_BEFORE_BIND if config.start_tls else True
        ),
        receive_timeout=10,
    )
    return connection


def _stored_connection(config: RadiusLDAPConfig) -> Connection:
    try:
        password = decrypt_secret(config.encrypted_bind_password)
        return _connect(config, password)
    except LDAPException as exc:
        raise HTTPException(
            status_code=502,
            detail="LDAP connection or bind failed. Check the RADIUS LDAP settings.",
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail="Unable to establish the RADIUS LDAP connection.",
        ) from exc


@router.get("/config", response_model=RadiusLDAPConfigPublic)
def read_radius_ldap_config(
    session: SessionDep,
    current_user: SuperUser,
) -> Any:
    config = session.get(RadiusLDAPConfig, 1)
    return _public_config(config)


@router.put(
    "/config",
    response_model=RadiusLDAPConfigPublic,
    dependencies=[Depends(require_primary_node)],
)
def save_radius_ldap_config(
    payload: RadiusLDAPConfigRequest,
    session: SessionDep,
    current_user: SuperUser,
) -> Any:
    _validate_config(payload)

    config = session.get(RadiusLDAPConfig, 1)

    password = payload.bind_password
    if not password and config is None:
        raise HTTPException(
            status_code=422,
            detail="Bind password is required for the first configuration",
        )

    if config is None:
        config = RadiusLDAPConfig(
            id=1,
            ldap_url=payload.ldap_url,
            bind_dn=payload.bind_dn,
            encrypted_bind_password=encrypt_secret(password or ""),
            base_dn=payload.base_dn,
            user_search_base=payload.user_search_base,
            user_filter=payload.user_filter,
            username_attribute=payload.username_attribute,
            group_search_base=payload.group_search_base,
            group_filter=payload.group_filter,
            group_member_attribute=payload.group_member_attribute,
            group_name_attribute=payload.group_name_attribute,
            use_ssl=payload.use_ssl,
            start_tls=payload.start_tls,
            enabled=payload.enabled,
        )
    else:
        config.ldap_url = payload.ldap_url
        config.bind_dn = payload.bind_dn
        config.base_dn = payload.base_dn
        config.user_search_base = payload.user_search_base
        config.user_filter = payload.user_filter
        config.username_attribute = payload.username_attribute
        config.group_search_base = payload.group_search_base
        config.group_filter = payload.group_filter
        config.group_member_attribute = payload.group_member_attribute
        config.group_name_attribute = payload.group_name_attribute
        config.use_ssl = payload.use_ssl
        config.start_tls = payload.start_tls
        config.enabled = payload.enabled

        if password:
            config.encrypted_bind_password = encrypt_secret(password)

    session.add(config)
    session.commit()
    session.refresh(config)

    config_sync.ensure_sync_or_raise(
        config_sync.sync_radius_config(session=session, trigger="radius_ldap:config")
    )
    return _public_config(config)


@router.post("/test")
def test_radius_ldap_connection(
    session: SessionDep,
    current_user: SuperUser,
) -> dict[str, str]:
    config = session.get(RadiusLDAPConfig, 1)
    if config is None:
        raise HTTPException(
            status_code=404,
            detail="RADIUS LDAP has not been configured",
        )

    connection = _stored_connection(config)
    connection.unbind()

    return {"status": "success", "message": "RADIUS LDAP connection successful"}

@router.get("/users")
def read_radius_ldap_users(
    session: SessionDep,
    current_user: SuperUser,
    skip: int = 0,
    limit: int = 100,
    search: str | None = None,
) -> dict[str, Any]:
    if skip < 0 or limit < 1 or limit > 500:
        raise HTTPException(status_code=422, detail="Invalid pagination values")

    config = session.get(RadiusLDAPConfig, 1)
    if config is None or not config.enabled:
        raise HTTPException(
            status_code=409,
            detail="Configure and enable RADIUS LDAP first",
        )

    connection = _stored_connection(config)

    try:
        if search:
            safe_search = escape_filter_chars(search)
            if "{username}" in config.user_filter:
                ldap_filter = config.user_filter.replace(
                    "{username}", safe_search
                )
            else:
                ldap_filter = (
                    f"(&{config.user_filter}"
                    f"({config.username_attribute}={safe_search}))"
                )
        else:
            ldap_filter = config.user_filter.replace("{username}", "*")

        connection.search(
            search_base=config.user_search_base,
            search_filter=ldap_filter,
            search_scope=SUBTREE,
            attributes=[
                config.username_attribute,
                "cn",
                "mail",
            ],
            size_limit=skip + limit,
        )

        entries = connection.entries[skip : skip + limit]
        results = []

        for entry in entries:
            results.append({
                "dn": entry.entry_dn,
                "username": str(
                    getattr(entry, config.username_attribute).value
                ) if hasattr(entry, config.username_attribute) else None,
                "cn": str(entry.cn.value) if hasattr(entry, "cn") else None,
                "mail": str(entry.mail.value) if hasattr(entry, "mail") else None,
            })

        return {"data": results, "count": len(results)}
    except LDAPException as exc:
        raise HTTPException(
            status_code=502,
            detail="RADIUS LDAP user search failed",
        ) from exc
    finally:
        connection.unbind()


@router.get("/groups")
def read_radius_ldap_groups(
    session: SessionDep,
    current_user: SuperUser,
    skip: int = 0,
    limit: int = 100,
) -> dict[str, Any]:
    if skip < 0 or limit < 1 or limit > 500:
        raise HTTPException(status_code=422, detail="Invalid pagination values")

    config = session.get(RadiusLDAPConfig, 1)
    if config is None or not config.enabled:
        raise HTTPException(
            status_code=409,
            detail="Configure and enable RADIUS LDAP first",
        )

    connection = _stored_connection(config)

    try:
        connection.search(
            search_base=config.group_search_base,
            search_filter=config.group_filter,
            search_scope=SUBTREE,
            attributes=[
                config.group_name_attribute,
                config.group_member_attribute,
            ],
            size_limit=skip + limit,
        )

        entries = connection.entries[skip : skip + limit]
        results = []

        for entry in entries:
            member_attribute = getattr(
                entry, config.group_member_attribute, None
            )
            member_dns = (
                [str(value) for value in member_attribute.values]
                if member_attribute else []
            )

            member_results = []
            for member_dn in member_dns:
                member_data = {
                    "dn": member_dn,
                    "username": None,
                    "cn": None,
                    "mail": None,
                }

                connection.search(
                    search_base=member_dn,
                    search_filter="(objectClass=*)",
                    search_scope=BASE,
                    attributes=[
                        config.username_attribute,
                        "cn",
                        "mail",
                    ],
                    size_limit=1,
                )

                if connection.entries:
                    member_entry = connection.entries[0]
                    member_data.update({
                        "username": str(
                            getattr(
                                member_entry,
                                config.username_attribute,
                            ).value
                        ) if hasattr(
                            member_entry,
                            config.username_attribute,
                        ) else None,
                        "cn": str(member_entry.cn.value)
                        if hasattr(member_entry, "cn") else None,
                        "mail": str(member_entry.mail.value)
                        if hasattr(member_entry, "mail") else None,
                    })

                member_results.append(member_data)

            results.append({
                "dn": entry.entry_dn,
                "name": str(
                    getattr(entry, config.group_name_attribute).value
                ) if hasattr(entry, config.group_name_attribute) else None,
                "member_count": len(member_dns),
                "members": member_results,
                "missing_from_ldap": False,
            })

        live_dn_keys = {entry.entry_dn.casefold() for entry in connection.entries}
        if skip == 0 and len(results) < limit:
            stored_dns = sorted(
                {
                    dn
                    for dn in (
                        list(
                            session.exec(
                                select(RadiusLDAPGroupCheckAttribute.group_dn)
                            ).all()
                        )
                        + list(
                            session.exec(
                                select(RadiusLDAPGroupReplyAttribute.group_dn)
                            ).all()
                        )
                    )
                    if dn and dn.casefold() not in live_dn_keys
                }
            )
            for dn in stored_dns:
                if len(results) >= limit:
                    break
                first_rdn = dn.split(",", 1)[0].strip()
                parsed_name = (
                    first_rdn.split("=", 1)[1].strip() if "=" in first_rdn else dn
                )
                results.append({
                    "dn": dn,
                    "name": parsed_name,
                    "member_count": 0,
                    "members": [],
                    "missing_from_ldap": True,
                })

        return {"data": results, "count": len(results)}
    except LDAPException as exc:
        raise HTTPException(
            status_code=502,
            detail="RADIUS LDAP group search failed",
        ) from exc
    finally:
        connection.unbind()


# ---------- LDAP group check/reply attribute policies ----------

class RadiusLDAPGroupAttributeCreateRequest(BaseModel):
    attribute: str = PydanticField(min_length=1, max_length=255)
    operator: str = PydanticField(min_length=1, max_length=2)
    value: str = PydanticField(min_length=1, max_length=1024)


class RadiusLDAPGroupAttributeUpdateRequest(BaseModel):
    attribute: str | None = PydanticField(default=None, min_length=1, max_length=255)
    operator: str | None = PydanticField(default=None, min_length=1, max_length=2)
    value: str | None = PydanticField(default=None, min_length=1, max_length=1024)


def _validate_ldap_group_attribute(attribute: str, operator: str, value: str, kind: str) -> None:
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_.:-]{0,254}", attribute):
        raise HTTPException(status_code=422, detail="Invalid RADIUS attribute name")

    allowed = {"==", "!=", "<", ">", "<=", ">="} if kind == "check" else {"=", ":=", "+="}
    if operator not in allowed:
        raise HTTPException(status_code=422, detail="Invalid RADIUS attribute operator")

    if "\n" in value or "\r" in value:
        raise HTTPException(status_code=422, detail="Attribute value cannot contain line breaks")


def _require_ldap_group(config: RadiusLDAPConfig, group_dn: str) -> None:
    connection = _stored_connection(config)
    try:
        connection.search(
            search_base=group_dn,
            search_filter=config.group_filter,
            search_scope=BASE,
            attributes=["1.1"],
            size_limit=1,
        )
        if not connection.entries or connection.entries[0].entry_dn.casefold() != group_dn.casefold():
            raise HTTPException(status_code=404, detail="LDAP group not found")
    except LDAPException as exc:
        raise HTTPException(status_code=502, detail="LDAP group validation failed") from exc
    finally:
        connection.unbind()


def _ldap_group_config(session: SessionDep) -> RadiusLDAPConfig:
    config = session.get(RadiusLDAPConfig, 1)
    if config is None or not config.enabled:
        raise HTTPException(status_code=409, detail="Configure and enable RADIUS LDAP first")
    return config



def _save_ldap_group_policy(session: SessionDep) -> None:
    """Commit LDAP group attribute change and synchronize FreeRADIUS."""
    session.commit()
    result = config_sync.sync_radius_config(
        session=session,
        trigger="radius_ldap:group_policy",
        restart=True,
    )
    config_sync.ensure_sync_or_raise(result)



def _ldap_group_attribute_public(item) -> dict[str, Any]:
    return {
        "id": item.id,
        "group_dn": item.group_dn,
        "attribute": item.attribute,
        "operator": item.operator,
        "value": item.value,
    }


@router.get("/groups/{group_dn}/attributes")
def read_ldap_group_attributes(
    group_dn: str,
    session: SessionDep,
    current_user: SuperUser,
):
    config = _ldap_group_config(session)
    checks = session.exec(
        select(RadiusLDAPGroupCheckAttribute).where(
            RadiusLDAPGroupCheckAttribute.group_dn == group_dn
        )
    ).all()
    replies = session.exec(
        select(RadiusLDAPGroupReplyAttribute).where(
            RadiusLDAPGroupReplyAttribute.group_dn == group_dn
        )
    ).all()

    missing_from_ldap = False
    try:
        _require_ldap_group(config, group_dn)
    except HTTPException as exc:
        if exc.status_code == 404 and (checks or replies):
            # Allow inspecting and deleting orphaned attributes for deleted LDAP groups.
            missing_from_ldap = True
        else:
            raise

    return {
        "group_dn": group_dn,
        "missing_from_ldap": missing_from_ldap,
        "check_attributes": [_ldap_group_attribute_public(item) for item in checks],
        "reply_attributes": [_ldap_group_attribute_public(item) for item in replies],
    }


@router.post(
    "/groups/{group_dn}/check-attributes",
    status_code=201,
    dependencies=[Depends(require_primary_node)],
)
def create_ldap_group_check_attribute(
    group_dn: str,
    payload: RadiusLDAPGroupAttributeCreateRequest,
    session: SessionDep,
    current_user: SuperUser,
):
    config = _ldap_group_config(session)
    _require_ldap_group(config, group_dn)
    _validate_ldap_group_attribute(
        payload.attribute, payload.operator, payload.value, "check"
    )

    item = RadiusLDAPGroupCheckAttribute(
        group_dn=group_dn, **payload.model_dump()
    )
    session.add(item)
    _save_ldap_group_policy(session)
    session.refresh(item)
    return _ldap_group_attribute_public(item)


@router.post(
    "/groups/{group_dn}/reply-attributes",
    status_code=201,
    dependencies=[Depends(require_primary_node)],
)
def create_ldap_group_reply_attribute(
    group_dn: str,
    payload: RadiusLDAPGroupAttributeCreateRequest,
    session: SessionDep,
    current_user: SuperUser,
):
    config = _ldap_group_config(session)
    _require_ldap_group(config, group_dn)
    _validate_ldap_group_attribute(
        payload.attribute, payload.operator, payload.value, "reply"
    )

    item = RadiusLDAPGroupReplyAttribute(
        group_dn=group_dn, **payload.model_dump()
    )
    session.add(item)
    _save_ldap_group_policy(session)
    session.refresh(item)
    return _ldap_group_attribute_public(item)


@router.put(
    "/groups/check-attributes/{attribute_id}",
    dependencies=[Depends(require_primary_node)],
)
def update_ldap_group_check_attribute(
    attribute_id: uuid.UUID,
    payload: RadiusLDAPGroupAttributeUpdateRequest,
    session: SessionDep,
    current_user: SuperUser,
):
    item = session.get(RadiusLDAPGroupCheckAttribute, attribute_id)
    if item is None:
        raise HTTPException(status_code=404, detail="LDAP group check attribute not found")

    changes = payload.model_dump(exclude_unset=True)
    attribute = changes.get("attribute", item.attribute)
    operator = changes.get("operator", item.operator)
    value = changes.get("value", item.value)
    _validate_ldap_group_attribute(attribute, operator, value, "check")

    for key, changed_value in changes.items():
        setattr(item, key, changed_value)

    session.add(item)
    _save_ldap_group_policy(session)
    session.refresh(item)
    return _ldap_group_attribute_public(item)


@router.put(
    "/groups/reply-attributes/{attribute_id}",
    dependencies=[Depends(require_primary_node)],
)
def update_ldap_group_reply_attribute(
    attribute_id: uuid.UUID,
    payload: RadiusLDAPGroupAttributeUpdateRequest,
    session: SessionDep,
    current_user: SuperUser,
):
    item = session.get(RadiusLDAPGroupReplyAttribute, attribute_id)
    if item is None:
        raise HTTPException(status_code=404, detail="LDAP group reply attribute not found")

    changes = payload.model_dump(exclude_unset=True)
    attribute = changes.get("attribute", item.attribute)
    operator = changes.get("operator", item.operator)
    value = changes.get("value", item.value)
    _validate_ldap_group_attribute(attribute, operator, value, "reply")

    for key, changed_value in changes.items():
        setattr(item, key, changed_value)

    session.add(item)
    _save_ldap_group_policy(session)
    session.refresh(item)
    return _ldap_group_attribute_public(item)


@router.delete(
    "/groups/check-attributes/{attribute_id}",
    status_code=204,
    dependencies=[Depends(require_primary_node)],
)
def delete_ldap_group_check_attribute(
    attribute_id: uuid.UUID,
    session: SessionDep,
    current_user: SuperUser,
):
    item = session.get(RadiusLDAPGroupCheckAttribute, attribute_id)
    if item is None:
        raise HTTPException(status_code=404, detail="LDAP group check attribute not found")
    session.delete(item)
    _save_ldap_group_policy(session)


@router.delete(
    "/groups/reply-attributes/{attribute_id}",
    status_code=204,
    dependencies=[Depends(require_primary_node)],
)
def delete_ldap_group_reply_attribute(
    attribute_id: uuid.UUID,
    session: SessionDep,
    current_user: SuperUser,
):
    item = session.get(RadiusLDAPGroupReplyAttribute, attribute_id)
    if item is None:
        raise HTTPException(status_code=404, detail="LDAP group reply attribute not found")
    session.delete(item)
    _save_ldap_group_policy(session)
