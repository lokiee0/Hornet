import { Worker, Queue } from 'bullmq';
import { eq } from 'drizzle-orm';
import { redis } from '../lib/redis.js';
import { db } from '../lib/db.js';
import { monitors, checkResults } from '@hornet/db';
import { httpCheckExecutor } from './http-check.executor.js';
import { tcpCheckExecutor } from './tcp-check.executor.js';
import { stateMachine } from './state-machine.js';

// ─── Queue ────────────────────────────────────────────────────────────────────

/** BullMQ queue that the Scheduler enqueues check jobs into */
export const checkQueue = new Queue('check', {
  connection: redis,
  defaultJobOptions: {
    removeOnComplete: 100,
    removeOnFail: 500,
    attempts: 1, // no BullMQ-level retries — state machine handles this
  },
});

// ─── Job payload ──────────────────────────────────────────────────────────────

export interface CheckJobData {
  monitorId: string;
}

// ─── State-transition event emitter ──────────────────────────────────────────

type StateChangeHandler = (event: StateChangeEvent) => void | Promise<void>;

export interface StateChangeEvent {
  monitorId: string;
  workspaceId: string;
  previousState: string;
  newState: string;
  checkResultId: string;
}

const stateChangeHandlers: StateChangeHandler[] = [];

export function onStateChange(handler: StateChangeHandler): void {
  stateChangeHandlers.push(handler);
}

async function emitStateChange(event: StateChangeEvent): Promise<void> {
  for (const handler of stateChangeHandlers) {
    try {
      await handler(event);
    } catch (err) {
      console.error('[check-worker] state-change handler error', err);
    }
  }
}

// ─── Worker ───────────────────────────────────────────────────────────────────

export function startCheckWorker(): Worker<CheckJobData> {
  const worker = new Worker<CheckJobData>(
    'check',
    async (job) => {
      const { monitorId } = job.data;

      // 1. Load the monitor
      const [monitor] = await db
        .select()
        .from(monitors)
        .where(eq(monitors.id, monitorId))
        .limit(1);

      if (!monitor || monitor.deletedAt || monitor.pausedAt) {
        // Monitor was deleted or paused between enqueue and execution — skip silently
        return;
      }

      // 2. Execute the appropriate check
      let checkPassed = false;
      let statusCode: number | null = null;
      let responseTimeMs: number | null = null;
      let reason: string | null = null;

      try {
        if (monitor.type === 'http') {
          const result = await httpCheckExecutor.run({
            target: monitor.target,
            timeoutSeconds: monitor.timeoutSeconds,
            expectedStatusCode: monitor.expectedStatusCode,
            keyword: monitor.keyword,
            customHeaders: monitor.customHeaders as Record<string, string> | null,
            isSensitive: monitor.isSensitive,
          });
          checkPassed = result.status === 'up';
          statusCode = result.statusCode;
          responseTimeMs = result.responseTimeMs;
          reason = result.reason;
        } else if (monitor.type === 'tcp') {
          const result = await tcpCheckExecutor.run({
            target: monitor.target,
            port: monitor.port!,
            timeoutSeconds: monitor.timeoutSeconds,
            bannerExpected: monitor.bannerExpected,
          });
          checkPassed = result.status === 'up';
          responseTimeMs = result.connectionTimeMs;
          reason = result.reason;
        }
      } catch (err) {
        // Unexpected executor error — treat as down
        checkPassed = false;
        reason = 'internal_error';
        console.error('[check-worker] executor threw unexpectedly', err);
      }

      // 3. Determine raw status for DB storage (before state machine)
      const rawStatus: 'up' | 'down' | 'degraded' = checkPassed ? 'up' : 'down';

      // 4. Persist check result
      const [checkResult] = await db
        .insert(checkResults)
        .values({
          monitorId: monitor.id,
          status: rawStatus,
          statusCode,
          responseTimeMs,
          reason,
          checkedAt: new Date(),
        })
        .returning({ id: checkResults.id });

      if (!checkResult) throw new Error('Failed to persist check result');

      // 5. Run state machine
      const transition = await stateMachine.applyResult(
        {
          id: monitor.id,
          state: monitor.state as 'up' | 'down' | 'degraded' | 'paused',
          consecutiveFailures: monitor.consecutiveFailures,
          consecutiveSuccesses: monitor.consecutiveSuccesses,
          degradationThresholdMs: monitor.degradationThresholdMs,
        },
        { checkPassed, responseTimeMs },
      );

      // 6. Emit state-change event if state changed
      if (transition.changed) {
        await emitStateChange({
          monitorId: monitor.id,
          workspaceId: monitor.workspaceId,
          previousState: transition.previousState,
          newState: transition.newState,
          checkResultId: checkResult.id,
        });
      }

      // 7. Append every check result as an incident timeline event (if incident is open)
      // Import lazily to avoid circular dependency — incident manager imports check worker
      const { incidentManagerService } = await import('../services/incident-manager.service.js');
      const timelineMsg = checkPassed
        ? `Check passed — status ${rawStatus}, response time ${responseTimeMs ?? 'N/A'}ms`
        : `Check failed — reason: ${reason ?? 'unknown'}`;
      await incidentManagerService.appendTimelineEvent(monitor.id, checkResult.id, timelineMsg);
    },
    {
      connection: redis,
      concurrency: 20,
    },
  );

  worker.on('failed', (job, err) => {
    console.error(`[check-worker] job ${job?.id} failed:`, err.message);
  });

  return worker;
}
