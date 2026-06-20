# Design Document: Hornet Monitoring Platform

## Overview

Hornet is a self-hosted monitoring and observability platform. It periodically checks HTTP/HTTPS endpoints, TCP ports, APIs, SSL certificates, domain registrations, Docker containers, and server host metrics. When a service fails, Hornet opens an Incident, dispatches Alerts to notification channels, and updates public Status Pages in real time.

**Deployment target:** Single VPS — 2 vCPU, 4 GB RAM, 40 GB SSD.
**Tenancy model:** Single-tenant. One installation serves one organization with one Workspace. No SaaS billing, no subscription plans, no multi-tenant isolation.
**Distribution model:** Flat self-hosted product. Users deploy via Docker Compose with a single install command.

Core design priorities:

1. **Check loop reliability** — Checks fire on schedule without duplication or stale locks.
2. **Low-latency alerting** — State transitions reach notification channels within 60 seconds.
3. **Data correctness** — Check results round-trip through storage without field loss (Requirement 16.5).
4. **Resource efficiency** — All services fit within 4 GB RAM on a 2-vCPU host with room for the monitoring workload.

---

## Architecture

### System Context Diagram

```mermaid
graph TD
    User["User / Team Member\n(Browser)"]
    Agent["Server Agent\n(Linux Host)"]
    External["External Endpoints\n(HTTP, TCP, DNS, WHOIS/RDAP)"]

    subgraph Hornet Platform (single VPS)
        Web["Web App\n(Next.js SSR)"]
        API["API Server\n(Fastify REST + WebSocket)"]
        Scheduler["Scheduler"]
        Worker["Check Worker Pool"]
        AlertSvc["Alert Service"]
        StatusSvc["Status Page\n(Next.js SSR)"]
        DB[("PostgreSQL")]
        Redis[("Redis\n(Locks + Queue + Cache)")]
    end

    User --> Web
    User --> StatusSvc
    Agent --> API
    Web --> API
    API --> DB
    API --> Redis
    Scheduler --> Redis
    Scheduler --> Redis
    Worker --> External
    Worker --> DB
    Worker --> AlertSvc
    AlertSvc --> DB
```

### Component Responsibilities

| Component | Responsibility |
|---|---|
| **Web App** | Authenticated dashboard (Next.js, SSR + React). All UI pages. |
| **API Server** | REST API consumed by the Web App and Server Agents. Enforces auth and RBAC. |
| **Scheduler** | Ticks every 10 s, queries due monitors, enqueues check jobs. Holds runner lock in Redis. |
| **Check Worker Pool** | Processes check jobs: executes HTTP/TCP/API/SSL/Docker/domain checks, writes results, drives the state machine. |
| **Alert Service** | Consumes state-transition events from the queue, dispatches notifications with retry/backoff logic. |
| **Status Page** | Renders public status pages as server-side HTML. Reads from Redis cache. |
| **PostgreSQL** | Source of truth for all persistent data. |
| **Redis** | Distributed scheduler lock, job queue (BullMQ), short-lived caches (badge SVG, status page data). |
| **Server Agent** | Lightweight Go binary installed on monitored Linux hosts. Pushes metrics to the API over HTTPS. |

### VPS Resource Budget

Running everything on 2 vCPU / 4 GB RAM requires disciplined memory allocation:

| Service | Est. RAM |
|---|---|
| PostgreSQL | 512 MB |
| Redis | 128 MB |
| API Server (Fastify) | 200 MB |
| Next.js Web App | 256 MB |
| Scheduler + Check Workers | 256 MB |
| Alert Worker | 128 MB |
| OS + Docker overhead | 512 MB |
| **Total** | **~2 GB (headroom ~2 GB)** |

Check Workers are capped at **20 concurrent checks** to prevent CPU and connection saturation. This supports monitoring up to ~500 monitors on a 60-second interval comfortably on a single VPS.

### Request Flow: Check Execution

```mermaid
sequenceDiagram
    participant S as Scheduler
    participant R as Redis
    participant Q as BullMQ Queue
    participant W as Check Worker
    participant DB as PostgreSQL
    participant A as Alert Service

    S->>R: Acquire runner lock (SET NX TTL=15min)
    R-->>S: Lock acquired
    S->>DB: Query monitors due (next_check_at <= NOW())
    S->>Q: Enqueue check jobs (batch)
    S->>R: Release runner lock
    W->>Q: Dequeue check job
    W->>External: Execute check (HTTP/TCP/etc.)
    W->>DB: Write CheckResult
    W->>DB: Update state machine counters + monitor.state
    W->>Q: Emit state-transition event (if state changed)
    A->>Q: Consume state-transition event
    A->>DB: Write AlertLog
    A->>External: Dispatch notification
```

---

## Technology Stack

### Backend

| Layer | Technology | Rationale |
|---|---|---|
| Runtime | **Node.js 20 LTS** (TypeScript) | Excellent async I/O for concurrent checks; same language as frontend. |
| API Framework | **Fastify 4** | Low overhead (~35 MB RAM), native TypeScript, schema validation via Zod. |
| ORM | **Drizzle ORM** | Type-safe SQL, schema-as-code, lightweight PostgreSQL migrations. |
| Job Queue | **BullMQ** (Redis-backed) | Reliable retries, priorities, dead-letter queues, concurrency limits. |
| Scheduler | **Custom tick loop** | Polls every 10 s, acquires Redis lock, queries due monitors, enqueues jobs. |
| HTTP Client | **undici** | Node.js native, supports HTTP/2, custom timeouts, TLS inspection. |
| SSL Parsing | **node:tls** + **@peculiar/x509** | Built-in TLS for handshake; x509 for issuer, SANs, expiry extraction. |
| DNS / RDAP | **node:dns/promises** + **node-fetch** | Native DNS resolution; RDAP over HTTPS with WHOIS fallback. |
| WebSocket | **@fastify/websocket** | Push real-time dashboard updates without polling. |

### Frontend

| Layer | Technology |
|---|---|
| Framework | **Next.js 14** (App Router, SSR + React Server Components) |
| UI Components | **shadcn/ui** + **Tailwind CSS** |
| Charts | **Recharts** (response time, uptime bars) |
| State / Fetching | **TanStack Query** (React Query) |
| Auth | **NextAuth.js** (session-based) |

### Infrastructure

| Layer | Technology |
|---|---|
| Database | **PostgreSQL 16** |
| Cache / Queue | **Redis 7** |
| Containerization | **Docker** + **Docker Compose** |
| Reverse Proxy | **Caddy** (automatic HTTPS via Let's Encrypt) |

### Server Agent

| Layer | Technology | Rationale |
|---|---|---|
| Language | **Go 1.22** | Single static binary, ~20 MB RAM footprint, cross-compiles for all target Linux distros. |
| Metrics | **gopsutil** | CPU, memory, disk, network, load average. |
| Docker API | **docker/client** (official Go SDK) | Connects to local Docker Engine unix socket. |
| Transport | **net/http** with TLS | Outbound HTTPS only; no inbound ports required (Requirement 12.10). |

---

## Components and Interfaces

### Scheduler Service

The Scheduler runs inside the API process in self-hosted mode (no separate container needed). It ticks every **10 seconds**.

**Algorithm:**
1. Attempt to acquire Redis distributed lock (`scheduler:runner_lock`, SET NX, TTL=15 min).
2. If lock is already held → skip this cycle (Requirement 4b.2).
3. Query `monitors` where `next_check_at <= NOW() AND deleted_at IS NULL AND paused_at IS NULL`.
4. Batch-enqueue `check:{monitorId}` jobs into BullMQ.
5. Update `next_check_at = NOW() + check_interval_seconds` for each enqueued monitor.
6. Release lock.
7. On scheduler tick, check if any lock has been held > 15 min → force-clear and log stale lock event (Requirement 4b.4).

**Domain Monitor Scheduling:**
Domain monitors have `check_type = 'domain'` and `check_interval_seconds = 86400`. They are enqueued by the same scheduler but placed on a separate BullMQ queue (`domain-check`) to isolate their slow cadence from the main check cycle (Requirement 10.8).

### Uptime Monitor (HTTP/HTTPS + TCP)

**HTTP/HTTPS Check execution:**
1. Build request: method, URL, headers, timeout.
2. Execute via `undici` with `connectTimeout` and `bodyTimeout`.
3. On response: record `status_code`, `response_time_ms`, optionally `response_body` (truncated to 10 KB for API monitors; never stored for Sensitive monitors).
4. Evaluate: compare `status_code` to `expected_status_code`. If keyword validation enabled, check `response_body`.
5. On TLS handshake: extract certificate → feed to SSL Monitor component.
6. Write `CheckResult`. Invoke state machine.

**TCP Check execution:**
1. Open TCP socket to `host:port` with configurable timeout (default 10 s).
2. If banner validation enabled: read first 1 KB from socket, compare to expected banner string.
3. Record `connection_time_ms`, `status` (`up`/`down`), `reason`.
4. Write `CheckResult`. Invoke state machine.

**State Machine (shared across HTTP, TCP, API):**

```
States: up | down | degraded | paused

Transitions:
  up        → down:      3 consecutive failed checks
  down      → up:        2 consecutive successful checks
  up        → degraded:  response_time_ms > degradation_threshold for 2 consecutive checks
  degraded  → down:      3 consecutive failed checks
  degraded  → up:        2 consecutive successful checks
  any       → paused:    user pauses monitor
  paused    → up:        user resumes monitor (re-evaluates on next check)
```

`consecutive_failures` and `consecutive_successes` counters are stored on the `monitors` row and updated atomically with each check result write.

### SSL Monitor

Executes as part of every HTTP/HTTPS check whenever a TLS handshake succeeds:

1. Extract: `issuer`, `subject`, `not_after`, `SANs`, `fingerprint_sha256`, `tls_version`, `cipher_suite`.
2. Calculate `days_until_expiry = floor((not_after - NOW()) / 86400)`.
3. Upsert `ssl_certificates` row for the monitor.
4. Compare `fingerprint_sha256` to the stored value → if changed, emit `ssl.cert_changed` event.
5. Emit `ssl.expiry_warning` when `days_until_expiry` first crosses 30, 14, or 7 (tracked in `expiry_alerted_days[]` to prevent re-dispatch).

### API Monitor

Extends HTTP/HTTPS check:

1. Supports all 5 HTTP methods: GET, POST, PUT, PATCH, DELETE.
2. Configurable request body (`application/json` or `application/x-www-form-urlencoded`), auth (`Bearer`, `Basic`, `api-key-header`).
3. JSON path assertion evaluation via **jsonpath-plus**.
4. Sensitive flag: if `is_sensitive = true`, `response_body` is never written (Requirements 4.8, 16.6).

### Domain Monitor

1. Perform RDAP lookup first (IANA bootstrap → TLD-specific RDAP endpoint).
2. On RDAP failure: fall back to WHOIS via TCP port 43.
3. On both failures: record `check_result = 'unknown'`, `failure_reason`.
4. Parse expiry date, registrar name.
5. DNS resolution: `dns.resolve4()` + `dns.resolveNs()`. Compare to previous stored values.
6. On DNS change: emit `domain.dns_changed` event.
7. On expiry threshold (90/30/14/7 days): emit `domain.expiry_warning`.
8. Write `DomainCheckResult`.

### Docker Monitor

Requires Server Agent on the monitored host. The Agent polls the local Docker Engine socket and pushes structured payloads to the Hornet API. The Docker Monitor component:

1. Receives push at `POST /api/v1/agent/metrics` (agent bearer token auth).
2. Extracts: `name`, `status`, `restart_count`, `cpu_percent`, `memory_mb`, `health_status`.
3. Compares `restart_count` to previous value → on increase, emit `docker.container_restart`.
4. On status transition from `running` → non-running: emit `docker.container_down`.
5. On threshold breach for 2 consecutive checks: emit `docker.resource_threshold`.

### Incident Manager

Subscribes to state-transition events:

- `monitor.down` event → create `Incident` record (`status=open`, `detected_at=now`), unless monitor is in an active Maintenance Window (Requirement 5.7).
- `monitor.up` event (open incident exists) → close incident: set `resolved_at=now`, compute `duration_minutes`.
- `monitor.degraded` → no Incident created (Requirement 1.12).
- Each subsequent check result while incident is open → append an `IncidentEvent` record (Requirements 5.3, 5.8).

### Alert Manager

Consumes alert events from BullMQ:

1. Look up alert channels for the monitor.
2. Check suppression: if monitor is inside an active Maintenance Window → skip dispatch (Requirement 6.7).
3. Dispatch to each channel via adapter (Email, Slack, Telegram, Discord, Webhook).
4. On failure: retry with exponential backoff — delays of 5 s, 15 s, 35 s — for exactly 3 retries (4 total attempts). Mark `status=failed` after all retries exhausted (Requirement 6.4).
5. Check escalation policy: if incident open > `escalation_minutes`, dispatch escalation alert.
6. Write `AlertLog` entry for every attempt.

**Webhook payload** (Requirement 6.9):
```json
{
  "event": "monitor.down",
  "monitor_id": "mon_abc123",
  "monitor_name": "Production API",
  "status": "down",
  "timestamp": "2024-01-15T10:30:00Z",
  "message": "Production API is down — HTTP 503 received"
}
```

**Alert dispatch pipeline (BullMQ):**
```
State Transition Event
       │
       ▼
[alert-dispatch queue]
  ├── Job: attempt 1 → dispatch
  │   ├── success → write AlertLog(sent), done
  │   └── failure → schedule retry +5s
  │       └── retry 1 → dispatch
  │           ├── success → write AlertLog(sent), done
  │           └── failure → schedule retry +15s
  │               └── retry 2 → dispatch
  │                   ├── success → write AlertLog(sent), done
  │                   └── failure → schedule retry +35s
  │                       └── retry 3 → dispatch
  │                           ├── success → write AlertLog(sent), done
  │                           └── failure → write AlertLog(failed), stop
```

### Status Page Service

- Rendered as server-side HTML by Next.js SSR (Requirement 8.9).
- Custom domains via DNS CNAME → Hornet host; Caddy provisions TLS cert per domain via ACME.
- Data sourced from Redis cache (TTL: 60 s) to ensure sub-3-second load (Requirement 8.7).
- 90-day uptime bars: one bar per day, calculated from `hourly_summaries` and recent raw checks.
- Custom branding (logo URL, primary color) from `workspace.branding` JSONB.

### SVG Status Badge

- Served at `GET /badge/:monitorId.svg` (no authentication).
- Generated by a server-side handler that reads the current `monitor.state` and 30-day uptime from the database.
- Cached in Redis with TTL of 60 seconds (`badge:{monitorId}` key) so CDN/browser cache-control can reflect changes within 60 s (Requirement 18.3).
- Response headers: `Cache-Control: public, max-age=60`, `Content-Type: image/svg+xml`.
- SVG template is a simple text template with status label ("UP"/"DOWN") and uptime percentage interpolated in.

### Dashboard (Web Application)

- Authenticated Next.js app, sessions via NextAuth.js (email/password).
- Real-time updates via WebSocket: client subscribes to `workspace` channel. Server pushes:
  - `check.result` — new check result.
  - `monitor.state_changed` — state transition.
  - `incident.opened` / `incident.resolved`.
- Update interval ≤ 60 s (Requirement 7.4). WebSocket provides immediate push; polling fallback via React Query for non-WS clients.

### Audit Log

- Append-only writes to `audit_logs` table. The application database user role is granted no `UPDATE` or `DELETE` on this table.
- Written synchronously by the API server for every user-initiated action.
- Fields: `action_type`, `actor_user_id`, `actor_ip`, `resource_type`, `resource_id`, `timestamp`, `before_snapshot` (JSONB), `after_snapshot` (JSONB).
- Retained minimum 90 days (Requirement 14.5).
- Exposed via paginated API, filterable by actor, action type, resource type, and date range.

---

## Data Models

### Entity Relationship Overview

```mermaid
erDiagram
    Workspace ||--o{ Monitor : contains
    Workspace ||--o{ User : members
    Workspace ||--o{ AlertChannel : has
    Workspace ||--o{ MaintenanceWindow : schedules
    Workspace ||--o{ StatusPage : publishes
    Monitor ||--o{ CheckResult : produces
    Monitor ||--o{ Incident : generates
    Monitor ||--o{ SslCertificate : tracks
    Monitor ||--o{ DomainCheckResult : tracks
    Monitor }o--o{ MaintenanceWindow : affected_by
    Incident ||--o{ IncidentEvent : timeline
    Incident ||--o{ AlertLog : triggers
    AlertChannel ||--o{ AlertLog : receives
    User ||--o{ AuditLog : generates
    StatusPage }o--o{ Monitor : displays
    Agent ||--o{ AgentMetric : reports
```

### Core Table Schemas

#### `workspaces`

```sql
id          UUID PRIMARY KEY DEFAULT gen_random_uuid()
name        TEXT NOT NULL
slug        TEXT UNIQUE NOT NULL        -- used for status page subdomain
timezone    TEXT NOT NULL DEFAULT 'UTC'
branding    JSONB                       -- { logo_url, primary_color }
created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
```

> Single-tenant: there is exactly one row in this table per installation. No billing columns.

#### `users`

```sql
id              UUID PRIMARY KEY DEFAULT gen_random_uuid()
email           TEXT UNIQUE NOT NULL
password_hash   TEXT NOT NULL
name            TEXT
avatar_url      TEXT
created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
```

#### `workspace_members`

```sql
workspace_id    UUID REFERENCES workspaces(id)
user_id         UUID REFERENCES users(id)
role            TEXT NOT NULL   -- owner | admin | member | viewer
invited_by      UUID REFERENCES users(id)
joined_at       TIMESTAMPTZ
PRIMARY KEY (workspace_id, user_id)
```

#### `monitors`

```sql
id                       UUID PRIMARY KEY DEFAULT gen_random_uuid()
workspace_id             UUID NOT NULL REFERENCES workspaces(id)
created_by               UUID REFERENCES users(id)
name                     TEXT NOT NULL
check_type               TEXT NOT NULL  -- http | tcp | api | domain | docker | server
target                   TEXT NOT NULL  -- URL, host:port, domain name, or agent_id
check_interval_seconds   INT NOT NULL
timeout_seconds          INT NOT NULL DEFAULT 30
expected_status_code     INT
method                   TEXT           -- GET | HEAD | POST | PUT | PATCH | DELETE
request_headers          JSONB          -- { "key": "value" }
request_body             TEXT
request_body_type        TEXT           -- json | form
auth_type                TEXT           -- bearer | basic | api_key_header | none
auth_credentials         JSONB          -- encrypted at application layer before storage
keyword                  TEXT
keyword_condition        TEXT           -- contains | not_contains
tcp_port                 INT
banner_expected          TEXT
degradation_threshold_ms INT NOT NULL DEFAULT 2000
json_assertions          JSONB          -- [{ path, operator, value }]
is_sensitive             BOOLEAN NOT NULL DEFAULT FALSE
state                    TEXT NOT NULL DEFAULT 'up'  -- up | down | degraded | paused
consecutive_failures     INT NOT NULL DEFAULT 0
consecutive_successes    INT NOT NULL DEFAULT 0
next_check_at            TIMESTAMPTZ
last_checked_at          TIMESTAMPTZ
paused_at                TIMESTAMPTZ
deleted_at               TIMESTAMPTZ    -- soft delete (Requirement 19)
created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
```

#### `check_results`

```sql
id               UUID PRIMARY KEY DEFAULT gen_random_uuid()
monitor_id       UUID NOT NULL REFERENCES monitors(id)
checked_at       TIMESTAMPTZ NOT NULL
status           TEXT NOT NULL          -- up | down | degraded
status_code      INT
response_time_ms INT
response_body    TEXT                   -- NULL for sensitive monitors; max 10 KB
reason           TEXT                   -- timeout | connection_refused | banner_mismatch | keyword_missing | tls_error | invalid_json_response
tls_version      TEXT
cipher_suite     TEXT
created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()

-- Range-partitioned by checked_at (monthly) for efficient retention cleanup
```

**Partitioning:**
```sql
CREATE TABLE check_results (
  ...
) PARTITION BY RANGE (checked_at);

CREATE TABLE check_results_2024_01 PARTITION OF check_results
  FOR VALUES FROM ('2024-01-01') TO ('2024-02-01');
```

A background cron job creates the next month's partition 7 days in advance.

#### `hourly_summaries`

```sql
id               UUID PRIMARY KEY DEFAULT gen_random_uuid()
monitor_id       UUID NOT NULL REFERENCES monitors(id)
hour_start       TIMESTAMPTZ NOT NULL
uptime_pct       NUMERIC(5,2)
check_count      INT
up_count         INT
down_count       INT
avg_response_ms  INT
min_response_ms  INT
max_response_ms  INT
created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
UNIQUE (monitor_id, hour_start)
```

#### `ssl_certificates`

```sql
id                    UUID PRIMARY KEY DEFAULT gen_random_uuid()
monitor_id            UUID NOT NULL REFERENCES monitors(id)
issuer                TEXT
subject               TEXT
sans                  TEXT[]
not_before            TIMESTAMPTZ
not_after             TIMESTAMPTZ
days_until_expiry     INT
fingerprint_sha256    TEXT
tls_version           TEXT
cipher_suite          TEXT
expiry_alerted_days   INT[]   -- thresholds already dispatched: e.g. [30, 14]
last_seen_at          TIMESTAMPTZ
created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
```

#### `domain_check_results`

```sql
id                  UUID PRIMARY KEY DEFAULT gen_random_uuid()
monitor_id          UUID NOT NULL REFERENCES monitors(id)
checked_at          TIMESTAMPTZ NOT NULL
registrar           TEXT
expiry_date         DATE
days_until_expiry   INT
dns_ips             TEXT[]
dns_nameservers     TEXT[]
dns_changed         BOOLEAN NOT NULL DEFAULT FALSE
lookup_method       TEXT        -- rdap | whois | unknown
failure_reason      TEXT
expiry_alerted_days INT[]
```

#### `incidents`

```sql
id               UUID PRIMARY KEY DEFAULT gen_random_uuid()
monitor_id       UUID NOT NULL REFERENCES monitors(id)
workspace_id     UUID NOT NULL REFERENCES workspaces(id)
status           TEXT NOT NULL DEFAULT 'open'  -- open | resolved
detected_at      TIMESTAMPTZ NOT NULL
resolved_at      TIMESTAMPTZ
duration_minutes INT
root_cause       TEXT
root_cause_by    UUID REFERENCES users(id)
trigger_check_id UUID REFERENCES check_results(id)
created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
```

#### `incident_events`

```sql
id               UUID PRIMARY KEY DEFAULT gen_random_uuid()
incident_id      UUID NOT NULL REFERENCES incidents(id)
check_result_id  UUID REFERENCES check_results(id)
event_type       TEXT NOT NULL  -- check_result | state_change | note
message          TEXT
created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
```

#### `alert_channels`

```sql
id              UUID PRIMARY KEY DEFAULT gen_random_uuid()
workspace_id    UUID NOT NULL REFERENCES workspaces(id)
name            TEXT NOT NULL
channel_type    TEXT NOT NULL  -- email | slack | telegram | discord | webhook
config          JSONB NOT NULL -- encrypted: { url, token, email, chat_id, etc. }
created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
```

#### `monitor_alert_channels` (junction)

```sql
monitor_id            UUID REFERENCES monitors(id)
alert_channel_id      UUID REFERENCES alert_channels(id)
alert_on_down         BOOLEAN NOT NULL DEFAULT TRUE
alert_on_up           BOOLEAN NOT NULL DEFAULT TRUE
alert_on_degraded     BOOLEAN NOT NULL DEFAULT FALSE
escalation_minutes    INT
escalation_channel_id UUID REFERENCES alert_channels(id)
PRIMARY KEY (monitor_id, alert_channel_id)
```

#### `alert_logs`

```sql
id               UUID PRIMARY KEY DEFAULT gen_random_uuid()
monitor_id       UUID NOT NULL REFERENCES monitors(id)
incident_id      UUID REFERENCES incidents(id)
alert_channel_id UUID NOT NULL REFERENCES alert_channels(id)
event_type       TEXT NOT NULL  -- monitor.down | monitor.up | monitor.degraded | ssl.expiry | domain.expiry | agent.offline | docker.container_down | etc.
status           TEXT NOT NULL  -- sent | failed | suppressed
attempt_count    INT NOT NULL DEFAULT 1
dispatched_at    TIMESTAMPTZ
failed_at        TIMESTAMPTZ
payload          JSONB          -- snapshot of sent payload
created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
```

#### `maintenance_windows`

```sql
id              UUID PRIMARY KEY DEFAULT gen_random_uuid()
workspace_id    UUID NOT NULL REFERENCES workspaces(id)
name            TEXT NOT NULL
start_at        TIMESTAMPTZ NOT NULL  -- stored UTC
end_at          TIMESTAMPTZ NOT NULL  -- stored UTC
description     TEXT
recurrence      TEXT        -- NULL | daily | weekly
created_by      UUID REFERENCES users(id)
created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
```

#### `maintenance_window_monitors` (junction)

```sql
maintenance_window_id   UUID REFERENCES maintenance_windows(id)
monitor_id              UUID REFERENCES monitors(id)
PRIMARY KEY (maintenance_window_id, monitor_id)
```

#### `status_pages`

```sql
id                       UUID PRIMARY KEY DEFAULT gen_random_uuid()
workspace_id             UUID NOT NULL REFERENCES workspaces(id)
name                     TEXT NOT NULL
subdomain                TEXT UNIQUE   -- e.g. "mycompany" → mycompany.status.hornet.local
custom_domain            TEXT UNIQUE   -- e.g. "status.mycompany.com"
custom_domain_verified   BOOLEAN NOT NULL DEFAULT FALSE
is_public                BOOLEAN NOT NULL DEFAULT TRUE
created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
```

#### `status_page_monitors` (junction)

```sql
status_page_id   UUID REFERENCES status_pages(id)
monitor_id       UUID REFERENCES monitors(id)
display_order    INT NOT NULL DEFAULT 0
PRIMARY KEY (status_page_id, monitor_id)
```

#### `audit_logs`

```sql
id               UUID PRIMARY KEY DEFAULT gen_random_uuid()
workspace_id     UUID NOT NULL REFERENCES workspaces(id)
actor_user_id    UUID REFERENCES users(id)
actor_ip         INET
action_type      TEXT NOT NULL  -- monitor.created | monitor.deleted | member.invited | etc.
resource_type    TEXT NOT NULL
resource_id      UUID
before_snapshot  JSONB
after_snapshot   JSONB
created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
-- Application DB user has no UPDATE or DELETE privilege on this table
```

#### `agents`

```sql
id              UUID PRIMARY KEY DEFAULT gen_random_uuid()
workspace_id    UUID NOT NULL REFERENCES workspaces(id)
name            TEXT NOT NULL
token_hash      TEXT NOT NULL UNIQUE  -- SHA-256 of bearer token
os_info         JSONB                 -- { distro, version, hostname }
last_seen_at    TIMESTAMPTZ
created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
```

#### `agent_metrics`

```sql
id           UUID PRIMARY KEY DEFAULT gen_random_uuid()
agent_id     UUID NOT NULL REFERENCES agents(id)
reported_at  TIMESTAMPTZ NOT NULL
cpu_pct      NUMERIC(5,2)
memory_pct   NUMERIC(5,2)
load_avg_1m  NUMERIC(6,2)
load_avg_5m  NUMERIC(6,2)
load_avg_15m NUMERIC(6,2)
disk_usage   JSONB   -- [{ mount, used_pct, used_bytes, total_bytes }]
network_io   JSONB   -- [{ interface, rx_bytes, tx_bytes }]
services     JSONB   -- [{ name, running }]
containers   JSONB   -- [{ name, status, restart_count, cpu_pct, memory_mb, health }]
```

### Indexing Strategy

```sql
-- Scheduler: find due monitors
CREATE INDEX idx_monitors_next_check ON monitors(next_check_at)
  WHERE deleted_at IS NULL AND paused_at IS NULL;

-- Check history queries
CREATE INDEX idx_check_results_monitor_time ON check_results(monitor_id, checked_at DESC);

-- Incident lookup
CREATE INDEX idx_incidents_monitor_status ON incidents(monitor_id, status);
CREATE INDEX idx_incidents_workspace ON incidents(workspace_id, detected_at DESC);

-- Alert log
CREATE INDEX idx_alert_logs_monitor ON alert_logs(monitor_id, created_at DESC);

-- Audit log filtering
CREATE INDEX idx_audit_logs_workspace_time ON audit_logs(workspace_id, created_at DESC);
CREATE INDEX idx_audit_logs_actor ON audit_logs(actor_user_id);

-- Agent metrics
CREATE INDEX idx_agent_metrics_agent_time ON agent_metrics(agent_id, reported_at DESC);
```

### Soft Delete Pattern

`monitors.deleted_at` is set on deletion. All active queries add `WHERE deleted_at IS NULL`. Soft-deleted monitors are hidden from the dashboard and excluded from monitor counts. A background retention job hard-deletes a monitor and all associated data once the 12-month retention window has passed since `deleted_at` (Requirement 19.4).

### Data Retention Implementation

```
Daily retention job:
1. Aggregate: INSERT INTO hourly_summaries SELECT ... FROM check_results
   WHERE checked_at < NOW() - INTERVAL '30 days' AND NOT EXISTS (
     SELECT 1 FROM hourly_summaries WHERE monitor_id = cr.monitor_id AND hour_start = ...
   )

2. Prune raw checks older than 12 months:
   DROP PARTITION check_results_{year}_{month}  -- for partitions > 12 months old
   (Dropping a partition is O(1) and does not impact active check execution)

3. Hard-delete expired soft-deleted monitors:
   DELETE FROM monitors WHERE deleted_at IS NOT NULL
     AND deleted_at < NOW() - INTERVAL '12 months'
   CASCADE handles associated check_results, incidents, alert_logs, audit_logs.
```

---

## API Design Overview

All endpoints are prefixed with `/api/v1`. The Web App and Server Agents are the two consumers. Authentication uses short-lived JWT access tokens (15 min TTL) + refresh tokens (7-day TTL) stored in httpOnly cookies. Agent endpoints use a static bearer token tied to `agents.token_hash`.

### Authentication

| Method | Path | Description |
|---|---|---|
| POST | `/auth/login` | Email/password → access + refresh tokens |
| POST | `/auth/refresh` | Exchange refresh token for new access token |
| POST | `/auth/logout` | Invalidate refresh token |
| GET | `/auth/me` | Current user profile |

### Monitors

| Method | Path | Description |
|---|---|---|
| GET | `/workspaces/:wid/monitors` | List monitors (paginated, filterable by status/type) |
| POST | `/workspaces/:wid/monitors` | Create monitor (validates config per Requirement 17) |
| GET | `/workspaces/:wid/monitors/:mid` | Monitor detail + SSL cert + last check |
| PUT | `/workspaces/:wid/monitors/:mid` | Update monitor configuration |
| DELETE | `/workspaces/:wid/monitors/:mid` | Soft delete (Admin/Owner only) |
| POST | `/workspaces/:wid/monitors/:mid/pause` | Pause or resume monitor |
| GET | `/workspaces/:wid/monitors/:mid/checks` | Check history (paginated, filterable by date/status) |
| GET | `/workspaces/:wid/monitors/:mid/uptime` | Uptime % for 24h / 7d / 30d / 90d |

### Incidents

| Method | Path | Description |
|---|---|---|
| GET | `/workspaces/:wid/incidents` | List incidents (open/resolved, paginated) |
| GET | `/workspaces/:wid/incidents/:iid` | Incident detail + timeline |
| PUT | `/workspaces/:wid/incidents/:iid` | Set root cause / acknowledge |

### Alert Channels

| Method | Path | Description |
|---|---|---|
| GET | `/workspaces/:wid/alert-channels` | List channels |
| POST | `/workspaces/:wid/alert-channels` | Create channel |
| PUT | `/workspaces/:wid/alert-channels/:cid` | Update channel |
| DELETE | `/workspaces/:wid/alert-channels/:cid` | Delete channel |
| POST | `/workspaces/:wid/alert-channels/:cid/test` | Send test notification |

### Status Pages

| Method | Path | Description |
|---|---|---|
| GET | `/workspaces/:wid/status-pages` | List status pages |
| POST | `/workspaces/:wid/status-pages` | Create status page |
| PUT | `/workspaces/:wid/status-pages/:pid` | Update status page |
| POST | `/workspaces/:wid/status-pages/:pid/verify-domain` | Trigger DNS verification |

### Team Management

| Method | Path | Description |
|---|---|---|
| GET | `/workspaces/:wid/members` | List members |
| POST | `/workspaces/:wid/members/invite` | Invite by email |
| PUT | `/workspaces/:wid/members/:uid/role` | Change role |
| DELETE | `/workspaces/:wid/members/:uid` | Remove member |

### Maintenance Windows

| Method | Path | Description |
|---|---|---|
| GET | `/workspaces/:wid/maintenance-windows` | List windows |
| POST | `/workspaces/:wid/maintenance-windows` | Create window |
| PUT | `/workspaces/:wid/maintenance-windows/:mwid` | Update window |
| DELETE | `/workspaces/:wid/maintenance-windows/:mwid` | Delete window |

### Audit Logs

| Method | Path | Description |
|---|---|---|
| GET | `/workspaces/:wid/audit-logs` | Paginated log (Admin/Owner only), filterable |

### Agent Endpoints

| Method | Path | Description |
|---|---|---|
| POST | `/agent/register` | Register new agent → returns bearer token |
| POST | `/agent/metrics` | Push host + container metrics (agent bearer token) |
| GET | `/agent/config` | Pull monitoring config for this agent |

### Public Endpoints (no auth)

| Method | Path | Description |
|---|---|---|
| GET | `/badge/:monitorId.svg` | SVG status badge (cached 60 s) |
| GET | `/status/:subdomain` | Public status page (SSR) |

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

**Property Reflection:** After prework analysis, several redundant pairs were identified and consolidated:
- Requirements 1.14/2.7 (3 failures → down) and 1.15/2.8 (2 successes → up) are covered by a single unified state machine property.
- Requirements 4.8 and 16.6 (sensitive monitors never store body) are the same property expressed twice.
- Requirements 6.7 and 5.7 (maintenance window suppression) are combined into one property covering both alerts and incidents.
- Requirements 4.4 and 4.5 (JSON assertion evaluation) are combined into a single round-trip assertion property.

---

### Property 1: Check Result Serialization Round-Trip

*For any* valid CheckResult record (containing any combination of status, status_code, response_time_ms, reason, tls_version, cipher_suite, and response_body fields), serializing the record to JSON and then deserializing it SHALL produce a record with field values identical to the original.

**Validates: Requirements 16.5**

---

### Property 2: State Machine — Three Consecutive Failures Transition to Down

*For any* Monitor in any non-paused state (up, degraded) that accumulates exactly 3 consecutive failed Check results, the Monitor state SHALL be "down" and the consecutive_failures counter SHALL equal 3 after the third failure is recorded.

**Validates: Requirements 1.14, 2.7**

---

### Property 3: State Machine — Two Consecutive Successes Recover from Down

*For any* Monitor currently in the "down" state that records exactly 2 consecutive successful Check results, the Monitor state SHALL transition to "up" and the consecutive_successes counter SHALL equal 2 after the second success is recorded.

**Validates: Requirements 1.15, 2.8**

---

### Property 4: Degradation State Machine

*For any* Monitor in the "up" state, when 2 consecutive Check results have response_time_ms exceeding the configured degradation_threshold_ms, the Monitor state SHALL be "degraded" and no Incident SHALL have been created for that transition.

**Validates: Requirements 1.11, 1.12**

---

### Property 5: Status Code Evaluation Correctness

*For any* HTTP/HTTPS Check where the response status code equals the Monitor's configured expected_status_code (and no other failure conditions apply), the Check result status SHALL be "up". *For any* Check where the response status code does not equal the configured expected_status_code, the Check result status SHALL be "down".

**Validates: Requirements 1.3, 1.4**

---

### Property 6: Keyword Validation

*For any* Monitor with keyword validation enabled, when the response body contains the configured keyword string the Check result SHALL be "up", and when the response body does not contain the keyword string the Check result SHALL be "down".

**Validates: Requirements 1.6**

---

### Property 7: Custom Headers Forwarded

*For any* Monitor configured with a non-empty set of custom request headers, every outbound HTTP request for that Monitor SHALL include all configured header key-value pairs.

**Validates: Requirements 1.8**

---

### Property 8: Incident Lifecycle — Open on Down, Resolve on Up

*For any* Monitor that transitions from "up" to "down", an Incident SHALL be created with status "open", the Monitor's identifier, and the triggering CheckResult identifier. *For any* open Incident whose Monitor subsequently transitions to "up", the Incident SHALL be marked "resolved" with resolved_at set and duration_minutes equal to floor((resolved_at − detected_at) in minutes).

**Validates: Requirements 1.9, 1.10, 5.1, 5.2**

---

### Property 9: Maintenance Window Suppresses Incidents and Alerts

*For any* Monitor associated with an active Maintenance Window, no new Incident SHALL be created and no Alert SHALL be dispatched for that Monitor for the duration of the window, regardless of the Check results recorded during that period.

**Validates: Requirements 5.7, 6.7, 9.3, 9.4**

---

### Property 10: Alert Retry Exhaustion

*For any* Alert dispatch that fails on the initial attempt, the Alert_Manager SHALL perform exactly 3 retry attempts using delays of 5 s, 15 s, and 35 s respectively; after the third retry also fails (4 total attempts), the Alert status SHALL be set to "failed" and no further retries SHALL occur.

**Validates: Requirements 6.4**

---

### Property 11: Webhook Payload Completeness

*For any* Alert dispatched via a generic webhook channel, the HTTP POST payload SHALL be valid JSON containing all 6 required fields: `event`, `monitor_id`, `monitor_name`, `status`, `timestamp` (ISO 8601 UTC), and `message`.

**Validates: Requirements 6.9**

---

### Property 12: Sensitive Monitor Response Body Suppression

*For any* Check executed against a Monitor where is_sensitive is true, the stored CheckResult SHALL have response_body equal to NULL, regardless of the size or content of the actual HTTP response body received.

**Validates: Requirements 4.8, 16.6**

---

### Property 13: API Response Body Truncation

*For any* API Monitor Check, the length of the stored response_body SHALL NOT exceed 10,240 bytes (10 KB), regardless of the size of the actual HTTP response body received.

**Validates: Requirements 4.3**

---

### Property 14: JSON Path Assertion Evaluation

*For any* API Monitor Check with one or more JSON path assertions configured, if all assertions evaluate to true against the response body and the status code matches the expected value, the Check result SHALL be "up"; if any single assertion evaluates to false, the Check result SHALL be "down" regardless of the status code.

**Validates: Requirements 4.4, 4.5**

---

### Property 15: SSL Certificate Data Completeness

*For any* HTTP/HTTPS Check that completes a successful TLS handshake, the stored ssl_certificates row for that Monitor SHALL contain non-null values for issuer, subject, not_after, fingerprint_sha256, tls_version, and cipher_suite.

**Validates: Requirements 3.1, 3.6**

---

### Property 16: SSL Days-Until-Expiry Calculation

*For any* stored SSL certificate with a given not_after timestamp, the stored days_until_expiry value SHALL equal floor((not_after − checked_at) / 86400), where checked_at is the timestamp of the Check that recorded the certificate.

**Validates: Requirements 3.2**

---

### Property 17: SSL Expiry Alert Thresholds

*For any* SSL certificate whose days_until_expiry first reaches 30, 14, or 7 (each threshold exactly once), the Alert_Manager SHALL dispatch exactly one ssl.expiry Alert per threshold crossing; the threshold SHALL be added to expiry_alerted_days after dispatch to prevent re-dispatch.

**Validates: Requirements 3.3**

---

### Property 18: SSL Certificate Change Detection

*For any* HTTP/HTTPS Check where the fingerprint_sha256 of the retrieved certificate differs from the fingerprint_sha256 stored in the previous ssl_certificates row for that Monitor, the Alert_Manager SHALL dispatch a certificate change Alert.

**Validates: Requirements 3.4**

---

### Property 19: TCP Banner Validation

*For any* TCP Monitor with banner validation enabled, when the received banner string does not exactly match the configured expected banner value, the Check result SHALL be "down" with reason "banner_mismatch".

**Validates: Requirements 2.5, 2.6**

---

### Property 20: Domain Expiry Alert Thresholds

*For any* Domain Monitor whose days_until_expiry first reaches 90, 30, 14, or 7 (each threshold exactly once), the Alert_Manager SHALL dispatch exactly one domain.expiry Alert per threshold crossing, tracked via expiry_alerted_days to prevent re-dispatch.

**Validates: Requirements 10.4**

---

### Property 21: DNS Change Detection

*For any* Domain Check where the resolved IP addresses or nameservers differ from the values stored in the previous DomainCheckResult for that Monitor, the Alert_Manager SHALL dispatch a domain.dns_changed Alert.

**Validates: Requirements 10.6**

---

### Property 22: RDAP-with-WHOIS-Fallback Ordering

*For any* Domain Check, the Domain_Monitor SHALL attempt the RDAP lookup first; a WHOIS lookup SHALL only be attempted if and only if the RDAP lookup fails or is unavailable.

**Validates: Requirements 10.1**

---

### Property 23: Agent Offline Alert After Three Missed Intervals

*For any* Server Agent whose last_seen_at is more than 3 × reporting_interval_seconds in the past, the Alert_Manager SHALL dispatch exactly one agent.offline Alert for that agent.

**Validates: Requirements 12.7**

---

### Property 24: Host Metric Threshold Alert After Two Consecutive Exceedances

*For any* monitored host metric (CPU, memory, disk) that exceeds its configured threshold for 2 consecutive reporting intervals, the Alert_Manager SHALL dispatch exactly one resource threshold Alert specifying the metric name, current value, and threshold value.

**Validates: Requirements 12.9**

---

### Property 25: Audit Log Entry Completeness

*For any* user-initiated action within a Workspace, the audit_logs table SHALL contain exactly one new entry with non-null values for all 7 required fields: action_type, actor_user_id, actor_ip, resource_type, resource_id, timestamp, and at least one of before_snapshot or after_snapshot (where applicable).

**Validates: Requirements 14.2**

---

### Property 26: Scheduler Due-Monitor Enqueuing

*For any* set of active (non-deleted, non-paused) Monitors whose next_check_at timestamp is ≤ the current scheduler tick time, all such Monitors SHALL be enqueued as check jobs in the same scheduler cycle, and no Monitor with next_check_at > NOW() SHALL be enqueued in that cycle.

**Validates: Requirements 1.1, 4b.1**

---

### Property 27: Soft Delete Data Preservation

*For any* Monitor that is soft-deleted (deleted_at set), all associated CheckResult, Incident, AlertLog, and AuditLog records SHALL remain present in the database and SHALL NOT be deleted until the 12-month retention period from deleted_at has elapsed.

**Validates: Requirements 19.1, 19.2**

---

### Property 28: Monitor Configuration Validation — URL

*For any* string submitted as a Monitor target URL, the platform SHALL accept the configuration if and only if the string is a syntactically valid absolute HTTP or HTTPS URL (scheme present, valid host, no control characters).

**Validates: Requirements 17.1**

---

### Property 29: Monitor Configuration Validation — TCP Port Range

*For any* integer submitted as a TCP Monitor port number, the platform SHALL accept the configuration if and only if the value is in the range [1, 65535].

**Validates: Requirements 17.2**

---

### Property 30: Status Badge Reflects Current State

*For any* Monitor in any state (up/down/degraded), the generated SVG badge at `/badge/{monitorId}.svg` SHALL display the correct status label and a 30-day uptime percentage that matches the value computed from the Monitor's check_results records for the last 30 days.

**Validates: Requirements 18.1, 18.2**

---

## Error Handling

### HTTP/HTTPS Check Errors

| Error Condition | Response | Stored Reason |
|---|---|---|
| Request timeout | Check result: down | `timeout` |
| TLS handshake failure (expired cert, hostname mismatch, invalid CA) | Check result: down | `tls_error` |
| Connection refused | Check result: down | `connection_refused` |
| DNS resolution failure | Check result: down | `dns_resolution_failed` |
| HTTP redirect loop (> 10 redirects) | Check result: down | `redirect_loop` |
| Response body too large for keyword check | Truncate to 10 KB, evaluate against truncated body | `keyword_truncated` (warning only) |

All error conditions are caught by a top-level try/catch in the Check Worker. Unhandled errors are logged and written as a `down` result with reason `internal_error` to prevent silent gaps in check history.

### TCP Check Errors

| Error Condition | Response | Stored Reason |
|---|---|---|
| Connection refused | Check result: down | `connection_refused` |
| Connection timeout | Check result: down | `timeout` |
| Banner mismatch | Check result: down | `banner_mismatch` |

### Domain Check Errors

| Error Condition | Response |
|---|---|
| RDAP unavailable | Fall back to WHOIS |
| RDAP + WHOIS both fail | Record `check_result = 'unknown'`, store `failure_reason` |
| DNS resolution failure | Record DNS status as `failed`, trigger DNS change alert if previously resolved |

### API Monitor Errors

| Error Condition | Response | Stored Reason |
|---|---|---|
| Non-JSON body when JSON validation configured | Check result: down | `invalid_json_response` |
| JSON path assertion fails | Check result: down | `assertion_failed` |
| Response body > 10 KB | Truncate stored body to 10 KB | (no error, normal operation) |

### Alert Dispatch Errors

The Alert_Manager wraps each dispatch in a try/catch. Channel-level errors (HTTP 4xx/5xx from Slack/Discord, SMTP errors, etc.) are caught and trigger the retry pipeline. Non-retriable errors (invalid webhook URL, DNS resolution failure for webhook host) are logged and the alert is marked `failed` immediately without consuming retries.

### Scheduler Errors

- If the Scheduler tick itself throws an unhandled exception, the runner lock is released via a finally block before the process recovers, preventing stale locks.
- If BullMQ is unreachable (Redis down), the Scheduler logs the error and skips the cycle without acquiring a lock. The next tick retries normally.

### Agent Communication Errors

- The Agent retries failed metric pushes with exponential backoff (5 s, 30 s, 120 s) before dropping the batch.
- Metric batches that cannot be delivered after 3 retries are discarded to prevent unbounded memory growth on the Agent host.
- The API server validates agent token on every request; invalid tokens receive HTTP 401 immediately.

### Database Errors

- All database operations use transactions where atomicity is required (state machine update + check result write + incident creation).
- On transaction failure (deadlock, connection loss), the Check Worker re-enqueues the check job with a 5-second delay for up to 2 retries.
- If PostgreSQL is unavailable, Check Workers pause enqueuing and log the outage; the Scheduler continues ticking and enqueues jobs when connectivity is restored.

---

## Testing Strategy

### Dual Testing Approach

The testing strategy combines **property-based tests** for universal correctness properties and **example-based unit/integration tests** for specific behaviors, edge cases, and infrastructure wiring.

### Property-Based Testing

**Library:** [fast-check](https://github.com/dubzzz/fast-check) (TypeScript/Node.js)

**Configuration:** Minimum 100 runs per property test (default fast-check setting; set `numRuns: 200` for stateful state machine properties).

**Property test tagging format:**
```typescript
// Feature: hornet-monitoring-platform, Property N: <property_text>
```

**Properties to implement as fast-check tests:**

| Property | Test file | Key generators |
|---|---|---|
| P1: Check result round-trip | `check-result.prop.test.ts` | `fc.record({ status, status_code, response_time_ms, ... })` |
| P2: 3 failures → down | `state-machine.prop.test.ts` | `fc.array(failedCheck, {minLength:3, maxLength:3})` |
| P3: 2 successes → up from down | `state-machine.prop.test.ts` | `fc.tuple(downMonitor, fc.array(successCheck, {minLength:2}))` |
| P4: Degradation (2 slow checks) | `state-machine.prop.test.ts` | `fc.tuple(monitor, slowCheck, slowCheck)` |
| P5: Status code evaluation | `uptime-monitor.prop.test.ts` | `fc.integer({min:100, max:599}), fc.integer({min:100, max:599})` |
| P6: Keyword validation | `uptime-monitor.prop.test.ts` | `fc.string(), fc.string()` (generate keyword and body independently) |
| P7: Custom headers forwarded | `uptime-monitor.prop.test.ts` | `fc.dictionary(fc.string(), fc.string())` |
| P8: Incident lifecycle | `incident-manager.prop.test.ts` | `fc.record(monitorArb), simulate transitions |
| P9: Maintenance suppression | `maintenance.prop.test.ts` | `fc.record(maintenanceWindowArb), fc.array(checkResultArb)` |
| P10: Alert retry exhaustion | `alert-manager.prop.test.ts` | Always-failing channel mock, `fc.integer` delays |
| P11: Webhook payload fields | `alert-manager.prop.test.ts` | `fc.record(alertEventArb)` |
| P12: Sensitive monitor suppression | `api-monitor.prop.test.ts` | `fc.string()` as response body, sensitive=true monitor |
| P13: Response body truncation | `api-monitor.prop.test.ts` | `fc.string({minLength:0, maxLength:50000})` |
| P14: JSON path assertion evaluation | `api-monitor.prop.test.ts` | `fc.jsonValue(), fc.array(assertionArb)` |
| P15: SSL cert data completeness | `ssl-monitor.prop.test.ts` | `fc.record(tlsHandshakeArb)` |
| P16: SSL days-until-expiry | `ssl-monitor.prop.test.ts` | `fc.date()` as not_after |
| P17: SSL expiry thresholds | `ssl-monitor.prop.test.ts` | `fc.constantFrom(30, 14, 7)` as days_until_expiry |
| P18: SSL cert change detection | `ssl-monitor.prop.test.ts` | Two `fc.hexaString({minLength:64, maxLength:64})` fingerprints |
| P19: TCP banner validation | `tcp-monitor.prop.test.ts` | `fc.string()` for received and expected banner |
| P20: Domain expiry thresholds | `domain-monitor.prop.test.ts` | `fc.constantFrom(90, 30, 14, 7)` as days |
| P21: DNS change detection | `domain-monitor.prop.test.ts` | `fc.array(fc.ipV4())` for old and new DNS records |
| P22: RDAP/WHOIS fallback order | `domain-monitor.prop.test.ts` | Mocked RDAP failure, verify WHOIS called |
| P23: Agent offline alert | `agent-monitor.prop.test.ts` | `fc.integer({min:1, max:10})` as intervals missed |
| P24: Host metric threshold alerts | `agent-monitor.prop.test.ts` | `fc.float()` metrics relative to threshold |
| P25: Audit log completeness | `audit-log.prop.test.ts` | `fc.record(userActionArb)` covering all action types |
| P26: Scheduler due-monitor enqueuing | `scheduler.prop.test.ts` | `fc.array(monitorArb)` with mixed next_check_at values |
| P27: Soft delete data preservation | `soft-delete.prop.test.ts` | `fc.record(monitorArb)` with associated check results |
| P28: URL validation | `validation.prop.test.ts` | `fc.webUrl()` (valid) + `fc.string()` (invalid) |
| P29: TCP port validation | `validation.prop.test.ts` | `fc.integer({min:-100000, max:100000})` |
| P30: Status badge content | `badge.prop.test.ts` | `fc.constantFrom('up', 'down', 'degraded')`, `fc.float({min:0, max:100})` |

### Unit Tests (Example-Based)

**Framework:** [Vitest](https://vitest.dev/) with `--run` for CI (no watch mode).

Focused on:
- Specific API route handler behavior (correct HTTP status codes, request/response shapes).
- Edge cases: empty response bodies, exactly 10 KB bodies, port 0, port 65536, malformed URLs, null fields.
- Integration points between components (Scheduler → BullMQ, Worker → Incident Manager).
- RBAC enforcement: verify 403 for Member trying to delete a Monitor.
- WebSocket event emission on state transitions.

**Key test files:**
```
tests/
  unit/
    auth.test.ts              -- JWT issue/verify/refresh
    monitors-api.test.ts      -- CRUD + validation (Req 17)
    state-machine.test.ts     -- boundary conditions
    alert-channels.test.ts    -- adapter channel tests
    maintenance-windows.test.ts
    status-page.test.ts       -- SSR output, DNS wizard flow
    badge.test.ts             -- SVG content, cache headers
    audit-log.test.ts         -- append-only enforcement
    rbac.test.ts              -- role permission matrix
  property/
    check-result.prop.test.ts
    state-machine.prop.test.ts
    uptime-monitor.prop.test.ts
    api-monitor.prop.test.ts
    ssl-monitor.prop.test.ts
    tcp-monitor.prop.test.ts
    domain-monitor.prop.test.ts
    incident-manager.prop.test.ts
    alert-manager.prop.test.ts
    maintenance.prop.test.ts
    agent-monitor.prop.test.ts
    audit-log.prop.test.ts
    scheduler.prop.test.ts
    soft-delete.prop.test.ts
    validation.prop.test.ts
    badge.prop.test.ts
  integration/
    scheduler-lock.test.ts    -- Redis lock acquire/release/stale-clear
    check-worker.test.ts      -- full check cycle with test HTTP server
    alert-dispatch.test.ts    -- end-to-end with mock webhook receiver
    agent-api.test.ts         -- agent register + metrics push
    status-page-ssr.test.ts   -- full HTML render
    data-retention.test.ts    -- aggregation + partition drop
```

### Integration Tests

Integration tests run against a real PostgreSQL + Redis instance (Docker Compose in CI). They cover:
- Scheduler lock: concurrent scheduler instances do not double-enqueue (Requirement 4b.2).
- Check worker full cycle: HTTP check → CheckResult written → state machine updated → incident created → alert enqueued.
- Agent token authentication: valid and invalid tokens.
- Status page SSR: full HTML response with correct monitor data.
- Data retention job: aggregation to hourly_summaries and partition cleanup.

### Smoke Tests

Run on each deployment:
- PostgreSQL connection and schema migration successful.
- Redis connection and BullMQ queue creation successful.
- At least one scheduler tick completes without error within 30 seconds.
- Audit log table has no UPDATE or DELETE privileges for the application DB user.
- Server Agent installs and reports first metrics batch successfully.

### Test Isolation

- Property tests mock all external I/O (HTTP clients, DNS, WHOIS/RDAP, SMTP, Slack webhook) using `vi.fn()` / `vi.spyOn()`.
- Check Workers use a test HTTP server (undici `MockAgent`) to simulate responses.
- Database tests use isolated transactions that are rolled back after each test.

---

### Property 2: HTTP Status Code Determines Up/Down Result

*For any* HTTP or HTTPS check where no other failure condition applies (no timeout, no keyword mismatch, no TLS failure), the check result is "up" if and only if the recorded HTTP status code equals the monitor's configured expected status code; otherwise the result is "down".

**Validates: Requirements 1.3, 1.4**

---

### Property 3: Keyword Mismatch Produces Down Result

*For any* response body string B and any keyword string K, if keyword validation is enabled and K is not a substring of B, the check result SHALL be "down".

**Validates: Requirements 1.6**

---

### Property 4: Custom Headers Appear in Outgoing Request

*For any* non-empty map of custom HTTP headers configured on a monitor, every key-value pair from that map SHALL appear in the outgoing HTTP request sent during check execution.

**Validates: Requirements 1.8**

---

### Property 5: State Machine — 3 Consecutive Failures Transition to Down

*For any* active monitor of any check type (HTTP, HTTPS, TCP, API), after exactly 3 consecutive failed check results are recorded, the monitor's state SHALL be "down". This invariant holds regardless of the monitor's prior state (up, degraded) or the specific reason for failure.

**Validates: Requirements 1.14, 2.7**

---

### Property 6: State Machine — 2 Consecutive Successes Recover to Up

*For any* monitor currently in the "down" state, after exactly 2 consecutive successful check results are recorded, the monitor's state SHALL transition to "up".

**Validates: Requirements 1.15, 2.8**

---

### Property 7: Degradation Threshold — State Becomes Degraded, No Incident Created

*For any* monitor with a configured Degradation_Threshold T (ms), if two consecutive check results each have `response_time_ms > T`, the monitor's state SHALL become "degraded" AND zero Incident records SHALL be created for that transition.

**Validates: Requirements 1.11, 1.12**

---

### Property 8: Down Transition Creates Incident with Required Fields

*For any* monitor that transitions to "down" while not inside an active Maintenance Window, exactly one Incident record SHALL be created with: `status = 'open'`, non-null `monitor_id`, non-null `detected_at`, and non-null `trigger_check_id`.

**Validates: Requirements 1.9, 5.1**

---

### Property 9: Incident Resolution Records Duration Correctly

*For any* Incident that transitions from "open" to "resolved", the resolved Incident SHALL have a non-null `resolved_at` timestamp and a `duration_minutes` value equal to `floor((resolved_at − detected_at) in seconds / 60)`.

**Validates: Requirements 1.10, 5.2**

---

### Property 10: Incident Timeline Completeness

*For any* open Incident and any N check results produced for the associated monitor while the Incident remains open, exactly N IncidentEvent records SHALL be appended to the Incident's timeline in chronological order by `created_at`.

**Validates: Requirements 5.3, 5.8**

---

### Property 11: Maintenance Window Suppresses Incident Creation and Alerts Simultaneously

*For any* monitor associated with an active Maintenance Window: (a) transitioning to "down" SHALL NOT create a new Incident record, and (b) any state transition SHALL NOT result in an alert being dispatched to any notification channel. Both suppressions hold for the full duration of the window.

**Validates: Requirements 5.7, 6.7, 9.3, 9.4**

---

### Property 12: Maintenance Window Checks Excluded from Uptime Calculation

*For any* set of check results that contains results occurring both inside and outside an active Maintenance Window, the uptime percentage calculation SHALL only consider results recorded outside the Maintenance Window. No check result timestamped within `[start_at, end_at]` SHALL contribute to the uptime numerator or denominator.

**Validates: Requirements 9.5**

---

### Property 13: Alert Retry Exhaustion — Exactly 4 Total Attempts Before Failure

*For any* alert dispatch that fails on every attempt, the Alert Manager SHALL make exactly 4 total dispatch attempts (1 initial + 3 retries) before marking the alert as "failed". The retry delays SHALL be approximately 5 s, 15 s, and 35 s after the initial attempt. An AlertLog record SHALL be written for each attempt.

**Validates: Requirements 6.4, 6.5**

---

### Property 14: AlertLog Written for Every Dispatch Attempt

*For any* alert dispatch event (regardless of outcome — sent, failed, or suppressed), an AlertLog record SHALL be written containing a non-null `alert_channel_id`, a non-null `status`, and a non-null `dispatched_at` or `failed_at` timestamp. The total count of AlertLog records for a dispatch sequence SHALL equal the total number of attempts made.

**Validates: Requirements 6.5**

---

### Property 15: Webhook Payload Contains All Required Fields

*For any* webhook-type alert dispatch, the HTTP POST body SHALL be valid JSON containing all six required fields: `event`, `monitor_id`, `monitor_name`, `status`, `timestamp` (ISO 8601 UTC), and `message`. No webhook dispatch SHALL omit or null any of these fields.

**Validates: Requirements 6.9**

---

### Property 16: SSL Certificate Record Completeness

*For any* successful TLS handshake during an HTTP/HTTPS check, the resulting `ssl_certificates` record SHALL have non-null values for `issuer`, `subject`, `not_after`, `fingerprint_sha256`, `tls_version`, and `cipher_suite`. Additionally, `days_until_expiry` SHALL equal `floor((not_after − check_time) in seconds / 86400)`.

**Validates: Requirements 3.1, 3.2, 3.6**

---

### Property 17: SSL Expiry Alert Dispatched Exactly Once Per Threshold

*For any* SSL certificate, when `days_until_expiry` first reaches or crosses each of the thresholds {30, 14, 7} days, exactly one `ssl.expiry` alert SHALL be dispatched. That threshold SHALL be recorded in `expiry_alerted_days` to prevent re-dispatch on subsequent checks.

**Validates: Requirements 3.3**

---

### Property 18: Certificate Fingerprint Change Triggers Alert

*For any* monitor where the current TLS handshake yields a `fingerprint_sha256` value F2 that differs from the previously stored fingerprint F1 (F1 ≠ F2), exactly one `ssl.cert_changed` alert SHALL be dispatched.

**Validates: Requirements 3.4**

---

### Property 19: Response Body Truncated at 10 KB for API Monitors

*For any* API check response body of arbitrary byte length L, the value stored in `check_results.response_body` SHALL have a byte length of `min(L, 10240)`. No stored response body SHALL exceed 10,240 bytes.

**Validates: Requirements 4.3**

---

### Property 20: JSON Path Assertion Failure Produces Down Result

*For any* API monitor with one or more JSON path assertions configured, if the HTTP response body is valid JSON but any single assertion evaluates to false against that body, the check result SHALL be "down". If all assertions pass and the status code matches, the result SHALL be "up".

**Validates: Requirements 4.4, 4.5**

---

### Property 21: Sensitive Monitor — Response Body Never Stored

*For any* monitor with `is_sensitive = true`, regardless of the response received, `check_results.response_body` SHALL be NULL for every check result produced by that monitor. This invariant holds across all check types and all code paths.

**Validates: Requirements 4.8, 16.6**

---

### Property 22: Scheduler Non-Duplication — At Most One Active Runner Lock

*For any* two concurrent scheduler cycle invocations, at most one SHALL acquire the runner lock (`SET NX`). The second SHALL observe the lock as already held, skip execution, and enqueue zero check jobs, resulting in no duplicate checks.

**Validates: Requirements 4b.1, 4b.2**

---

### Property 23: Banner Mismatch Produces Down Result with Correct Reason

*For any* TCP check with banner validation enabled, where the received banner string B and configured expected banner string E satisfy B ≠ E, the check result SHALL be "down" with `reason = 'banner_mismatch'`.

**Validates: Requirements 2.5, 2.6**

---

### Property 24: Domain Expiry Alert Dispatched Exactly Once Per Threshold

*For any* domain monitor, when `days_until_expiry` first reaches or crosses each of the thresholds {90, 30, 14, 7} days, exactly one `domain.expiry` alert SHALL be dispatched. That threshold SHALL be recorded to prevent duplicate dispatch on subsequent checks.

**Validates: Requirements 10.4**

---

### Property 25: DNS Change Triggers Alert

*For any* domain monitor, when the current DNS resolution result (IP addresses or nameservers) differs from the previously stored values, exactly one `domain.dns_changed` alert SHALL be dispatched.

**Validates: Requirements 10.6**

---

### Property 26: Domain Lookup Fallback Chain

*For any* domain where the RDAP lookup fails (network error or unsupported TLD), the Domain Monitor SHALL attempt a WHOIS lookup. If both fail, the result SHALL be "unknown" with a non-null `failure_reason`. The system SHALL never skip the WHOIS fallback when RDAP fails.

**Validates: Requirements 10.1, 10.2**

---

### Property 27: Agent Offline Alert After 3 Missed Reporting Intervals

*For any* registered Server Agent with reporting interval I, if no metric push is received for a duration ≥ 3 × I, exactly one `agent.offline` alert SHALL be dispatched for that agent.

**Validates: Requirements 12.7**

---

### Property 28: Host Metric Threshold Alert After 2 Consecutive Breaches

*For any* host metric M with a configured threshold T, if M exceeds T in two consecutive reporting intervals, a `resource_threshold` alert SHALL be dispatched specifying the metric name, current value, and threshold value. If M drops below T before the second interval, no alert is dispatched.

**Validates: Requirements 12.9**

---

### Property 29: Audit Log Immutability

*For any* AuditLog entry written to the database, any attempt to UPDATE or DELETE that entry (by any user, including the workspace Owner) SHALL be rejected at the database privilege level, and the entry SHALL remain identical to its originally written form.

**Validates: Requirements 14.3**

---

### Property 30: Monitor URL Validation — Invalid URLs Rejected

*For any* string S submitted as a monitor target URL, if S is not a syntactically valid URL with scheme "http" or "https" and a non-empty host component, monitor creation SHALL be rejected and no monitor record SHALL be persisted.

**Validates: Requirements 17.1**

---

### Property 31: TCP Port Range Validation

*For any* integer P submitted as a TCP monitor port, if P < 1 or P > 65535, monitor creation SHALL be rejected and no monitor record SHALL be persisted. For any P in [1, 65535], the port value is accepted as structurally valid.

**Validates: Requirements 17.2**

---

### Property 32: Minimum Check Interval Enforced

*For any* monitor creation request with `check_interval_seconds = I`, if I < 30, the request SHALL be rejected and no monitor record SHALL be persisted.

**Validates: Requirements 17.3**

---

### Property 33: SVG Badge Content Reflects Monitor State and Uptime

*For any* monitor with a known current state and 30-day uptime percentage, the generated SVG badge string SHALL contain the current status label ("UP" or "DOWN") and the uptime percentage value. The badge SHALL be identical in content to any other badge generated for the same monitor state at the same point in time (idempotency).

**Validates: Requirements 18.1, 18.2**

---

### Property 34: Soft-Deleted Monitors Excluded from Active Queries, Associated Data Preserved

*For any* monitor with a non-null `deleted_at` value: (a) that monitor SHALL NOT appear in any active monitor list query, and (b) all associated `CheckResult`, `Incident`, `AlertLog`, and `AuditLog` records SHALL remain queryable until their respective retention periods expire.

**Validates: Requirements 19.1, 19.2, 19.3**

---

### Property 35: Maintenance Window Datetimes Stored in UTC

*For any* Maintenance Window datetime submitted in any timezone representation, the value stored in `maintenance_windows.start_at` and `maintenance_windows.end_at` SHALL be equivalent UTC timestamps. Retrieving the stored value and converting back to the original timezone SHALL yield the same moment in time.

**Validates: Requirements 9.2**

---

## Error Handling

### Check Execution Errors

| Error Type | Handling |
|---|---|
| Network timeout | Record `status=down`, `reason=timeout`. Proceed to state machine. |
| TLS handshake failure | Record `status=down`, `reason` = specific TLS error (expired, hostname mismatch, etc.). Emit alert. |
| DNS resolution failure | Record `status=down`, `reason=dns_error`. Emit alert. |
| Connection refused | Record `status=down`, `reason=connection_refused`. |
| Response body read error | Record `status=down`, `reason=read_error`. Do not store partial body. |
| JSON parse failure (API monitor) | Record `status=down`, `reason=invalid_json_response`. |
| RDAP + WHOIS both fail (domain) | Record `check_result=unknown`, `failure_reason`. Do not emit expiry alert. |
| Banner mismatch (TCP) | Record `status=down`, `reason=banner_mismatch`. |

### Alert Dispatch Errors

All notification channel adapters wrap dispatch in a try/catch. On exception:
1. Log error with channel ID and error details.
2. BullMQ schedules retry job with delay (5 s → 15 s → 35 s).
3. After 4th failure: write `AlertLog.status=failed`, stop retrying.

### API Validation Errors

Fastify schema validation rejects malformed requests with HTTP 400. Zod validation at the service layer catches business logic violations. Stack traces are never exposed in production responses.

### Database Errors

Connection pool managed by Drizzle + `pg` driver with automatic reconnection on transient failures. Slow queries (> 5 s) are logged. Partition creation failures emit a warning log entry.

### Scheduler Errors

If the scheduler tick throws an unexpected exception: log the error, release any held lock, continue on the next tick (fail-open). Stale locks older than 15 minutes are automatically force-cleared on the next tick (Requirement 4b.4).

---

## Testing Strategy

### Dual Testing Approach

Every subsystem uses both example-based unit tests and property-based tests:

- **Unit tests** — concrete examples, error conditions, integration points.
- **Property tests** — universal invariants verified across hundreds of randomly generated inputs.

### Property-Based Testing

**Library:** [fast-check](https://fast-check.dev/) (TypeScript/Node.js). Provides arbitrary generators, shrinking, and replay.

Each property test runs a minimum of **100 iterations** (`fc.configureGlobal({ numRuns: 100 })`). For state machine and complex properties, 500 iterations are preferred.

**Tag format per test file:**
```typescript
/**
 * Feature: hornet-monitoring-platform
 * Property N: <property text>
 * Validates: Requirements X.Y, X.Z
 */
```

**Property test mapping:**

| Property | Test File | Generator Strategy |
|---|---|---|
| P1 (Round-trip) | `check-result.property.test.ts` | `fc.record({...})` with random CheckResult fields |
| P2 (Status code → up/down) | `uptime-monitor.property.test.ts` | `fc.integer(100, 599)` pairs |
| P3 (Keyword mismatch → down) | `uptime-monitor.property.test.ts` | `fc.string()` body + keyword where keyword ∉ body |
| P4 (Custom headers in request) | `http-client.property.test.ts` | `fc.dictionary(fc.string(), fc.string())` |
| P5 (3 fails → down) | `state-machine.property.test.ts` | 3-element failure sequence, any starting state |
| P6 (2 successes → up from down) | `state-machine.property.test.ts` | Monitor in "down" + 2 success results |
| P7 (Degraded + no incident) | `state-machine.property.test.ts` | `fc.integer(500, 10000)` threshold + exceeding response times |
| P8 (Down → Incident with fields) | `incident-manager.property.test.ts` | Random monitors + down transitions outside maintenance |
| P9 (Incident duration) | `incident-manager.property.test.ts` | Random `detected_at` + `resolved_at` pairs |
| P10 (Timeline completeness) | `incident-manager.property.test.ts` | N random checks while incident open |
| P11 (Maintenance suppresses both) | `maintenance-window.property.test.ts` | Random windows + down transitions |
| P12 (Uptime excludes maintenance) | `uptime-calculator.property.test.ts` | Mixed check sets with maintenance window flags |
| P13 (4 total attempts before failed) | `alert-manager.property.test.ts` | Mock always-fail channel; verify attempt count |
| P14 (AlertLog per attempt) | `alert-manager.property.test.ts` | Count AlertLog records per dispatch |
| P15 (Webhook payload fields) | `alert-manager.property.test.ts` | Random event types + monitor data |
| P16 (SSL record completeness) | `ssl-monitor.property.test.ts` | Mock TLS cert objects with varying fields |
| P17 (SSL expiry once per threshold) | `ssl-monitor.property.test.ts` | Vary days_until_expiry across {30,14,7} |
| P18 (Cert fingerprint change → alert) | `ssl-monitor.property.test.ts` | Two distinct `fc.hexaString(64)` fingerprints |
| P19 (Response body truncated 10KB) | `api-monitor.property.test.ts` | `fc.string()` of random length including > 10240 |
| P20 (JSON assertion fail → down) | `api-monitor.property.test.ts` | Random JSON bodies + failing assertion configs |
| P21 (Sensitive monitor no body) | `check-executor.property.test.ts` | Random responses with `is_sensitive = true` |
| P22 (Scheduler no duplicates) | `scheduler.property.test.ts` | Concurrent lock acquisition simulation |
| P23 (Banner mismatch → down + reason) | `tcp-monitor.property.test.ts` | Two distinct `fc.string()` banners |
| P24 (Domain expiry once per threshold) | `domain-monitor.property.test.ts` | Vary days_until_expiry across {90,30,14,7} |
| P25 (DNS change → alert) | `domain-monitor.property.test.ts` | Two distinct DNS result sets |
| P26 (RDAP fallback chain) | `domain-monitor.property.test.ts` | Mock RDAP failure scenarios |
| P27 (Agent offline after 3 intervals) | `agent-monitor.property.test.ts` | Random intervals + 3× gap simulation |
| P28 (Host metric threshold 2× breach) | `agent-monitor.property.test.ts` | Threshold + 2 consecutive exceeding values |
| P29 (Audit log immutability) | `audit-log.property.test.ts` | Write entries, attempt DB UPDATE/DELETE |
| P30 (URL validation) | `monitor-validation.property.test.ts` | `fc.string()` + invalid URL generators |
| P31 (TCP port range) | `monitor-validation.property.test.ts` | `fc.integer()` including values outside [1, 65535] |
| P32 (Min check interval) | `monitor-validation.property.test.ts` | `fc.integer(0, 29)` for sub-30-second intervals |
| P33 (Badge reflects state + uptime) | `badge.property.test.ts` | Random states + uptime percentages |
| P34 (Soft delete exclusion + data preserved) | `soft-delete.property.test.ts` | Soft-delete then query active list + associated data |
| P35 (Maintenance window UTC storage) | `maintenance-window.property.test.ts` | Random datetimes in various timezone offsets |

### Unit Tests

Focus areas:
- All API route handlers (auth enforcement, RBAC, request/response schemas)
- SSL certificate parsing with real certificate fixtures
- Domain RDAP/WHOIS parsing with real-world response fixtures
- Alert channel adapters (Slack, Telegram, Discord, Email, Webhook) with mocked HTTP clients
- Badge SVG template generation
- Uptime percentage calculations (24h/7d/30d/90d) with known data sets
- Data retention job logic

### Integration Tests

Cover end-to-end flows using real PostgreSQL and Redis in test containers (Testcontainers):
- Full check execution → CheckResult storage → state change → Incident creation → Alert dispatch
- Scheduler lock acquisition and stale lock recovery
- Maintenance window activation and deactivation effects
- Custom domain DNS verification flow
- Agent registration, metric push, and offline detection

---

## Deployment Architecture

### Self-Hosted VPS Deployment (Docker Compose)

All services run on a single host via Docker Compose. The Scheduler runs inside the API process to avoid a separate container (saving ~128 MB RAM).

```
Internet
    │
    ▼
[Caddy] — automatic HTTPS via Let's Encrypt
    │
    ├──► [Next.js Web App]     :3000  (dashboard + SSR status pages)
    ├──► [Fastify API Server]  :3001  (REST + WebSocket + Scheduler)
    │         │
    │         ├──► [BullMQ Workers]   (check workers + alert workers, in-process)
    │         │
    │         ├──► [PostgreSQL]  :5432
    │         └──► [Redis]       :6379
    │
    └──► [Public routes]
              ├── /badge/:id.svg        (no auth)
              └── /status/:subdomain    (no auth, SSR)
```

**Docker Compose services:**

```yaml
services:
  caddy:
    image: caddy:2-alpine
    ports: ["80:80", "443:443"]
    volumes: ["./Caddyfile:/etc/caddy/Caddyfile", caddy_data:/data]

  app:
    image: hornet/app:latest
    environment:
      - DATABASE_URL=postgresql://hornet:secret@postgres:5432/hornet
      - REDIS_URL=redis://redis:6379
      - APP_URL=https://hornet.example.com
      - SECRET_KEY=...
    depends_on: [postgres, redis]

  postgres:
    image: postgres:16-alpine
    volumes: [postgres_data:/var/lib/postgresql/data]
    environment:
      POSTGRES_DB: hornet
      POSTGRES_USER: hornet
      POSTGRES_PASSWORD: secret

  redis:
    image: redis:7-alpine
    volumes: [redis_data:/data]
    command: redis-server --appendonly yes

volumes:
  caddy_data:
  postgres_data:
  redis_data:
```

**Install command (Requirement 12.1 for the platform itself):**
```bash
curl -sSL https://raw.githubusercontent.com/yourorg/hornet/main/install.sh | bash
```

### Server Agent Distribution

Agents are distributed as:
- **Install script** (single curl command per Requirement 12.1): `curl -sSL https://hornet.example.com/agent/install.sh | AGENT_TOKEN=xxx bash`
- **DEB package** (Ubuntu, Debian): `apt install hornet-agent`
- **RPM package** (RHEL, Rocky, AlmaLinux): `yum install hornet-agent`

The agent runs as a `systemd` service (`hornet-agent.service`), starts on boot, and uses outbound HTTPS only (Requirement 12.10). Configuration at `/etc/hornet-agent/config.yaml`:

```yaml
endpoint: https://hornet.example.com
token: <agent-bearer-token>
interval: 60s
```

### Server Agent Authentication

1. Dashboard generates a unique agent token using `crypto.randomBytes(32)`.
2. The token is shown once and stored as `SHA-256(token)` in `agents.token_hash`.
3. Each agent request includes `Authorization: Bearer <token>`.
4. API server computes `SHA-256(presented_token)` and compares to `token_hash`. No plaintext token is ever persisted.

### Status Page Custom Domains

Custom domain flow:
1. User adds `status.company.com` in the Dashboard.
2. DNS wizard instructs: create `CNAME status.company.com → <hornet-host>`.
3. Platform verifies by resolving the CNAME via `dns.resolveCname()`.
4. Caddy dynamically adds TLS provisioning for the custom domain via the [on-demand TLS](https://caddyserver.com/docs/automatic-https#on-demand-tls) feature.
5. Incoming requests are routed by `Host` header lookup to the correct workspace's Status Page.

### 40 GB SSD Storage Budget

| Data | Est. Size (1 year, 500 monitors, 60s interval) |
|---|---|
| `check_results` (raw, 12 months) | ~15 GB |
| `hourly_summaries` | ~500 MB |
| `agent_metrics` (6-month retention) | ~2 GB |
| `incidents`, `alert_logs`, `audit_logs` | ~500 MB |
| PostgreSQL WAL + indexes | ~3 GB |
| Redis AOF | ~256 MB |
| Docker images + OS | ~5 GB |
| **Total** | **~26 GB (headroom ~14 GB)** |

Partition-based check_results pruning keeps the database from growing unbounded.
