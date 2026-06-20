import {
  pgTable,
  pgEnum,
  uuid,
  varchar,
  text,
  integer,
  jsonb,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';

import { workspaces } from './auth.js';
import { monitors } from './monitors.js';

// ─── Enums ────────────────────────────────────────────────────────────────────

export const alertChannelTypeEnum = pgEnum('alert_channel_type', ['email', 'webhook']);

export const alertLogStatusEnum = pgEnum('alert_log_status', ['sent', 'failed', 'suppressed']);

// ─── Alert Channels ───────────────────────────────────────────────────────────

export const alertChannels = pgTable('alert_channels', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 255 }).notNull(),
  type: alertChannelTypeEnum('type').notNull(),
  config: jsonb('config').notNull(), // email: { to }, webhook: { url, secret? }
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ─── Monitor Alert Channels (junction) ───────────────────────────────────────

export const monitorAlertChannels = pgTable(
  'monitor_alert_channels',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    monitorId: uuid('monitor_id')
      .notNull()
      .references(() => monitors.id, { onDelete: 'cascade' }),
    alertChannelId: uuid('alert_channel_id')
      .notNull()
      .references(() => alertChannels.id, { onDelete: 'cascade' }),
  },
  (table) => ({
    uniqMonitorChannel: unique().on(table.monitorId, table.alertChannelId),
  }),
);

// ─── Alert Logs ───────────────────────────────────────────────────────────────

export const alertLogs = pgTable('alert_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  monitorId: uuid('monitor_id')
    .notNull()
    .references(() => monitors.id, { onDelete: 'cascade' }),
  alertChannelId: uuid('alert_channel_id')
    .notNull()
    .references(() => alertChannels.id, { onDelete: 'cascade' }),
  eventType: varchar('event_type', { length: 50 }).notNull(), // e.g. 'monitor.down', 'monitor.up', 'monitor.degraded'
  status: alertLogStatusEnum('status').notNull(),
  attempt: integer('attempt').notNull().default(1),
  errorMessage: text('error_message'),
  dispatchedAt: timestamp('dispatched_at', { withTimezone: true }).notNull().defaultNow(),
});
