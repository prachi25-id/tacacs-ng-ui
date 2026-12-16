import re
import ssl
from typing import Any
from urllib.parse import urlparse

from ldap3 import (
    AUTO_BIND_TLS_BEFORE_BIND,
    NONE,
    SUBTREE,
    Connection,
    Server,
    Tls,
)
from ldap3.core.exceptions import LDAPException
from ldap3.utils.conv import escape_filter_chars
from sqlmodel import Session

from app.core.security import decrypt_secret, encrypt_secret
from app.models import (
    RadiusLDAPConfig,
    RadiusLDAPConfigPublic,
    RadiusLDAPConfigRequest,
)


def get_ldap_config(*, session: Session) -> RadiusLDAPConfig | None:
    return session.get(RadiusLDAPConfig, 1)


def validate_config(payload: RadiusLDAPConfigRequest) -> None:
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
        raise ValueError("Enter a valid LDAP URL, such as ldap://server:389 or ldaps://server:636")

    if payload.use_ssl and payload.start_tls:
        raise ValueError("Use either implicit TLS or StartTLS, not both")

    if parsed.scheme == "ldaps" and payload.start_tls:
        raise ValueError("StartTLS cannot be used with an ldaps:// URL")

    for attribute in (
        payload.username_attribute,
        payload.group_member_attribute,
        payload.group_name_attribute,
    ):
        if not re.fullmatch(r"[A-Za-z][A-Za-z0-9;-]*", attribute):
            raise ValueError(f"Invalid LDAP attribute name: {attribute}")


def save_ldap_config(
    *, session: Session, payload: RadiusLDAPConfigRequest
) -> RadiusLDAPConfig:
    validate_config(payload)

    config = session.get(RadiusLDAPConfig, 1)
    password = payload.bind_password

    if not password and config is None:
        raise ValueError("Bind password is required for the first configuration")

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
    session.flush()
    return config


def connect(config: RadiusLDAPConfig, password: str) -> Connection:
    parsed = urlparse(config.ldap_url)
    use_ssl = config.use_ssl or parsed.scheme == "ldaps"
    default_port = 636 if parsed.scheme == "ldaps" else 389
    port = parsed.port or default_port

    tls = Tls(validate=ssl.CERT_NONE if not config.use_ssl and not config.start_tls else ssl.CERT_REQUIRED)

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
        auto_bind=AUTO_BIND_TLS_BEFORE_BIND if config.start_tls else True,
        receive_timeout=10,
    )
    return connection


def stored_connection(config: RadiusLDAPConfig) -> Connection:
    password = decrypt_secret(config.encrypted_bind_password)
    return connect(config, password)


def test_ldap_connection(config: RadiusLDAPConfig) -> dict[str, str]:
    conn = stored_connection(config)
    conn.unbind()
    return {"status": "success", "message": "RADIUS LDAP connection successful"}


def search_ldap_users(
    config: RadiusLDAPConfig, skip: int = 0, limit: int = 100, search: str | None = None
) -> tuple[list[dict[str, Any]], int]:
    conn = stored_connection(config)
    try:
        if search:
            safe_search = escape_filter_chars(search)
            if "{username}" in config.user_filter:
                ldap_filter = config.user_filter.replace("{username}", safe_search)
            else:
                ldap_filter = f"(&{config.user_filter}({config.username_attribute}={safe_search}))"
        else:
            ldap_filter = config.user_filter.replace("{username}", "*")

        conn.search(
            search_base=config.user_search_base,
            search_filter=ldap_filter,
            search_scope=SUBTREE,
            attributes=[config.username_attribute, "cn", "mail"],
            size_limit=skip + limit,
        )

        entries = conn.entries[skip : skip + limit]
        results = []
        for entry in entries:
            results.append({
                "dn": entry.entry_dn,
                "username": str(getattr(entry, config.username_attribute).value)
                if hasattr(entry, config.username_attribute)
                else None,
                "cn": str(entry.cn.value) if hasattr(entry, "cn") else None,
                "mail": str(entry.mail.value) if hasattr(entry, "mail") else None,
            })
        return results, len(results)
    finally:
        conn.unbind()


def search_ldap_groups(
    config: RadiusLDAPConfig, skip: int = 0, limit: int = 100
) -> tuple[list[dict[str, Any]], int]:
    conn = stored_connection(config)
    try:
        conn.search(
            search_base=config.group_search_base,
            search_filter=config.group_filter,
            search_scope=SUBTREE,
            attributes=[config.group_name_attribute, config.group_member_attribute],
            size_limit=skip + limit,
        )

        entries = conn.entries[skip : skip + limit]
        results = []
        for entry in entries:
            members = getattr(entry, config.group_member_attribute, None)
            results.append({
                "dn": entry.entry_dn,
                "name": str(getattr(entry, config.group_name_attribute).value)
                if hasattr(entry, config.group_name_attribute)
                else None,
                "member_count": len(members.values) if members else 0,
            })
        return results, len(results)
    finally:
        conn.unbind()


def to_public(config: RadiusLDAPConfig | None) -> RadiusLDAPConfigPublic:
    if config is None:
        return RadiusLDAPConfigPublic(configured=False, password_is_set=False)

    return RadiusLDAPConfigPublic(
        configured=True,
        ldap_url=config.ldap_url,
        bind_dn=config.bind_dn,
        base_dn=config.base_dn,
        user_search_base=config.user_search_base,
        user_filter=config.user_filter,
        username_attribute=config.username_attribute,
        group_search_base=config.group_search_base,
        group_filter=config.group_filter,
        group_member_attribute=config.group_member_attribute,
        group_name_attribute=config.group_name_attribute,
        use_ssl=config.use_ssl,
        start_tls=config.start_tls,
        enabled=config.enabled,
        password_is_set=bool(config.encrypted_bind_password),
    )
