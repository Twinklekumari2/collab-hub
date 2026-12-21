import { Router } from 'express';
import { and, eq, isNull } from 'drizzle-orm';
import { workspaceInvitations, workspaceMembers, workspaces } from '@collab-docs/db';
import { db } from '../db';
import { AppError } from '../errors';
import { asyncHandler } from '../lib/async-handler';
import { hashToken } from '../lib/tokens';
import { requireAuth } from '../middleware/auth';

export const invitationsRouter = Router();

invitationsRouter.post(
  '/:token/accept',
  requireAuth,
  asyncHandler(async (req, res) => {
    const token = req.params.token;
    if (typeof token !== 'string' || token.length < 20) {
      throw new AppError(410, 'invitation_invalid', 'Invitation is invalid or expired');
    }

    const tokenHash = hashToken(token);

    const accepted = await db.transaction(async (tx) => {
      const [invitation] = await tx
        .select()
        .from(workspaceInvitations)
        .where(eq(workspaceInvitations.tokenHash, tokenHash))
        .limit(1);

      if (!invitation || invitation.acceptedAt || invitation.expiresAt <= new Date()) {
        throw new AppError(410, 'invitation_invalid', 'Invitation is invalid or expired');
      }

      const [workspace] = await tx
        .select({ id: workspaces.id, name: workspaces.name })
        .from(workspaces)
        .where(eq(workspaces.id, invitation.workspaceId))
        .limit(1);

      if (!workspace) {
        throw new AppError(410, 'invitation_invalid', 'Invitation is invalid or expired');
      }

      // Claim the invitation atomically so a link can only be consumed once.
      const claimed = await tx
        .update(workspaceInvitations)
        .set({ acceptedAt: new Date() })
        .where(
          and(
            eq(workspaceInvitations.id, invitation.id),
            isNull(workspaceInvitations.acceptedAt),
          ),
        )
        .returning({ id: workspaceInvitations.id });

      if (claimed.length === 0) {
        throw new AppError(410, 'invitation_invalid', 'Invitation is invalid or expired');
      }

      const [existing] = await tx
        .select()
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, workspace.id),
            eq(workspaceMembers.userId, req.user!.id),
          ),
        )
        .limit(1);

      if (existing) {
        return { workspaceId: workspace.id, name: workspace.name, role: existing.role };
      }

      await tx.insert(workspaceMembers).values({
        workspaceId: workspace.id,
        userId: req.user!.id,
        role: invitation.role,
      });

      return { workspaceId: workspace.id, name: workspace.name, role: invitation.role };
    });

    res.json({
      workspace: { id: accepted.workspaceId, name: accepted.name, role: accepted.role },
    });
  }),
);
