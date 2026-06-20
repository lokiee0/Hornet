import { eq, and, gte, count, sql } from 'drizzle-orm';
import { db } from './db.js';
import { checkResults } from '@hornet/db';

// ─── Types ────────────────────────────────────────────────────────────────────

export type UptimeWindow = '24h' | '7d' | '30d' | '90d';

export interface UptimeResult {
  window: UptimeWindow;
  uptimePercent: number;        // 0–100
  totalChecks: number;
  upChecks: number;
  downChecks: number;
  degradedChecks: number;
  avgResponseTimeMs: number | null;
}

// ─── Calculator ───────────────────────────────────────────────────────────────

const WINDOW_HOURS: Record<UptimeWindow, number> = {
  '24h': 24,
  '7d': 7 * 24,
  '30d': 30 * 24,
  '90d': 90 * 24,
};

export const uptimeCalculator = {
  /**
   * Computes uptime percentage for a monitor over the given time window.
   * Queries raw check_results — suitable for data ≤ 30 days old.
   */
  async compute(monitorId: string, window: UptimeWindow): Promise<UptimeResult> {
    const hours = WINDOW_HOURS[window];
    const since = new Date(Date.now() - hours * 60 * 60 * 1000);

    const rows = await db
      .select({
        status: checkResults.status,
        cnt: count(),
        avgMs: sql<number>`AVG(${checkResults.responseTimeMs})`,
      })
      .from(checkResults)
      .where(and(eq(checkResults.monitorId, monitorId), gte(checkResults.checkedAt, since)))
      .groupBy(checkResults.status);

    let upChecks = 0;
    let downChecks = 0;
    let degradedChecks = 0;
    let weightedAvgSum = 0;
    let weightedAvgCount = 0;

    for (const row of rows) {
      const cnt = Number(row.cnt);
      const avg = row.avgMs !== null ? Number(row.avgMs) : null;

      if (row.status === 'up') upChecks = cnt;
      else if (row.status === 'down') downChecks = cnt;
      else if (row.status === 'degraded') degradedChecks = cnt;

      if (avg !== null && !isNaN(avg)) {
        weightedAvgSum += avg * cnt;
        weightedAvgCount += cnt;
      }
    }

    const totalChecks = upChecks + downChecks + degradedChecks;

    // Uptime = (up + degraded) / total — degraded counts as "available" per spec
    const uptimePercent =
      totalChecks === 0
        ? 100 // no data → assume 100% uptime
        : parseFloat((((upChecks + degradedChecks) / totalChecks) * 100).toFixed(2));

    const avgResponseTimeMs =
      weightedAvgCount > 0 ? Math.round(weightedAvgSum / weightedAvgCount) : null;

    return {
      window,
      uptimePercent,
      totalChecks,
      upChecks,
      downChecks,
      degradedChecks,
      avgResponseTimeMs,
    };
  },
};
