"""Tests for bidirectional TACACS+ LDAP group discovery and reconciliation."""

from collections.abc import Generator
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, delete, select

from app.core.config import settings
from app.crud import config_sync, tacacs_configs, tacacs_ldap_sync
from app.models import (
    AuditLog,
    Mavis,
    Profile,
    Ruleset,
    RulesetScript,
    RulesetScriptSet,
    TacacsGroup,
)


_TEST_GROUP_NAMES = [
    "net-switches-priv1",
    "net-switches-priv15",
    "ldap-new-group",
    "ldap-deleted-group",
    "manual-local-group",
    "manual-keep-rule",
    "ldap-keep-on-error",
    "ldap-rollback-delete",
    "ldap-rollback-create",
    "e2e-custom-group",
]
_TEST_RULESET_NAMES = ["ldap-sync-test-ruleset", "ldap-rollback-ruleset"]


def _set_mavis(db: Session, entries: dict[str, str]) -> None:
    db.exec(delete(Mavis))
    for key, value in entries.items():
        db.add(Mavis(mavis_key=key, mavis_value=value))
    db.commit()


def _cleanup_groups(db: Session, names: list[str]) -> None:
    for name in names:
        for script in db.exec(
            select(RulesetScript).where(
                RulesetScript.key == "group", RulesetScript.value == name
            )
        ).all():
            db.delete(script)
        grp = db.exec(
            select(TacacsGroup).where(TacacsGroup.group_name == name)
        ).first()
        if grp is not None:
            db.delete(grp)
    db.commit()


@pytest.fixture(autouse=True)
def _restore_mavis_and_test_rows(db: Session) -> Generator[None, None, None]:
    """Ensure running pytest never overwrites or pollutes live MAVIS/Ruleset rows."""
    snapshot = [(row.mavis_key, row.mavis_value) for row in db.exec(select(Mavis)).all()]
    existing_group_names = {
        g.group_name
        for g in db.exec(
            select(TacacsGroup).where(TacacsGroup.group_name.in_(_TEST_GROUP_NAMES))
        ).all()
    }
    try:
        yield
    finally:
        db.rollback()
        _cleanup_groups(
            db, [name for name in _TEST_GROUP_NAMES if name not in existing_group_names]
        )
        for rs_name in _TEST_RULESET_NAMES:
            rs = db.exec(select(Ruleset).where(Ruleset.name == rs_name)).first()
            if rs is not None:
                for script in db.exec(
                    select(RulesetScript).where(RulesetScript.ruleset_id == rs.id)
                ).all():
                    db.delete(script)
                db.delete(rs)
        db.exec(delete(Mavis))
        for key, value in snapshot:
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
        tacacs_ldap_sync._group_search_filter(
            {"LDAP_FILTER_GROUP": "(&(objectClass=groupOfNames)(|(member=%s)(uniqueMember=%s)))"}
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


def test_discover_rejects_unverified_base_dn(db: Session) -> None:
    _set_mavis(
        db,
        {
            "LDAP_HOSTS": "ldap://192.0.2.10:389",
            "LDAP_BASE_GROUP": "ou=Missing,dc=example,dc=local",
            "LDAP_SKIP_STARTTLS": "1",
        },
    )
    mock_conn = MagicMock()
    # Real ldap3.Connection.open() returns None and sets closed = False.
    mock_conn.open.return_value = None
    mock_conn.closed = False
    mock_conn.bind.return_value = True
    mock_conn.search.return_value = False
    mock_conn.result = {"result": 32, "description": "noSuchObject"}

    with (
        patch.object(tacacs_ldap_sync, "Server"),
        patch.object(tacacs_ldap_sync, "Connection", return_value=mock_conn),
    ):
        with pytest.raises(tacacs_ldap_sync.TacacsLdapDiscoveryError):
            tacacs_ldap_sync.discover_tacacs_ldap_groups(session=db)


def test_discover_plain_ldap_handles_open_none_and_skips_unrequested_starttls(
    db: Session,
) -> None:
    _set_mavis(
        db,
        {
            "LDAP_HOSTS": "ldap://192.0.2.10:389",
            "LDAP_BASE_GROUP": "ou=groups,dc=example,dc=local",
            "LDAP_BINDDN": "cn=admin,dc=example,dc=local",
            "LDAP_BINDPW": "secret",
        },
    )
    mock_conn = MagicMock()
    mock_conn.open.return_value = None
    mock_conn.closed = False
    mock_conn.bind.return_value = True
    mock_conn.search.return_value = True
    mock_conn.result = {"result": 0, "description": "success"}
    mock_conn.extend.standard.paged_search.return_value = iter(
        [
            {"type": "searchResEntry", "attributes": {"cn": ["net-switches-priv15"]}},
            {"type": "searchResEntry", "attributes": {"cn": "net-switches-priv1"}},
        ]
    )

    with (
        patch.object(tacacs_ldap_sync, "Server"),
        patch.object(tacacs_ldap_sync, "Connection", return_value=mock_conn),
    ):
        groups = tacacs_ldap_sync.discover_tacacs_ldap_groups(session=db)

    assert groups == ["net-switches-priv1", "net-switches-priv15"]
    mock_conn.start_tls.assert_not_called()


def test_discover_requires_starttls_when_explicitly_enabled(db: Session) -> None:
    _set_mavis(
        db,
        {
            "LDAP_HOSTS": "ldap://192.0.2.10:389",
            "LDAP_BASE_GROUP": "ou=groups,dc=example,dc=local",
            "USE_TLS": "1",
        },
    )
    mock_conn = MagicMock()
    mock_conn.open.return_value = None
    mock_conn.closed = False
    mock_conn.start_tls.return_value = False

    with (
        patch.object(tacacs_ldap_sync, "Server"),
        patch.object(tacacs_ldap_sync, "Connection", return_value=mock_conn),
    ):
        with pytest.raises(tacacs_ldap_sync.TacacsLdapDiscoveryError):
            tacacs_ldap_sync.discover_tacacs_ldap_groups(session=db)

    mock_conn.start_tls.assert_called_once()


def test_discover_fails_when_connection_remains_closed(db: Session) -> None:
    _set_mavis(
        db,
        {
            "LDAP_HOSTS": "ldap://192.0.2.10:389",
            "LDAP_BASE_GROUP": "ou=groups,dc=example,dc=local",
        },
    )
    mock_conn = MagicMock()
    mock_conn.open.return_value = None
    mock_conn.closed = True

    with (
        patch.object(tacacs_ldap_sync, "Server"),
        patch.object(tacacs_ldap_sync, "Connection", return_value=mock_conn),
    ):
        with pytest.raises(tacacs_ldap_sync.TacacsLdapDiscoveryError):
            tacacs_ldap_sync.discover_tacacs_ldap_groups(session=db)


def test_bidirectional_reconcile_import_retain_delete_and_cleanup(
    db: Session,
) -> None:
    names = [
        "net-switches-priv1",
        "net-switches-priv15",
        "ldap-new-group",
        "ldap-deleted-group",
        "manual-local-group",
        "manual-keep-rule",
    ]
    _cleanup_groups(db, names)

    # Ensure shared profile and ruleset exist.
    shared_profile = db.exec(
        select(Profile).where(Profile.name == "tacacs_read_only_profile")
    ).first()
    if shared_profile is None:
        shared_profile = Profile(name="tacacs_read_only_profile", action="permit")
        db.add(shared_profile)
        db.flush()

    ruleset = db.exec(
        select(Ruleset).where(Ruleset.name == "ldap-sync-test-ruleset")
    ).first()
    if ruleset is None:
        ruleset = Ruleset(
            name="ldap-sync-test-ruleset", enabled="yes", action="deny"
        )
        db.add(ruleset)
        db.flush()

    # Pre-existing LDAP groups (initially is_ldap_managed=False until confirmed in LDAP).
    db.add(
        TacacsGroup(
            group_name="net-switches-priv1",
            generate_config=True,
            is_ldap_managed=False,
        )
    )
    db.add(
        TacacsGroup(
            group_name="net-switches-priv15",
            generate_config=True,
            is_ldap_managed=False,
        )
    )
    # Previously synced LDAP-managed group that has now been deleted from LDAP.
    deleted_grp = TacacsGroup(
        group_name="ldap-deleted-group",
        generate_config=True,
        is_ldap_managed=True,
        description="Synced from LDAP",
    )
    db.add(deleted_grp)
    # Manually created group (must never be deleted).
    db.add(
        TacacsGroup(
            group_name="manual-local-group",
            generate_config=True,
            is_ldap_managed=False,
            description="Manual admin group",
        )
    )
    db.flush()

    # Matching authorization rule + child RulesetScriptSet for the deleted LDAP group.
    deleted_script = RulesetScript(
        condition="if",
        key="group",
        value="ldap-deleted-group",
        action="permit",
        ruleset_id=ruleset.id,
    )
    db.add(deleted_script)
    db.flush()
    db.add(
        RulesetScriptSet(
            key="profile",
            value="tacacs_read_only_profile",
            rulesetscript_id=deleted_script.id,
        )
    )

    # Unrelated authorization rule that must remain untouched.
    keep_script = RulesetScript(
        condition="if",
        key="group",
        value="manual-keep-rule",
        action="permit",
        ruleset_id=ruleset.id,
    )
    db.add(keep_script)
    db.flush()
    db.add(
        RulesetScriptSet(
            key="profile",
            value="tacacs_read_only_profile",
            rulesetscript_id=keep_script.id,
        )
    )
    db.commit()

    sync_result = config_sync.SyncResult(
        success=True,
        protocol="tacacs",
        status="in_sync",
        message="TACACS+ configuration validated, applied, and synchronized.",
    )

    with (
        patch.object(
            tacacs_ldap_sync,
            "discover_tacacs_ldap_groups",
            return_value=[
                "net-switches-priv1",
                "net-switches-priv15",
                "ldap-new-group",
            ],
        ),
        patch.object(
            tacacs_configs,
            "validate_config_text",
            return_value={"status": "success", "message": "OK"},
        ) as mock_validate,
        patch.object(
            config_sync,
            "sync_tacacs_config",
            return_value=sync_result,
        ) as mock_sync,
    ):
        res = tacacs_ldap_sync.sync_tacacs_ldap_groups(session=db)

        assert res["discovered_count"] == 3
        assert res["created_count"] == 1
        assert res["retained_count"] == 2
        assert res["deleted_count"] == 1
        assert res["created_groups"] == ["ldap-new-group"]
        assert res["deleted_groups"] == ["ldap-deleted-group"]
        assert res["config_validation"] == "success"
        assert res["activation"] == "success"
        mock_validate.assert_called_once()
        mock_sync.assert_called_once()

        # 1. New LDAP group imported with is_ldap_managed=True.
        new_grp = db.exec(
            select(TacacsGroup).where(TacacsGroup.group_name == "ldap-new-group")
        ).first()
        assert new_grp is not None
        assert new_grp.is_ldap_managed is True

        # 2. Existing LDAP groups retained and promoted to is_ldap_managed=True.
        for name in ("net-switches-priv1", "net-switches-priv15"):
            grp = db.exec(
                select(TacacsGroup).where(TacacsGroup.group_name == name)
            ).first()
            assert grp is not None
            assert grp.is_ldap_managed is True

        # 3. Deleted LDAP group removed & audit logged.
        assert (
            db.exec(
                select(TacacsGroup).where(
                    TacacsGroup.group_name == "ldap-deleted-group"
                )
            ).first()
            is None
        )
        audit = db.exec(
            select(AuditLog)
            .where(
                AuditLog.action == "DELETE",
                AuditLog.entity_type == "TacacsGroup",
                AuditLog.entity_id == str(deleted_grp.id),
            )
        ).first()
        assert audit is not None

        # 4. Manual group preserved.
        manual_grp = db.exec(
            select(TacacsGroup).where(TacacsGroup.group_name == "manual-local-group")
        ).first()
        assert manual_grp is not None
        assert manual_grp.is_ldap_managed is False

        # 5. Deleted group's RulesetScript + RulesetScriptSet removed; unrelated & Ruleset kept.
        assert (
            db.exec(
                select(RulesetScript).where(
                    RulesetScript.key == "group",
                    RulesetScript.value == "ldap-deleted-group",
                )
            ).first()
            is None
        )
        assert (
            db.exec(
                select(RulesetScriptSet).where(
                    RulesetScriptSet.rulesetscript_id == deleted_script.id
                )
            ).first()
            is None
        )
        assert db.get(Ruleset, ruleset.id) is not None
        assert db.get(RulesetScript, keep_script.id) is not None

        # 6. Shared profile preserved.
        assert (
            db.exec(
                select(Profile).where(Profile.name == "tacacs_read_only_profile")
            ).first()
            is not None
        )

    # 10. Repeated sync with no changes does not validate or restart TACACS unnecessarily.
    with (
        patch.object(
            tacacs_ldap_sync,
            "discover_tacacs_ldap_groups",
            return_value=[
                "net-switches-priv1",
                "net-switches-priv15",
                "ldap-new-group",
            ],
        ),
        patch.object(tacacs_configs, "validate_config_text") as mock_validate_noop,
        patch.object(config_sync, "sync_tacacs_config") as mock_sync_noop,
    ):
        noop = tacacs_ldap_sync.sync_tacacs_ldap_groups(session=db)
        assert noop["created_count"] == 0
        assert noop["retained_count"] == 3
        assert noop["deleted_count"] == 0
        assert noop["activation"] == "unchanged"
        mock_validate_noop.assert_not_called()
        mock_sync_noop.assert_not_called()


def test_ldap_failure_does_not_delete_groups(db: Session) -> None:
    _cleanup_groups(db, ["ldap-keep-on-error"])
    db.add(
        TacacsGroup(
            group_name="ldap-keep-on-error",
            generate_config=True,
            is_ldap_managed=True,
        )
    )
    db.commit()

    with patch.object(
        tacacs_ldap_sync,
        "discover_tacacs_ldap_groups",
        side_effect=tacacs_ldap_sync.TacacsLdapDiscoveryError("LDAP down"),
    ):
        with pytest.raises(tacacs_ldap_sync.TacacsLdapDiscoveryError):
            tacacs_ldap_sync.sync_tacacs_ldap_groups(session=db)

    assert (
        db.exec(
            select(TacacsGroup).where(TacacsGroup.group_name == "ldap-keep-on-error")
        ).first()
        is not None
    )


def test_invalid_tacacs_config_rolls_back_db_changes(db: Session) -> None:
    _cleanup_groups(db, ["ldap-rollback-delete", "ldap-rollback-create"])

    ruleset = db.exec(
        select(Ruleset).where(Ruleset.name == "ldap-rollback-ruleset")
    ).first()
    if ruleset is None:
        ruleset = Ruleset(name="ldap-rollback-ruleset", enabled="yes", action="deny")
        db.add(ruleset)
        db.flush()

    db.add(
        TacacsGroup(
            group_name="ldap-rollback-delete",
            generate_config=True,
            is_ldap_managed=True,
        )
    )
    db.flush()
    script = RulesetScript(
        condition="if",
        key="group",
        value="ldap-rollback-delete",
        action="permit",
        ruleset_id=ruleset.id,
    )
    db.add(script)
    db.commit()

    with (
        patch.object(
            tacacs_ldap_sync,
            "discover_tacacs_ldap_groups",
            return_value=["ldap-rollback-create"],
        ),
        patch.object(
            tacacs_configs,
            "validate_config_text",
            return_value={"status": "error", "message": "syntax error", "line": 1},
        ),
    ):
        with pytest.raises(tacacs_ldap_sync.TacacsLdapConfigValidationError):
            tacacs_ldap_sync.sync_tacacs_ldap_groups(session=db)

    assert (
        db.exec(
            select(TacacsGroup).where(TacacsGroup.group_name == "ldap-rollback-create")
        ).first()
        is None
    )
    assert (
        db.exec(
            select(TacacsGroup).where(TacacsGroup.group_name == "ldap-rollback-delete")
        ).first()
        is not None
    )
    assert db.get(RulesetScript, script.id) is not None


def test_standby_node_skips_reconciliation(db: Session) -> None:
    with (
        patch.object(settings, "NODE_ROLE", "standby"),
        patch.object(tacacs_ldap_sync, "discover_tacacs_ldap_groups") as mock_discover,
    ):
        res = tacacs_ldap_sync.sync_tacacs_ldap_groups(session=db)
        assert res["activation"] == "skipped"
        assert res["created_count"] == 0
        assert res["deleted_count"] == 0
        mock_discover.assert_not_called()


def test_sync_ldap_endpoint_reports_counts(
    client: TestClient,
    superuser_token_headers: dict[str, str],
) -> None:
    payload = {
        "discovered_count": 2,
        "created_count": 1,
        "retained_count": 1,
        "deleted_count": 1,
        "created_groups": ["ep-created"],
        "deleted_groups": ["ep-deleted"],
        "config_validation": "success",
        "activation": "success",
        "message": "TACACS+ configuration validated, applied, and synchronized.",
    }
    with patch(
        "app.api.routes.tacacs_groups.sync_tacacs_ldap_groups_crud",
        return_value=payload,
    ):
        resp = client.post(
            f"{settings.API_V1_STR}/tacacs_groups/sync-ldap",
            headers=superuser_token_headers,
        )
    assert resp.status_code == 200
    body = resp.json()
    for key in (
        "discovered_count",
        "created_count",
        "retained_count",
        "deleted_count",
        "created_groups",
        "deleted_groups",
        "config_validation",
        "activation",
        "message",
    ):
        assert key in body


def test_tacacs_ldap_config_crud_endpoints(
    client: TestClient,
    db: Session,
    superuser_token_headers: dict[str, str],
) -> None:
    _set_mavis(
        db,
        {
            "LDAP_BINDDN": "cn=legacy,dc=example,dc=local",
            "LDAP_BINDPW": "legacy-pw",
        },
    )
    payload = {
        "ldap_url": "ldap://192.0.2.20:389",
        "bind_dn": "cn=admin,dc=example,dc=local",
        "bind_password": "top-secret-password",
        "base_dn": "dc=example,dc=local",
        "user_search_base": "ou=People,dc=example,dc=local",
        "user_filter": "(uid={username})",
        "username_attribute": "uid",
        "group_search_base": "ou=Groups,dc=example,dc=local",
        "group_filter": "(objectClass=groupOfNames)",
        "group_member_attribute": "member",
        "group_name_attribute": "cn",
        "use_ssl": False,
        "start_tls": False,
        "enabled": True,
    }
    sync_ok = config_sync.SyncResult(
        success=True,
        protocol="tacacs",
        status="in_sync",
        message="Synchronized",
    )

    with patch.object(config_sync, "sync_tacacs_config", return_value=sync_ok) as mock_sync:
        put_resp = client.put(
            f"{settings.API_V1_STR}/mavises/ldap/config",
            headers=superuser_token_headers,
            json=payload,
        )
    assert put_resp.status_code == 200
    mock_sync.assert_called_once()
    saved = put_resp.json()
    assert saved["configured"] is True
    assert saved["password_is_set"] is True
    assert "bind_password" not in saved
    assert saved["ldap_url"] == "ldap://192.0.2.20:389"
    assert saved["user_search_base"] == "ou=People,dc=example,dc=local"
    assert saved["user_filter"] == "(uid={username})"
    assert saved["group_search_base"] == "ou=Groups,dc=example,dc=local"
    assert saved["group_member_attribute"] == "member"
    assert saved["group_name_attribute"] == "cn"
    assert saved["enabled"] is True

    # MAVIS table stores %s for mavis_tacplus-ng_ldap.pl compatibility and cleans legacy aliases.
    mavis_rows = {row.mavis_key: row.mavis_value for row in db.exec(select(Mavis)).all()}
    assert mavis_rows["LDAP_FILTER"] == "(uid=%s)"
    assert mavis_rows["LDAP_USER"] == "cn=admin,dc=example,dc=local"
    assert mavis_rows["LDAP_PASSWD"] == "top-secret-password"
    assert "LDAP_BINDDN" not in mavis_rows
    assert "LDAP_BINDPW" not in mavis_rows

    # Subsequent save with blank password keeps saved password.
    second_payload = {**payload, "bind_password": "", "start_tls": True}
    with patch.object(config_sync, "sync_tacacs_config", return_value=sync_ok):
        put2 = client.put(
            f"{settings.API_V1_STR}/mavises/ldap/config",
            headers=superuser_token_headers,
            json=second_payload,
        )
    assert put2.status_code == 200
    assert put2.json()["start_tls"] is True
    mavis_rows = {row.mavis_key: row.mavis_value for row in db.exec(select(Mavis)).all()}
    assert mavis_rows["LDAP_PASSWD"] == "top-secret-password"
    assert mavis_rows["USE_TLS"] == "1"

    get_resp = client.get(
        f"{settings.API_V1_STR}/mavises/ldap/config",
        headers=superuser_token_headers,
    )
    assert get_resp.status_code == 200
    assert get_resp.json()["start_tls"] is True

    # Reject invalid combinations (use_ssl + start_tls).
    bad_resp = client.put(
        f"{settings.API_V1_STR}/mavises/ldap/config",
        headers=superuser_token_headers,
        json={**payload, "use_ssl": True, "start_tls": True},
    )
    assert bad_resp.status_code == 422


def test_tacacs_ldap_browse_and_test_endpoints(
    client: TestClient,
    db: Session,
    superuser_token_headers: dict[str, str],
) -> None:
    _set_mavis(
        db,
        {
            "LDAP_HOSTS": "ldap://192.0.2.20:389",
            "LDAP_USER": "cn=admin,dc=example,dc=local",
            "LDAP_PASSWD": "secret",
            "LDAP_BASE": "dc=example,dc=local",
            "LDAP_BASE_USER": "ou=People,dc=example,dc=local",
            "LDAP_FILTER": "(uid=%s)",
            "LDAP_USER_NAME_ATTR": "uid",
            "LDAP_BASE_GROUP": "ou=Groups,dc=example,dc=local",
            "LDAP_FILTER_GROUP": "(objectClass=groupOfNames)",
            "LDAP_GROUP_MEMBER_ATTR": "member",
            "LDAP_GROUP_NAME_ATTR": "cn",
            "LDAP_SKIP_STARTTLS": "1",
            "LDAP_SYNC_ENABLED": "1",
        },
    )

    user_entry = SimpleNamespace(
        entry_dn="uid=alice,ou=People,dc=example,dc=local",
        uid=SimpleNamespace(value="alice"),
        cn=SimpleNamespace(value="Alice"),
        mail=SimpleNamespace(value="alice@example.local"),
    )
    group_entry = SimpleNamespace(
        entry_dn="cn=e2e-custom-group,ou=Groups,dc=example,dc=local",
        cn=SimpleNamespace(value="e2e-custom-group"),
        member=SimpleNamespace(values=["uid=alice,ou=People,dc=example,dc=local"]),
    )

    mock_conn = MagicMock()
    mock_conn.open.return_value = None
    mock_conn.closed = False
    mock_conn.bind.return_value = True
    mock_conn.search.return_value = True
    mock_conn.result = {"result": 0, "description": "success"}

    with (
        patch.object(tacacs_ldap_sync, "Server"),
        patch.object(tacacs_ldap_sync, "Connection", return_value=mock_conn),
    ):
        test_resp = client.post(
            f"{settings.API_V1_STR}/mavises/ldap/test",
            headers=superuser_token_headers,
        )
        assert test_resp.status_code == 200
        assert test_resp.json()["status"] == "success"

        mock_conn.entries = [user_entry]
        users_resp = client.get(
            f"{settings.API_V1_STR}/mavises/ldap/users",
            headers=superuser_token_headers,
        )
        assert users_resp.status_code == 200
        assert users_resp.json()["data"][0]["username"] == "alice"

        mock_conn.entries = [group_entry]
        groups_resp = client.get(
            f"{settings.API_V1_STR}/mavises/ldap/groups",
            headers=superuser_token_headers,
        )
        assert groups_resp.status_code == 200
        assert groups_resp.json()["data"][0]["name"] == "e2e-custom-group"
        assert groups_resp.json()["data"][0]["member_count"] == 1


def test_custom_group_name_attr_and_disabled_sync(db: Session) -> None:
    _set_mavis(
        db,
        {
            "LDAP_HOSTS": "ldap://192.0.2.20:389",
            "LDAP_BASE_GROUP": "ou=Groups,dc=example,dc=local",
            "LDAP_FILTER_GROUP": "(objectClass=group)",
            "LDAP_GROUP_NAME_ATTR": "samAccountName",
            "LDAP_SYNC_ENABLED": "0",
        },
    )
    assert tacacs_ldap_sync.has_real_ldap_target(session=db) is False

    mock_conn = MagicMock()
    mock_conn.open.return_value = None
    mock_conn.closed = False
    mock_conn.bind.return_value = True
    mock_conn.search.return_value = True
    mock_conn.result = {"result": 0, "description": "success"}
    mock_conn.extend.standard.paged_search.return_value = iter(
        [{"type": "searchResEntry", "attributes": {"sAMAccountName": ["e2e-custom-group"]}}]
    )

    with (
        patch.object(tacacs_ldap_sync, "Server"),
        patch.object(tacacs_ldap_sync, "Connection", return_value=mock_conn),
    ):
        assert tacacs_ldap_sync.discover_tacacs_ldap_groups(session=db) == [
            "e2e-custom-group"
        ]


def test_manual_delete_group_endpoint_cleans_authorization_rules(
    client: TestClient,
    db: Session,
    superuser_token_headers: dict[str, str],
) -> None:
    _cleanup_groups(db, ["manual-keep-rule"])
    ruleset = db.exec(
        select(Ruleset).where(Ruleset.name == "ldap-sync-test-ruleset")
    ).first()
    if ruleset is None:
        ruleset = Ruleset(name="ldap-sync-test-ruleset", enabled="yes", action="deny")
        db.add(ruleset)
        db.flush()

    grp = TacacsGroup(group_name="manual-keep-rule", generate_config=True)
    db.add(grp)
    db.flush()
    script = RulesetScript(
        condition="if",
        key="group",
        value="manual-keep-rule",
        action="permit",
        ruleset_id=ruleset.id,
    )
    db.add(script)
    db.commit()

    sync_ok = config_sync.SyncResult(
        success=True,
        protocol="tacacs",
        status="in_sync",
        message="Synchronized",
    )
    with patch.object(config_sync, "sync_tacacs_config", return_value=sync_ok):
        resp = client.delete(
            f"{settings.API_V1_STR}/tacacs_groups/{grp.id}",
            headers=superuser_token_headers,
        )
    assert resp.status_code == 200
    assert db.get(RulesetScript, script.id) is None
