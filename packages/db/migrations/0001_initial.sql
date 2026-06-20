-- ============================================================
-- Hornet Monitoring Platform — Initial Migration
-- ============================================================

-- Enums
CREATE TYPE role AS ENUM ('owner', 'admin', 'member', 'viewer');
CREATE TYPE monitor_type AS ENUM ('http', 'tcp');
CREATE TYPE monitor_state AS ENUM ('up', 'down', 'degraded', 'paused');
CREATE TYPE check_status AS ENUM ('up', 'down', 'degraded');
CREATE TYPE incident_status AS ENUM ('open', 'resolved');
CREATE TYPE alert_channel_type AS ENUM ('email', 'webhook');
CREATE TYPE alert_log_status AS ENUM ('sent', 'failed', 'suppressed');

-- ──────────────────────────────────────────────────────────────
-- Auth tables
-- ──────────────────────────────────────────────────────────────

CREATE TABLE workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  slug VARCHAR(100) NOT NULL UNIQUE,
  timezone VARCHAR(100) NOT NULL DEFAULT 'UTC',
  branding_logo_url TEXT,
  branding_color VARCHAR(7),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name VARCHAR(255) NOT NULL,
  email_verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE workspace_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role role NOT NULL DEFAULT 'member',
  invited_by UUID REFERENCES users(id),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, user_id)
);

CREATE TABLE refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ──────────────────────────────────────────────────────────────
-- Monitors
-- ──────────────────────────────────────────────────────────────

CREATE TABLE monitors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  type monitor_type NOT NULL,
  target TEXT NOT NULL,
  port INTEGER,
  check_interval_seconds INTEGER NOT NULL DEFAULT 60,
  timeout_seconds INTEGER NOT NULL DEFAULT 30,
  state monitor_state NOT NULL DEFAULT 'up',
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  consecutive_successes INTEGER NOT NULL DEFAULT 0,
  degradation_threshold_ms INTEGER NOT NULL DEFAULT 2000,
  expected_status_code INTEGER,
  keyword TEXT,
  custom_headers JSONB,
  banner_expected TEXT,
  is_sensitive BOOLEAN NOT NULL DEFAULT FALSE,
  next_check_at TIMESTAMPTZ,
  last_checked_at TIMESTAMPTZ,
  paused_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ──────────────────────────────────────────────────────────────
-- Check results (partitioned by checked_at monthly)
-- ──────────────────────────────────────────────────────────────

CREATE TABLE check_results (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  monitor_id UUID NOT NULL,
  status check_status NOT NULL,
  status_code INTEGER,
  response_time_ms INTEGER,
  reason TEXT,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (id, checked_at)
) PARTITION BY RANGE (checked_at);

-- Seed initial partitions (current month + 2 forward)
CREATE TABLE check_results_y2025m01 PARTITION OF check_results
  FOR VALUES FROM ('2025-01-01') TO ('2025-02-01');
CREATE TABLE check_results_y2025m02 PARTITION OF check_results
  FOR VALUES FROM ('2025-02-01') TO ('2025-03-01');
CREATE TABLE check_results_y2025m03 PARTITION OF check_results
  FOR VALUES FROM ('2025-03-01') TO ('2025-04-01');
CREATE TABLE check_results_y2025m04 PARTITION OF check_results
  FOR VALUES FROM ('2025-04-01') TO ('2025-05-01');
CREATE TABLE check_results_y2025m05 PARTITION OF check_results
  FOR VALUES FROM ('2025-05-01') TO ('2025-06-01');
CREATE TABLE check_results_y2025m06 PARTITION OF check_results
  FOR VALUES FROM ('2025-06-01') TO ('2025-07-01');
CREATE TABLE check_results_y2025m07 PARTITION OF check_results
  FOR VALUES FROM ('2025-07-01') TO ('2025-08-01');
CREATE TABLE check_results_y2025m08 PARTITION OF check_results
  FOR VALUES FROM ('2025-08-01') TO ('2025-09-01');
CREATE TABLE check_results_y2025m09 PARTITION OF check_results
  FOR VALUES FROM ('2025-09-01') TO ('2025-10-01');
CREATE TABLE check_results_y2025m10 PARTITION OF check_results
  FOR VALUES FROM ('2025-10-01') TO ('2025-11-01');
CREATE TABLE check_results_y2025m11 PARTITION OF check_results
  FOR VALUES FROM ('2025-11-01') TO ('2025-12-01');
CREATE TABLE check_results_y2025m12 PARTITION OF check_results
  FOR VALUES FROM ('2025-12-01') TO ('2026-01-01');
CREATE TABLE check_results_y2026m01 PARTITION OF check_results
  FOR VALUES FROM ('2026-01-01') TO ('2026-02-01');
CREATE TABLE check_results_y2026m02 PARTITION OF check_results
  FOR VALUES FROM ('2026-02-01') TO ('2026-03-01');

CREATE TABLE hourly_summaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  monitor_id UUID NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  hour_start TIMESTAMPTZ NOT NULL,
  total_checks INTEGER NOT NULL DEFAULT 0,
  up_count INTEGER NOT NULL DEFAULT 0,
  down_count INTEGER NOT NULL DEFAULT 0,
  degraded_count INTEGER NOT NULL DEFAULT 0,
  avg_response_time_ms INTEGER,
  min_response_time_ms INTEGER,
  max_response_time_ms INTEGER,
  UNIQUE (monitor_id, hour_start)
);

-- ──────────────────────────────────────────────────────────────
-- Incidents
-- ──────────────────────────────────────────────────────────────

CREATE TABLE incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  monitor_id UUID NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  status incident_status NOT NULL DEFAULT 'open',
  trigger_check_id UUID,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ,
  duration_minutes INTEGER,
  root_cause TEXT,
  root_cause_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE incident_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  check_result_id UUID,
  message TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ──────────────────────────────────────────────────────────────
-- Alert channels
-- ──────────────────────────────────────────────────────────────

CREATE TABLE alert_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  type alert_channel_type NOT NULL,
  config JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE monitor_alert_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  monitor_id UUID NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  alert_channel_id UUID NOT NULL REFERENCES alert_channels(id) ON DELETE CASCADE,
  UNIQUE (monitor_id, alert_channel_id)
);

CREATE TABLE alert_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  monitor_id UUID NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  alert_channel_id UUID NOT NULL REFERENCES alert_channels(id) ON DELETE CASCADE,
  event_type VARCHAR(50) NOT NULL,
  status alert_log_status NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 1,
  error_message TEXT,
  dispatched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ──────────────────────────────────────────────────────────────
-- Audit logs (append-only)
-- ──────────────────────────────────────────────────────────────

CREATE TABLE audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_ip VARCHAR(45),
  action VARCHAR(100) NOT NULL,
  resource_type VARCHAR(50) NOT NULL,
  resource_id UUID,
  before JSONB,
  after JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ──────────────────────────────────────────────────────────────
-- Indexes
-- ──────────────────────────────────────────────────────────────

-- Monitor scheduling
CREATE INDEX idx_monitors_next_check_at ON monitors (next_check_at)
  WHERE deleted_at IS NULL AND paused_at IS NULL;

CREATE INDEX idx_monitors_workspace_id ON monitors (workspace_id)
  WHERE deleted_at IS NULL;

-- Check results
CREATE INDEX idx_check_results_monitor_checked ON check_results (monitor_id, checked_at DESC);

-- Incidents
CREATE INDEX idx_incidents_monitor_status ON incidents (monitor_id, status);
CREATE INDEX idx_incidents_workspace_id ON incidents (workspace_id);

-- Alert logs
CREATE INDEX idx_alert_logs_monitor_id ON alert_logs (monitor_id);
CREATE INDEX idx_alert_logs_dispatched_at ON alert_logs (dispatched_at DESC);

-- Refresh tokens
CREATE INDEX idx_refresh_tokens_user_id ON refresh_tokens (user_id);

-- Workspace members
CREATE INDEX idx_workspace_members_user_id ON workspace_members (user_id);
CREATE INDEX idx_workspace_members_workspace_id ON workspace_members (workspace_id);

-- ──────────────────────────────────────────────────────────────
-- Audit log security: revoke mutation privileges from app user
-- ──────────────────────────────────────────────────────────────
-- Uncomment and adjust the role name to match your DB setup:
-- REVOKE UPDATE, DELETE ON audit_logs FROM hornet_app;
