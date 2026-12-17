"""Bidirectional LDAP group synchronization for TACACS+.

Discovers LDAP groups via MAVIS LDAP settings, tracks ownership via
TacacsGroup.is_ldap_managed, removes deleted LDAP-managed groups along with
their matching RulesetScript entries, validates TACACS+ config before commit,
and activates changes only when needed.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
import logging
import os
from pathlib import Path
import re
import tempfile
import threading
import uuid
from typing import Any
from urllib.parse import urlparse

from ldap3 import BASE, LEVEL, NONE, SUBTREE, Connection, Server
from ldap3.core.exceptions import LDAPException
from ldap3.utils.conv import escape_filter_chars
from sqlmodel import Session, select

from app.core.config import settings as app_settings
from app.crud import audit_logs as audit_logs_crud
from app.crud import config_sync
from app.crud import tacacs_configs as tacacs_configs_crud
from app.models import Mavis, RulesetScript, TacacsGroup

try:
    import fcntl
except ImportError:  # Windows fallback for local dev/unit tests
    fcntl = None  # type: ignore[assignment]

log = logging.getLogger(__name__)

_PLACEHOLDER_HOSTS = frozenset({"ipa.example.com", "dc.example.com", "ldap.example.com"})
_LDAP_ATTR_RE = re.compile(r"^[A-Za-z][A-Za-z0-9;-]*$")
_LDAP_SYNC_LOCK = threading.RLock()
_LOCKS_DIR = Path(tempfile.gettempdir()) / "iq-nac-sync-locks"
_SENSITIVE = audit_logs_crud._SENSITIVE


class TacacsLdapDiscoveryError(RuntimeError):
    """Raised when LDAP discovery fails before DB updates."""


class TacacsLdapConfigValidationError(RuntimeError):
    """Raised when generated TACACS+ config fails syntax validation."""

    def __init__(self, validation: dict[str, Any]) -> None:
        super().__init__(str(validation.get("message") or "Syntax validation failed."))
        self.validation = validation


@contextmanager
def _ldap_sync_lock() -> Iterator[None]:
    """Serialize LDAP group sync across threads and uvicorn worker processes."""
    with _LDAP_SYNC_LOCK:
        if fcntl is None:
            yield
            return
        _LOCKS_DIR.mkdir(parents=True, exist_ok=True)
        lock_file = _LOCKS_DIR / "tacacs-ldap-sync.lock"
        with open(lock_file, "a+", encoding="utf-8") as fh:
            fcntl.flock(fh.fileno(), fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(fh.fileno(), fcntl.LOCK_UN)


def _get_mavis_map(*, session: Session) -> dict[str, str]:
    rows = session.exec(select(Mavis)).all()
    return {
        row.mavis_key: os.environ.get(
            f"MAVIS_OVERRIDE_{row.mavis_key}", row.mavis_value
        )
        for row in rows
    }


def _to_ui_user_filter(value: str | None) -> str:
    cleaned = (value or "").strip()
    if not cleaned:
        return "(uid={username})"
    return cleaned.replace("%s", "{username}")


def _to_mavis_user_filter(value: str | None) -> str:
    cleaned = (value or "").strip()
    if not cleaned:
        return "(uid=%s)"
    return cleaned.replace("{username}", "%s")


def _get_mavis_settings(*, session: Session) -> dict[str, str]:
    mavis_settings = _get_mavis_map(session=session)

    if not mavis_settings.get("LDAP_HOSTS", "").strip():
        raise ValueError("Required TACACS LDAP settings are missing.")

    # UI templates use LDAP_BINDDN/LDAP_BINDPW while MAVIS defaults use LDAP_USER/LDAP_PASSWD.
    bind_user = (
        mavis_settings.get("LDAP_USER") or mavis_settings.get("LDAP_BINDDN") or ""
    ).strip()
    bind_passwd = (
        mavis_settings.get("LDAP_PASSWD") or mavis_settings.get("LDAP_BINDPW") or ""
    )
    if bool(bind_user) != bool(bind_passwd):
        raise ValueError("TACACS LDAP bind settings are incomplete.")
    mavis_settings["LDAP_USER"] = bind_user
    mavis_settings["LDAP_PASSWD"] = bind_passwd

    if not mavis_settings.get("LDAP_BASE_GROUP", "").strip():
        mavis_settings["LDAP_BASE_GROUP"] = mavis_settings.get("LDAP_BASE", "")

    if not mavis_settings.get("LDAP_BASE_USER", "").strip():
        mavis_settings["LDAP_BASE_USER"] = mavis_settings.get("LDAP_BASE", "")

    if not mavis_settings["LDAP_BASE_GROUP"].strip():
        raise ValueError("TACACS LDAP group search base is not configured.")

    mavis_settings["LDAP_USER_NAME_ATTR"] = (
        mavis_settings.get("LDAP_USER_NAME_ATTR") or "uid"
    ).strip()
    mavis_settings["LDAP_GROUP_NAME_ATTR"] = (
        mavis_settings.get("LDAP_GROUP_NAME_ATTR") or "cn"
    ).strip()
    mavis_settings["LDAP_GROUP_MEMBER_ATTR"] = (
        mavis_settings.get("LDAP_GROUP_MEMBER_ATTR") or "member"
    ).strip()

    return mavis_settings


def _parse_ldap_hosts(value: str) -> list[tuple[str, int, bool]]:
    """Parse LDAP URLs, host:port values, and MAVIS 'ldap host port' syntax."""
    value = value.strip()
    hosts: list[tuple[str, int, bool]] = []

    mavis_match = re.fullmatch(
        r"(ldap|ldaps)\s+([^\s]+)\s+(\d+)", value, flags=re.IGNORECASE
    )
    if mavis_match:
        scheme, hostname, port_text = mavis_match.groups()
        return [(hostname, int(port_text), scheme.lower() == "ldaps")]

    for item in re.split(r"[\s,]+", value):
        if not item:
            continue

        candidate = item if "://" in item else f"ldap://{item}"
        parsed = urlparse(candidate)
        hostname = parsed.hostname
        if not hostname:
            continue

        use_ssl = parsed.scheme.lower() == "ldaps"
        port = parsed.port or (636 if use_ssl else 389)
        hosts.append((hostname, port, use_ssl))

    if not hosts:
        raise ValueError("TACACS LDAP server setting has an unsupported format.")

    return hosts


def _is_balanced_ldap_filter(value: str) -> bool:
    """Validate basic balanced-parentheses RFC 4515 filter syntax."""
    if not value.startswith("(") or not value.endswith(")"):
        return False
    depth = 0
    for idx, ch in enumerate(value):
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth < 0 or (depth == 0 and idx != len(value) - 1):
                return False
    return depth == 0


def _group_search_filter(mavis_settings: dict[str, str]) -> str:
    """Build a directory-compatible LDAP group discovery filter."""
    group_name_attr = (mavis_settings.get("LDAP_GROUP_NAME_ATTR") or "cn").strip() or "cn"
    attr_clause = f"({group_name_attr}=*)"
    attr_prefix = f"({group_name_attr.lower()}="
    raw_filter = mavis_settings.get("LDAP_FILTER_GROUP", "").strip()
    if raw_filter:
        # Remove user-membership placeholder clauses like (member=%s) for full-group listing.
        cleaned = re.sub(r"\([^()]*%s[^()]*\)", "", raw_filter).strip()
        while True:
            collapsed = re.sub(r"\(\s*[&|]\s*\)", "", cleaned).strip()
            if collapsed == cleaned:
                break
            cleaned = collapsed
        if cleaned:
            candidate = (
                cleaned
                if attr_prefix in cleaned.lower()
                else f"(&{cleaned}{attr_clause})"
            )
            if _is_balanced_ldap_filter(candidate):
                return candidate
        raise ValueError("TACACS LDAP group filter is invalid.")

    server_type = mavis_settings.get("LDAP_SERVER_TYPE", "").strip().lower()
    if server_type in {"ad", "active_directory"}:
        return f"(&(objectClass=group){attr_clause})"

    return (
        "(&(|(objectClass=groupOfNames)(objectClass=groupOfUniqueNames)"
        f"(objectClass=group)(objectClass=posixGroup)){attr_clause})"
    )


def _is_tacacs_ldap_enabled(mavis_map: dict[str, str]) -> bool:
    flag = mavis_map.get("LDAP_SYNC_ENABLED", "").strip()
    if flag == "0":
        return False
    try:
        hosts = _parse_ldap_hosts(mavis_map.get("LDAP_HOSTS", ""))
    except ValueError:
        return False
    has_real_host = any(host.lower() not in _PLACEHOLDER_HOSTS for host, _, _ in hosts)
    if flag == "1":
        return has_real_host
    return has_real_host


def has_real_ldap_target(*, session: Session) -> bool:
    """Return True when MAVIS LDAP is enabled and points to a non-example host."""
    try:
        mavis_settings = _get_mavis_settings(session=session)
        _parse_ldap_hosts(mavis_settings["LDAP_HOSTS"])
    except ValueError:
        return False
    return _is_tacacs_ldap_enabled(mavis_settings)


def _starttls_mode(mavis_settings: dict[str, str]) -> str:
    """Resolve StartTLS policy from MAVIS flags (plain ldap:// skips TLS unless requested)."""
    skip_flag = mavis_settings.get("LDAP_SKIP_STARTTLS", "").strip()
    use_tls_flag = (
        mavis_settings.get("USE_TLS") or mavis_settings.get("LDAP_STARTTLS") or ""
    ).strip()
    if skip_flag == "1" or use_tls_flag == "0":
        return "never"
    if use_tls_flag == "1" or skip_flag == "0":
        return "required"
    return "auto"


def _open_tacacs_ldap_connection(
    *,
    hostname: str,
    port: int,
    use_ssl: bool,
    bind_user: str | None,
    bind_password: str | None,
    starttls_mode: str,
) -> Connection:
    server = Server(
        hostname,
        port=port,
        use_ssl=use_ssl,
        get_info=NONE,
        connect_timeout=5,
    )
    connection = Connection(
        server,
        user=bind_user,
        password=bind_password,
        auto_bind=False,
        receive_timeout=15,
    )

    try:
        # ldap3 Connection.open() returns None on success and updates connection.closed.
        if connection.open() is False or getattr(connection, "closed", False) is True:
            raise LDAPException("LDAP connection could not be opened.")

        if not use_ssl and starttls_mode == "required":
            if not connection.start_tls():
                raise LDAPException("LDAP StartTLS negotiation failed.")

        if not connection.bind():
            bind_code = (connection.result or {}).get("result")
            if not use_ssl and starttls_mode == "auto" and bind_code == 13:
                if not connection.start_tls() or not connection.bind():
                    retry_code = (connection.result or {}).get("result")
                    raise LDAPException(
                        f"LDAP bind failed after StartTLS (result={retry_code})."
                    )
            else:
                raise LDAPException(f"LDAP bind failed (result={bind_code}).")
    except Exception:
        try:
            connection.unbind()
        except Exception:
            pass
        raise

    return connection


def _connect_first_available(
    *, session: Session
) -> tuple[Connection, dict[str, str], str, int]:
    mavis_settings = _get_mavis_settings(session=session)
    hosts = _parse_ldap_hosts(mavis_settings["LDAP_HOSTS"])
    bind_user = mavis_settings.get("LDAP_USER") or None
    bind_password = mavis_settings.get("LDAP_PASSWD") or None
    starttls_mode = _starttls_mode(mavis_settings)
    force_ssl = mavis_settings.get("LDAP_USE_SSL", "").strip() == "1"

    last_error: Exception | None = None
    for hostname, port, use_ssl in hosts:
        try:
            conn = _open_tacacs_ldap_connection(
                hostname=hostname,
                port=port,
                use_ssl=use_ssl or force_ssl,
                bind_user=bind_user,
                bind_password=bind_password,
                starttls_mode=starttls_mode,
            )
            return conn, mavis_settings, hostname, port
        except (LDAPException, OSError, ValueError) as exc:
            last_error = exc
            log.warning(
                "TACACS LDAP connection failed against %s:%s (%s: %s).",
                hostname,
                port,
                type(exc).__name__,
                exc,
            )

    raise TacacsLdapDiscoveryError(
        "Could not connect to TACACS LDAP. Check the TACACS LDAP server, "
        "bind settings, and network connectivity."
    ) from last_error


def get_tacacs_ldap_config(*, session: Session) -> dict[str, Any]:
    """Return structured TACACS LDAP configuration built from MAVIS rows."""
    mavis_map = _get_mavis_map(session=session)
    if not mavis_map:
        return {"configured": False, "password_is_set": False}

    raw_hosts = (mavis_map.get("LDAP_HOSTS") or "").strip()
    ldap_url = ""
    use_ssl = mavis_map.get("LDAP_USE_SSL", "").strip() == "1"
    if raw_hosts:
        mavis_match = re.fullmatch(
            r"(ldap|ldaps)\s+([^\s]+)\s+(\d+)", raw_hosts, flags=re.IGNORECASE
        )
        if mavis_match:
            scheme, hostname, port_text = mavis_match.groups()
            ldap_url = f"{scheme.lower()}://{hostname}:{port_text}"
            use_ssl = use_ssl or scheme.lower() == "ldaps"
        else:
            first_host = re.split(r"[\s,]+", raw_hosts)[0]
            ldap_url = first_host if "://" in first_host else f"ldap://{first_host}"
            use_ssl = use_ssl or urlparse(ldap_url).scheme.lower() == "ldaps"

    base_dn = (mavis_map.get("LDAP_BASE") or "").strip()
    bind_dn = (mavis_map.get("LDAP_USER") or mavis_map.get("LDAP_BINDDN") or "").strip()
    bind_pw = mavis_map.get("LDAP_PASSWD") or mavis_map.get("LDAP_BINDPW") or ""
    start_tls = (
        not use_ssl
        and (
            mavis_map.get("USE_TLS", "").strip() == "1"
            or mavis_map.get("LDAP_STARTTLS", "").strip() == "1"
        )
    )

    return {
        "configured": bool(raw_hosts),
        "ldap_url": ldap_url,
        "bind_dn": bind_dn,
        "base_dn": base_dn,
        "user_search_base": (mavis_map.get("LDAP_BASE_USER") or base_dn).strip(),
        "user_filter": _to_ui_user_filter(mavis_map.get("LDAP_FILTER")),
        "username_attribute": (mavis_map.get("LDAP_USER_NAME_ATTR") or "uid").strip(),
        "group_search_base": (mavis_map.get("LDAP_BASE_GROUP") or base_dn).strip(),
        "group_filter": (
            mavis_map.get("LDAP_FILTER_GROUP") or "(objectClass=groupOfNames)"
        ).strip(),
        "group_member_attribute": (
            mavis_map.get("LDAP_GROUP_MEMBER_ATTR") or "member"
        ).strip(),
        "group_name_attribute": (
            mavis_map.get("LDAP_GROUP_NAME_ATTR") or "cn"
        ).strip(),
        "use_ssl": use_ssl,
        "start_tls": start_tls,
        "enabled": _is_tacacs_ldap_enabled(mavis_map),
        "password_is_set": bool(bind_pw),
    }


def validate_tacacs_ldap_config(payload: dict[str, Any]) -> None:
    """Validate structured TACACS LDAP fields with the same checks as RADIUS LDAP."""
    parsed = urlparse(str(payload.get("ldap_url") or ""))
    if (
        parsed.scheme not in ("ldap", "ldaps")
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
        or parsed.path not in ("", "/")
    ):
        raise ValueError(
            "Enter a valid LDAP URL, such as ldap://server:389 or ldaps://server:636"
        )

    use_ssl = bool(payload.get("use_ssl"))
    start_tls = bool(payload.get("start_tls"))
    if use_ssl and start_tls:
        raise ValueError("Use either implicit TLS or StartTLS, not both")
    if parsed.scheme == "ldaps" and start_tls:
        raise ValueError("StartTLS cannot be used with an ldaps:// URL")

    for attr_key in (
        "username_attribute",
        "group_member_attribute",
        "group_name_attribute",
    ):
        attr_value = str(payload.get(attr_key) or "").strip()
        if not _LDAP_ATTR_RE.fullmatch(attr_value):
            raise ValueError(f"Invalid LDAP attribute name: {attr_value}")


def _upsert_mavis_key(*, session: Session, key: str, value: str) -> None:
    row = session.exec(select(Mavis).where(Mavis.mavis_key == key)).first()
    if row is None:
        session.add(Mavis(mavis_key=key, mavis_value=value))
    else:
        row.mavis_value = value
        session.add(row)


def _delete_mavis_key(*, session: Session, key: str) -> None:
    row = session.exec(select(Mavis).where(Mavis.mavis_key == key)).first()
    if row is not None:
        session.delete(row)


def save_tacacs_ldap_config(
    *, session: Session, payload: dict[str, Any]
) -> dict[str, Any]:
    """Validate and persist all TACACS LDAP settings into the MAVIS table."""
    validate_tacacs_ldap_config(payload)

    existing_map = _get_mavis_map(session=session)
    existing_pw = existing_map.get("LDAP_PASSWD") or existing_map.get("LDAP_BINDPW") or ""
    password = payload.get("bind_password")
    if not password and not existing_pw:
        raise ValueError("Bind password is required for the first configuration")

    raw_url = str(payload["ldap_url"]).strip()
    parsed = urlparse(raw_url)
    use_ssl = bool(payload.get("use_ssl")) or parsed.scheme == "ldaps"
    start_tls = bool(payload.get("start_tls")) and not use_ssl
    if use_ssl and parsed.scheme == "ldap":
        netloc = f"{parsed.hostname}:{parsed.port}" if parsed.port else str(parsed.hostname)
        raw_url = f"ldaps://{netloc}"

    entries: dict[str, str] = {
        "LDAP_HOSTS": raw_url,
        "LDAP_USER": str(payload["bind_dn"]).strip(),
        "LDAP_BASE": str(payload["base_dn"]).strip(),
        "LDAP_BASE_USER": str(payload["user_search_base"]).strip(),
        "LDAP_USER_NAME_ATTR": str(payload["username_attribute"]).strip(),
        "LDAP_FILTER": _to_mavis_user_filter(str(payload["user_filter"])),
        "LDAP_BASE_GROUP": str(payload["group_search_base"]).strip(),
        "LDAP_FILTER_GROUP": str(payload["group_filter"]).strip(),
        "LDAP_GROUP_MEMBER_ATTR": str(payload["group_member_attribute"]).strip(),
        "LDAP_GROUP_NAME_ATTR": str(payload["group_name_attribute"]).strip(),
        "LDAP_USE_SSL": "1" if use_ssl else "0",
        "LDAP_SKIP_STARTTLS": "0" if start_tls else "1",
        "LDAP_SYNC_ENABLED": "1" if payload.get("enabled") else "0",
    }
    if start_tls:
        entries["USE_TLS"] = "1"
    if "LDAP_SERVER_TYPE" not in existing_map:
        entries["LDAP_SERVER_TYPE"] = "openldap"
    if password:
        entries["LDAP_PASSWD"] = str(password)
    elif "LDAP_PASSWD" not in existing_map and existing_pw:
        entries["LDAP_PASSWD"] = existing_pw

    for key, value in entries.items():
        _upsert_mavis_key(session=session, key=key, value=value)

    if not start_tls:
        _delete_mavis_key(session=session, key="USE_TLS")

    _delete_mavis_key(session=session, key="LDAP_BINDDN")
    _delete_mavis_key(session=session, key="LDAP_BINDPW")

    session.commit()
    return get_tacacs_ldap_config(session=session)


def test_tacacs_ldap_connection(*, session: Session) -> dict[str, str]:
    """Verify connectivity, bind, and group search base against TACACS LDAP."""
    connection, mavis_settings, _, _ = _connect_first_available(session=session)
    try:
        search_base = mavis_settings["LDAP_BASE_GROUP"].strip()
        base_ok = connection.search(
            search_base=search_base,
            search_filter="(objectClass=*)",
            search_scope=BASE,
            attributes=["1.1"],
            size_limit=1,
        )
        base_code = (connection.result or {}).get("result")
        if not base_ok or base_code != 0:
            raise TacacsLdapDiscoveryError(
                f"LDAP group search base verification failed (result={base_code})."
            )
    finally:
        try:
            connection.unbind()
        except Exception:
            pass
    return {"status": "success", "message": "TACACS LDAP connection successful"}


def search_tacacs_ldap_users(
    *,
    session: Session,
    skip: int = 0,
    limit: int = 100,
    search: str | None = None,
) -> tuple[list[dict[str, Any]], int]:
    """Search directory users using TACACS LDAP user base, filter, and attribute."""
    connection, mavis_settings, _, _ = _connect_first_available(session=session)
    user_base = mavis_settings["LDAP_BASE_USER"].strip()
    user_attr = mavis_settings["LDAP_USER_NAME_ATTR"]
    raw_user_filter = (
        mavis_settings.get("LDAP_FILTER") or f"({user_attr}={{username}})"
    ).strip()

    try:
        if search:
            safe_search = escape_filter_chars(search)
            if "{username}" in raw_user_filter or "%s" in raw_user_filter:
                ldap_filter = raw_user_filter.replace("{username}", safe_search).replace(
                    "%s", safe_search
                )
            else:
                ldap_filter = f"(&{raw_user_filter}({user_attr}={safe_search}))"
        else:
            ldap_filter = raw_user_filter.replace("{username}", "*").replace("%s", "*")

        ok = connection.search(
            search_base=user_base,
            search_filter=ldap_filter,
            search_scope=SUBTREE,
            attributes=[user_attr, "cn", "mail"],
            size_limit=skip + limit,
        )
        if not ok:
            raise TacacsLdapDiscoveryError("TACACS LDAP user search failed.")

        entries = connection.entries[skip : skip + limit]
        results = [
            {
                "dn": entry.entry_dn,
                "username": (
                    str(getattr(entry, user_attr).value)
                    if hasattr(entry, user_attr)
                    else None
                ),
                "cn": str(entry.cn.value) if hasattr(entry, "cn") else None,
                "mail": str(entry.mail.value) if hasattr(entry, "mail") else None,
            }
            for entry in entries
        ]
        return results, len(results)
    except LDAPException as exc:
        raise TacacsLdapDiscoveryError("TACACS LDAP user search failed.") from exc
    finally:
        try:
            connection.unbind()
        except Exception:
            pass


def search_tacacs_ldap_groups_directory(
    *, session: Session, skip: int = 0, limit: int = 100
) -> tuple[list[dict[str, Any]], int]:
    """Browse directory groups with member counts using TACACS LDAP settings."""
    connection, mavis_settings, _, _ = _connect_first_available(session=session)
    group_base = mavis_settings["LDAP_BASE_GROUP"].strip()
    group_filter = _group_search_filter(mavis_settings)
    group_name_attr = mavis_settings["LDAP_GROUP_NAME_ATTR"]
    group_member_attr = mavis_settings["LDAP_GROUP_MEMBER_ATTR"]

    try:
        ok = connection.search(
            search_base=group_base,
            search_filter=group_filter,
            search_scope=SUBTREE,
            attributes=[group_name_attr, group_member_attr],
            size_limit=skip + limit,
        )
        if not ok:
            raise TacacsLdapDiscoveryError("TACACS LDAP group browse failed.")

        entries = connection.entries[skip : skip + limit]
        results = []
        for entry in entries:
            members = getattr(entry, group_member_attr, None)
            name_attr = getattr(entry, group_name_attr, None)
            results.append(
                {
                    "dn": entry.entry_dn,
                    "name": str(name_attr.value) if name_attr else None,
                    "member_count": len(members.values) if members else 0,
                }
            )
        return results, len(results)
    except LDAPException as exc:
        raise TacacsLdapDiscoveryError("TACACS LDAP group browse failed.") from exc
    finally:
        try:
            connection.unbind()
        except Exception:
            pass


def discover_tacacs_ldap_groups(*, session: Session) -> list[str]:
    """Return LDAP group name values using TACACS MAVIS LDAP settings."""
    mavis_settings = _get_mavis_settings(session=session)
    hosts = _parse_ldap_hosts(mavis_settings["LDAP_HOSTS"])

    scope_name = mavis_settings.get("LDAP_SCOPE_GROUP", "sub").strip().lower()
    scope_map = {"base": BASE, "one": LEVEL, "sub": SUBTREE}
    if scope_name not in scope_map:
        raise ValueError("TACACS LDAP group search scope is invalid.")

    search_base = mavis_settings["LDAP_BASE_GROUP"].strip()
    search_filter = _group_search_filter(mavis_settings)
    if not _is_balanced_ldap_filter(search_filter):
        raise ValueError("TACACS LDAP group filter is invalid.")

    bind_user = mavis_settings.get("LDAP_USER") or None
    bind_password = mavis_settings.get("LDAP_PASSWD") or None
    starttls_mode = _starttls_mode(mavis_settings)
    force_ssl = mavis_settings.get("LDAP_USE_SSL", "").strip() == "1"
    group_name_attr = mavis_settings["LDAP_GROUP_NAME_ATTR"]
    require_prefix = mavis_settings.get("REQUIRE_TACACS_GROUP_PREFIX", "0").strip() == "1"
    group_prefix = mavis_settings.get("TACACS_GROUP_PREFIX", "").strip()

    last_error: Exception | None = None

    for hostname, port, use_ssl in hosts:
        connection = None
        try:
            connection = _open_tacacs_ldap_connection(
                hostname=hostname,
                port=port,
                use_ssl=use_ssl or force_ssl,
                bind_user=bind_user,
                bind_password=bind_password,
                starttls_mode=starttls_mode,
            )

            # Verify configured group search base exists before accepting any search result.
            base_ok = connection.search(
                search_base=search_base,
                search_filter="(objectClass=*)",
                search_scope=BASE,
                attributes=["1.1"],
                size_limit=1,
            )
            base_code = (connection.result or {}).get("result")
            if not base_ok or base_code != 0:
                raise LDAPException(
                    f"LDAP group search base verification failed (result={base_code})."
                )

            entries = connection.extend.standard.paged_search(
                search_base=search_base,
                search_filter=search_filter,
                search_scope=scope_map[scope_name],
                attributes=[group_name_attr],
                paged_size=500,
                generator=True,
            )

            group_names: set[str] = set()
            for entry in entries:
                if entry.get("type") != "searchResEntry":
                    continue

                attributes = entry.get("attributes", {})
                values = attributes.get(group_name_attr, [])
                if not values and group_name_attr != "cn":
                    for k, v in attributes.items():
                        if k.lower() == group_name_attr.lower():
                            values = v
                            break
                if isinstance(values, str):
                    values = [values]

                for value in values:
                    name = str(value).strip()
                    if (
                        name
                        and len(name) <= 255
                        and not re.search(r'[\r\n{}"]', name)
                        and (
                            not require_prefix
                            or not group_prefix
                            or name.startswith(group_prefix)
                        )
                    ):
                        group_names.add(name)

            search_code = (connection.result or {}).get("result")
            if search_code != 0:
                raise LDAPException(
                    f"LDAP group search did not complete cleanly (result={search_code})."
                )

            result = sorted(group_names)
            log.info("Discovered %d TACACS LDAP groups.", len(result))
            return result

        except (LDAPException, OSError, ValueError) as exc:
            last_error = exc
            log.warning(
                "TACACS LDAP group discovery failed against %s:%s (%s: %s).",
                hostname,
                port,
                type(exc).__name__,
                exc,
            )
        finally:
            if connection is not None:
                try:
                    connection.unbind()
                except Exception:
                    pass

    # Do not include LDAP credentials or raw connection details in the API error.
    raise TacacsLdapDiscoveryError(
        "Could not discover TACACS LDAP groups. Check the TACACS LDAP "
        "server, bind settings, group base, and network connectivity."
    ) from last_error


def delete_group_authorization_rules(*, session: Session, group_name: str) -> int:
    """Remove RulesetScript entries matching a deleted group (cascades RulesetScriptSet)."""
    scripts = session.exec(
        select(RulesetScript).where(
            RulesetScript.key == "group",
            RulesetScript.value == group_name,
        )
    ).all()
    for script in scripts:
        session.delete(script)
    return len(scripts)


_delete_group_authorization_rules = delete_group_authorization_rules


def sync_tacacs_ldap_groups(
    *,
    session: Session,
    actor_user_id: uuid.UUID | None = None,
    actor_email: str = "system@ldap-sync",
    actor_ip: str | None = None,
    actor_user_agent: str | None = "tacacs-ldap-sync-scheduler",
) -> dict[str, Any]:
    """Reconcile TACACS+ groups with OpenLDAP bidirectionally."""
    if app_settings.NODE_ROLE == "standby":
        return {
            "discovered_count": 0,
            "created_count": 0,
            "retained_count": 0,
            "deleted_count": 0,
            "created_groups": [],
            "deleted_groups": [],
            "config_validation": "skipped",
            "activation": "skipped",
            "message": "Skipped LDAP group sync on standby node.",
        }

    with _ldap_sync_lock():
        try:
            discovered_names = sorted(set(discover_tacacs_ldap_groups(session=session)))
        except TacacsLdapDiscoveryError:
            session.rollback()
            raise
        except Exception as exc:
            session.rollback()
            raise TacacsLdapDiscoveryError(str(exc)) from exc

        existing_groups = list(
            session.exec(select(TacacsGroup).order_by(TacacsGroup.group_name)).all()
        )
        by_name = {group.group_name: group for group in existing_groups}
        discovered_set = set(discovered_names)

        created_groups: list[str] = []
        retained_groups: list[str] = []
        deleted_groups: list[str] = []
        deleted_snapshots: list[tuple[str, str, str]] = []
        ownership_updated = False

        for group_name in discovered_names:
            existing = by_name.get(group_name)
            if existing is None:
                session.add(
                    TacacsGroup(
                        group_name=group_name,
                        generate_config=True,
                        is_ldap_managed=True,
                        description="Synced from LDAP",
                    )
                )
                created_groups.append(group_name)
            else:
                retained_groups.append(group_name)
                if not existing.is_ldap_managed:
                    existing.is_ldap_managed = True
                    session.add(existing)
                    ownership_updated = True

        for group in existing_groups:
            if group.is_ldap_managed and group.group_name not in discovered_set:
                _delete_group_authorization_rules(
                    session=session, group_name=group.group_name
                )
                deleted_snapshots.append(
                    (
                        str(group.id),
                        group.group_name,
                        group.model_dump_json(exclude=_SENSITIVE),
                    )
                )
                session.delete(group)
                deleted_groups.append(group.group_name)

        if not created_groups and not deleted_groups:
            if ownership_updated:
                session.commit()
            return {
                "discovered_count": len(discovered_names),
                "created_count": 0,
                "retained_count": len(retained_groups),
                "deleted_count": 0,
                "created_groups": [],
                "deleted_groups": [],
                "config_validation": "unchanged",
                "activation": "unchanged",
                "message": "No LDAP group changes detected.",
            }

        session.flush()

        try:
            config_text = tacacs_configs_crud.generate_tacacs_ng_config(session=session)
            validation = tacacs_configs_crud.validate_config_text(text=config_text)
        except Exception:
            session.rollback()
            raise

        if validation.get("status") != "success":
            session.rollback()
            raise TacacsLdapConfigValidationError(validation)

        session.commit()

        for entity_id, group_name, old_values in deleted_snapshots:
            audit_logs_crud.log_entity_action(
                session=session,
                action="DELETE",
                entity_type="TacacsGroup",
                entity_id=entity_id,
                user_id=actor_user_id,
                user_email=actor_email,
                ip_address=actor_ip,
                user_agent=actor_user_agent,
                old_values=old_values,
                description=f"Automatically deleted LDAP-managed TACACS group '{group_name}' missing from LDAP.",
            )

        sync_res = config_sync.sync_tacacs_config(
            session=session,
            trigger="tacacs_group:sync_ldap",
            restart=True,
        )
        if sync_res.success:
            activation = (
                "unchanged"
                if "already synchronized" in sync_res.message
                else "success"
            )
            activation_message = sync_res.message
        else:
            activation = "failed"
            activation_message = (
                f"LDAP groups were reconciled, but TACACS activation failed: {sync_res.message}"
            )

        log.info(
            "TACACS LDAP sync completed: discovered=%d created=%d retained=%d deleted=%d activation=%s",
            len(discovered_names),
            len(created_groups),
            len(retained_groups),
            len(deleted_groups),
            activation,
        )

        return {
            "discovered_count": len(discovered_names),
            "created_count": len(created_groups),
            "retained_count": len(retained_groups),
            "deleted_count": len(deleted_groups),
            "created_groups": created_groups,
            "deleted_groups": deleted_groups,
            "config_validation": "success",
            "activation": activation,
            "message": activation_message,
        }
