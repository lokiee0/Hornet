import {
  pgTable,
  uuid,
  varchar,
  jsonb,
  timestamp,
} from 'drizzle-orm/pg-core';

import { workspaces, users } from './auth.js';

// ─── Audit Logs ───────────────────────────────────────────────────────────────
// APPEND-ONLY: the application DB user must NOT have UPDATE or DELETE on this table.
// Enforced in migration: REVOKE UPDATE, DELETE ON audit_logs FROM hornet_app;

export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  actorUserId: uuid('actor_user_id')
    .references(() => users.id, { onDelete: 'set null' }),
  actorIp: varchar('actor_ip', { length: 45 }), // nullable; 45 chars supports IPv6
  action: varchar('action', { length: 100 }).notNull(), // e.g. 'monitor.created', 'monitor.deleted', 'monitor.updated', 'incident.resolved', 'alert_channel.created'
  resourceType: varchar('resource_type', { length: 50 }).notNull(), // e.g. 'monitor', 'incident', 'alert_channel'
  resourceId: uuid('resource_id'), // nullable
  before: jsonb('before'), // nullable — snapshot of changed fields before action
  after: jsonb('after'),   // nullable — snapshot of changed fields after action
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
