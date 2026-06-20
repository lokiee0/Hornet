import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { eq, and, gt, isNull } from 'drizzle-orm';
import { db } from '../lib/db.js';
import { users, workspaces, workspaceMembers, refreshTokens } from '@hornet/db';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

// ─── Types ────────────────────────────────────────────────────────────────────

export interface TokenPayload {
  userId: string;
  email: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

// ─── AuthService ──────────────────────────────────────────────────────────────

export class AuthService {
  /**
   * Registers a new user and creates their initial workspace.
   * Returns the created user and workspace.
   */
  async register(
    email: string,
    password: string,
    name: string,
  ): Promise<{
    user: typeof users.$inferSelect;
    workspace: typeof workspaces.$inferSelect;
  }> {
    // Check email uniqueness
    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existing) {
      throw Object.assign(new Error('Email already in use'), { statusCode: 409 });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    // Create user
    const [user] = await db
      .insert(users)
      .values({ email, passwordHash, name })
      .returning();

    if (!user) {
      throw new Error('Failed to create user');
    }

    // Create workspace
    const workspaceName = `${name}'s Workspace`;
    const slug = slugify(workspaceName);

    const [workspace] = await db
      .insert(workspaces)
      .values({ name: workspaceName, slug })
      .returning();

    if (!workspace) {
      throw new Error('Failed to create workspace');
    }

    // Add user as owner
    await db.insert(workspaceMembers).values({
      workspaceId: workspace.id,
      userId: user.id,
      role: 'owner',
    });

    return { user, workspace };
  }

  /**
   * Authenticates a user and issues token pair.
   */
  async login(
    email: string,
    password: string,
    jwtSign: (payload: TokenPayload, options: { expiresIn: string }) => Promise<string>,
  ): Promise<{
    user: typeof users.$inferSelect;
    accessToken: string;
    refreshToken: string;
  }> {
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!user) {
      throw Object.assign(new Error('Invalid credentials'), { statusCode: 401 });
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      throw Object.assign(new Error('Invalid credentials'), { statusCode: 401 });
    }

    const { accessToken, refreshToken } = await this.issueTokens(user.id, user.email, jwtSign);

    return { user, accessToken, refreshToken };
  }

  /**
   * Issues a JWT access token (15 min) and an opaque refresh token (7 days).
   * Stores a SHA-256 hash of the refresh token in the database.
   */
  async issueTokens(
    userId: string,
    email: string,
    jwtSign: (payload: TokenPayload, options: { expiresIn: string }) => Promise<string>,
  ): Promise<TokenPair> {
    // Access token — signed JWT
    const accessToken = await jwtSign({ userId, email }, { expiresIn: '15m' });

    // Refresh token — 32 random bytes as hex
    const rawRefreshToken = randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawRefreshToken);

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await db.insert(refreshTokens).values({
      userId,
      tokenHash,
      expiresAt,
    });

    return { accessToken, refreshToken: rawRefreshToken };
  }

  /**
   * Rotates a refresh token: revokes the old one and issues a new pair.
   */
  async refreshTokens(
    rawRefreshToken: string,
    jwtSign: (payload: TokenPayload, options: { expiresIn: string }) => Promise<string>,
  ): Promise<TokenPair> {
    const tokenHash = hashToken(rawRefreshToken);
    const now = new Date();

    const [record] = await db
      .select()
      .from(refreshTokens)
      .where(
        and(
          eq(refreshTokens.tokenHash, tokenHash),
          isNull(refreshTokens.revokedAt),
          gt(refreshTokens.expiresAt, now),
        ),
      )
      .limit(1);

    if (!record) {
      throw Object.assign(new Error('Invalid or expired refresh token'), { statusCode: 401 });
    }

    // Revoke old token
    await db
      .update(refreshTokens)
      .set({ revokedAt: now })
      .where(eq(refreshTokens.id, record.id));

    // Look up user email for new token payload
    const [user] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, record.userId))
      .limit(1);

    if (!user) {
      throw Object.assign(new Error('User not found'), { statusCode: 401 });
    }

    return this.issueTokens(record.userId, user.email, jwtSign);
  }

  /**
   * Revokes a refresh token by setting its revokedAt timestamp.
   */
  async revokeRefreshToken(rawRefreshToken: string): Promise<void> {
    const tokenHash = hashToken(rawRefreshToken);
    const now = new Date();

    const [record] = await db
      .select({ id: refreshTokens.id })
      .from(refreshTokens)
      .where(
        and(
          eq(refreshTokens.tokenHash, tokenHash),
          isNull(refreshTokens.revokedAt),
        ),
      )
      .limit(1);

    if (!record) return; // already revoked or doesn't exist — no-op

    await db
      .update(refreshTokens)
      .set({ revokedAt: now })
      .where(eq(refreshTokens.id, record.id));
  }
}

export const authService = new AuthService();
