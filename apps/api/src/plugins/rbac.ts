import type { FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import { eq, and } from 'drizzle-orm';
import { db } from '../lib/db.js';
import { workspaceMembers } from '@hornet/db';

// ─── Type Augmentation ────────────────────────────────────────────────────────

declare module 'fastify' {
  interface FastifyRequest {
    requireRole(
      workspaceId: string,
      ...roles: Array<'owner' | 'admin' | 'member' | 'viewer'>
    ): Promise<void>;
    getUserRole(
      workspaceId: string,
    ): Promise<'owner' | 'admin' | 'member' | 'viewer' | null>;
  }
}

// ─── Plugin ───────────────────────────────────────────────────────────────────

export const rbacPlugin: FastifyPluginAsync = fp(async (fastify) => {
  /**
   * Verifies that the authenticated user holds one of the allowed roles in the
   * given workspace. Throws HTTP 403 if the check fails.
   *
   * Usage in a route handler:
   *   await request.requireRole(request.params.wid, 'owner', 'admin');
   */
  fastify.decorateRequest(
    'requireRole',
    async function (
      this: Parameters<typeof fastify.decorateRequest>[1] extends infer T ? T : never,
      workspaceId: string,
      ...roles: Array<'owner' | 'admin' | 'member' | 'viewer'>
    ) {
      // Verify JWT and attach user to request
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (this as any).jwtVerify();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const userId = ((this as any).user as { userId: string }).userId;

      const [member] = await db
        .select({ role: workspaceMembers.role })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, workspaceId),
            eq(workspaceMembers.userId, userId),
          ),
        )
        .limit(1);

      if (!member || !roles.includes(member.role)) {
        throw fastify.httpErrors.forbidden('Insufficient permissions');
      }
    },
  );

  /**
   * Returns the authenticated user's role in the given workspace, or null if
   * the user is not a member or not authenticated.
   *
   * Never throws — safe to use when role information is optional.
   */
  fastify.decorateRequest(
    'getUserRole',
    async function (workspaceId: string): Promise<'owner' | 'admin' | 'member' | 'viewer' | null> {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (this as any).jwtVerify();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const userId = ((this as any).user as { userId: string }).userId;

        const [member] = await db
          .select({ role: workspaceMembers.role })
          .from(workspaceMembers)
          .where(
            and(
              eq(workspaceMembers.workspaceId, workspaceId),
              eq(workspaceMembers.userId, userId),
            ),
          )
          .limit(1);

        return member?.role ?? null;
      } catch {
        return null;
      }
    },
  );
});
