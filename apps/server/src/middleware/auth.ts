import type { RequestHandler } from 'express';
import { eq } from 'drizzle-orm';
import { users } from '@collab-docs/db';
import { db } from '../db';
import { AppError } from '../errors';
import { verifyAccessToken } from '../lib/tokens';

export const requireAuth: RequestHandler = async (req, _res, next) => {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      throw new AppError(401, 'unauthorized', 'Missing bearer token');
    }

    const token = header.slice('Bearer '.length).trim();
    let userId: string;
    try {
      userId = verifyAccessToken(token);
    } catch {
      throw new AppError(401, 'unauthorized', 'Invalid or expired access token');
    }

    const [user] = await db
      .select({ id: users.id, email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user) {
      throw new AppError(401, 'unauthorized', 'User no longer exists');
    }

    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
};
