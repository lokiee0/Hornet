import { db } from '../lib/db.js';
import { auditLogs } from '@hornet/db';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface AuditEntry {
  workspaceId: string;
  actorUserId?: string | null;
  actorIp?: string | null;
  /** e.g. 'monitor.created', 'monitor.updated', 'monitor.deleted', 'incident.resolved' */
  action: string;
  /** e.g. 'monitor', 'incident', 'alert_channel' */
  resourceType: string;
  resourceId?: string | null;
  /** Snapshot of changed fields before the action */
  before?: Record<string, unknown> | null;
  /** Snapshot of changed fields after the action */
  after?: Record<string, unknown> | null;
}

// ─── Service ──────────────────────────────────────────────────────────────────

export const auditService = {
  /**
   * Synchronously writes an audit log entry.
   * The audit_logs table is append-only — the app DB user has no UPDATE or DELETE.
   */
  async write(entry: AuditEntry): Promise<void> {
    await db.insert(auditLogs).values({
      workspaceId: entry.workspaceId,
      actorUserId: entry.actorUserId ?? null,
      actorIp: entry.actorIp ?? null,
      action: entry.action,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId ?? null,
      before: (entry.before as Record<string, unknown>) ?? null,
      after: (entry.after as Record<string, unknown>) ?? null,
    });
  },
};
