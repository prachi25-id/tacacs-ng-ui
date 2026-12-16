# Codebase Context & Debugging Map (`tacacs-ng-ui` / `IQ-NAC-auto-sync`)

> Generated from direct inspection of `tacacs-ng-ui/` on 2026-12-16.
> Companion upstream guide: [`CLAUDE.md`](./CLAUDE.md). This file documents the **actual current state** of the workspace, including the undocumented RADIUS, Protocol Auto-Sync, and LDAP additions, plus verified debugging hotspots.

---

## 1. Workspace Provenance & Artifacts

- **Git status**: There is **no `.git` directory** in `tacacs-ng-ui/`.
- **Archive parity**: Comparing `tacacs-ng-ui/` against `../IQ-NAC-auto-sync-release.zip` shows **0 size differences** across all active source files. The zip contains `.env.example` (absent on disk), while disk contains 68 extra historical/dev files:
  - `.bak*` / `.backup*` / `.before-*` / `.disabled` files across `backend/` and `frontend/`
  - `.radius-test.env`, `docker-compose.8087.yml`, `docker-compose.8087.yml.before-tacacs-4949`
  - Four SQL dumps from 2026-11-24 (`db-backup-before-*.sql`)
  - Sample/captured `.cfg` snapshots in `backend/tacacs_config/etc/`
  - `frontend/ui-change-backup/check_attributes.tsx`

---

## 2. High-Level Architecture

The platform runs **two AAA daemons** managed by `supervisord` inside the `backend` container alongside FastAPI and cron:

| Component | Runtime / Binary | Config Target(s) | Manager |
|---|---|---|---|
| **API & Scheduler** | `uvicorn app.main:app` (4 workers, `:8000`) | PostgreSQL 18 | `supervisord` (`[program:fastapi]`) |
| **TACACS+ Daemon** | `/usr/local/sbin/tac_plus-ng` (`:49/tcp`) | `/app/tacacs_config/etc/tac_plus-ng.cfg` | `supervisord` (`[program:tacacs]`) |
| **RADIUS Daemon** | `/usr/sbin/freeradius` (`:1812/udp`, `:1813/udp`) | `/etc/freeradius/3.0/{clients.conf,mods-config/files/authorize,mods-available/ldap,policy.d/radius-ui-ldap-groups,sites-enabled/default}` | `supervisord` (`[program:radius]`) |
| **Cron & HA Watcher** | `cron`, `scripts/config_sync_watcher.py` | `/etc/cron.d/tacacs-cron-jobs` | `supervisord` |
| **Frontend** | React 19 + Vite 8 + Nginx (`:80` / `:5173` dev) | Proxies `/api`, `/mcp`, `/docs`, `/redoc` → `backend:8000` | Docker `frontend` service |

### Container Startup Sequence (`backend/Dockerfile` & `backend/scripts/entrypoint.sh`)
1. Docker image build runs `python /app/scripts/install_radius_event_logging.py` to install `linelog` modules (`radius_ui_auth`, `radius_ui_authz`, `radius_ui_acct`) into `/etc/freeradius/3.0/sites-enabled/default` writing to `/var/log/radius-events/device-events.log`, and symlinks `mods-enabled/ldap -> ../mods-available/ldap`.
2. `prestart` container runs `bash scripts/prestart.sh` (Alembic migrations + `app/initial_data.py` seeding via `app/core/db.py`).
3. `entrypoint.sh` runs:
   - `python /app/scripts/tacacs_startup.py` (`sync_tacacs_config(..., trigger="startup", restart=False)`)
   - `python /app/scripts/radius_startup.py` (`sync_radius_config(..., trigger="startup", restart=False)`)
   - `exec /usr/bin/supervisord -n -c /etc/supervisor/conf.d/supervisord.conf`

---

## 3. Backend Map (`backend/`)

### 3.1 Core & Lifecycle
- `app/main.py`: FastAPI lifespan seeds `HaConfig` (id=1) & `HaPeerNode` from env, mounts MCP at `settings.MCP_PATH` (`/mcp`), and starts 4 asyncio loops when `scheduler_enabled`: `_audit_purge_loop` (24h), `_alert_evaluation_loop` (5m), `_ml_scoring_loop` (24h), `_stats_collection_loop` (`stats_interval_minutes`).
- `app/core/db.py`: Seeds initial admin user, default TACACS+ groups/users/profiles/rulesets, system alert rules, `RadiusServerSetting` (id=1), and `ProtocolSyncState` rows (`"tacacs"`, `"radius"`).
- `app/models.py` (2113 lines): All SQLModel tables and `*Create`/`*Update`/`*Public` schemas.
  - **RADIUS tables**: `RadiusLDAPConfig`, `RadiusNasClient`, `RadiusUser`, `RadiusGroup`, `RadiusUserGroup`, `RadiusCheckAttribute`, `RadiusReplyAttribute`, `RadiusLDAPGroupCheckAttribute`, `RadiusLDAPGroupReplyAttribute`, `RadiusServerSetting`, `RadiusAuthEvent`, `RadiusAccountingSession`.
  - **Sync table**: `ProtocolSyncState` (PK `protocol`, fields `status`, `pending_sync`, `last_synced_at`, `last_attempt_at`, `validation_status`, `validation_error`, `reload_status`, `rolled_back`, `error_message`, `active_config_hash`, `last_trigger`).

### 3.2 Database Migrations (`backend/app/alembic/versions/`)
Linear chain of 28 migrations with a **single head** (`f1a2b3c4d5e6`). Custom additions after upstream `7c4d9e2b1f30_add_microsoft_id_to_user.py`:
1. `ac6fff25b031_add_radius_engine_tables.py`
2. `d91e6f3a7b20_add_radius_ldap_config.py`
3. `e1a2b3c4d5e6_add_radius_server_events_accounting.py`
4. `e2f3a4b5c6d7_add_radius_ldap_group_attributes.py`
5. `f1a2b3c4d5e6_add_protocol_sync_state.py` (current head)

### 3.3 API Routes (`backend/app/api/main.py` → `app/api/routes/`)
| Domain | Route File(s) | Prefix / Notes |
|---|---|---|
| Auth & Users | `login.py`, `oauth.py`, `passkeys.py`, `admin_auth.py`, `users.py`, `api_keys.py` | JWT, OAuth (Google/Keycloak/Microsoft), WebAuthn, API keys |
| TACACS+ Core | `tacacs_ng_settings.py`, `tacacs_configs.py`, `tacacs_users.py`, `tacacs_groups.py`, `tacacs_services.py`, `hosts.py`, `mavises.py`, `profiles.py`, `profilescripts.py`, `profilescriptsets.py`, `rulesets.py`, `rulesetscripts.py`, `rulesetscriptsets.py`, `configuration_options.py` | All entity mutations call `config_sync.sync_tacacs_config()` |
| TACACS+ LDAP Sync | `tacacs_groups.py` (`POST /tacacs_groups/sync-ldap`) | Uses `crud/tacacs_ldap_sync.py` (MAVIS LDAP settings) to discover & import groups |
| TACACS+ Observability | `tacacs_logs.py`, `aaa_statistics.py`, `authentication_statistics.py`, `authorization_statistics.py`, `accounting_statistics.py`, `alert_rules.py`, `notification_channels.py`, `alert_events.py`, `anomaly_detection.py`, `audit_logs.py` | Log parsing, stats aggregation, alerting, ML scoring |
| RADIUS Config | `radius_nas_clients.py` (`/radius/nas-clients`), `radius_users_groups.py` (`/radius/{users,groups,memberships,check-attributes,reply-attributes}`), `radius_ldap.py` (`/radius/ldap/*`), `radius_server_settings.py` (`/radius/server-settings`), `radius_service.py` (`/radius/service/{status,sync-status,preview,validate,reload}`) | Entity mutations call `config_sync.sync_radius_config()` (except `radius_server_settings.py`) |
| RADIUS Observability | `radius_logs.py` (`/radius/logs`), `radius_auth_events.py` (`/radius/auth-events`), `radius_accounting.py` (`/radius/accounting`) | `auth-events` and `accounting` trigger `ingest_radius_events()` on GET |
| HA & Sync | `sync.py` (`/sync/protocol-status`, peers, `/sync/internal/reload-config`, etc.) | Primary/standby HA + unified protocol status |
| MCP | `app/mcp_server/` (mounted at `/mcp` in `app/main.py`) | Writes entities only; deliberately never calls `config_sync` or deploys |

### 3.4 Centralized Sync Engine (`backend/app/crud/config_sync.py`)
- **Concurrency control**: Per-protocol `threading.RLock` + `fcntl.flock` (`/tmp/iq-nac-sync-locks/{protocol}.lock` on Linux; no-op fallback on Windows) to serialize across threads and the 4 Uvicorn workers.
- **`sync_tacacs_config()`**:
  1. Generates `tac_plus-ng` config from DB (or uses `custom_config_text`).
  2. Writes temp staged file in `CONFIG_PATH`, runs `tacacs_configs._run_syntax_check()` (`tac_plus-ng -P`).
  3. Compares bytes to active file; skips restart if unchanged and daemon is running (unless `force_reload=True`).
  4. Saves timestamped backup under `tacacs_config/backups/`, atomically replaces active file, restarts `tacacs` via `supervisorctl`, notifies HA peers (`_notify_peer_reload()`).
  5. Rolls back active file & restarts `tacacs` on failure; records state in `ProtocolSyncState` using an isolated `Session(bind)`.
- **`sync_radius_config()`**:
  1. Computes `candidate_hash` across `clients.conf`, `users`, `ldap.conf`, `ldap_group_policy`, and `ldap_enabled`.
  2. Calls `radius_configs.write_and_reload_radius_config()`, which stages `/etc/freeradius/3.0` into a temp directory, runs `freeradius -C -d <stage_dir> -l stdout`, backs up live files to `/app/radius_config/etc/backups/<ts>/`, atomically replaces live files, updates `mods-enabled/ldap` symlink, validates live config, and restarts `radius` via `supervisorctl` (with rollback on error).
- **`get_protocol_sync_status()`**: Compares `ProtocolSyncState.active_config_hash` vs live candidate hash and checks `supervisorctl status` to compute `in_sync` / `pending` / `validation_failed` / `reload_failed` / `rolled_back`.

---

## 4. Frontend Map (`frontend/src/`)

- **Stack**: React 19, TypeScript 5, Vite 8 + SWC, Chakra UI v3, TanStack Router v1 (file-based in `routes/`), TanStack React Query v5, React Hook Form 7, Biome 2.
- **API Client Split (`src/client/`)**:
  - **Auto-generated (`sdk.gen.ts`, `types.gen.ts`)**: Covers upstream routes plus `RadiusService` (NAS clients) and `RadiusUsersGroupsService`.
  - **Hand-written wrappers** (used because the OpenAPI client was not regenerated after adding newer endpoints):
    - `client/protocol-sync.ts` (`ProtocolSyncApi`)
    - `client/radius-service.ts` (`RadiusServiceApi`)
    - `client/radius-ldap.ts` (`RadiusLDAPApi`)
    - `client/radius-events.ts` (`RadiusEventsApi`)
    - `client/radius-logs.ts` (`RadiusLogsApi`)
    - Direct `apiClient` calls in `routes/_layout/radius/-ldap-attribute-panel.tsx`.
  - **Raw `fetch()` calls**: Only `routes/login.tsx`, `routes/signup.tsx`, `components/Admin/AuthProviders.tsx`, and `routes/_layout/radius/service.tsx`.
- **Navigation (`src/components/Common/SidebarItems.tsx`)**:
  - **Overview**: Dashboard (`/`, supports `All Protocols` / `TACACS+` / `RADIUS` filter)
  - **Config**: Hosts (`/hosts`), NAS Clients (`/radius/nas_clients`), Groups (`/groups` — tabbed TACACS+ & RADIUS), Local Users (`/tacacs_users`, `/radius/users_groups`), Profiles (`/profiles`), Rulesets (`/rulesets`), Reply Attributes (`/radius/reply_attributes`)
  - **Monitoring**: TACACS Logs (`/tacacs_logs`), RADIUS Logs (`/radius/logs` — tabs for `device-events.log`, Auth Events, Accounting)
  - **Admin**: NG Settings (`/tacacs_ng_settings`), User Management (`/admin/users_management`), LDAP Integration (`/mavises`, `/radius/ldap`), Server Settings (`/tacacs_configs`, `/radius/server_config`)
  - **Hidden/unlinked routes still in `routes/_layout/`**: `alert_rules`, `notification_channels`, `alert_events`, `anomaly_detection`, `audit_logs`, `tacacs_services`, `configuration_options`, `high_availability`, `items`, `radius/service`, `radius/auth_events`, `radius/accounting`, `radius/memberships`, `radius/index`.

---

## 5. Verification Snapshot (2026-12-16)

| Check | Command | Result |
|---|---|---|
| Frontend TS + Vite build | `npm run build` (`tsc -p tsconfig.build.json && vite build`) | **Passed** (0 errors; built in 8.00s) |
| Frontend Biome lint | `npx biome check ./src` | **Passed** (180 files checked) |
| Backend Python syntax | `python -m py_compile` on `backend/app/**/*.py` | **Passed** (134 files compiled) |
| Backend `pytest` / `ruff` / `mypy` | Not run locally | No `backend/.venv` or `uv` on Windows host; run inside Docker backend container |

---

## 6. Debugging Hotspots & Known Issues Found

1. **False "Unapplied changes" banner on TACACS Configs page**
   - **Where**: `frontend/src/routes/_layout/tacacs_configs.tsx` (`PendingChangesAlert`, lines 101–108).
   - **Cause**: `normalizeConfig` uses `.split(/\\r?\\n/)` and `.join("\\n")` (double-escaped regex/string literals instead of `/\r?\n/` and `"\n"`). It never splits multiline strings, so `# Tacacs config from ...` and `# Description:` lines on lines 2–3 are not stripped before diffing against `preview`.

2. **Container boot failure if RADIUS startup sync fails**
   - **Where**: `backend/scripts/radius_startup.py` (lines 28–29) vs `backend/scripts/entrypoint.sh` (`set -e`).
   - **Cause**: `radius_startup.py` raises `RuntimeError` when `sync_radius_config` returns `success=False`, aborting `entrypoint.sh` before `supervisord` starts (whereas `tacacs_startup.py` logs a warning and continues).

3. **Live LDAP dependency during *all* RADIUS config syncs**
   - **Where**: `backend/app/crud/radius_configs.py` (`generate_ldap_group_policy`, line 391).
   - **Cause**: Whenever `RadiusLDAPConfig.enabled` is `True` and at least one `RadiusLDAPGroupCheckAttribute` or `RadiusLDAPGroupReplyAttribute` exists, `generate_ldap_group_policy()` opens a live LDAP connection (`_resolve_ldap_group_names`). If LDAP is down or unreachable, **all** RADIUS syncs—including local user/NAS edits and `radius_startup.py`—fail.
   - **Related**: Line 414 (`if not group["replies"]: continue`) silently ignores LDAP groups that only have check attributes; line 227 returns a literal `\\n` (`"# RADIUS LDAP is disabled or unconfigured\\n"`).

4. **GET endpoints mutate DB & scan full log on every request**
   - **Where**: `backend/app/api/routes/radius_auth_events.py` (line 34), `backend/app/api/routes/radius_accounting.py` (line 32), `backend/app/crud/radius_event_ingestion.py` (lines 28–132).
   - **Cause**: `ingest_radius_events(session)` runs inside `GET /radius/auth-events/` and `GET /radius/accounting/`, re-reading the entire `/var/log/radius-events/device-events.log` and committing inserts. On `NODE_ROLE=standby` (read-only Postgres replica), any uningested log line will cause `session.commit()` to fail on GET; on large logs, repeated full-file scans + per-line `SELECT` queries will degrade latency.

5. **Silent `str`/`bool` error returns in `crud/tacacs_configs.py`**
   - **Where**: `backend/app/crud/tacacs_configs.py` (`create_tacacs_config` line 414 returns `False`; `update_tacacs_config` lines 433, 443, 456, 461 return `str`).
   - **Cause**: `api/routes/tacacs_configs.py` assumes a `TacacsConfig` object is returned and accesses `.id` / `.model_dump_json()`, which will raise `AttributeError` (HTTP 500) if those error branches trigger.

6. **Docker Compose port/volume & entrypoint mismatches**
   - **Where**: `docker-compose.yml`, `docker-compose.override.yml`, `docker-compose.8087.yml`.
   - **Causes**:
     - Production `docker-compose.yml` only maps port `"49:49"` (no `1812/udp`, `1813/udp`, or `/var/log/radius-events` volume), unlike `docker-compose.8087.yml` (`2812:1812/udp`, `2813:1813/udp`, `4949:49/tcp`).
     - `docker-compose.override.yml` overrides `backend` `command` directly to `/usr/bin/supervisord -c /etc/supervisor/conf.d/supervisord.conf`, bypassing `entrypoint.sh` (`tacacs_startup.py` and `radius_startup.py`).

7. **HA standby sync does not sync FreeRADIUS**
   - **Where**: `backend/scripts/config_sync_watcher.py` and `backend/app/api/routes/sync.py` (`/internal/reload-config`).
   - **Cause**: Both only call `reload_active_config_from_db()` (TACACS+); `sync_radius_config()` is never triggered on standby nodes.

8. **Partially wired / duplicate UI & unregenerated OpenAPI client**
   - `RadiusServerSetting` (`/api/v1/radius/server-settings/`) is seeded and editable via API, but neither `radius_configs.py` nor any frontend page reads/writes it.
   - `frontend/src/routes/_layout/radius/-ldap-attribute-panel.tsx` (lines 114–118) renders a `User` vs `Group` selector where choosing `User` throws `"LDAP user attribute saving requires the LDAP user attribute backend API, which is not installed yet."`
   - `POST /api/v1/tacacs_groups/sync-ldap` exists on backend (`tacacs_groups.py`), but has no UI button or generated client method.
   - `frontend/src/routes/_layout/radius/service.tsx` duplicates `server_config.tsx` using raw `fetch()`.
   - `frontend/src/client/sdk.gen.ts` is out of date relative to `app/api/main.py` (compensated by 5 manual `src/client/*.ts` files).
