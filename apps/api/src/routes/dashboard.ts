import type { FastifyPluginAsync } from 'fastify';
import { eq, and, isNull, desc, sql, count } from 'drizzle-orm';
import { db } from '../lib/db.js';
import { monitors, incidents, checkResults } from '@hornet/db';
import { uptimeCalculator } from '../lib/uptime-calculator.js';

// ─── Dashboard Routes ─────────────────────────────────────────────────────────

export const dashboardRoutes: FastifyPluginAsync = async (app) => {
  const jwtPreHandler = async (request: any) => {
    await request.jwtVerify();
  };

  /**
   * GET /:wid/dashboard
   * Returns workspace-wide summary:
   * - All monitors with current status + uptime % (24h, 7d, 30d)
   * - Open incident count
   * - 5 most recent incidents
   * - Monitor counts grouped by state
   */
  app.get('/:wid/dashboard', { preHandler: jwtPreHandler }, async (request, reply) => {
    const { wid } = request.params as { wid: string };
    await request.requireRole(wid, 'owner', 'admin', 'member', 'viewer');

    // All active monitors
    const allMonitors = await db
      .select()
      .from(monitors)
      .where(and(eq(monitors.workspaceId, wid), isNull(monitors.deletedAt)))
      .orderBy(monitors.createdAt);

    // Compute uptime for each monitor (24h, 7d, 30d in parallel)
    const monitorSummaries = await Promise.all(
      allMonitors.map(async (m) => {
        const [u24h, u7d, u30d] = await Promise.all([
          uptimeCalculator.compute(m.id, '24h'),
          uptimeCalculator.compute(m.id, '7d'),
          uptimeCalculator.compute(m.id, '30d'),
        ]);
        return {
          ...m,
          uptime: {
            '24h': u24h.uptimePercent,
            '7d': u7d.uptimePercent,
            '30d': u30d.uptimePercent,
          },
        };
      }),
    );

    // Monitor counts by state
    const stateCounts = await db
      .select({ state: monitors.state, cnt: count() })
      .from(monitors)
      .where(and(eq(monitors.workspaceId, wid), isNull(monitors.deletedAt)))
      .groupBy(monitors.state);

    const byState: Record<string, number> = {};
    for (const row of stateCounts) {
      byState[row.state] = Number(row.cnt);
    }

    // Open incident count
    const [openCount] = await db
      .select({ cnt: count() })
      .from(incidents)
      .where(and(eq(incidents.workspaceId, wid), eq(incidents.status, 'open')));

    // 5 most recent incidents
    const recentIncidents = await db
      .select()
      .from(incidents)
      .where(eq(incidents.workspaceId, wid))
      .orderBy(desc(incidents.detectedAt))
      .limit(5);

    return reply.send({
      monitors: monitorSummaries,
      monitorsByState: byState,
      openIncidentCount: Number(openCount?.cnt ?? 0),
      recentIncidents,
    });
  });

  /**
   * GET /:wid/monitors/:mid
   * Single monitor detail — config, last check, uptime %, incidents list.
   */
  app.get('/:wid/monitors/:mid/detail', { preHandler: jwtPreHandler }, async (request, reply) => {
    const { wid, mid } = request.params as { wid: string; mid: string };
    await request.requireRole(wid, 'owner', 'admin', 'member', 'viewer');

    const [monitor] = await db
      .select()
      .from(monitors)
      .where(and(eq(monitors.id, mid), eq(monitors.workspaceId, wid), isNull(monitors.deletedAt)))
      .limit(1);

    if (!monitor) return reply.status(404).send({ error: 'Monitor not found' });

    const [u24h, u7d, u30d] = await Promise.all([
      uptimeCalculator.compute(mid, '24h'),
      uptimeCalculator.compute(mid, '7d'),
      uptimeCalculator.compute(mid, '30d'),
    ]);

    // Last check result
    const [lastCheck] = await db
      .select()
      .from(checkResults)
      .where(eq(checkResults.monitorId, mid))
      .orderBy(desc(checkResults.checkedAt))
      .limit(1);

    // Recent incidents for this monitor
    const monitorIncidents = await db
      .select()
      .from(incidents)
      .where(eq(incidents.monitorId, mid))
      .orderBy(desc(incidents.detectedAt))
      .limit(10);

    return reply.send({
      monitor,
      lastCheck: lastCheck ?? null,
      uptime: {
        '24h': u24h.uptimePercent,
        '7d': u7d.uptimePercent,
        '30d': u30d.uptimePercent,
      },
      incidents: monitorIncidents,
    });
  });

  /**
   * GET /:wid/monitors/:mid/checks
   * Paginated check history, filterable by status and date range.
   */
  app.get('/:wid/monitors/:mid/checks', { preHandler: jwtPreHandler }, async (request, reply) => {
    const { wid, mid } = request.params as { wid: string; mid: string };
    await request.requireRole(wid, 'owner', 'admin', 'member', 'viewer');

    const { page = '1', limit = '50' } = request.query as {
      page?: string;
      limit?: string;
    };

    const pageNum = Math.max(1, parseInt(page, 10));
    const limitNum = Math.min(200, Math.max(1, parseInt(limit, 10)));
    const offset = (pageNum - 1) * limitNum;

    // Verify monitor belongs to workspace
    const [monitor] = await db
      .select({ id: monitors.id })
      .from(monitors)
      .where(and(eq(monitors.id, mid), eq(monitors.workspaceId, wid), isNull(monitors.deletedAt)))
      .limit(1);

    if (!monitor) return reply.status(404).send({ error: 'Monitor not found' });

    const rows = await db
      .select()
      .from(checkResults)
      .where(eq(checkResults.monitorId, mid))
      .orderBy(desc(checkResults.checkedAt))
      .limit(limitNum)
      .offset(offset);

    return reply.send(rows);
  });
};
