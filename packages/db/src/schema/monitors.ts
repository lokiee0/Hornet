import {
  pgTable,
  pgEnum,
  uuid,
  varchar,
  text,
  integer,
  boolean,
  jsonb,
  timestamp,
} from 'drizzle-orm/pg-core';

import { workspaces } from './auth.js';

// ─── Enums ────────────────────────────────────────────────────────────────────

export const monitorTypeEnum = pgEnum('monitor_type', ['http', 'tcp']);

export const monitorStateEnum = pgEnum('monitor_state', ['up', 'down', 'degraded', 'paused']);

// ─── Monitors ─────────────────────────────────────────────────────────────────

export const monitors = pgTable('monitors', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 255 }).notNull(),
  type: monitorTypeEnum('type').notNull(),
  target: text('target').notNull(),
  port: integer('port'),
  checkIntervalSeconds: integer('check_interval_seconds').notNull().default(60),
  timeoutSeconds: integer('timeout_seconds').notNull().default(30),
  state: monitorStateEnum('state').notNull().default('up'),
  consecutiveFailures: integer('consecutive_failures').notNull().default(0),
  consecutiveSuccesses: integer('consecutive_successes').notNull().default(0),
  degradationThresholdMs: integer('degradation_threshold_ms').notNull().default(2000),
  expectedStatusCode: integer('expected_status_code'),
  keyword: text('keyword'),
  customHeaders: jsonb('custom_headers'),
  bannerExpected: text('banner_expected'),
  isSensitive: boolean('is_sensitive').notNull().default(false),
  nextCheckAt: timestamp('next_check_at', { withTimezone: true }),
  lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
  pausedAt: timestamp('paused_at', { withTimezone: true }),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
