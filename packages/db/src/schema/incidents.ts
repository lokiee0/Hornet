import {
  pgTable,
  pgEnum,
  uuid,
  text,
  integer,
  timestamp,
} from 'drizzle-orm/pg-core';

import { workspaces, users } from './auth.js';
import { monitors } from './monitors.js';

// ─── Enums ────────────────────────────────────────────────────────────────────

export const incidentStatusEnum = pgEnum('incident_status', ['open', 'resolved']);

// ─── Incidents ────────────────────────────────────────────────────────────────

export const incidents = pgTable('incidents', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  monitorId: uuid('monitor_id')
    .notNull()
    .references(() => monitors.id, { onDelete: 'cascade' }),
  status: incidentStatusEnum('status').notNull().default('open'),
  triggerCheckId: uuid('trigger_check_id'),
  detectedAt: timestamp('detected_at', { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  durationMinutes: integer('duration_minutes'),
  rootCause: text('root_cause'),
  rootCauseBy: uuid('root_cause_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ─── Incident Events ──────────────────────────────────────────────────────────

export const incidentEvents = pgTable('incident_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  incidentId: uuid('incident_id')
    .notNull()
    .references(() => incidents.id, { onDelete: 'cascade' }),
  checkResultId: uuid('check_result_id'),
  message: text('message').notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
});
