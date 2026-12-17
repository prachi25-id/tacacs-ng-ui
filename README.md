# IQ NAC (`tacacs-ng-ui`)

<div align="center">

🌐 **Language / Ngôn ngữ:** [🇬🇧 English](./README.md) | [🇻🇳 Tiếng Việt](./README.vi.md)

</div>

---

<p align="center">
  <img src="img/dashboard.png" alt="IQ NAC Security and Analytics Dashboard" width="800px" style="border-radius: 8px; box-shadow: 0 4px 20px rgba(0,0,0,0.15);" />
</p>

<div align="center">

[![FastAPI](https://img.shields.io/badge/FastAPI-005571?style=for-the-badge&logo=fastapi)](https://fastapi.tiangolo.com)
[![React](https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)](https://react.dev)
[![Chakra UI](https://img.shields.io/badge/Chakra--UI-319795?style=for-the-badge&logo=chakra-ui)](https://chakra-ui.com)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-316192?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white)](https://www.docker.com)
[![License](https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge)](https://opensource.org/licenses/MIT)

</div>

---

### What is IQ NAC (`tacacs-ng-ui`)?

**IQ NAC** is a unified full-stack Network Access Control (AAA) web platform built to manage **[tac_plus-ng](https://github.com/MarcJHuber/event-driven-servers)** (TACACS+) and **FreeRADIUS** (RADIUS) together through a single React + FastAPI control plane.

Instead of manually editing fragile `tac_plus-ng.cfg` or FreeRADIUS configuration files and guessing whether directory groups are in sync, IQ NAC provides:

1. **Unified TACACS+ & RADIUS Management**: Configure TACACS+ (Hosts, Groups, Local Users, Profiles, Rulesets, NG Settings) and FreeRADIUS (NAS Clients, Local Users & Groups, Directory-backed LDAP Reply Attributes, Server Configuration) from one interface.
2. **Bidirectional OpenLDAP / AD Synchronization**: Automatically discover, import, retain, and prune LDAP-managed TACACS+ groups every 60 seconds with full `is_ldap_managed` ownership tracking, safe ruleset cleanup, pre-commit `tac_plus-ng` validation, and full RADIUS LDAP directory integration.
3. **Atomic Protocol Validation & Reloading**: Live synchronization banners across Dashboard and Config pages track validation status, daemon health (`Running` / `Stopped`), active config drift, and one-click **Regenerate & Reload**.
4. **Observability, Alerting & ML Anomaly Detection**: Monitor TACACS+ and RADIUS authentication, authorization, and accounting (AAA) telemetry, audit every admin change, forward events to SIEM, and detect anomalous behavior with `IsolationForest`.

---

## Table of Contents

- [Key Features](#key-features)
- [LDAP & Protocol Synchronization](#ldap--protocol-synchronization)
- [Device Configuration Examples](#device-configuration-examples)
  - [Juniper Config (Junos)](docs/en/config-examples/juniper.md)
  - [Cisco Config (IOS/XE)](docs/en/config-examples/cisco.md)
  - [Huawei Config - Virtual CE12800 (VRP)](docs/en/config-examples/huawei.md)
  - [Huawei Config - Physical Campus S-Series (VRP)](docs/en/config-examples/huawei-physical.md)
  - [Arista Config (EOS)](docs/en/config-examples/arista.md)
- [Technology Stack](#technology-stack)
- [Quick Start & Deployment](#quick-start--deployment)
  - [Deploy on Localhost](#deploy-on-localhost)
  - [Deploy on Remote Server / Staging (`8087`)](#deploy-on-remote-server--staging-8087)
  - [Deploy with Domain Name (HTTPS via Traefik)](#deploy-with-domain-name-https-via-traefik)
- [Configuration](#configuration)
- [High Availability (HA)](#high-availability-ha-deployment)
- [MCP Server](#mcp-server)
- [Screenshots](#screenshots)
- [Documentation](#documentation)
- [License](#license)

---

## Key Features

### TACACS+ (`tac_plus-ng`)
- **Complete Entity Control**: Manage Hosts, Groups, Local Users (`crypt`, `clear`, `mavis`), Profiles, Rulesets, Services, Configuration Options, and NG Settings with debounced server-side search and interactive Field Guides.
- **Multi-Vendor Seed Data**: Initial startup seeds ready-to-use groups (`tacacs_super_user`, `tacacs_read_only`), users, and profiles covering **Cisco, Arista, Huawei (VRP + H3C), Juniper, Palo Alto, and Fortinet**.
- **Versioned & Validated Config Engine**: Generate, preview, compare diffs, inline-edit, validate via `tac_plus-ng -P`, and activate or roll back TACACS+ configuration snapshots.

### FreeRADIUS
- **NAS Clients & Local AAA**: Manage RADIUS NAS Clients, Local Users, Local Groups, memberships, and check/reply attributes.
- **RADIUS Service & Config Sync**: Validate FreeRADIUS config atomically before reload, monitor daemon status (`Running` / `Stopped`), and manage RADIUS server settings.
- **Directory-Backed LDAP Attributes**: Attach FreeRADIUS check/reply attributes directly to OpenLDAP/AD groups under **Reply Attributes** (`/radius/reply_attributes`), including detection and safe deletion of orphaned attributes for groups removed from LDAP.

### Monitoring, Security & Automation
- **Unified AAA Dashboard**: Filter metrics by **All Protocols**, **TACACS+**, or **RADIUS** with today's auth success/failure/accounting summaries, trend charts, and recent activity.
- **TACACS+ & RADIUS Logs**: Inspect structured authentication, authorization, and accounting logs with session command timelines and per-user drill-down.
- **Audit Logging**: Track every create, update, delete, sync, and config activation with actor email, IP address, timestamps, before/after JSON snapshots (with secrets redacted), and CSV export.
- **Alert Rules & ML Anomaly Detection**: Evaluate auth failure spikes, unseen users/IPs, and config changes with notifications to Telegram, Slack, Discord, Teams, Google Chat, Email, or Webhooks, alongside daily `IsolationForest` user scoring.
- **SIEM Forwarding**: Stream TACACS+ events via HTTP Webhook (Splunk HEC format) and/or UDP/TCP Syslog.
- **Multi-Provider Authentication**: Supports local passwords, Passkeys (WebAuthn), Google OAuth, Keycloak OIDC, and Microsoft / Entra ID, plus scoped API keys.

---

## LDAP & Protocol Synchronization

### TACACS+ LDAP (MAVIS) & Bidirectional 60s Group Sync
- **RADIUS-Parity Settings Form (`/mavises`)**: Configure `LDAP URL`, `Bind DN`, `Bind password`, `Base DN`, `User search base`, `Username attribute`, `User search filter`, `Group search base`, `Group search filter`, `Group member attribute`, `Group name attribute`, `Enable TACACS LDAP`, `Use SSL (LDAPS)`, and `Use StartTLS` — alongside live **Test Connection**, **Sync Groups Now**, **LDAP Users / LDAP Groups** directory browsers, and advanced MAVIS key-value variable editing (`Configure Guide` templates for OpenLDAP, Active Directory, and FreeIPA).
- **Safe Bidirectional Reconciliation**:
  - Primary node runs `_tacacs_ldap_sync_loop` every **60 seconds** (standby nodes skip reconciliation).
  - Newly discovered LDAP groups are imported with `is_ldap_managed=True`.
  - Pre-existing groups confirmed present in LDAP are promoted to `is_ldap_managed=True`; manually created TACACS+ groups (`is_ldap_managed=False`) are never auto-deleted.
  - Deleted LDAP-managed groups automatically remove their matching `RulesetScript` authorization rules (cascading `RulesetScriptSet`) while preserving shared profiles and unrelated rulesets.
  - Every sync runs inside an exclusive lock and transaction, validates the generated `tac_plus-ng` config *before* committing, rolls back on validation failure, and reloads `tac_plus-ng` only when group membership actually changed.

### RADIUS LDAP Integration (`/radius/ldap`)
- Independent direct LDAP connection for FreeRADIUS with connection testing, live user/group browsing, and group-policy generation with orphan protection.

---

## Device Configuration Examples

For full integration guides and AAA schemes, see the docs:

- **Juniper Junos**: [docs/en/config-examples/juniper.md](docs/en/config-examples/juniper.md)
- **Cisco IOS/XE**: [docs/en/config-examples/cisco.md](docs/en/config-examples/cisco.md)
- **Huawei VRP (Virtual / CloudEngine)**: [docs/en/config-examples/huawei.md](docs/en/config-examples/huawei.md)
- **Huawei VRP (Physical Campus S-Series)**: [docs/en/config-examples/huawei-physical.md](docs/en/config-examples/huawei-physical.md)
- **Arista EOS**: [docs/en/config-examples/arista.md](docs/en/config-examples/arista.md)

<details>
<summary>Quick Snippets (Juniper / Cisco / Arista)</summary>

```bash
# Juniper Junos
set system authentication-order tacplus
set system authentication-order password
set system tacplus-server <IP_TACACS_SERVER> port 49
set system tacplus-server <IP_TACACS_SERVER> secret <TACACS_SECRET_KEY>
set system tacplus-server <IP_TACACS_SERVER> source-address <DEVICE_SOURCE_IP>
```

```bash
# Cisco IOS / IOS-XE
aaa new-model
tacacs server IQ-NAC
  address ipv4 <IP_TACACS_SERVER>
  key <TACACS_SECRET_KEY>
  exit
aaa group server tacacs+ TACACS-GROUP
  server name IQ-NAC
  exit
aaa authentication login default group TACACS-GROUP local
aaa authorization exec default group TACACS-GROUP local
aaa accounting commands 15 default start-stop group TACACS-GROUP
```

```bash
# Arista EOS
tacacs-server host <IP_TACACS_SERVER> key 0 <TACACS_SECRET_KEY>
aaa group server tacacs+ TACACS_GROUP
  server <IP_TACACS_SERVER>
aaa authentication login default group TACACS_GROUP local
aaa authorization exec default group TACACS-GROUP local
aaa authorization commands all default group TACACS-GROUP local
```

</details>

---

## Technology Stack

- **Backend**: [FastAPI](https://fastapi.tiangolo.com), [SQLModel](https://sqlmodel.tiangolo.com), [Pydantic v2](https://docs.pydantic.dev), [Alembic](https://alembic.sqlalchemy.org), [ldap3](https://ldap3.readthedocs.io), [scikit-learn](https://scikit-learn.org)
- **Daemons**: `tac_plus-ng` (with Perl MAVIS LDAP module), `FreeRADIUS`, `supervisord`
- **Database**: [PostgreSQL 18](https://www.postgresql.org)
- **Frontend**: [React](https://react.dev), TypeScript, [Chakra UI](https://chakra-ui.com), TanStack Router & Query, Vite
- **Tooling & Testing**: Docker Compose, Traefik, Pytest, Biome, Playwright

---

## Quick Start & Deployment

> [!IMPORTANT]
> **Single-Origin Architecture (`0.6.0+`)**: The UI, `/api`, `/docs`, `/redoc`, and `/mcp/` are all served from **one origin** via nginx/Traefik proxying. Keep `VITE_API_URL` empty when building the frontend image and set `FRONTEND_HOST` to match your browser URL (scheme + host + port).

### Deploy on Localhost

```bash
git clone https://github.com/prachi25-id/tacacs-ng-ui.git
cd tacacs-ng-ui
cp .env.example .env   # edit SECRET_KEY, FIRST_SUPERUSER_PASSWORD, POSTGRES_PASSWORD
docker compose up -d --build
```

Default URLs:
- **Web UI**: <http://localhost:5173> (`FIRST_SUPERUSER` / `FIRST_SUPERUSER_PASSWORD` from `.env`)
- **Swagger / ReDoc**: <http://localhost:5173/docs> · <http://localhost:5173/redoc>
- **MCP Endpoint**: <http://localhost:5173/mcp/>
- **Backend Direct**: <http://localhost:8000>

### Deploy on Remote Server / Staging (`8087`)

If running the dedicated staging stack (`docker-compose.8087.yml`) on port `8087` (Frontend `:8087`, TACACS+ `:4949 -> 49/tcp`, RADIUS `:2812/udp`, `:2813/udp`) with `.env.8087`:

```bash
git clone https://github.com/prachi25-id/tacacs-ng-ui.git
cd tacacs-ng-ui
docker compose --env-file .env.8087 -f docker-compose.8087.yml up -d --build
```

Run backend database migrations check and LDAP sync tests inside the running backend container:

```bash
docker compose --env-file .env.8087 -f docker-compose.8087.yml exec backend uv run alembic current
docker compose --env-file .env.8087 -f docker-compose.8087.yml exec backend uv run pytest tests/crud/test_tacacs_ldap_sync.py
```

For general single-server IP deployment (`DOMAIN=<server-ip>`, `FRONTEND_HOST=http://<server-ip>:5173`), edit `.env` and run `docker compose up -d --build`.

### Deploy with Domain Name (HTTPS via Traefik)

```bash
git clone https://github.com/prachi25-id/tacacs-ng-ui.git
cd tacacs-ng-ui
bash setup.sh
```

`setup.sh` generates secrets into `.env`, starts Traefik with Let's Encrypt HTTPS, builds images, applies Alembic migrations, and prints the initial admin credentials. See [docs/en/deployment.md](docs/en/deployment.md) for details.

---

## Configuration

Before exposing any deployment, replace all `changethis` defaults in `.env` (or `.env.8087`):
- `SECRET_KEY` (`openssl rand -hex 32`)
- `FIRST_SUPERUSER_PASSWORD`
- `POSTGRES_PASSWORD`

Optional SSO/OAuth (`GOOGLE_*`, `KEYCLOAK_*`, `MICROSOFT_*`), SMTP, SIEM (`SIEM_WEBHOOK_URL`, `SIEM_SYSLOG_HOST`), and per-zone MAVIS overrides (`MAVIS_OVERRIDE_*`) are documented in [`.env.example`](.env.example) and [docs/en/deployment.md](docs/en/deployment.md).

---

## High Availability (HA) Deployment

Supports three HA models (**A — Independent**, **B — Primary–Standby** with PostgreSQL streaming replication, and **C — Multi-Node** primary + N standbys with automatic config fan-out and one-click failover promotion). All models support `MAVIS_OVERRIDE_*` per-zone LDAP overrides, and only the primary node executes automated TACACS+ LDAP group reconciliation.

<p align="center">
  <img src="img/high-availability-model-a.svg" alt="Model A — Independent" width="49%" />
  <img src="img/high-availability-model-b.svg" alt="Model B — Primary–Standby" width="49%" />
</p>

Full guide: [docs/en/high-availability.md](docs/en/high-availability.md).

---

## MCP Server

Exposes a [Model Context Protocol](https://modelcontextprotocol.io) endpoint at `/mcp/` (`MCP_ENABLED=true`) authenticated by scoped, revocable API keys (`read-only` or `read-write`, secrets redacted). LLM clients can inspect entities, preview diffs, and run real `tac_plus-ng -P` syntax checks, while config activation/daemon reload remains strictly human-controlled in the UI. Full guide: [docs/en/mcp-server.md](docs/en/mcp-server.md).

---

## Screenshots

### Dashboard
![Dashboard](img/dashboard.png)

### TACACS+ Groups & Automated LDAP Sync
![TACACS Groups Sync](img/tacacs-groups-ldap-sync.png)

### RADIUS LDAP Connection Settings
![RADIUS LDAP Settings](img/radius-ldap.png)

### MAVIS (TACACS+ LDAP/AD Backend)
![MAVIS Settings](img/mavises.png)

### TACACS+ Config Generator & Active Config
![TACACS Config Generator](img/dashboard-tacacs-config.png)
![Active TACACS Config](img/tacacs_config.png)

### Rulesets & Profiles
![Rulesets](img/rulesets.png)
![Profiles](img/profiles.png)

### Hosts, Users & NG Settings
![Hosts](img/hosts.png)
![TACACS Users](img/tacacs-users.png)
![TACACS NG Settings](img/tacacs-ng-settings.png)

### Logs, AAA Statistics & Audit Logs
![TACACS Logs](img/tacacs-logs.png)
![AAA Statistics](img/aaa-statistics.png)
![Audit Logs](img/audit-logs.png)

### API Docs & Auth Providers
![API Docs](img/api.png)
![Auth Providers](img/auth-providers.png)

---

## Documentation

- [User Guide](docs/en/user-guide.md)
- [Deployment Guide](docs/en/deployment.md)
- [High Availability Guide](docs/en/high-availability.md)
- [Alerts & Anomaly Workflow](docs/en/alert-anomaly-workflow.md)
- [MCP Server Guide](docs/en/mcp-server.md)
- [Backend Development](backend/README.md) · [Frontend Development](frontend/README.md)
- [Release Notes](docs/en/release-notes.md)

---

## License

Licensed under the terms of the [MIT License](LICENSE).

- Repository: <https://github.com/prachi25-id/tacacs-ng-ui>
- Upstream project: <https://github.com/thangphan205/tacacs-ng-ui>
