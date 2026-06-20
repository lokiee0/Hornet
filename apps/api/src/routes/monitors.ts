import type { FastifyPluginAsync } from 'fastify';
import { eq, and } from 'drizzle-orm';
import { db } from '../lib/db.js';
import { monitorAlertChannels, alertChannels } from '@hornet/db';
import { monitorService } from '../services/monitor.service.js';
import { auditService } from '../services/audit.service.js';
import { createMonitorSchema, updateMonitorSchema } from '../lib/monitor-schemas.js';

// ─── Monitor Routes ───────────────────────────────────────────────────────────

export const monitorRoutes: FastifyPluginAsync = async (app) => {
  // All routes require a valid JWT
  const jwtPreHandler = async (request: any) => {
    await request.jwtVerify();
  };

  /**
   * GET /:wid/monitors
   * List all active monitors in the workspace.
   */
  app.get(
    '/:wid/monitors',
    { preHandler: jwtPreHandler },
    async (request, reply) => {
      const { wid } = request.params as { wid: string };
      await request.requireRole(wid, 'owner', 'admin', 'member', 'viewer');

      const result = await monitorService.findAll(wid);
      return reply.send(result);
    },
  );

  /**
   * POST /:wid/monitors
   * Create a new monitor.
   */
  app.post(
    '/:wid/monitors',
    { preHandler: jwtPreHandler },
    async (request, reply) => {
      const { wid } = request.params as { wid: string };
      await request.requireRole(wid, 'owner', 'admin', 'member');

      const parsed = createMonitorSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(422).send({ error: 'Validation failed', issues: parsed.error.issues });
      }

      const monitor = await monitorService.create(wid, parsed.data);
      const userId = (request.user as { userId: string }).userId;

      await auditService.write({
        workspaceId: wid,
        actorUserId: userId,
        actorIp: request.ip,
        action: 'monitor.created',
        resourceType: 'monitor',
        resourceId: monitor.id,
        after: monitor as unknown as Record<string, unknown>,
      });

      return reply.status(201).send(monitor);
    },
  );

  /**
   * GET /:wid/monitors/:mid
   * Get a single monitor.
   */
  app.get(
    '/:wid/monitors/:mid',
    { preHandler: jwtPreHandler },
    async (request, reply) => {
      const { wid, mid } = request.params as { wid: string; mid: string };
      await request.requireRole(wid, 'owner', 'admin', 'member', 'viewer');

      const monitor = await monitorService.findById(mid, wid);
      return reply.send(monitor);
    },
  );

  /**
   * PUT /:wid/monitors/:mid
   * Update a monitor — Owner or Admin only.
   */
  app.put(
    '/:wid/monitors/:mid',
    { preHandler: jwtPreHandler },
    async (request, reply) => {
      const { wid, mid } = request.params as { wid: string; mid: string };
      await request.requireRole(wid, 'owner', 'admin');

      const parsed = updateMonitorSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(422).send({ error: 'Validation failed', issues: parsed.error.issues });
      }

      const before = await monitorService.findById(mid, wid);
      const updated = await monitorService.update(mid, wid, parsed.data);
      const userId = (request.user as { userId: string }).userId;

      await auditService.write({
        workspaceId: wid,
        actorUserId: userId,
        actorIp: request.ip,
        action: 'monitor.updated',
        resourceType: 'monitor',
        resourceId: mid,
        before: before as unknown as Record<string, unknown>,
        after: updated as unknown as Record<string, unknown>,
      });

      return reply.send(updated);
    },
  );

  /**
   * DELETE /:wid/monitors/:mid
   * Soft-delete a monitor — Owner or Admin only.
   */
  app.delete(
    '/:wid/monitors/:mid',
    { preHandler: jwtPreHandler },
    async (request, reply) => {
      const { wid, mid } = request.params as { wid: string; mid: string };
      await request.requireRole(wid, 'owner', 'admin');

      const before = await monitorService.findById(mid, wid);
      await monitorService.softDelete(mid, wid);
      const userId = (request.user as { userId: string }).userId;

      await auditService.write({
        workspaceId: wid,
        actorUserId: userId,
        actorIp: request.ip,
        action: 'monitor.deleted',
        resourceType: 'monitor',
        resourceId: mid,
        before: before as unknown as Record<string, unknown>,
      });

      return reply.status(204).send();
    },
  );

  /**
   * POST /:wid/monitors/:mid/pause
   * Pause a monitor.
   */
  app.post(
    '/:wid/monitors/:mid/pause',
    { preHandler: jwtPreHandler },
    async (request, reply) => {
      const { wid, mid } = request.params as { wid: string; mid: string };
      await request.requireRole(wid, 'owner', 'admin', 'member');

      const updated = await monitorService.pause(mid, wid);
      const userId = (request.user as { userId: string }).userId;

      await auditService.write({
        workspaceId: wid,
        actorUserId: userId,
        actorIp: request.ip,
        action: 'monitor.paused',
        resourceType: 'monitor',
        resourceId: mid,
      });

      return reply.send(updated);
    },
  );

  /**
   * POST /:wid/monitors/:mid/resume
   * Resume a paused monitor.
   */
  app.post(
    '/:wid/monitors/:mid/resume',
    { preHandler: jwtPreHandler },
    async (request, reply) => {
      const { wid, mid } = request.params as { wid: string; mid: string };
      await request.requireRole(wid, 'owner', 'admin', 'member');

      const updated = await monitorService.resume(mid, wid);
      const userId = (request.user as { userId: string }).userId;

      await auditService.write({
        workspaceId: wid,
        actorUserId: userId,
        actorIp: request.ip,
        action: 'monitor.resumed',
        resourceType: 'monitor',
        resourceId: mid,
      });

      return reply.send(updated);
    },
  );

  // ─── Alert Channel Assignment ───────────────────────────────────────────────

  /**
   * GET /:wid/monitors/:mid/alert-channels
   * List all alert channels linked to a monitor.
   */
  app.get(
    '/:wid/monitors/:mid/alert-channels',
    { preHandler: jwtPreHandler },
    async (request, reply) => {
      const { wid, mid } = request.params as { wid: string; mid: string };
      await request.requireRole(wid, 'owner', 'admin', 'member', 'viewer');

      // Verify monitor belongs to workspace
      await monitorService.findById(mid, wid);

      const linked = await db
        .select({ channel: alertChannels })
        .from(monitorAlertChannels)
        .innerJoin(alertChannels, eq(monitorAlertChannels.alertChannelId, alertChannels.id))
        .where(eq(monitorAlertChannels.monitorId, mid));

      return reply.send(linked.map((r) => r.channel));
    },
  );

  /**
   * POST /:wid/monitors/:mid/alert-channels
   * Link an alert channel to a monitor.
   * Body: { alertChannelId: string }
   */
  app.post(
    '/:wid/monitors/:mid/alert-channels',
    { preHandler: jwtPreHandler },
    async (request, reply) => {
      const { wid, mid } = request.params as { wid: string; mid: string };
      await request.requireRole(wid, 'owner', 'admin', 'member');

      const { alertChannelId } = request.body as { alertChannelId: string };
      if (!alertChannelId) {
        return reply.status(422).send({ error: 'alertChannelId is required' });
      }

      // Verify monitor and channel both belong to this workspace
      await monitorService.findById(mid, wid);

      const [channel] = await db
        .select()
        .from(alertChannels)
        .where(and(eq(alertChannels.id, alertChannelId), eq(alertChannels.workspaceId, wid)))
        .limit(1);

      if (!channel) return reply.status(404).send({ error: 'Alert channel not found in this workspace' });

      // Insert (ignore conflict — already linked)
      await db
        .insert(monitorAlertChannels)
        .values({ monitorId: mid, alertChannelId })
        .onConflictDoNothing();

      return reply.status(201).send({ monitorId: mid, alertChannelId });
    },
  );

  /**
   * DELETE /:wid/monitors/:mid/alert-channels/:cid
   * Unlink an alert channel from a monitor.
   */
  app.delete(
    '/:wid/monitors/:mid/alert-channels/:cid',
    { preHandler: jwtPreHandler },
    async (request, reply) => {
      const { wid, mid, cid } = request.params as { wid: string; mid: string; cid: string };
      await request.requireRole(wid, 'owner', 'admin', 'member');

      await monitorService.findById(mid, wid);

      await db
        .delete(monitorAlertChannels)
        .where(and(eq(monitorAlertChannels.monitorId, mid), eq(monitorAlertChannels.alertChannelId, cid)));

      return reply.status(204).send();
    },
  );
};
