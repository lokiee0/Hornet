# Implementation Plan: Hornet Monitoring Platform — Phase 1 (MVP)

## Overview

Phase 1 delivers the functional core of Hornet: a working monitoring platform that can check HTTP and TCP endpoints, detect failures using a proper state machine, create incidents, and dispatch email and webhook alerts. Everything else (SSL monitoring, API monitoring, status pages, Docker, server agents, domain monitoring, team management beyond basics, and advanced billing) is deferred to Phase 2.

The stack is **TypeScript** (Node.js 20 LTS, Fastify 4, Drizzle ORM, Next.js 14, BullMQ) with PostgreSQL 16 and Redis 7.

---

## Tasks

- [x] 1. Project scaffolding and infrastructure setup
  - Initialise a monorepo (pnpm workspaces) with packages: `apps/api`, `apps/web`, `packages/db`, `packages/shared`.
  - Create `docker-compose.yml` with services: `postgres:16-alpine`, `redis:7-alpine`, `caddy:2-alpine`.
  - Add `Caddyfile` with HTTPS and reverse-proxy routes for ports 3000 (Next.js) and 3001 (Fastify).
  - Configure TypeScript (`tsconfig.json`), ESLint, and Prettier for all packages.
  - Set up Vitest with `--run` flag and fast-check as the property testing library.
  - Configure environment variable schema validation with Zod in `packages/shared/env.ts`.
  - _Requirements: Design – Technology Stack, Deployment Architecture_

  - [x] 1.1 Initialise monorepo structure and shared TypeScript config
    - Create `pnpm-workspace.yaml`, root `package.json`, `tsconfig.base.json`.
    - Add `packages/shared` with Zod env schema exporting `DATABASE_URL`, `REDIS_URL`, `APP_URL`, `SECRET_KEY`.

  - [x] 1.2 Create Docker Compose stack and Caddyfile
    - Write `docker-compose.yml` with postgres, redis, caddy, and api/web app services.
    - Write `Caddyfile` with reverse-proxy rules.

  - [ ]* 1.3 Write infrastructure smoke tests
    - Test PostgreSQL connection, Redis connection, and BullMQ queue creation succeed on startup.

---

- [x] 2. Database schema and migrations (MVP tables only)
  - Implement Drizzle ORM schemas for all Phase 1 entities.
  - Generate and apply the initial migration with all required indexes.
  - _Requirements: 1, 2, 5, 6, 7, 13, 14, 16, 17, Design – Data Models_

  - [x] 2.1 Implement workspaces, users, and workspace_members schemas
    - Tables: `workspaces`, `users`, `workspace_members`.
    - Include role enum: `owner | admin | member | viewer`.
    - _Requirements: 13.1_

  - [x] 2.2 Implement monitors schema
    - Table: `monitors` with columns for `type` (http | tcp), `target`, `name`, `check_interval_seconds`, `state` (up | down | degraded | paused), `consecutive_failures`, `consecutive_successes`, `next_check_at`, `deleted_at` (soft delete), `is_sensitive`, `timeout_seconds`, `keyword`, `expected_status_code`, `custom_headers`, `port` (TCP), `banner_expected` (TCP).
    - _Requirements: 1, 2, 17, 19_

  - [x] 2.3 Implement check_results schema
    - Table: `check_results` range-partitioned by `checked_at` (monthly).
    - Columns: `monitor_id`, `status` (up | down | degraded), `status_code`, `response_time_ms`, `reason`, `checked_at`.
    - Add monthly partition creation DDL helper.
    - _Requirements: 16.1, Design – check_results_

  - [x] 2.4 Implement incidents and incident_events schemas
    - Tables: `incidents`, `incident_events`.
    - _Requirements: 5.1–5.8_

  - [x] 2.5 Implement alert_channels, monitor_alert_channels, and alert_logs schemas
    - Tables: `alert_channels` (type: email | webhook), `monitor_alert_channels`, `alert_logs`.
    - _Requirements: 6.1–6.9_

  - [x] 2.6 Implement audit_logs schema
    - Table: `audit_logs` (append-only; revoke UPDATE/DELETE from app DB user).
    - _Requirements: 14.1–14.6_

  - [x] 2.7 Create indexes and apply initial migration
    - Indexes: `monitors(next_check_at)`, `check_results(monitor_id, checked_at)`, `incidents(monitor_id, status)`, `alert_logs(monitor_id)`.
    - Run `drizzle-kit generate` + `drizzle-kit migrate`.
    - Grant the app DB user no UPDATE or DELETE on `audit_logs`.
    - _Requirements: 14.3_

  - [ ]* 2.8 Write property test: check result serialization round-trip
    - Use `fc.record()` with random status/status_code/response_time_ms/reason fields.
    - Serialize to JSON and deserialize; assert all fields are identical.
    - _Requirements: 16.5_

---

- [x] 3. Authentication
  - JWT access token (15 min TTL) + refresh token (7-day TTL, httpOnly cookie).
  - _Requirements: 13.1, Design – Authentication_

  - [x] 3.1 Implement AuthService
    - Write `AuthService`: `register()`, `login()`, `issueTokens()`, `verifyAccessToken()`, `refreshTokens()`, `revokeRefreshToken()`.
    - Hash passwords with bcrypt (cost 12).

  - [x] 3.2 Implement auth route handlers
    - `POST /api/v1/auth/register`
    - `POST /api/v1/auth/login`
    - `POST /api/v1/auth/refresh`
    - `POST /api/v1/auth/logout`
    - `GET /api/v1/auth/me`
    - All with Zod-validated request/response schemas.

  - [x] 3.3 Implement RBAC middleware
    - Fastify `preHandler` hook that resolves caller's role from `workspace_members` and rejects with HTTP 403 if insufficient.
    - Enforce: Owner/Admin → delete monitors; Member → edit own monitors only; Viewer → read-only.
    - _Requirements: 13.5, 13.6, 13.9, 13.10_

  - [ ]* 3.4 Write unit tests for RBAC enforcement
    - Test all four roles against delete, edit, and view endpoints.
    - Assert HTTP 403 for Member attempting to delete a monitor.

---

- [x] 4. Monitor CRUD API and configuration validation
  - Full monitor lifecycle with Zod validation, soft delete, and audit logging.
  - _Requirements: 17.1–17.6, 14.1, 14.2, 14.6, 19.1–19.3_

  - [x] 4.1 Implement MonitorService and CRUD route handlers
    - `MonitorService`: `create()`, `update()`, `softDelete()`, `pause()`, `resume()`, `findDue()`.
    - Route handlers:
      - `GET /api/v1/workspaces/:wid/monitors`
      - `POST /api/v1/workspaces/:wid/monitors`
      - `GET /api/v1/workspaces/:wid/monitors/:mid`
      - `PUT /api/v1/workspaces/:wid/monitors/:mid`
      - `DELETE /api/v1/workspaces/:wid/monitors/:mid`
      - `POST /api/v1/workspaces/:wid/monitors/:mid/pause`
      - `POST /api/v1/workspaces/:wid/monitors/:mid/resume`
    - Activate monitor within 10 seconds of creation by setting `next_check_at = NOW()`.
    - Soft delete sets `deleted_at`; excludes from active queries and plan limit counts.
    - _Requirements: 17.6, 19.1, 19.3_

  - [x] 4.2 Implement monitor configuration validation (Zod schemas)
    - URL must be a valid absolute HTTP or HTTPS URL.
    - TCP port must be an integer in [1, 65535].
    - `check_interval_seconds` must meet plan minimum (MVP default: 60 s for Free).
    - Required fields: `target`, `name`, `check_interval_seconds`.
    - _Requirements: 17.1–17.4_

  - [x] 4.3 Implement AuditLogService
    - `AuditLogService.write()` synchronously inserts into `audit_logs` with `before`/`after` snapshots.
    - Call from every monitor create/update/delete/pause/resume handler.
    - _Requirements: 14.1, 14.2, 14.6_

  - [ ]* 4.4 Write property test: URL validation rejects invalid inputs
    - Use `fc.webUrl()` for valid and `fc.string()` filtered to non-URLs for invalid.
    - Assert invalid URLs are rejected with HTTP 422.
    - _Requirements: 17.1_

  - [ ]* 4.5 Write property test: TCP port range validation
    - Use `fc.integer({ min: -100000, max: 100000 })`; assert acceptance iff in [1, 65535].
    - _Requirements: 17.2_

  - [ ]* 4.6 Write property test: audit log immutability
    - Write an entry, then attempt UPDATE and DELETE via app DB user; assert both fail at DB level.
    - _Requirements: 14.3_

---

- [x] 5. Check Worker engine and monitor state machine
  - Core check execution pipeline using BullMQ with concurrency 20.
  - _Requirements: 1.1–1.15, 2.1–2.8_

  - [x] 5.1 Implement HTTP/HTTPS check executor
    - `HttpCheckExecutor` using `undici`.
    - Record `status_code`, `response_time_ms`, keyword match result.
    - Handle: timeout, TLS failure, DNS failure, connection refused — all → `down`.
    - _Requirements: 1.1–1.8_

  - [x] 5.2 Implement TCP check executor
    - `TcpCheckExecutor` using `net.createConnection()`.
    - Banner validation: read first 1 KB, compare to `banner_expected`; mismatch → `down` with `reason: 'banner_mismatch'`.
    - Record `connection_time_ms`, `status`, `reason`.
    - _Requirements: 2.1–2.6_

  - [x] 5.3 Implement monitor state machine
    - `StateMachine.applyResult(monitor, checkResult): StateTransition`.
    - Atomically update `consecutive_failures`, `consecutive_successes`, `state`.
    - Transition rules:
      - 3 consecutive failures → `down`
      - 2 consecutive successes (from `down`) → `up`
      - 2 consecutive slow checks (response_time > degradation_threshold) → `degraded`
    - Return `{ previousState, newState }` for event emission.
    - _Requirements: 1.11, 1.14, 1.15, 2.7, 2.8_

  - [x] 5.4 Wire BullMQ check worker pool (concurrency 20)
    - Register BullMQ worker on `check` queue with `concurrency: 20`.
    - Per job: deserialise monitor → execute check → write `check_results` row → call `StateMachine.applyResult()` → emit state-transition event if state changed.
    - Top-level try/catch: unhandled errors write `down` result with `reason: 'internal_error'`.
    - _Requirements: 1.1, Design – Check Worker Pool_

  - [ ]* 5.5 Write property test: 3 consecutive failures → down
    - Start from `up` or `degraded`; apply 3 failures; assert `state === 'down'` and `consecutive_failures === 3`.
    - _Requirements: 1.14, 2.7_

  - [ ]* 5.6 Write property test: 2 consecutive successes → up from down
    - Start from `down`; apply 2 successes; assert `state === 'up'` and `consecutive_successes === 2`.
    - _Requirements: 1.15, 2.8_

  - [ ]* 5.7 Write property test: degraded state does not create incident
    - Apply 2 slow checks; assert `state === 'degraded'` and no Incident row exists.
    - _Requirements: 1.11, 1.12_

  - [ ]* 5.8 Write property test: HTTP status code evaluation
    - Random status code pairs; matching → `up`, not matching → `down`.
    - _Requirements: 1.3, 1.4_

  - [ ]* 5.9 Write property test: keyword mismatch → down
    - Body and keyword as random strings; when keyword not in body, assert result is `down`.
    - _Requirements: 1.6_

  - [ ]* 5.10 Write property test: TCP banner mismatch → down with correct reason
    - Two distinct strings for received vs expected banner; assert `status = 'down'` and `reason = 'banner_mismatch'`.
    - _Requirements: 2.5, 2.6_

---

- [x] 6. Scheduler with execution lock
  - Tick loop that enqueues due monitors, protected by a Redis distributed lock.
  - _Requirements: Req 4b (Scheduler Execution Lock), 1.1_

  - [x] 6.1 Implement Scheduler tick loop with Redis distributed lock
    - `SchedulerService` ticks every 10 seconds.
    - Acquire `scheduler:runner_lock` via Redis `SET NX` with TTL = 15 min.
    - If lock already held: skip cycle entirely (no duplicate enqueuing).
    - Query: `next_check_at <= NOW() AND deleted_at IS NULL AND paused_at IS NULL`.
    - Batch-enqueue `check:{monitorId}` jobs into BullMQ `check` queue.
    - Update `next_check_at = NOW() + check_interval_seconds` for each enqueued monitor.
    - Release lock in `finally` block.
    - _Requirements: 4b.1, 4b.2, 4b.3_

  - [x] 6.2 Implement stale lock detection and auto-clear
    - On each tick, check lock age; force-clear and log a stale lock event if lock held > 15 min.
    - _Requirements: 4b.4_

  - [ ]* 6.3 Write property test: scheduler enqueues only due monitors
    - Mixed `next_check_at` values; assert only monitors with `next_check_at <= NOW()` are enqueued.
    - _Requirements: 4b.1_

  - [ ]* 6.4 Write property test: concurrent ticks — at most one acquires lock
    - Two concurrent tick invocations; assert exactly one acquires the lock and the other enqueues zero jobs.
    - _Requirements: 4b.1, 4b.2_

---

- [x] 7. Alert Manager — Email and Webhook
  - Dispatch pipeline with retry/backoff, alert log, and suppression support.
  - _Requirements: 6.1–6.9_

  - [x] 7.1 Implement AlertManagerService
    - Consumes events from BullMQ `alert-dispatch` queue.
    - Looks up configured alert channels for the monitor.
    - Dispatches to each channel via the appropriate adapter.
    - Retry on failure: 3 retries with delays 5 s → 15 s → 35 s (4 total attempts).
    - Marks `AlertLog.status = 'failed'` only after the 3rd retry has also failed.
    - Writes `AlertLog` entry (status, timestamp, channel_id) for every attempt.
    - _Requirements: 6.2, 6.3, 6.4, 6.5_

  - [x] 7.2 Implement Email channel adapter
    - Nodemailer with SMTP config from environment.
    - Send downtime and recovery email alerts.
    - _Requirements: 6.1_

  - [x] 7.3 Implement generic Webhook channel adapter
    - HTTP POST with JSON payload:
      ```json
      {
        "event": "monitor.down | monitor.up | monitor.degraded",
        "monitor_id": "...",
        "monitor_name": "...",
        "status": "down | up | degraded",
        "timestamp": "ISO 8601 UTC",
        "message": "human-readable description"
      }
      ```
    - _Requirements: 6.1, 6.9_

  - [x] 7.4 Implement alert channel CRUD API routes
    - `GET/POST /api/v1/workspaces/:wid/alert-channels`
    - `PUT/DELETE /api/v1/workspaces/:wid/alert-channels/:cid`
    - `POST /api/v1/workspaces/:wid/alert-channels/:cid/test`
    - _Requirements: 6.8_

  - [x] 7.5 Wire alert channel assignment to monitors
    - `POST /api/v1/workspaces/:wid/monitors/:mid/alert-channels` to link channels to a monitor.
    - _Requirements: 6.2_

  - [ ]* 7.6 Write property test: exactly 4 dispatch attempts before failure
    - Mock always-failing channel; assert exactly 4 total attempts before `AlertLog.status = 'failed'`.
    - _Requirements: 6.4_

  - [ ]* 7.7 Write property test: AlertLog written per attempt
    - Count `AlertLog` rows after N attempts; assert exactly N records.
    - _Requirements: 6.5_

  - [ ]* 7.8 Write property test: webhook payload contains all required fields
    - Random event types and monitor data; assert POST body contains all 6 required fields.
    - _Requirements: 6.9_

---

- [x] 8. Incident Management API
  - Incident lifecycle, timeline, and root cause assignment.
  - _Requirements: 5.1–5.8_

  - [x] 8.1 Implement IncidentManagerService
    - Listens to `monitor.down` and `monitor.up` events from BullMQ.
    - `monitor.down`: create Incident (`status=open`, `detected_at=now`, `trigger_check_id`).
    - `monitor.up`: close open Incident (`resolved_at=now`, compute `duration_minutes`).
    - `monitor.degraded`: do NOT create an Incident.
    - _Requirements: 5.1, 5.2, 1.9, 1.10, 1.12_

  - [x] 8.2 Implement Incident timeline event appender
    - While Incident is open, append each subsequent check result as an `IncidentEvent`.
    - _Requirements: 5.3, 5.8_

  - [x] 8.3 Implement Incident API routes
    - `GET /api/v1/workspaces/:wid/incidents` (open + resolved, paginated)
    - `GET /api/v1/workspaces/:wid/incidents/:iid`
    - `PUT /api/v1/workspaces/:wid/incidents/:iid` (assign root cause)
    - _Requirements: 5.4, 5.5, 5.6_

  - [ ]* 8.4 Write property test: down transition creates incident with required fields
    - Assert exactly one Incident with `status='open'`, non-null `monitor_id`, `detected_at`, `trigger_check_id`.
    - _Requirements: 1.9, 5.1_

  - [ ]* 8.5 Write property test: incident duration calculated correctly
    - Random `detected_at` + `resolved_at` pairs; assert `duration_minutes = floor((resolved_at - detected_at) / 60000)`.
    - _Requirements: 1.10, 5.2_

  - [ ]* 8.6 Write property test: incident timeline completeness
    - N check results while incident open; assert exactly N `IncidentEvent` records in chronological order.
    - _Requirements: 5.3, 5.8_

---

- [ ] 9. Dashboard API
  - Reporting endpoints for the Next.js frontend.
  - _Requirements: 7.1–7.7, 16.1–16.4_

  - [x] 9.1 Implement uptime percentage calculator
    - `UptimeCalculator.compute(monitorId, window: '24h' | '7d' | '30d')`.
    - Compute from raw `check_results` within the window.
    - _Requirements: 7.2_

  - [x] 9.2 Implement dashboard summary endpoint
    - `GET /api/v1/workspaces/:wid/dashboard`
    - Returns: monitor list with current status + uptime %, open incident count, recent 5 incidents, monitor count by status.
    - _Requirements: 7.1, 7.5, 7.6_

  - [x] 9.3 Implement monitor detail endpoint
    - `GET /api/v1/workspaces/:wid/monitors/:mid`
    - Returns: config, last check result, current uptime %, incident list.
    - _Requirements: 7.7_

  - [x] 9.4 Implement check history endpoint
    - `GET /api/v1/workspaces/:wid/monitors/:mid/checks`
    - Paginated, filterable by date range and status.
    - _Requirements: 7.3, 16.2_

  - [x] 9.5 Implement WebSocket server for real-time updates
    - Register `@fastify/websocket`; clients subscribe to their workspace channel.
    - Push events: `check.result`, `monitor.state_changed`, `incident.opened`, `incident.resolved`.
    - Updates must reach clients within 60 seconds of a check result.
    - _Requirements: 7.4_

---

- [ ] 10. Next.js Dashboard UI
  - Authenticated web UI using Next.js 14 App Router, shadcn/ui, TanStack Query, and Recharts.
  - _Requirements: 7.1–7.7, 5.4–5.6_

  - [~] 10.1 Implement auth pages (login, register)
    - Login and register forms with error handling.
    - Redirect to dashboard on success.

  - [~] 10.2 Implement monitor list page
    - Show all monitors with current status (up/down/degraded/paused badge), uptime %, and last check time.
    - Monitor count grouped by status at the top.
    - Real-time status updates via WebSocket.
    - _Requirements: 7.1, 7.6_

  - [~] 10.3 Implement monitor create/edit form
    - Form fields for HTTP and TCP monitors with client-side Zod validation.
    - _Requirements: 17.1–17.4_

  - [~] 10.4 Implement monitor detail page
    - Response time chart (Recharts, 24h / 7d / 30d toggle).
    - Check history table (filterable by status and date).
    - Incident list for this monitor.
    - _Requirements: 7.3, 7.7_

  - [~] 10.5 Implement incidents page
    - Open incidents: monitor name, detection time, duration so far, last check result.
    - Resolved incidents: monitor name, start/end time, duration, root cause.
    - Root cause assignment form.
    - _Requirements: 5.4, 5.5, 5.6_

  - [~] 10.6 Implement alert channels configuration page
    - Create, edit, delete, and test Email and Webhook channels.
    - _Requirements: 6.1, 6.8_

---

- [ ] 11. End-to-end integration and final wiring
  - Wire all components together and validate the full check cycle.

  - [~] 11.1 Write full check-cycle integration test
    - HTTP monitor → CheckResult stored → state machine updated → Incident created → Email/Webhook alert dispatched.
    - Run against real PostgreSQL and Redis using Testcontainers.
    - _Requirements: 1.1–1.15, 5.1, 6.1_

  - [ ]* 11.2 Write end-to-end alert dispatch test
    - Start mock webhook server; trigger down event; assert alert received within 60 seconds.
    - _Requirements: 6.2, 6.3_

  - [~] 11.3 Final smoke test — run full test suite
    - All unit, property, and integration tests pass with `vitest --run`.

---

## Phase 2 (deferred)

The following are explicitly out of scope for Phase 1 and will be implemented after Phase 1 succeeds:

- SSL Certificate Monitoring
- API Monitoring (JSON assertions, auth headers)
- Public Status Pages
- SVG Status Badges
- Maintenance Windows
- Domain Monitoring (RDAP/WHOIS)
- Docker Container Monitoring
- Server Monitoring Agent (Go binary)
- Slack, Telegram, Discord alert channels
- Escalation policies
- Subscription plan enforcement and billing
- Data retention jobs and partition management
- Team invitation and role management UI

---

## Notes

- Tasks marked `*` are optional property-based tests. Skip for a faster first pass and add back before shipping.
- All property tests use [fast-check](https://fast-check.dev/) with minimum 100 runs.
- Integration tests use real PostgreSQL and Redis via [Testcontainers](https://testcontainers.com/).
- Run tests with `vitest --run` (no watch mode).

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["1.3", "2.1"] },
    { "id": 2, "tasks": ["2.2", "2.3", "2.4", "2.5", "2.6"] },
    { "id": 3, "tasks": ["2.7"] },
    { "id": 4, "tasks": ["2.8", "3.1"] },
    { "id": 5, "tasks": ["3.2", "3.3"] },
    { "id": 6, "tasks": ["3.4", "4.1"] },
    { "id": 7, "tasks": ["4.2", "4.3"] },
    { "id": 8, "tasks": ["4.4", "4.5", "4.6", "5.1", "5.2"] },
    { "id": 9, "tasks": ["5.3", "5.4"] },
    { "id": 10, "tasks": ["5.5", "5.6", "5.7", "5.8", "5.9", "5.10", "6.1"] },
    { "id": 11, "tasks": ["6.2"] },
    { "id": 12, "tasks": ["6.3", "6.4", "7.1"] },
    { "id": 13, "tasks": ["7.2", "7.3", "7.4", "7.5"] },
    { "id": 14, "tasks": ["7.6", "7.7", "7.8", "8.1"] },
    { "id": 15, "tasks": ["8.2", "8.3"] },
    { "id": 16, "tasks": ["8.4", "8.5", "8.6", "9.1"] },
    { "id": 17, "tasks": ["9.2", "9.3", "9.4", "9.5"] },
    { "id": 18, "tasks": ["10.1"] },
    { "id": 19, "tasks": ["10.2", "10.3"] },
    { "id": 20, "tasks": ["10.4", "10.5", "10.6"] },
    { "id": 21, "tasks": ["11.1"] },
    { "id": 22, "tasks": ["11.2", "11.3"] }
  ]
}
```
