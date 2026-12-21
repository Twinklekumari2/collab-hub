import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { and, eq, isNull } from 'drizzle-orm';
import { refreshTokens, type Database } from '@collab-docs/db';
import { config } from '../config';

interface AccessTokenPayload extends jwt.JwtPayload {
  sub: string;
  type: 'access';
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export function signAccessToken(userId: string): { token: string; expiresIn: number } {
  const expiresIn = config.ACCESS_TOKEN_TTL_SECONDS;
  const token = jwt.sign({ sub: userId, type: 'access' }, config.JWT_ACCESS_SECRET, {
    expiresIn,
    issuer: 'collab-docs',
    algorithm: 'HS256',
  });
  return { token, expiresIn };
}

export function verifyAccessToken(token: string): string {
  const payload = jwt.verify(token, config.JWT_ACCESS_SECRET, {
    issuer: 'collab-docs',
    algorithms: ['HS256'],
  }) as AccessTokenPayload;

  if (payload.type !== 'access' || typeof payload.sub !== 'string') {
    throw new Error('Invalid access token payload');
  }
  return payload.sub;
}

function generateRefreshToken(): string {
  return crypto.randomBytes(48).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function refreshExpiryDate(): Date {
  return new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
}

export async function issueTokens(db: Database, userId: string): Promise<AuthTokens> {
  const refreshToken = generateRefreshToken();
  await db.insert(refreshTokens).values({
    userId,
    tokenHash: hashToken(refreshToken),
    expiresAt: refreshExpiryDate(),
  });

  const access = signAccessToken(userId);
  return {
    accessToken: access.token,
    refreshToken,
    expiresIn: access.expiresIn,
  };
}

export interface RotatedTokens extends AuthTokens {
  userId: string;
}

/**
 * Rotates a refresh token: the presented token is revoked and a fresh pair is issued.
 * Returns null when the token is unknown, expired, revoked, or already rotated.
 */
export async function rotateRefreshToken(
  db: Database,
  presentedToken: string,
): Promise<RotatedTokens | null> {
  const tokenHash = hashToken(presentedToken);

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, tokenHash))
      .limit(1);

    if (!existing || existing.revokedAt || existing.expiresAt <= new Date()) {
      return null;
    }

    // Conditional update prevents a concurrent rotation from succeeding twice.
    const revoked = await tx
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.id, existing.id), isNull(refreshTokens.revokedAt)))
      .returning({ id: refreshTokens.id });

    if (revoked.length === 0) {
      return null;
    }

    const refreshToken = generateRefreshToken();
    await tx.insert(refreshTokens).values({
      userId: existing.userId,
      tokenHash: hashToken(refreshToken),
      expiresAt: refreshExpiryDate(),
    });

    const access = signAccessToken(existing.userId);
    return {
      userId: existing.userId,
      accessToken: access.token,
      refreshToken,
      expiresIn: access.expiresIn,
    };
  });
}

export async function revokeRefreshToken(db: Database, presentedToken: string): Promise<void> {
  await db
    .update(refreshTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(refreshTokens.tokenHash, hashToken(presentedToken)),
        isNull(refreshTokens.revokedAt),
      ),
    );
}
