import type { RequestHandler } from 'express';
import { and, eq } from 'drizzle-orm';
import { workspaceMembers, workspaces } from '@collab-docs/db';
import type { WorkspaceRole } from '@collab-docs/shared';
import { db } from '../db';
import { AppError } from '../errors';
import { isUuid } from '../lib/uuid';

/**
 * Verifies that the authenticated user is a member of the workspace in
 * `req.params.workspaceId` with one of the allowed roles.
 *
 * Non-members and nonexistent workspaces both get 404 to avoid leaking
 * whether a workspace id exists.
 */
export function requireWorkspaceRole(...allowedRoles: WorkspaceRole[]): RequestHandler {
  return async (req, _res, next) => {
    try {
      if (!req.user) {
        throw new AppError(401, 'unauthorized', 'Authentication required');
      }

      const workspaceId = req.params.workspaceId;
      if (!isUuid(workspaceId)) {
        throw new AppError(404, 'workspace_not_found', 'Workspace not found');
      }

      const [membership] = await db
        .select({
          id: workspaces.id,
          name: workspaces.name,
          ownerId: workspaces.ownerId,
          createdAt: workspaces.createdAt,
          role: workspaceMembers.role,
        })
        .from(workspaceMembers)
        .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
        .where(
          and(
            eq(workspaceMembers.workspaceId, workspaceId),
            eq(workspaceMembers.userId, req.user.id),
          ),
        )
        .limit(1);

      if (!membership) {
        throw new AppError(404, 'workspace_not_found', 'Workspace not found');
      }

      if (!allowedRoles.includes(membership.role)) {
        throw new AppError(403, 'forbidden', 'Insufficient permissions for this action');
      }

      req.workspace = membership;
      next();
    } catch (error) {
      next(error);
    }
  };
}
