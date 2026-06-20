import {
  pgTable,
  pgEnum,
  uuid,
  integer,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';

import { monitors } from './monitors.js';

// ─── Enums ────────────────────────────────────────────────────────────────────

export const checkStatusEnum = pgEnum('check_status', ['up', 'down', 'degraded']);

// ─── Check Results ────────────────────────────────────────────────────────────
// Note: This table is range-partitioned by checked_at (monthly) in the migration.
// Drizzle ORM defines the table structure; the PARTITION BY RANGE DDL is applied
// manually in the raw SQL migration (task 2.7).

export const checkResults = pgTable('check_results', {
  id: uuid('id').primaryKey().defaultRandom(),
  monitorId: uuid('monitor_id')
    .notNull()
    .references(() => monitors.id, { onDelete: 'cascade' }),
  status: checkStatusEnum('status').notNull(),
  statusCode: integer('status_code'),
  responseTimeMs: integer('response_time_ms'),
  reason: text('reason'),
  checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
});

// ─── Hourly Summaries ─────────────────────────────────────────────────────────

export const hourlySummaries = pgTable(
  'hourly_summaries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    monitorId: uuid('monitor_id')
      .notNull()
      .references(() => monitors.id, { onDelete: 'cascade' }),
    hourStart: timestamp('hour_start', { withTimezone: true }).notNull(),
    totalChecks: integer('total_checks').notNull().default(0),
    upCount: integer('up_count').notNull().default(0),
    downCount: integer('down_count').notNull().default(0),
    degradedCount: integer('degraded_count').notNull().default(0),
    avgResponseTimeMs: integer('avg_response_time_ms'),
    minResponseTimeMs: integer('min_response_time_ms'),
    maxResponseTimeMs: integer('max_response_time_ms'),
  },
  (table) => ({
    uniqMonitorHour: unique().on(table.monitorId, table.hourStart),
  }),
);
