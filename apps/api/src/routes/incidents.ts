import type { FastifyPluginAsync } from 'fastify';
import { eq, and, desc } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../lib/db.js';
import { incidents, incidentEvents, monitors } from '@hornet/db';
import { auditService } from '../services/audit.service.js';

// ─── Incident Routes ──────────────────────────────────────────────────────────

export const incidentRoutes: FastifyPluginAsync = async (app) => {
  const jwtPreHandler = async (request: any) => {
    await request.jwtVerify();
  };

  /**
   * GET /:wid/incidents
   * List all incidents in the workspace (open + resolved), paginated.
   * Query params: status=open|resolved, page=1, limit=20
   */
  app.get('/:wid/incidents', { preHandler: jwtPreHandler }, async (request, reply) => {
    const { wid } = request.params as { wid: string };
    await request.requireRole(wid, 'owner', 'admin', 'member', 'viewer');

    const { status, page = '1', limit = '20' } = request.query as {
      status?: 'open' | 'resolved';
      page?: string;
      limit?: string;
    };

    const pageNum = Math.max(1, parseInt(page, 10));
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10)));
    const offset = (pageNum - 1) * limitNum;

    const conditions = [eq(incidents.workspaceId, wid)];
    if (status) conditions.push(eq(incidents.status, status));

    const rows = await db
      .select({
        incident: incidents,
        monitorName: monitors.name,
      })
      .from(incidents)
      .leftJoin(monitors, eq(incidents.monitorId, monitors.id))
      .where(and(...conditions))
      .orderBy(desc(incidents.detectedAt))
      .limit(limitNum)
      .offset(offset);

    return reply.send(
      rows.map((r) => ({
        ...r.incident,
        monitorName: r.monitorName,
      })),
    );
  });

  /**
   * GET /:wid/incidents/:iid
   * Get a single incident with its timeline events.
   */
  app.get('/:wid/incidents/:iid', { preHandler: jwtPreHandler }, async (request, reply) => {
    const { wid, iid } = request.params as { wid: string; iid: string };
    await request.requireRole(wid, 'owner', 'admin', 'member', 'viewer');

    const [row] = await db
      .select({
        incident: incidents,
        monitorName: monitors.name,
      })
      .from(incidents)
      .leftJoin(monitors, eq(incidents.monitorId, monitors.id))
      .where(and(eq(incidents.id, iid), eq(incidents.workspaceId, wid)))
      .limit(1);

    if (!row) return reply.status(404).send({ error: 'Incident not found' });

    // Load timeline events
    const events = await db
      .select()
      .from(incidentEvents)
      .where(eq(incidentEvents.incidentId, iid))
      .orderBy(incidentEvents.occurredAt);

    return reply.send({
      ...row.incident,
      monitorName: row.monitorName,
      events,
    });
  });

  /**
   * PUT /:wid/incidents/:iid
   * Assign a root cause to an incident.
   * Body: { rootCause: string }
   */
  app.put('/:wid/incidents/:iid', { preHandler: jwtPreHandler }, async (request, reply) => {
    const { wid, iid } = request.params as { wid: string; iid: string };
    await request.requireRole(wid, 'owner', 'admin', 'member');

    const bodySchema = z.object({
      rootCause: z.string().min(1).max(2000),
    });

    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(422).send({ error: 'Validation failed', issues: parsed.error.issues });
    }

    const [incident] = await db
      .select()
      .from(incidents)
      .where(and(eq(incidents.id, iid), eq(incidents.workspaceId, wid)))
      .limit(1);

    if (!incident) return reply.status(404).send({ error: 'Incident not found' });

    const userId = (request.user as { userId: string }).userId;

    const [updated] = await db
      .update(incidents)
      .set({
        rootCause: parsed.data.rootCause,
        rootCauseBy: userId,
        updatedAt: new Date(),
      })
      .where(eq(incidents.id, iid))
      .returning();

    await auditService.write({
      workspaceId: wid,
      actorUserId: userId,
      actorIp: request.ip,
      action: 'incident.resolved',
      resourceType: 'incident',
      resourceId: iid,
      before: { rootCause: incident.rootCause },
      after: { rootCause: parsed.data.rootCause },
    });

    return reply.send(updated);
  });
};
