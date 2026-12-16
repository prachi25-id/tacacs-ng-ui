"""LDAP group discovery and synchronization for TACACS+.

Uses the existing TACACS MAVIS settings. Discovers LDAP group names and
imports missing TacacsGroup rows without modifying existing profile/ruleset
mappings.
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
from typing import Any
from urllib.parse import urlparse

from ldap3 import ALL, BASE, LEVEL, SUBTREE, Connection, Server
from ldap3.core.exceptions import LDAPException
from sqlmodel import Session, select

from app.core.config import settings as app_settings
from app.crud import config_sync
from app.crud import tacacs_configs as tacacs_configs_crud
from app.models import Mavis, TacacsGroup

try:
    import fcntl
except ImportError:  # Windows fallback for local dev/unit tests
    fcntl = None  # type: ignore[assignment]

log = logging.getLogger(__name__)

_PLACEHOLDER_HOSTS = frozenset({"ipa.example.com", "dc.example.com", "ldap.example.com"})
_LDAP_SYNC_LOCK = threading.RLock()
_LOCKS_DIR = Path(tempfile.gettempdir()) / "iq-nac-sync-locks"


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


def _get_mavis_settings(*, session: Session) -> dict[str, str]:
    rows = session.exec(select(Mavis)).all()
    mavis_settings = {
        row.mavis_key: os.environ.get(
            f"MAVIS_OVERRIDE_{row.mavis_key}", row.mavis_value
        )
        for row in rows
    }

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

    if not mavis_settings["LDAP_BASE_GROUP"].strip():
        raise ValueError("TACACS LDAP group search base is not configured.")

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


def _group_search_filter(mavis_settings: dict[str, str]) -> str:
    """Build a directory-compatible LDAP group discovery filter."""
    raw_filter = mavis_settings.get("LDAP_FILTER_GROUP", "").strip()
    if raw_filter:
        # Remove user-membership placeholder clauses like (member=%s) for full-group listing.
        cleaned = re.sub(r"\([^()]*%s[^()]*\)", "", raw_filter).strip()
        if cleaned and cleaned not in {"(&)", "(|)"}:
            return cleaned if "(cn=" in cleaned.lower() else f"(&{cleaned}(cn=*))"

    server_type = mavis_settings.get("LDAP_SERVER_TYPE", "").strip().lower()
    if server_type in {"ad", "active_directory"}:
        return "(&(objectClass=group)(cn=*))"

    return (
        "(&(|(objectClass=groupOfNames)(objectClass=groupOfUniqueNames)"
        "(objectClass=group)(objectClass=posixGroup))(cn=*))"
    )


def has_real_ldap_target(*, session: Session) -> bool:
    """Return True when MAVIS LDAP is configured with a non-example host."""
    try:
        mavis_settings = _get_mavis_settings(session=session)
        hosts = _parse_ldap_hosts(mavis_settings["LDAP_HOSTS"])
    except ValueError:
        return False
    return any(host.lower() not in _PLACEHOLDER_HOSTS for host, _, _ in hosts)


def discover_tacacs_ldap_groups(*, session: Session) -> list[str]:
    """Return LDAP group CN values using TACACS MAVIS LDAP settings."""
    mavis_settings = _get_mavis_settings(session=session)
    hosts = _parse_ldap_hosts(mavis_settings["LDAP_HOSTS"])

    scope_name = mavis_settings.get("LDAP_SCOPE_GROUP", "sub").strip().lower()
    scope_map = {"base": BASE, "one": LEVEL, "sub": SUBTREE}
    if scope_name not in scope_map:
        raise ValueError("TACACS LDAP group search scope is invalid.")

    search_base = mavis_settings["LDAP_BASE_GROUP"].strip()
    search_filter = _group_search_filter(mavis_settings)
    bind_user = mavis_settings.get("LDAP_USER") or None
    bind_password = mavis_settings.get("LDAP_PASSWD") or None
    skip_starttls = mavis_settings.get("LDAP_SKIP_STARTTLS", "0").strip() == "1"
    require_prefix = mavis_settings.get("REQUIRE_TACACS_GROUP_PREFIX", "0").strip() == "1"
    group_prefix = mavis_settings.get("TACACS_GROUP_PREFIX", "").strip()

    last_error: Exception | None = None

    for hostname, port, use_ssl in hosts:
        connection = None
        try:
            server = Server(
                hostname,
                port=port,
                use_ssl=use_ssl,
                get_info=ALL,
                connect_timeout=5,
            )
            connection = Connection(
                server,
                user=bind_user,
                password=bind_password,
                auto_bind=False,
                receive_timeout=15,
            )

            if not connection.open():
                raise LDAPException("LDAP connection could not be opened.")

            if not use_ssl and not skip_starttls:
                if not connection.start_tls():
                    raise LDAPException("LDAP StartTLS negotiation failed.")

            if not connection.bind():
                raise LDAPException("LDAP bind failed.")

            entries = connection.extend.standard.paged_search(
                search_base=search_base,
                search_filter=search_filter,
                search_scope=scope_map[scope_name],
                attributes=["cn"],
                paged_size=500,
                generator=True,
            )

            group_names: set[str] = set()
            for entry in entries:
                if entry.get("type") != "searchResEntry":
                    continue

                attributes = entry.get("attributes", {})
                values = attributes.get("cn", [])
                if isinstance(values, str):
                    values = [values]

                for value in values:
                    name = str(value).strip()
                    if (
                        name
                        and len(name) <= 255
                        and not re.search(r'[\r\n{}"]', name)
                        and (not require_prefix or not group_prefix or name.startswith(group_prefix))
                    ):
                        group_names.add(name)

            result = sorted(group_names)
            log.info("Discovered %d TACACS LDAP groups.", len(result))
            return result

        except (LDAPException, OSError, ValueError) as exc:
            last_error = exc
            log.warning(
                "TACACS LDAP group discovery failed against %s:%s.",
                hostname,
                port,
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


def sync_tacacs_ldap_groups(
    *, session: Session, activate: bool = False
) -> dict[str, Any]:
    """Discover LDAP groups and import missing TacacsGroup rows."""
    if app_settings.NODE_ROLE == "standby":
        return {
            "discovered_count": 0,
            "created_count": 0,
            "existing_count": 0,
            "created_groups": [],
            "config_validation": "skipped",
            "activation": "skipped",
            "message": "Skipped LDAP group sync on standby node.",
        }

    with _ldap_sync_lock():
        try:
            discovered_names = discover_tacacs_ldap_groups(session=session)
        except Exception as exc:
            session.rollback()
            raise TacacsLdapDiscoveryError(str(exc)) from exc

        existing_names = set(session.exec(select(TacacsGroup.group_name)).all())
        discovered_names = sorted(set(discovered_names))
        new_names = [name for name in discovered_names if name not in existing_names]

        if not new_names:
            return {
                "discovered_count": len(discovered_names),
                "created_count": 0,
                "existing_count": len(discovered_names),
                "created_groups": [],
                "config_validation": "unchanged" if activate else "deferred",
                "activation": "unchanged" if activate else "deferred",
                "message": "No new LDAP groups to import.",
            }

        for group_name in new_names:
            session.add(
                TacacsGroup(
                    group_name=group_name,
                    generate_config=True,
                    description="Synced from LDAP",
                )
            )

        if not activate:
            session.commit()
            return {
                "discovered_count": len(discovered_names),
                "created_count": len(new_names),
                "existing_count": len(discovered_names) - len(new_names),
                "created_groups": new_names,
                "config_validation": "deferred",
                "activation": "deferred",
                "message": (
                    "LDAP groups imported successfully. TACACS configuration was not "
                    "validated or activated. Assign profiles to groups before the next "
                    "TACACS configuration synchronization."
                ),
            }

        session.flush()

        config_text = tacacs_configs_crud.generate_tacacs_ng_config(session=session)
        validation = tacacs_configs_crud.validate_config_text(text=config_text)
        if validation.get("status") != "success":
            session.rollback()
            raise TacacsLdapConfigValidationError(validation)

        session.commit()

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
                f"LDAP groups were saved, but TACACS activation failed: {sync_res.message}"
            )

        return {
            "discovered_count": len(discovered_names),
            "created_count": len(new_names),
            "existing_count": len(discovered_names) - len(new_names),
            "created_groups": new_names,
            "config_validation": "success",
            "activation": activation,
            "message": activation_message,
        }
