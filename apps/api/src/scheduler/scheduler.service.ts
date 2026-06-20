import { redis } from '../lib/redis.js';
import { monitorService } from '../services/monitor.service.js';
import { checkQueue } from '../workers/check.worker.js';

// ─── Constants ────────────────────────────────────────────────────────────────

const LOCK_KEY = 'scheduler:runner_lock';
const LOCK_TTL_MS = 15 * 60 * 1000; // 15 minutes in milliseconds
const LOCK_TTL_SECONDS = 15 * 60;   // Redis SET EX uses seconds
const TICK_INTERVAL_MS = 10_000;    // tick every 10 seconds

// ─── Scheduler Service ────────────────────────────────────────────────────────

export class SchedulerService {
  private ticker: NodeJS.Timeout | null = null;

  /**
   * Starts the scheduler tick loop.
   * Ticks every 10 seconds; each tick tries to acquire a Redis lock before
   * enqueuing due monitors.
   */
  start(): void {
    if (this.ticker) return; // already running

    console.log('[scheduler] starting tick loop');
    this.ticker = setInterval(() => {
      this.tick().catch((err) => {
        console.error('[scheduler] tick error', err);
      });
    }, TICK_INTERVAL_MS);

    // Run immediately on start without waiting for first interval
    this.tick().catch((err) => console.error('[scheduler] initial tick error', err));
  }

  /** Stops the scheduler tick loop. */
  stop(): void {
    if (this.ticker) {
      clearInterval(this.ticker);
      this.ticker = null;
    }
  }

  /**
   * Single scheduler tick:
   * 1. Check for stale lock and clear it if needed.
   * 2. Try to acquire a distributed lock (Redis SET NX).
   * 3. If locked, query due monitors and enqueue them.
   * 4. Release the lock in a finally block.
   */
  async tick(): Promise<void> {
    // Step 1: detect and clear stale lock
    await this.clearStaleLockIfNeeded();

    // Step 2: try to acquire lock (SET NX PX)
    const acquired = await redis.set(LOCK_KEY, Date.now().toString(), 'NX', 'EX', LOCK_TTL_SECONDS);
    if (!acquired) {
      // Another process holds the lock — skip this cycle
      return;
    }

    try {
      // Step 3: find and enqueue due monitors
      const now = new Date();
      const dueMonitors = await monitorService.findDue(now);

      if (dueMonitors.length === 0) return;

      // Batch-enqueue all due monitors
      const jobs = dueMonitors.map((monitor) => ({
        name: `check:${monitor.id}`,
        data: { monitorId: monitor.id },
        opts: { jobId: `check:${monitor.id}:${now.getTime()}` },
      }));

      await checkQueue.addBulk(jobs);

      console.log(`[scheduler] enqueued ${dueMonitors.length} monitors`);
    } finally {
      // Step 4: release the lock
      await redis.del(LOCK_KEY);
    }
  }

  /**
   * Checks whether the current lock has been held for more than 15 minutes
   * (stale lock). If so, force-deletes it and logs a warning.
   */
  private async clearStaleLockIfNeeded(): Promise<void> {
    const value = await redis.get(LOCK_KEY);
    if (!value) return;

    const lockedAt = parseInt(value, 10);
    if (isNaN(lockedAt)) {
      // Unknown value format — clear it
      await redis.del(LOCK_KEY);
      console.warn('[scheduler] cleared lock with unknown format');
      return;
    }

    const ageMs = Date.now() - lockedAt;
    if (ageMs > LOCK_TTL_MS) {
      await redis.del(LOCK_KEY);
      console.warn(`[scheduler] cleared stale lock (held for ${Math.round(ageMs / 1000)}s)`);
    }
  }
}

export const schedulerService = new SchedulerService();
