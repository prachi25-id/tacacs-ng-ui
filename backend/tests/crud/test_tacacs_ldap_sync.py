"""Tests for TACACS+ LDAP group discovery and synchronization."""

from unittest.mock import patch

import pytest
from sqlmodel import Session, delete, select

from app.crud import config_sync, tacacs_configs, tacacs_ldap_sync
from app.models import Mavis, TacacsGroup


def _set_mavis(db: Session, entries: dict[str, str]) -> None:
    db.exec(delete(Mavis))
    for key, value in entries.items():
        db.add(Mavis(mavis_key=key, mavis_value=value))
    db.commit()


def test_group_search_filter_handles_mavis_and_ad() -> None:
    assert (
        tacacs_ldap_sync._group_search_filter(
            {"LDAP_FILTER_GROUP": "(&(objectClass=groupOfNames)(member=%s))"}
        )
        == "(&(&(objectClass=groupOfNames))(cn=*))"
    )
    assert (
        tacacs_ldap_sync._group_search_filter({"LDAP_SERVER_TYPE": "AD"})
        == "(&(objectClass=group)(cn=*))"
    )
    assert "posixGroup" in tacacs_ldap_sync._group_search_filter({})


def test_get_mavis_settings_accepts_template_bind_keys(db: Session) -> None:
    _set_mavis(
        db,
        {
            "LDAP_HOSTS": "ldap://192.0.2.10:389",
            "LDAP_BASE": "dc=example,dc=local",
            "LDAP_BINDDN": "cn=admin,dc=example,dc=local",
            "LDAP_BINDPW": "secret",
        },
    )
    parsed = tacacs_ldap_sync._get_mavis_settings(session=db)
    assert parsed["LDAP_USER"] == "cn=admin,dc=example,dc=local"
    assert parsed["LDAP_PASSWD"] == "secret"
    assert parsed["LDAP_BASE_GROUP"] == "dc=example,dc=local"
    assert tacacs_ldap_sync.has_real_ldap_target(session=db) is True


def test_sync_tacacs_ldap_groups_imports_missing_only_and_rolls_back_invalid(
    db: Session,
) -> None:
    existing = TacacsGroup(
        group_name="existing-ldap-grp",
        generate_config=True,
        description="preexisting",
    )
    db.add(existing)
    db.commit()

    with (
        patch.object(
            tacacs_ldap_sync,
            "discover_tacacs_ldap_groups",
            return_value=["existing-ldap-grp", "new-ldap-grp-deferred"],
        ),
    ):
        deferred = tacacs_ldap_sync.sync_tacacs_ldap_groups(session=db)
        assert deferred["created_count"] == 1
        assert deferred["created_groups"] == ["new-ldap-grp-deferred"]
        assert deferred["activation"] == "deferred"

    with (
        patch.object(
            tacacs_ldap_sync,
            "discover_tacacs_ldap_groups",
            return_value=["existing-ldap-grp", "new-ldap-grp"],
        ),
        patch.object(
            tacacs_configs,
            "generate_tacacs_ng_config",
            return_value="# valid config\n",
        ),
        patch.object(
            tacacs_configs,
            "validate_config_text",
            return_value={"status": "error", "message": "syntax error", "line": 1},
        ),
    ):
        with pytest.raises(tacacs_ldap_sync.TacacsLdapConfigValidationError):
            tacacs_ldap_sync.sync_tacacs_ldap_groups(session=db, activate=True)

    assert (
        db.exec(
            select(TacacsGroup).where(TacacsGroup.group_name == "new-ldap-grp")
        ).first()
        is None
    )

    with (
        patch.object(
            tacacs_ldap_sync,
            "discover_tacacs_ldap_groups",
            return_value=["existing-ldap-grp", "new-ldap-grp"],
        ),
        patch.object(
            tacacs_configs,
            "generate_tacacs_ng_config",
            return_value="# valid config\n",
        ),
        patch.object(
            tacacs_configs,
            "validate_config_text",
            return_value={"status": "success", "message": "OK"},
        ),
        patch.object(
            config_sync,
            "sync_tacacs_config",
            return_value=config_sync.SyncResult(
                success=True,
                protocol="tacacs",
                status="in_sync",
                message="TACACS+ configuration validated, applied, and synchronized.",
            ),
        ) as mock_sync,
    ):
        res = tacacs_ldap_sync.sync_tacacs_ldap_groups(session=db, activate=True)
        assert res["created_count"] == 1
        assert res["created_groups"] == ["new-ldap-grp"]
        mock_sync.assert_called_once()
