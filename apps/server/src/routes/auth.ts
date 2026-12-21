import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { users } from '@collab-docs/db';
import { loginSchema, refreshTokenSchema, registerSchema } from '@collab-docs/shared';
import { db } from '../db';
import { AppError } from '../errors';
import { asyncHandler } from '../lib/async-handler';
import { hashPassword, verifyPassword } from '../lib/password';
import { issueTokens, revokeRefreshToken, rotateRefreshToken } from '../lib/tokens';
import { requireAuth } from '../middleware/auth';

export const authRouter = Router();

authRouter.post(
  '/register',
  asyncHandler(async (req, res) => {
    const input = registerSchema.parse(req.body);

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, input.email))
      .limit(1);

    if (existing.length > 0) {
      throw new AppError(409, 'email_taken', 'An account with this email already exists');
    }

    const passwordHash = await hashPassword(input.password);
    const [user] = await db
      .insert(users)
      .values({ email: input.email, name: input.name, passwordHash })
      .returning({ id: users.id, email: users.email, name: users.name, createdAt: users.createdAt });

    const tokens = await issueTokens(db, user.id);
    res.status(201).json({ user, tokens });
  }),
);

authRouter.post(
  '/login',
  asyncHandler(async (req, res) => {
    const input = loginSchema.parse(req.body);

    const [user] = await db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        passwordHash: users.passwordHash,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(eq(users.email, input.email))
      .limit(1);

    if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
      // Same message for unknown email and wrong password to avoid account enumeration.
      throw new AppError(401, 'invalid_credentials', 'Invalid email or password');
    }

    const tokens = await issueTokens(db, user.id);
    res.json({
      user: { id: user.id, email: user.email, name: user.name, createdAt: user.createdAt },
      tokens,
    });
  }),
);

authRouter.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const { refreshToken } = refreshTokenSchema.parse(req.body);
    const rotated = await rotateRefreshToken(db, refreshToken);

    if (!rotated) {
      throw new AppError(401, 'invalid_refresh_token', 'Refresh token is invalid or expired');
    }

    const [user] = await db
      .select({ id: users.id, email: users.email, name: users.name, createdAt: users.createdAt })
      .from(users)
      .where(eq(users.id, rotated.userId))
      .limit(1);

    if (!user) {
      throw new AppError(401, 'invalid_refresh_token', 'Refresh token is invalid or expired');
    }

    res.json({
      user,
      tokens: {
        accessToken: rotated.accessToken,
        refreshToken: rotated.refreshToken,
        expiresIn: rotated.expiresIn,
      },
    });
  }),
);

authRouter.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const { refreshToken } = refreshTokenSchema.parse(req.body);
    await revokeRefreshToken(db, refreshToken);
    res.status(204).send();
  }),
);

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});
