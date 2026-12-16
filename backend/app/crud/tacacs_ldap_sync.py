"""LDAP group discovery for TACACS+.

Uses the existing TACACS MAVIS settings. This module only discovers group
names; it does not assign users, profiles, rulesets, or permissions.
"""

import logging
import os
import re
from urllib.parse import urlparse

from ldap3 import ALL, BASE, LEVEL, SUBTREE, Connection, Server
from ldap3.core.exceptions import LDAPException
from sqlmodel import Session, select

from app.models import Mavis

log = logging.getLogger(__name__)


def _get_mavis_settings(*, session: Session) -> dict[str, str]:
    rows = session.exec(select(Mavis)).all()
    settings = {
        row.mavis_key: os.environ.get(
            f"MAVIS_OVERRIDE_{row.mavis_key}", row.mavis_value
        )
        for row in rows
    }

    required = ("LDAP_HOSTS",)
    missing = [key for key in required if not settings.get(key, "").strip()]
    if missing:
        raise ValueError("Required TACACS LDAP settings are missing.")

    if bool(settings.get("LDAP_USER")) != bool(settings.get("LDAP_PASSWD")):
        raise ValueError("TACACS LDAP bind settings are incomplete.")

    if not settings.get("LDAP_BASE_GROUP", "").strip():
        settings["LDAP_BASE_GROUP"] = settings.get("LDAP_BASE", "")

    if not settings["LDAP_BASE_GROUP"].strip():
        raise ValueError("TACACS LDAP group search base is not configured.")

    return settings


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


def discover_tacacs_ldap_groups(*, session: Session) -> list[str]:
    """Return LDAP group CN values using TACACS MAVIS LDAP settings."""
    settings = _get_mavis_settings(session=session)
    hosts = _parse_ldap_hosts(settings["LDAP_HOSTS"])

    scope_name = settings.get("LDAP_SCOPE_GROUP", "sub").strip().lower()
    scope_map = {"base": BASE, "one": LEVEL, "sub": SUBTREE}
    if scope_name not in scope_map:
        raise ValueError("TACACS LDAP group search scope is invalid.")

    search_base = settings["LDAP_BASE_GROUP"].strip()
    bind_user = settings.get("LDAP_USER") or None
    bind_password = settings.get("LDAP_PASSWD") or None
    skip_starttls = settings.get("LDAP_SKIP_STARTTLS", "0").strip() == "1"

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

            connection.open()
            if connection.socket is None:
                raise LDAPException("LDAP connection could not be opened.")

            if not use_ssl and not skip_starttls:
                if not connection.start_tls():
                    raise LDAPException("LDAP StartTLS negotiation failed.")

            if not connection.bind():
                raise LDAPException("LDAP bind failed.")

            entries = connection.extend.standard.paged_search(
                search_base=search_base,
                search_filter="(&(objectClass=groupOfNames)(cn=*))",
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
                    ):
                        group_names.add(name)

            result = sorted(group_names)
            if not result:
                raise ValueError(
                    "LDAP group search returned no usable group names; "
                    "no synchronization was performed."
                )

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
    raise RuntimeError(
        "Could not discover TACACS LDAP groups. Check the TACACS LDAP "
        "server, bind settings, group base, and network connectivity."
    ) from last_error
