import { eq, and, lte, isNull } from 'drizzle-orm';
import { db } from '../lib/db.js';
import { monitors } from '@hornet/db';
import type { CreateMonitorInput, UpdateMonitorInput } from '../lib/monitor-schemas.js';

type Monitor = typeof monitors.$inferSelect;

// ─── MonitorService ───────────────────────────────────────────────────────────

export class MonitorService {
  /**
   * Creates a new monitor and schedules it to run immediately.
   * Sets next_check_at = NOW() so the Scheduler picks it up within 10 seconds.
   */
  async create(workspaceId: string, input: CreateMonitorInput): Promise<Monitor> {
    const now = new Date();

    const [monitor] = await db
      .insert(monitors)
      .values({
        workspaceId,
        name: input.name,
        type: input.type,
        target: input.target,
        port: input.type === 'tcp' ? input.port : null,
        checkIntervalSeconds: input.checkIntervalSeconds,
        timeoutSeconds: input.timeoutSeconds ?? 30,
        degradationThresholdMs: input.degradationThresholdMs ?? 2000,
        expectedStatusCode: input.type === 'http' ? (input.expectedStatusCode ?? null) : null,
        keyword: input.type === 'http' ? (input.keyword ?? null) : null,
        customHeaders: input.type === 'http' ? (input.customHeaders ?? null) : null,
        bannerExpected: input.type === 'tcp' ? (input.bannerExpected ?? null) : null,
        isSensitive: input.isSensitive ?? false,
        nextCheckAt: now, // activate immediately
        state: 'up',
      })
      .returning();

    if (!monitor) throw new Error('Failed to create monitor');
    return monitor;
  }

  /**
   * Updates a monitor's configuration.
   * Returns the updated monitor.
   */
  async update(
    id: string,
    workspaceId: string,
    input: UpdateMonitorInput,
  ): Promise<Monitor> {
    const existing = await this.findById(id, workspaceId);

    const updateValues: Partial<typeof monitors.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (input.name !== undefined) updateValues.name = input.name;
    if (input.checkIntervalSeconds !== undefined)
      updateValues.checkIntervalSeconds = input.checkIntervalSeconds;
    if (input.timeoutSeconds !== undefined) updateValues.timeoutSeconds = input.timeoutSeconds;
    if (input.degradationThresholdMs !== undefined)
      updateValues.degradationThresholdMs = input.degradationThresholdMs;
    if (input.isSensitive !== undefined) updateValues.isSensitive = input.isSensitive;

    if (input.type === 'http') {
      if (input.target !== undefined) updateValues.target = input.target;
      if (input.expectedStatusCode !== undefined)
        updateValues.expectedStatusCode = input.expectedStatusCode;
      if (input.keyword !== undefined) updateValues.keyword = input.keyword;
      if (input.customHeaders !== undefined) updateValues.customHeaders = input.customHeaders;
    }

    if (input.type === 'tcp') {
      if (input.target !== undefined) updateValues.target = input.target;
      if (input.port !== undefined) updateValues.port = input.port;
      if (input.bannerExpected !== undefined) updateValues.bannerExpected = input.bannerExpected;
    }

    const [updated] = await db
      .update(monitors)
      .set(updateValues)
      .where(and(eq(monitors.id, id), eq(monitors.workspaceId, workspaceId), isNull(monitors.deletedAt)))
      .returning();

    if (!updated) throw Object.assign(new Error('Monitor not found'), { statusCode: 404 });
    return updated;
  }

  /**
   * Soft-deletes a monitor by setting deleted_at.
   */
  async softDelete(id: string, workspaceId: string): Promise<void> {
    const result = await db
      .update(monitors)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(monitors.id, id), eq(monitors.workspaceId, workspaceId), isNull(monitors.deletedAt)));

    if (!result) throw Object.assign(new Error('Monitor not found'), { statusCode: 404 });
  }

  /**
   * Pauses a monitor — stops scheduling new checks.
   */
  async pause(id: string, workspaceId: string): Promise<Monitor> {
    const [updated] = await db
      .update(monitors)
      .set({ pausedAt: new Date(), state: 'paused', updatedAt: new Date() })
      .where(and(eq(monitors.id, id), eq(monitors.workspaceId, workspaceId), isNull(monitors.deletedAt)))
      .returning();

    if (!updated) throw Object.assign(new Error('Monitor not found'), { statusCode: 404 });
    return updated;
  }

  /**
   * Resumes a paused monitor — schedules the next check immediately.
   */
  async resume(id: string, workspaceId: string): Promise<Monitor> {
    const [updated] = await db
      .update(monitors)
      .set({ pausedAt: null, state: 'up', nextCheckAt: new Date(), updatedAt: new Date() })
      .where(and(eq(monitors.id, id), eq(monitors.workspaceId, workspaceId), isNull(monitors.deletedAt)))
      .returning();

    if (!updated) throw Object.assign(new Error('Monitor not found'), { statusCode: 404 });
    return updated;
  }

  /**
   * Returns a single monitor by ID within a workspace.
   */
  async findById(id: string, workspaceId: string): Promise<Monitor> {
    const [monitor] = await db
      .select()
      .from(monitors)
      .where(and(eq(monitors.id, id), eq(monitors.workspaceId, workspaceId), isNull(monitors.deletedAt)))
      .limit(1);

    if (!monitor) throw Object.assign(new Error('Monitor not found'), { statusCode: 404 });
    return monitor;
  }

  /**
   * Returns all active (non-deleted) monitors for a workspace.
   */
  async findAll(workspaceId: string): Promise<Monitor[]> {
    return db
      .select()
      .from(monitors)
      .where(and(eq(monitors.workspaceId, workspaceId), isNull(monitors.deletedAt)))
      .orderBy(monitors.createdAt);
  }

  /**
   * Returns all monitors that are due to be checked.
   * Used by the Scheduler to enqueue jobs.
   */
  async findDue(now: Date): Promise<Monitor[]> {
    return db
      .select()
      .from(monitors)
      .where(
        and(
          isNull(monitors.deletedAt),
          isNull(monitors.pausedAt),
          lte(monitors.nextCheckAt, now),
        ),
      );
  }
}

export const monitorService = new MonitorService();
