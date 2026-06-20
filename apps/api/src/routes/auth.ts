import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { authService } from '../services/auth.service.js';
import { db } from '../lib/db.js';
import { users } from '@hornet/db';

// ─── Zod Schemas ──────────────────────────────────────────────────────────────

const registerBody = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().min(1).max(255),
});

const loginBody = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

// ─── Cookie Helpers ───────────────────────────────────────────────────────────

const REFRESH_COOKIE = 'refresh_token';

const COOKIE_OPTS = {
  httpOnly: true,
  secure: process.env['NODE_ENV'] === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: 7 * 24 * 60 * 60, // 7 days in seconds
};

// ─── Plugin ───────────────────────────────────────────────────────────────────

export const authRoutes: FastifyPluginAsync = async (app) => {
  /**
   * POST /register
   * Creates a new user account and workspace.
   */
  app.post('/register', async (request, reply) => {
    const parsed = registerBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(422).send({ error: 'Validation failed', issues: parsed.error.issues });
    }

    const { email, password, name } = parsed.data;

    const { user, workspace } = await authService.register(email, password, name);

    const { accessToken, refreshToken } = await authService.issueTokens(
      user.id,
      user.email,
      (payload, options) => app.jwt.sign(payload, options),
    );

    reply.setCookie(REFRESH_COOKIE, refreshToken, COOKIE_OPTS);

    return reply.status(201).send({
      user: { id: user.id, email: user.email, name: user.name },
      accessToken,
      workspace: { id: workspace.id, name: workspace.name, slug: workspace.slug },
    });
  });

  /**
   * POST /login
   * Authenticates a user and issues token pair.
   */
  app.post('/login', async (request, reply) => {
    const parsed = loginBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(422).send({ error: 'Validation failed', issues: parsed.error.issues });
    }

    const { email, password } = parsed.data;

    const { user, accessToken, refreshToken } = await authService.login(
      email,
      password,
      (payload, options) => app.jwt.sign(payload, options),
    );

    // Fetch user's first workspace membership
    const { workspaceMembers, workspaces } = await import('@hornet/db');
    const { and } = await import('drizzle-orm');

    const [membership] = await db
      .select({ workspaceId: workspaceMembers.workspaceId })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.userId, user.id))
      .limit(1);

    let workspace: { id: string; name: string; slug: string } | null = null;
    if (membership) {
      const [ws] = await db
        .select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug })
        .from(workspaces)
        .where(eq(workspaces.id, membership.workspaceId))
        .limit(1);
      workspace = ws ?? null;
    }

    reply.setCookie(REFRESH_COOKIE, refreshToken, COOKIE_OPTS);

    return reply.send({
      user: { id: user.id, email: user.email, name: user.name },
      accessToken,
      workspace,
    });
  });

  /**
   * POST /refresh
   * Rotates the refresh token and returns a new access token.
   */
  app.post('/refresh', async (request, reply) => {
    const raw = (request.cookies as Record<string, string | undefined>)[REFRESH_COOKIE];
    if (!raw) {
      return reply.status(401).send({ error: 'Missing refresh token' });
    }

    const { accessToken, refreshToken } = await authService.refreshTokens(
      raw,
      (payload, options) => app.jwt.sign(payload, options),
    );

    reply.setCookie(REFRESH_COOKIE, refreshToken, COOKIE_OPTS);

    return reply.send({ accessToken });
  });

  /**
   * POST /logout
   * Revokes the refresh token and clears the cookie.
   */
  app.post('/logout', async (request, reply) => {
    const raw = (request.cookies as Record<string, string | undefined>)[REFRESH_COOKIE];
    if (raw) {
      await authService.revokeRefreshToken(raw);
    }

    reply.clearCookie(REFRESH_COOKIE, { path: '/' });

    return reply.send({ success: true });
  });

  /**
   * GET /me
   * Returns the authenticated user's profile.
   * Requires a valid JWT in the Authorization header.
   */
  app.get(
    '/me',
    {
      preHandler: async (request, reply) => {
        await request.jwtVerify();
      },
    },
    async (request, reply) => {
      const { userId } = request.user as { userId: string; email: string };

      const [user] = await db
        .select({ id: users.id, email: users.email, name: users.name })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      if (!user) {
        return reply.status(404).send({ error: 'User not found' });
      }

      return reply.send({ id: user.id, email: user.email, name: user.name });
    },
  );
};
