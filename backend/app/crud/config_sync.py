"""Centralized, locked configuration synchronization for TACACS+ and RADIUS."""

from __future__ import annotations

import hashlib
import logging
import os
import shutil
import subprocess
import tempfile
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from fastapi import HTTPException
from sqlmodel import Session

from app.core.config import settings
from app.crud import radius_configs, tacacs_configs
from app.models import ProtocolSyncState, ProtocolSyncStatusPublic

try:
    import fcntl
except ImportError:  # Windows fallback for local dev/unit tests
    fcntl = None  # type: ignore[assignment]

log = logging.getLogger(__name__)

_SUPERVISOR_CONF = "/etc/supervisor/conf.d/supervisord.conf"
_LOCKS_DIR = Path(tempfile.gettempdir()) / "iq-nac-sync-locks"
_THREAD_LOCKS: dict[str, threading.RLock] = {
    "tacacs": threading.RLock(),
    "radius": threading.RLock(),
}


@dataclass(frozen=True)
class SyncResult:
    success: bool
    protocol: str
    status: str
    message: str
    rolled_back: bool = False
    validation_error: str | None = None
    http_status: int = 200


@contextmanager
def _protocol_lock(protocol: str) -> Iterator[None]:
    """Serialize sync across threads and uvicorn worker processes per protocol."""
    thread_lock = _THREAD_LOCKS[protocol]
    with thread_lock:
        if fcntl is None:
            yield
            return
        _LOCKS_DIR.mkdir(parents=True, exist_ok=True)
        lock_file = _LOCKS_DIR / f"{protocol}.lock"
        with open(lock_file, "a+", encoding="utf-8") as fh:
            fcntl.flock(fh.fileno(), fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(fh.fileno(), fcntl.LOCK_UN)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def tacacs_runtime_available() -> bool:
    return (
        os.path.isfile("/usr/local/sbin/tac_plus-ng")
        and shutil.which("supervisorctl") is not None
    )


def radius_runtime_available() -> bool:
    return (
        Path("/etc/freeradius/3.0/sites-enabled/default").is_file()
        and (shutil.which("freeradius") or shutil.which("radiusd")) is not None
    )


def _supervisor_service_running(service_name: str) -> bool:
    supervisorctl = shutil.which("supervisorctl")
    if not supervisorctl:
        return False
    try:
        res = subprocess.run(
            [supervisorctl, "-c", _SUPERVISOR_CONF, "status", service_name],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        return res.returncode == 0 and "RUNNING" in (res.stdout or "")
    except Exception:
        return False


def _supervisor_restart_service(service_name: str) -> None:
    supervisorctl = shutil.which("supervisorctl")
    if not supervisorctl:
        raise RuntimeError("supervisorctl command is unavailable.")
    result = subprocess.run(
        [supervisorctl, "-c", _SUPERVISOR_CONF, "restart", service_name],
        capture_output=True,
        text=True,
        timeout=20,
        check=False,
    )
    if result.returncode != 0:
        raise RuntimeError(
            (result.stderr or result.stdout or "").strip()
            or f"Failed to restart {service_name}."
        )
    if not _supervisor_service_running(service_name):
        raise RuntimeError(
            f"Service '{service_name}' did not report RUNNING after restart."
        )


def _write_atomic(target_path: Path, data: bytes, mode: int = 0o640) -> None:
    target_path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_path_str = tempfile.mkstemp(
        prefix=f".{target_path.name}.",
        suffix=".staged",
        dir=str(target_path.parent),
    )
    tmp_path = Path(tmp_path_str)
    try:
        os.chmod(tmp_path, mode)
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, target_path)
    finally:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass


def _save_sync_state(
    bind: object,
    *,
    protocol: str,
    status: str,
    pending_sync: bool,
    last_attempt_at: datetime,
    last_synced_at: datetime | None = None,
    validation_status: str | None = None,
    validation_error: str | None = None,
    reload_status: str | None = None,
    rolled_back: bool = False,
    error_message: str | None = None,
    active_config_hash: str | None = None,
    last_trigger: str | None = None,
) -> None:
    """Persist sync state in an isolated transaction (primary node only)."""
    if settings.NODE_ROLE == "standby":
        return
    try:
        with Session(bind) as state_session:  # type: ignore[arg-type]
            row = state_session.get(ProtocolSyncState, protocol)
            if row is None:
                row = ProtocolSyncState(protocol=protocol)
            row.status = status
            row.pending_sync = pending_sync
            row.last_attempt_at = last_attempt_at
            if last_synced_at is not None:
                row.last_synced_at = last_synced_at
            row.validation_status = validation_status
            row.validation_error = validation_error
            row.reload_status = reload_status
            row.rolled_back = rolled_back
            row.error_message = error_message
            if active_config_hash is not None:
                row.active_config_hash = active_config_hash
            if last_trigger is not None:
                row.last_trigger = last_trigger
            row.updated_at = last_attempt_at
            state_session.add(row)
            state_session.commit()
    except Exception:
        log.warning("Could not persist sync state for %s", protocol, exc_info=True)


def _compute_tacacs_candidate_hash(session: Session) -> str | None:
    try:
        text = tacacs_configs.generate_tacacs_ng_config(session=session)
        return _sha256_text(text)
    except Exception:
        return None


def _compute_radius_candidate_hash(session: Session) -> str | None:
    try:
        parts = [
            radius_configs.generate_clients_conf(session=session),
            radius_configs.generate_users_file(session=session),
            radius_configs.generate_ldap_conf(session=session),
            radius_configs.generate_ldap_group_policy(session=session),
            f"ldap_enabled={radius_configs.is_radius_ldap_enabled(session=session)}",
        ]
        return _sha256_text("\n--SECTION--\n".join(parts))
    except Exception:
        return None


def sync_tacacs_config(
    *,
    session: Session,
    trigger: str = "auto",
    restart: bool = True,
    force_reload: bool = False,
    custom_config_text: str | None = None,
) -> SyncResult:
    """Execute serialized, atomic TACACS+ generation, validation, apply, and reload."""
    bind = session.get_bind()
    attempt_at = _utc_now()

    with _protocol_lock("tacacs"):
        with Session(bind) as sync_session:
            try:
                config_text = (
                    custom_config_text
                    if custom_config_text is not None
                    else tacacs_configs.generate_tacacs_ng_config(session=sync_session)
                )
            except Exception as exc:
                msg = f"Failed to generate TACACS+ configuration: {exc}"
                _save_sync_state(
                    bind,
                    protocol="tacacs",
                    status="validation_failed",
                    pending_sync=True,
                    last_attempt_at=attempt_at,
                    validation_status="failed",
                    validation_error=str(exc),
                    reload_status="skipped",
                    rolled_back=False,
                    error_message=msg,
                    last_trigger=trigger,
                )
                return SyncResult(
                    success=False,
                    protocol="tacacs",
                    status="validation_failed",
                    message=msg,
                    validation_error=str(exc),
                    http_status=422,
                )

        candidate_hash = _sha256_text(config_text)

        if not tacacs_runtime_available():
            _save_sync_state(
                bind,
                protocol="tacacs",
                status="pending",
                pending_sync=True,
                last_attempt_at=attempt_at,
                validation_status="skipped",
                validation_error=None,
                reload_status="skipped",
                rolled_back=False,
                error_message=None,
                last_trigger=trigger,
            )
            return SyncResult(
                success=True,
                protocol="tacacs",
                status="pending",
                message="TACACS+ database updated (daemon runtime not present on this host).",
            )

        config_dir = Path(tacacs_configs.CONFIG_PATH)
        active_file = Path(tacacs_configs.CONFIG_FILE_PATH)
        config_dir.mkdir(parents=True, exist_ok=True)

        # Stage and syntax-check before touching active configuration
        fd, staged_str = tempfile.mkstemp(
            prefix=".tacacs-staged-",
            suffix=".cfg",
            dir=str(config_dir),
        )
        staged_path = Path(staged_str)
        try:
            os.chmod(staged_path, 0o640)
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(config_text)
                fh.flush()
                os.fsync(fh.fileno())

            try:
                validation = tacacs_configs._run_syntax_check(
                    config_file_path=str(staged_path),
                    filename=staged_path.name,
                )
            except tacacs_configs.ConfigCheckError as exc:
                msg = f"TACACS+ syntax validator failed to execute: {exc}"
                _save_sync_state(
                    bind,
                    protocol="tacacs",
                    status="validation_failed",
                    pending_sync=True,
                    last_attempt_at=attempt_at,
                    validation_status="failed",
                    validation_error=str(exc),
                    reload_status="skipped",
                    rolled_back=False,
                    error_message=msg,
                    last_trigger=trigger,
                )
                return SyncResult(
                    success=False,
                    protocol="tacacs",
                    status="validation_failed",
                    message=msg,
                    validation_error=str(exc),
                    http_status=500,
                )

            if validation.get("status") != "success":
                err_detail = str(validation.get("message") or "Syntax validation failed.")
                msg = f"TACACS+ configuration validation failed: {err_detail}"
                _save_sync_state(
                    bind,
                    protocol="tacacs",
                    status="validation_failed",
                    pending_sync=True,
                    last_attempt_at=attempt_at,
                    validation_status="failed",
                    validation_error=err_detail,
                    reload_status="skipped",
                    rolled_back=False,
                    error_message=msg,
                    last_trigger=trigger,
                )
                return SyncResult(
                    success=False,
                    protocol="tacacs",
                    status="validation_failed",
                    message=msg,
                    validation_error=err_detail,
                    http_status=422,
                )

            previous_bytes = active_file.read_bytes() if active_file.is_file() else None
            if (
                previous_bytes is not None
                and previous_bytes == config_text.encode("utf-8")
                and (
                    not restart
                    or (_supervisor_service_running("tacacs") and not force_reload)
                )
            ):
                _save_sync_state(
                    bind,
                    protocol="tacacs",
                    status="in_sync",
                    pending_sync=False,
                    last_attempt_at=attempt_at,
                    last_synced_at=attempt_at,
                    validation_status="passed",
                    validation_error=None,
                    reload_status="unchanged",
                    rolled_back=False,
                    error_message=None,
                    active_config_hash=candidate_hash,
                    last_trigger=trigger,
                )
                return SyncResult(
                    success=True,
                    protocol="tacacs",
                    status="in_sync",
                    message="TACACS+ configuration is already synchronized and running.",
                )

            if previous_bytes is not None:
                backup_dir = config_dir / "backups"
                backup_dir.mkdir(parents=True, exist_ok=True)
                backup_file = backup_dir / f"tac_plus-ng-{time.strftime('%Y%m%d-%H%M%S')}.cfg"
                backup_file.write_bytes(previous_bytes)

            os.replace(staged_path, active_file)

            if restart:
                try:
                    _supervisor_restart_service("tacacs")
                except Exception as exc:
                    rollback_note = ""
                    try:
                        if previous_bytes is not None:
                            _write_atomic(active_file, previous_bytes, mode=0o640)
                            _supervisor_restart_service("tacacs")
                        elif active_file.exists():
                            active_file.unlink()
                        rollback_note = "Previous TACACS+ configuration restored."
                    except Exception as rb_exc:
                        rollback_note = f"Rollback warning: {rb_exc}"

                    msg = f"TACACS+ reload failed: {exc}. {rollback_note}".strip()
                    _save_sync_state(
                        bind,
                        protocol="tacacs",
                        status="rolled_back",
                        pending_sync=True,
                        last_attempt_at=attempt_at,
                        validation_status="passed",
                        validation_error=None,
                        reload_status="failed",
                        rolled_back=True,
                        error_message=msg,
                        last_trigger=trigger,
                    )
                    return SyncResult(
                        success=False,
                        protocol="tacacs",
                        status="rolled_back",
                        message=msg,
                        rolled_back=True,
                        http_status=500,
                    )

                try:
                    tacacs_configs._notify_peer_reload()
                except Exception:
                    log.warning("HA peer notification failed after TACACS+ sync", exc_info=True)

            _save_sync_state(
                bind,
                protocol="tacacs",
                status="in_sync",
                pending_sync=False,
                last_attempt_at=attempt_at,
                last_synced_at=attempt_at,
                validation_status="passed",
                validation_error=None,
                reload_status="succeeded" if restart else "skipped",
                rolled_back=False,
                error_message=None,
                active_config_hash=candidate_hash,
                last_trigger=trigger,
            )
            return SyncResult(
                success=True,
                protocol="tacacs",
                status="in_sync",
                message="TACACS+ configuration validated, applied, and synchronized.",
            )
        finally:
            if staged_path.exists():
                try:
                    staged_path.unlink()
                except OSError:
                    pass


def sync_radius_config(
    *,
    session: Session,
    trigger: str = "auto",
    restart: bool = True,
    force_reload: bool = False,
) -> SyncResult:
    """Execute serialized, atomic FreeRADIUS generation, validation, apply, and reload."""
    bind = session.get_bind()
    attempt_at = _utc_now()

    with _protocol_lock("radius"):
        with Session(bind) as sync_session:
            try:
                candidate_parts = [
                    radius_configs.generate_clients_conf(session=sync_session),
                    radius_configs.generate_users_file(session=sync_session),
                    radius_configs.generate_ldap_conf(session=sync_session),
                    radius_configs.generate_ldap_group_policy(session=sync_session),
                    f"ldap_enabled={radius_configs.is_radius_ldap_enabled(session=sync_session)}",
                ]
                candidate_hash = _sha256_text("\n--SECTION--\n".join(candidate_parts))
            except Exception as exc:
                msg = f"Failed to generate RADIUS configuration: {exc}"
                _save_sync_state(
                    bind,
                    protocol="radius",
                    status="validation_failed",
                    pending_sync=True,
                    last_attempt_at=attempt_at,
                    validation_status="failed",
                    validation_error=str(exc),
                    reload_status="skipped",
                    rolled_back=False,
                    error_message=msg,
                    last_trigger=trigger,
                )
                return SyncResult(
                    success=False,
                    protocol="radius",
                    status="validation_failed",
                    message=msg,
                    validation_error=str(exc),
                    http_status=422,
                )

            if not radius_runtime_available():
                _save_sync_state(
                    bind,
                    protocol="radius",
                    status="pending",
                    pending_sync=True,
                    last_attempt_at=attempt_at,
                    validation_status="skipped",
                    validation_error=None,
                    reload_status="skipped",
                    rolled_back=False,
                    error_message=None,
                    last_trigger=trigger,
                )
                return SyncResult(
                    success=True,
                    protocol="radius",
                    status="pending",
                    message="RADIUS database updated (FreeRADIUS runtime not present on this host).",
                )

            success, message = radius_configs.write_and_reload_radius_config(
                session=sync_session,
                restart=restart,
                force_restart=force_reload,
            )

        if success:
            _save_sync_state(
                bind,
                protocol="radius",
                status="in_sync",
                pending_sync=False,
                last_attempt_at=attempt_at,
                last_synced_at=attempt_at,
                validation_status="passed",
                validation_error=None,
                reload_status="succeeded" if restart else "skipped",
                rolled_back=False,
                error_message=None,
                active_config_hash=candidate_hash,
                last_trigger=trigger,
            )
            return SyncResult(
                success=True,
                protocol="radius",
                status="in_sync",
                message=message,
            )

        lowered = message.lower()
        rolled_back = "rolled back" in lowered
        is_validation = "validation failed" in lowered and not rolled_back
        status = "rolled_back" if rolled_back else ("validation_failed" if is_validation else "reload_failed")
        http_status = 422 if is_validation else 500
        _save_sync_state(
            bind,
            protocol="radius",
            status=status,
            pending_sync=True,
            last_attempt_at=attempt_at,
            validation_status="failed" if is_validation else "passed",
            validation_error=message if is_validation else None,
            reload_status="failed" if not is_validation else "skipped",
            rolled_back=rolled_back,
            error_message=message,
            last_trigger=trigger,
        )
        return SyncResult(
            success=False,
            protocol="radius",
            status=status,
            message=message,
            rolled_back=rolled_back,
            validation_error=message if is_validation else None,
            http_status=http_status,
        )


def ensure_sync_or_raise(result: SyncResult) -> SyncResult:
    """Raise HTTPException with structured error details if synchronization failed."""
    if result.success:
        return result
    raise HTTPException(
        status_code=result.http_status,
        detail={
            "protocol": result.protocol,
            "status": result.status,
            "message": result.message,
            "rolled_back": result.rolled_back,
            "validation_error": result.validation_error,
        },
    )


def get_protocol_sync_status(
    *, session: Session, protocol: str
) -> ProtocolSyncStatusPublic:
    """Return live + persisted synchronization status without modifying DB state."""
    try:
        row = session.get(ProtocolSyncState, protocol)
    except Exception:
        log.warning("Could not read sync state for %s", protocol, exc_info=True)
        try:
            session.rollback()
        except Exception:
            pass
        row = None

    if protocol == "tacacs":
        runtime_ok = tacacs_runtime_available()
        service_running = _supervisor_service_running("tacacs") if runtime_ok else False
        candidate_hash = _compute_tacacs_candidate_hash(session)
        active_hash = row.active_config_hash if row else None
        if active_hash is None:
            active_file = Path(tacacs_configs.CONFIG_FILE_PATH)
            if active_file.is_file():
                try:
                    active_hash = _sha256_text(active_file.read_text(encoding="utf-8"))
                except OSError:
                    active_hash = None
    elif protocol == "radius":
        runtime_ok = radius_runtime_available()
        service_running = _supervisor_service_running("radius") if runtime_ok else False
        candidate_hash = _compute_radius_candidate_hash(session)
        active_hash = row.active_config_hash if row else None
    else:
        raise ValueError(f"Unsupported protocol: {protocol}")

    computed_pending = bool(
        (row.pending_sync if row else True)
        or (candidate_hash is not None and active_hash != candidate_hash)
    )

    if row and row.status in {"validation_failed", "reload_failed", "rolled_back", "error"}:
        status = row.status
    elif computed_pending:
        status = "pending"
    elif runtime_ok and not service_running:
        status = "reload_failed"
    else:
        status = "in_sync"

    return ProtocolSyncStatusPublic(
        protocol=protocol,
        status=status,
        pending_sync=computed_pending,
        service_running=service_running,
        runtime_available=runtime_ok,
        last_synced_at=row.last_synced_at if row else None,
        last_attempt_at=row.last_attempt_at if row else None,
        validation_status=row.validation_status if row else None,
        validation_error=row.validation_error if row else None,
        reload_status=row.reload_status if row else None,
        rolled_back=row.rolled_back if row else False,
        error_message=row.error_message if row else None,
        active_config_hash=active_hash,
        candidate_config_hash=candidate_hash,
        last_trigger=row.last_trigger if row else None,
        updated_at=row.updated_at if row else None,
    )
