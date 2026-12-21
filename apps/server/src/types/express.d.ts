import type { WorkspaceRole } from '@collab-docs/shared';

declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        email: string;
        name: string;
      };
      workspace?: {
        id: string;
        name: string;
        ownerId: string;
        role: WorkspaceRole;
        createdAt: Date;
      };
    }
  }
}

export {};
