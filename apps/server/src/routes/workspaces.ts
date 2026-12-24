import crypto from 'node:crypto';
import { Router } from 'express';
import { and, asc, count, eq } from 'drizzle-orm';
import {
  addMemberSchema,
  createWorkspaceSchema,
  updateMemberSchema,
  updateWorkspaceSchema,
} from '@collab-docs/shared';
import { users, workspaceInvitations, workspaceMembers, workspaces } from '@collab-docs/db';
import { config } from '../config';
import { db } from '../db';
import { AppError } from '../errors';
import { asyncHandler } from '../lib/async-handler';
import { hashToken } from '../lib/tokens';
import { isUuid } from '../lib/uuid';
import { requireAuth } from '../middleware/auth';
import { requireWorkspaceRole } from '../middleware/workspace';
import { type WorkspaceRole } from '@collab-docs/shared';

export type WorkspaceLifecycleListener = {
  onMemberRoleChanged?: (workspaceId: string, userId: string, role: WorkspaceRole) => void;
  onMemberRemoved?: (workspaceId: string, userId: string) => void;
};

type Executor = Parameters<Parameters<typeof db.transaction>[0]>[0] | typeof db;

async function countOwners(executor: Executor, workspaceId: string): Promise<number> {
  const [row] = await executor
    .select({ value: count() })
    .from(workspaceMembers)
    .where(
      and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.role, 'OWNER')),
    );
  return Number(row?.value ?? 0);
}

function createInviteToken(): { token: string; tokenHash: string } {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}

export function createWorkspacesRouter(listener: WorkspaceLifecycleListener = {}) {
  const workspacesRouter = Router();

  workspacesRouter.use(requireAuth);

workspacesRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const input = createWorkspaceSchema.parse(req.body);

    const workspace = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(workspaces)
        .values({ name: input.name, ownerId: req.user!.id })
        .returning({
          id: workspaces.id,
          name: workspaces.name,
          ownerId: workspaces.ownerId,
          createdAt: workspaces.createdAt,
        });

      await tx.insert(workspaceMembers).values({
        workspaceId: created.id,
        userId: req.user!.id,
        role: 'OWNER',
      });

      return created;
    });

    res.status(201).json({ workspace: { ...workspace, role: 'OWNER' } });
  }),
);

workspacesRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const rows = await db
      .select({
        id: workspaces.id,
        name: workspaces.name,
        ownerId: workspaces.ownerId,
        createdAt: workspaces.createdAt,
        role: workspaceMembers.role,
      })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(eq(workspaceMembers.userId, req.user!.id))
      .orderBy(asc(workspaces.createdAt));

    res.json({ workspaces: rows });
  }),
);

workspacesRouter.get(
  '/:workspaceId',
  requireWorkspaceRole('OWNER', 'EDITOR', 'VIEWER'),
  (req, res) => {
    res.json({ workspace: req.workspace });
  },
);

workspacesRouter.patch(
  '/:workspaceId',
  requireWorkspaceRole('OWNER'),
  asyncHandler(async (req, res) => {
    const input = updateWorkspaceSchema.parse(req.body);

    const [updated] = await db
      .update(workspaces)
      .set({ name: input.name })
      .where(eq(workspaces.id, req.workspace!.id))
      .returning({
        id: workspaces.id,
        name: workspaces.name,
        ownerId: workspaces.ownerId,
        createdAt: workspaces.createdAt,
      });

    res.json({ workspace: { ...updated, role: req.workspace!.role } });
  }),
);

workspacesRouter.delete(
  '/:workspaceId',
  requireWorkspaceRole('OWNER'),
  asyncHandler(async (req, res) => {
    await db.delete(workspaces).where(eq(workspaces.id, req.workspace!.id));
    res.status(204).send();
  }),
);

workspacesRouter.get(
  '/:workspaceId/members',
  requireWorkspaceRole('OWNER', 'EDITOR', 'VIEWER'),
  asyncHandler(async (req, res) => {
    const members = await db
      .select({
        userId: workspaceMembers.userId,
        email: users.email,
        name: users.name,
        role: workspaceMembers.role,
        joinedAt: workspaceMembers.createdAt,
      })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(eq(workspaceMembers.workspaceId, req.workspace!.id))
      .orderBy(asc(workspaceMembers.createdAt));

    res.json({ members });
  }),
);

workspacesRouter.post(
  '/:workspaceId/members',
  requireWorkspaceRole('OWNER'),
  asyncHandler(async (req, res) => {
    const input = addMemberSchema.parse(req.body);
    const workspaceId = req.workspace!.id;

    const [target] = await db
      .select({ id: users.id, email: users.email, name: users.name })
      .from(users)
      .where(eq(users.email, input.email))
      .limit(1);

    if (target) {
      const result = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(workspaceMembers)
          .where(
            and(
              eq(workspaceMembers.workspaceId, workspaceId),
              eq(workspaceMembers.userId, target.id),
            ),
          )
          .limit(1);

        if (existing) {
          if (existing.role === input.role) {
            return { status: 200 as const, role: existing.role };
          }

          if (
            existing.role === 'OWNER' &&
            input.role !== 'OWNER' &&
            (await countOwners(tx, workspaceId)) <= 1
          ) {
            throw new AppError(
              409,
              'last_owner',
              'A workspace must have at least one owner',
            );
          }

          await tx
            .update(workspaceMembers)
            .set({ role: input.role })
            .where(
              and(
                eq(workspaceMembers.workspaceId, workspaceId),
                eq(workspaceMembers.userId, target.id),
              ),
            );

          return { status: 200 as const, role: input.role };
        }

        await tx.insert(workspaceMembers).values({
          workspaceId,
          userId: target.id,
          role: input.role,
        });

        return { status: 201 as const, role: input.role };
      });

      if (result.status === 200) {
        listener.onMemberRoleChanged?.(workspaceId, target.id, result.role);
      }

      res.status(result.status).json({
        type: 'member',
        member: { userId: target.id, email: target.email, name: target.name, role: result.role },
      });
      return;
    }

    const { token, tokenHash } = createInviteToken();
    const expiresAt = new Date(
      Date.now() + config.INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000,
    );

    const [invitation] = await db
      .insert(workspaceInvitations)
      .values({
        workspaceId,
        email: input.email,
        role: input.role,
        tokenHash,
        invitedBy: req.user!.id,
        expiresAt,
      })
      .returning({
        id: workspaceInvitations.id,
        email: workspaceInvitations.email,
        role: workspaceInvitations.role,
        expiresAt: workspaceInvitations.expiresAt,
        createdAt: workspaceInvitations.createdAt,
      });

    res.status(202).json({
      type: 'invitation',
      invitation: { ...invitation, token },
    });
  }),
);

workspacesRouter.patch(
  '/:workspaceId/members/:userId',
  requireWorkspaceRole('OWNER'),
  asyncHandler(async (req, res) => {
    const userId = req.params.userId;
    if (!isUuid(userId)) {
      throw new AppError(404, 'member_not_found', 'Member not found');
    }

    const input = updateMemberSchema.parse(req.body);
    const workspaceId = req.workspace!.id;

    const member = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(workspaceMembers)
        .where(
          and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)),
        )
        .limit(1);

      if (!existing) {
        throw new AppError(404, 'member_not_found', 'Member not found');
      }

      if (
        existing.role === 'OWNER' &&
        input.role !== 'OWNER' &&
        (await countOwners(tx, workspaceId)) <= 1
      ) {
        throw new AppError(409, 'last_owner', 'A workspace must have at least one owner');
      }

      if (existing.role !== input.role) {
        await tx
          .update(workspaceMembers)
          .set({ role: input.role })
          .where(
            and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)),
          );
      }

      const [user] = await tx
        .select({ email: users.email, name: users.name })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      return {
        userId,
        email: user?.email ?? null,
        name: user?.name ?? null,
        role: input.role,
      };
    });

    listener.onMemberRoleChanged?.(workspaceId, userId, member.role);
    res.json({ member });
  }),
);

workspacesRouter.delete(
  '/:workspaceId/members/:userId',
  requireWorkspaceRole('OWNER'),
  asyncHandler(async (req, res) => {
    const userId = req.params.userId;
    if (!isUuid(userId)) {
      throw new AppError(404, 'member_not_found', 'Member not found');
    }

    const workspaceId = req.workspace!.id;

    await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(workspaceMembers)
        .where(
          and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)),
        )
        .limit(1);

      if (!existing) {
        throw new AppError(404, 'member_not_found', 'Member not found');
      }

      if (existing.role === 'OWNER' && (await countOwners(tx, workspaceId)) <= 1) {
        throw new AppError(409, 'last_owner', 'A workspace must have at least one owner');
      }

      await tx
        .delete(workspaceMembers)
        .where(
          and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)),
        );
    });

    listener.onMemberRemoved?.(workspaceId, userId);
    res.status(204).send();
  }),
);

  return workspacesRouter;
}

export const workspacesRouter = createWorkspacesRouter();
