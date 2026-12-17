# IQ NAC (`tacacs-ng-ui`)

<div align="center">

[![FastAPI](https://img.shields.io/badge/FastAPI-005571?style=for-the-badge&logo=fastapi)](https://fastapi.tiangolo.com)
[![React](https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)](https://react.dev)
[![Chakra UI](https://img.shields.io/badge/Chakra--UI-319795?style=for-the-badge&logo=chakra-ui)](https://chakra-ui.com)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL_18-316192?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white)](https://www.docker.com)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge)](./LICENSE)

</div>

**IQ NAC** is a unified Network Access Control (AAA) platform for managing **`tac_plus-ng` (TACACS+)** and **FreeRADIUS (RADIUS)** with automated OpenLDAP / Active Directory synchronization, configuration validation, and real-time monitoring.

<p align="center">
  <img src="img/dashboard.png" alt="IQ NAC Security and Analytics Dashboard" width="850px" />
</p>

---

## Core Features

### Unified AAA Dashboard & Protocol Sync
- Live synchronization banners for **TACACS+** and **FreeRADIUS** showing validation state, daemon status (`Running` / `Stopped`), last sync timestamp, and one-click **Regenerate & Reload**.
- Protocol filter (**All Protocols**, **TACACS+**, **RADIUS**) with today's authentication, authorization, and accounting summaries.

### TACACS+ (`tac_plus-ng`) & Bidirectional LDAP Sync
- **Full Entity Management**: Hosts, Groups, Local Users (`mavis`, `crypt`, `clear`), Profiles (including Cisco, Arista, Huawei, Juniper, Palo Alto, and Fortinet seed profiles), Rulesets, NG Settings, and versioned configuration snapshots validated with `tac_plus-ng -P`.
- **Automated 60-Second LDAP Group Sync**:
  - Primary node runs `_tacacs_ldap_sync_loop` every 60 seconds (standby nodes skip reconciliation).
  - Discovers groups from OpenLDAP / AD using MAVIS settings and imports new groups with `is_ldap_managed=True`.
  - Promotes confirmed existing LDAP groups while preserving manually created groups (`is_ldap_managed=False`).
  - Automatically deletes missing LDAP-managed groups and removes their matching `RulesetScript` authorization rules (cascading `RulesetScriptSet`), while preserving shared profiles and unrelated rulesets.
  - Validates generated `tac_plus-ng.cfg` before committing, rolls back on validation failure, audit-logs automatic deletions, and restarts `tac_plus-ng` only when changes occur.
- **TACACS LDAP Settings (`/mavises`)**: Structured LDAP configuration form (`LDAP URL`, `Bind DN`, `Bind password`, `Base DN`, `User search base`, `Username attribute`, `User search filter`, `Group search base`, `Group search filter`, `Group member attribute`, `Group name attribute`, `Enable TACACS LDAP`, `Use SSL (LDAPS)`, `Use StartTLS`), **Test Connection**, **Sync groups now**, live LDAP Users / Groups browser, and raw MAVIS environment variable table.

### FreeRADIUS & Directory Policies
- **RADIUS Entities**: NAS Clients, Local RADIUS Users & Groups, Server Configuration, and atomic FreeRADIUS validation/reload.
- **RADIUS LDAP (`/radius/ldap`)**: Independent LDAP connection settings, connection test, and live user/group directory browser.
- **LDAP Reply Attributes (`/radius/reply_attributes`)**: Map RADIUS check/reply attributes to LDAP groups, including detection and cleanup of orphaned attributes left behind when a group is deleted from LDAP.

### Observability, Security & High Availability
- **Logs & Auditing**: Structured TACACS+ and RADIUS auth/accounting logs, AAA trend statistics, and superuser Audit Logs with before/after snapshots and CSV export.
- **Alerting & Anomaly Detection**: Configurable alert rules (Slack, Telegram, Discord, Teams, Google Chat, Email, Webhook), SIEM forwarding (Splunk HEC Webhook & Syslog), and daily `IsolationForest` behavioral scoring.
- **Authentication & API**: JWT auth, Passkeys (WebAuthn), Google OAuth, Keycloak OIDC, Microsoft/Entra ID, scoped API keys, and MCP endpoint (`/mcp/`).
- **High Availability**: Primary–Standby and Multi-Node HA (`MAVIS_OVERRIDE_*` per-zone LDAP support).

---

## Screenshots

### TACACS+ Groups & Bidirectional LDAP Sync
![TACACS Groups and LDAP Sync](img/tacacs-groups-ldap-sync.png)

### LDAP Connection Settings
![LDAP Connection Settings](img/radius-ldap.png)

---

## Quick Start

### 1. Staging / Port `8087` Stack (`docker-compose.8087.yml`)

```bash
git clone https://github.com/prachi25-id/tacacs-ng-ui.git
cd tacacs-ng-ui
docker compose --env-file .env.8087 -f docker-compose.8087.yml up -d --build
```

Verify migrations and run TACACS LDAP sync tests:

```bash
docker compose --env-file .env.8087 -f docker-compose.8087.yml exec backend uv run alembic current
docker compose --env-file .env.8087 -f docker-compose.8087.yml exec backend uv run pytest tests/crud/test_tacacs_ldap_sync.py
```

| Service | Port |
|---|---|
| Web UI / API / Swagger (`/docs`) / MCP (`/mcp/`) | `8087` -> `80` |
| TACACS+ (`tac_plus-ng`) | `4949` -> `49/tcp` |
| RADIUS Auth / Accounting (`FreeRADIUS`) | `2812` -> `1812/udp`, `2813` -> `1813/udp` |

### 2. Standard / Production Stack (`docker-compose.yml`)

```bash
git clone https://github.com/prachi25-id/tacacs-ng-ui.git
cd tacacs-ng-ui
cp .env.example .env   # set DOMAIN, FRONTEND_HOST, SECRET_KEY, FIRST_SUPERUSER_PASSWORD, POSTGRES_PASSWORD
docker compose up -d --build
```

- Single-origin routing serves the UI, `/api`, `/docs`, `/redoc`, and `/mcp/` on `FRONTEND_HOST` (keep `VITE_API_URL` empty when building).
- For HTTPS with Traefik and Let's Encrypt, run `bash setup.sh`.

---

## Documentation

- [User Guide](docs/en/user-guide.md)
- [Deployment Guide](docs/en/deployment.md)
- [High Availability Guide](docs/en/high-availability.md)
- [Alerts & Anomaly Workflow](docs/en/alert-anomaly-workflow.md)
- [MCP Server Guide](docs/en/mcp-server.md)
- [Device Config Examples](docs/en/config-examples/cisco.md) (Cisco, Juniper, Arista, Huawei)

---

## License

Licensed under the [MIT License](LICENSE).
