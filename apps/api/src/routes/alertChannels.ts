import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { eq, and } from 'drizzle-orm';
import { db } from '../lib/db.js';
import { alertChannels } from '@hornet/db';
import { alertManagerService } from '../services/alert-manager.service.js';
import { auditService } from '../services/audit.service.js';

// ─── Zod Schemas ──────────────────────────────────────────────────────────────

const emailConfigSchema = z.object({
  to: z.string().email({ message: 'to must be a valid email address' }),
});

const webhookConfigSchema = z.object({
  url: z.string().url({ message: 'url must be a valid URL' }),
  secret: z.string().optional(),
});

const createChannelSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('email'), name: z.string().min(1).max(255), config: emailConfigSchema }),
  z.object({ type: z.literal('webhook'), name: z.string().min(1).max(255), config: webhookConfigSchema }),
]);

// ─── Routes ───────────────────────────────────────────────────────────────────

export const alertChannelRoutes: FastifyPluginAsync = async (app) => {
  const jwtPreHandler = async (request: any) => {
    await request.jwtVerify();
  };

  /**
   * GET /:wid/alert-channels
   * List all alert channels in the workspace.
   */
  app.get('/:wid/alert-channels', { preHandler: jwtPreHandler }, async (request, reply) => {
    const { wid } = request.params as { wid: string };
    await request.requireRole(wid, 'owner', 'admin', 'member', 'viewer');

    const channels = await db
      .select()
      .from(alertChannels)
      .where(eq(alertChannels.workspaceId, wid))
      .orderBy(alertChannels.createdAt);

    return reply.send(channels);
  });

  /**
   * POST /:wid/alert-channels
   * Create a new alert channel.
   */
  app.post('/:wid/alert-channels', { preHandler: jwtPreHandler }, async (request, reply) => {
    const { wid } = request.params as { wid: string };
    await request.requireRole(wid, 'owner', 'admin');

    const parsed = createChannelSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(422).send({ error: 'Validation failed', issues: parsed.error.issues });
    }

    const { name, type, config } = parsed.data;

    const [channel] = await db
      .insert(alertChannels)
      .values({ workspaceId: wid, name, type, config })
      .returning();

    const userId = (request.user as { userId: string }).userId;
    await auditService.write({
      workspaceId: wid,
      actorUserId: userId,
      actorIp: request.ip,
      action: 'alert_channel.created',
      resourceType: 'alert_channel',
      resourceId: channel!.id,
      after: channel as unknown as Record<string, unknown>,
    });

    return reply.status(201).send(channel);
  });

  /**
   * GET /:wid/alert-channels/:cid
   * Get a single alert channel.
   */
  app.get('/:wid/alert-channels/:cid', { preHandler: jwtPreHandler }, async (request, reply) => {
    const { wid, cid } = request.params as { wid: string; cid: string };
    await request.requireRole(wid, 'owner', 'admin', 'member', 'viewer');

    const [channel] = await db
      .select()
      .from(alertChannels)
      .where(and(eq(alertChannels.id, cid), eq(alertChannels.workspaceId, wid)))
      .limit(1);

    if (!channel) return reply.status(404).send({ error: 'Alert channel not found' });
    return reply.send(channel);
  });

  /**
   * PUT /:wid/alert-channels/:cid
   * Update an alert channel.
   */
  app.put('/:wid/alert-channels/:cid', { preHandler: jwtPreHandler }, async (request, reply) => {
    const { wid, cid } = request.params as { wid: string; cid: string };
    await request.requireRole(wid, 'owner', 'admin');

    const [existing] = await db
      .select()
      .from(alertChannels)
      .where(and(eq(alertChannels.id, cid), eq(alertChannels.workspaceId, wid)))
      .limit(1);

    if (!existing) return reply.status(404).send({ error: 'Alert channel not found' });

    const parsed = createChannelSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(422).send({ error: 'Validation failed', issues: parsed.error.issues });
    }

    const { name, type, config } = parsed.data;

    const [updated] = await db
      .update(alertChannels)
      .set({ name, type, config, updatedAt: new Date() })
      .where(eq(alertChannels.id, cid))
      .returning();

    const userId = (request.user as { userId: string }).userId;
    await auditService.write({
      workspaceId: wid,
      actorUserId: userId,
      actorIp: request.ip,
      action: 'alert_channel.updated',
      resourceType: 'alert_channel',
      resourceId: cid,
      before: existing as unknown as Record<string, unknown>,
      after: updated as unknown as Record<string, unknown>,
    });

    return reply.send(updated);
  });

  /**
   * DELETE /:wid/alert-channels/:cid
   * Delete an alert channel.
   */
  app.delete('/:wid/alert-channels/:cid', { preHandler: jwtPreHandler }, async (request, reply) => {
    const { wid, cid } = request.params as { wid: string; cid: string };
    await request.requireRole(wid, 'owner', 'admin');

    const [existing] = await db
      .select()
      .from(alertChannels)
      .where(and(eq(alertChannels.id, cid), eq(alertChannels.workspaceId, wid)))
      .limit(1);

    if (!existing) return reply.status(404).send({ error: 'Alert channel not found' });

    await db.delete(alertChannels).where(eq(alertChannels.id, cid));

    const userId = (request.user as { userId: string }).userId;
    await auditService.write({
      workspaceId: wid,
      actorUserId: userId,
      actorIp: request.ip,
      action: 'alert_channel.deleted',
      resourceType: 'alert_channel',
      resourceId: cid,
      before: existing as unknown as Record<string, unknown>,
    });

    return reply.status(204).send();
  });

  /**
   * POST /:wid/alert-channels/:cid/test
   * Send a test notification through the channel.
   */
  app.post('/:wid/alert-channels/:cid/test', { preHandler: jwtPreHandler }, async (request, reply) => {
    const { wid, cid } = request.params as { wid: string; cid: string };
    await request.requireRole(wid, 'owner', 'admin');

    // Verify channel belongs to this workspace
    const [channel] = await db
      .select()
      .from(alertChannels)
      .where(and(eq(alertChannels.id, cid), eq(alertChannels.workspaceId, wid)))
      .limit(1);

    if (!channel) return reply.status(404).send({ error: 'Alert channel not found' });

    try {
      await alertManagerService.test(cid);
      return reply.send({ success: true, message: 'Test notification sent successfully' });
    } catch (err) {
      return reply.status(502).send({
        success: false,
        error: (err as Error).message,
      });
    }
  });
};
