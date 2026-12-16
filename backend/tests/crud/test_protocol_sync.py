"""Tests for centralized TACACS+ and RADIUS configuration generation and sync."""

from pathlib import Path
from unittest.mock import patch

import pytest
from passlib.hash import sha512_crypt
from sqlmodel import Session, select

from app.core.security import encrypt_secret
from app.crud import config_sync, radius_configs, tacacs_configs, tacacs_users
from app.models import (
    Host,
    ProtocolSyncState,
    RadiusGroup,
    RadiusReplyAttribute,
    RadiusUser,
    RadiusUserGroup,
    TacacsGroup,
    TacacsNgSetting,
    TacacsUser,
    TacacsUserCreate,
    TacacsUserUpdate,
)
from tests.utils.utils import random_lower_string


def _uniq(prefix: str) -> str:
    return f"{prefix}-{random_lower_string()[:8]}"


def _ensure_tacacs_settings(db: Session) -> None:
    if not db.exec(select(TacacsNgSetting)).first():
        db.add(
            TacacsNgSetting(
                ipv4_enabled=True,
                ipv4_address="0.0.0.0",
                ipv4_port=49,
                instances_min=1,
                instances_max=5,
                background=False,
                access_logfile_destination="/var/log/tacacs/access.log",
                authentication_logfile_destination="/var/log/tacacs/auth.log",
                authorization_logfile_destination="/var/log/tacacs/authz.log",
                accounting_logfile_destination="/var/log/tacacs/acct.log",
            )
        )
        db.commit()


def test_tacacs_update_empty_password_preserves_existing(db: Session) -> None:
    username = _uniq("u")
    user = tacacs_users.create_tacacs_user(
        session=db,
        user_create=TacacsUserCreate(
            username=username,
            password_type="crypt",
            member="netadmin",
            password="InitialPassword1!",
        ),
    )
    original_hash = user.password
    try:
        updated = tacacs_users.update_tacacs_user(
            session=db,
            db_user=user,
            user_in=TacacsUserUpdate(member="readonly", password=""),
        )
        assert updated.member == "readonly"
        assert updated.password == original_hash
        assert sha512_crypt.verify("InitialPassword1!", updated.password or "")

        mavis_user = tacacs_users.update_tacacs_user(
            session=db,
            db_user=updated,
            user_in=TacacsUserUpdate(password_type="mavis"),
        )
        assert mavis_user.password is None
    finally:
        db.delete(user)
        db.commit()


def test_tacacs_config_generation_local_ldap_and_escaping(db: Session) -> None:
    _ensure_tacacs_settings(db)
    grp_name = _uniq("grp")
    host_name = _uniq("sw")
    local_user = _uniq("loc")
    ldap_user = _uniq("ldap")

    grp = TacacsGroup(group_name=grp_name, generate_config=True)
    host = Host(
        name=host_name,
        ipv4_address="192.168.1.89",
        secret_key='key"with\\slash',
        generate_config=True,
    )
    u_local = tacacs_users.create_tacacs_user(
        session=db,
        user_create=TacacsUserCreate(
            username=local_user,
            password_type="clear",
            password='pw"1',
            member=grp_name,
            generate_config=True,
        ),
    )
    u_ldap = tacacs_users.create_tacacs_user(
        session=db,
        user_create=TacacsUserCreate(
            username=ldap_user,
            password_type="mavis",
            member=grp_name,
            generate_config=True,
        ),
    )
    db.add(grp)
    db.add(host)
    db.commit()

    try:
        cfg = tacacs_configs.generate_tacacs_ng_config(session=db)
        assert f'key = "key\\"with\\\\slash"' in cfg
        assert f"address = 192.168.1.89" in cfg
        assert f"user {local_user} {{" in cfg
        assert 'password login = clear "pw\\"1"' in cfg
        assert "password pap = login" in cfg
        assert f"user {ldap_user} {{" in cfg
        assert "password login = mavis" in cfg
    finally:
        db.delete(u_local)
        db.delete(u_ldap)
        db.delete(host)
        db.delete(grp)
        db.commit()


def test_radius_users_file_compiles_group_attributes_without_accept_bypass(
    db: Session,
) -> None:
    uname = _uniq("raduser")
    disabled_name = _uniq("raddisabled")
    gname = _uniq("radgrp")

    grp = RadiusGroup(name=gname, enabled=True)
    usr = RadiusUser(
        username=uname,
        encrypted_password=encrypt_secret("Secret#123"),
        enabled=True,
    )
    disabled_usr = RadiusUser(
        username=disabled_name,
        encrypted_password=encrypt_secret("Secret#123"),
        enabled=False,
    )
    db.add(grp)
    db.add(usr)
    db.add(disabled_usr)
    db.commit()
    db.refresh(grp)
    db.refresh(usr)

    membership = RadiusUserGroup(user_id=usr.id, group_id=grp.id)
    grp_reply = RadiusReplyAttribute(
        group_id=grp.id,
        attribute="Aruba-Priv-Admin-User",
        operator=":=",
        value="10",
    )
    usr_reply = RadiusReplyAttribute(
        user_id=usr.id,
        attribute="Service-Type",
        operator=":=",
        value="Administrative-User",
    )
    db.add(membership)
    db.add(grp_reply)
    db.add(usr_reply)
    db.commit()

    try:
        users_text = radius_configs.generate_users_file(session=db)
        assert "Auth-Type := Accept" not in users_text
        assert f'"{uname}" Cleartext-Password := "Secret#123"' in users_text
        assert 'Aruba-Priv-Admin-User := "10"' in users_text
        assert 'Service-Type := "Administrative-User"' in users_text
        assert f'Class += "{gname}"' in users_text
        assert disabled_name not in users_text
    finally:
        db.delete(usr_reply)
        db.delete(grp_reply)
        db.delete(membership)
        db.delete(disabled_usr)
        db.delete(usr)
        db.delete(grp)
        db.commit()


def test_radius_ldap_default_policy_coexistence() -> None:
    fresh_default = "authorize {\n    files\n    -ldap\n    pap\n}\n"

    enabled_out = radius_configs._install_ldap_group_policy_call(
        fresh_default, ldap_enabled=True
    )
    assert "if (!&control:Cleartext-Password)" in enabled_out
    assert "-ldap" in enabled_out
    assert "radius_ui_ldap_group_policy" in enabled_out

    disabled_out = radius_configs._install_ldap_group_policy_call(
        enabled_out, ldap_enabled=False
    )
    assert "-ldap" not in disabled_out
    assert "radius_ui_ldap_group_policy" not in disabled_out

    reenabled_out = radius_configs._install_ldap_group_policy_call(
        disabled_out, ldap_enabled=True
    )
    assert "if (!&control:Cleartext-Password)" in reenabled_out
    assert "radius_ui_ldap_group_policy" in reenabled_out


def test_tacacs_sync_validation_failure_and_rollback(
    db: Session, tmp_path: Path
) -> None:
    _ensure_tacacs_settings(db)
    active_cfg = tmp_path / "tac_plus-ng.cfg"
    active_cfg.write_text("# previous good config\n", encoding="utf-8")

    with (
        patch.object(tacacs_configs, "CONFIG_PATH", str(tmp_path)),
        patch.object(tacacs_configs, "CONFIG_FILE_PATH", str(active_cfg)),
        patch.object(config_sync, "tacacs_runtime_available", return_value=True),
        patch.object(
            tacacs_configs,
            "_run_syntax_check",
            return_value={"status": "error", "message": "line 10 syntax error"},
        ),
    ):
        res = config_sync.sync_tacacs_config(session=db, trigger="test:validation")
        assert res.success is False
        assert res.status == "validation_failed"
        assert res.http_status == 422
        assert active_cfg.read_text(encoding="utf-8") == "# previous good config\n"

    with (
        patch.object(tacacs_configs, "CONFIG_PATH", str(tmp_path)),
        patch.object(tacacs_configs, "CONFIG_FILE_PATH", str(active_cfg)),
        patch.object(config_sync, "tacacs_runtime_available", return_value=True),
        patch.object(
            tacacs_configs,
            "_run_syntax_check",
            return_value={"status": "success", "message": "OK"},
        ),
        patch.object(
            config_sync,
            "_supervisor_restart_service",
            side_effect=[RuntimeError("daemon crashed"), None],
        ),
    ):
        res = config_sync.sync_tacacs_config(session=db, trigger="test:reload")
        assert res.success is False
        assert res.rolled_back is True
        assert res.status == "rolled_back"
        assert active_cfg.read_text(encoding="utf-8") == "# previous good config\n"
        db.expire_all()
        state = db.get(ProtocolSyncState, "tacacs")
        assert state is not None
        assert state.rolled_back is True


def test_radius_runtime_file_permissions_use_dynamic_freerad_ids(
    tmp_path: Path,
) -> None:
    users_file = tmp_path / "authorize"
    clients_file = tmp_path / "clients.conf"
    ldap_file = tmp_path / "ldap"
    for f in (users_file, clients_file, ldap_file):
        f.write_text("dummy\n", encoding="utf-8")

    chown_calls: list[tuple[Path, int, int]] = []
    chmod_calls: list[tuple[Path, int]] = []

    def fake_chown(path: Path, uid: int, gid: int) -> None:
        chown_calls.append((Path(path), uid, gid))

    def fake_chmod(path: Path, mode: int) -> None:
        chmod_calls.append((Path(path), mode))

    with (
        patch.object(radius_configs, "_resolve_freerad_ids", return_value=(105, 108)),
        patch.object(radius_configs.os, "chown", side_effect=fake_chown),
        patch.object(radius_configs.os, "chmod", side_effect=fake_chmod),
    ):
        radius_configs._ensure_runtime_file_permissions(
            {
                "users": users_file,
                "clients.conf": clients_file,
                "ldap": ldap_file,
            }
        )

    assert (users_file, 0, 108) in chown_calls
    assert (clients_file, 0, 108) in chown_calls
    assert (ldap_file, 105, 108) in chown_calls
    assert (users_file, 0o640) in chmod_calls
    assert (clients_file, 0o640) in chmod_calls
    assert (ldap_file, 0o600) in chmod_calls


def test_sync_status_degrades_gracefully_if_sync_table_missing(db: Session) -> None:
    with (
        patch.object(db, "get", side_effect=RuntimeError("relation protocolsyncstate does not exist")),
        patch.object(db, "rollback") as mock_rollback,
        patch.object(config_sync, "_compute_tacacs_candidate_hash", return_value="abc123"),
    ):
        status = config_sync.get_protocol_sync_status(session=db, protocol="tacacs")
        mock_rollback.assert_called_once()
        assert status.protocol == "tacacs"
        assert status.status == "pending"
        assert status.pending_sync is True
