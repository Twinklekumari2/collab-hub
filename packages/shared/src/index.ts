import { z } from 'zod';

/** Must match document_chunks.embedding vector(N) in the database. */
export const EMBEDDING_DIMENSIONS = 768;

export const workspaceRoleSchema = z.enum(['OWNER', 'EDITOR', 'VIEWER']);
export type WorkspaceRole = z.infer<typeof workspaceRoleSchema>;

export const WORKSPACE_ROLES = workspaceRoleSchema.options;

const emailSchema = z.string().trim().toLowerCase().email('Invalid email address').max(254);

export const registerSchema = z.object({
  email: emailSchema,
  name: z.string().trim().min(1, 'Name is required').max(100),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password is too long'),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required').max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const refreshTokenSchema = z.object({
  refreshToken: z.string().min(20, 'Invalid refresh token'),
});
export type RefreshTokenInput = z.infer<typeof refreshTokenSchema>;

export const createWorkspaceSchema = z.object({
  name: z.string().trim().min(1, 'Workspace name is required').max(120),
});
export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;

export const updateWorkspaceSchema = createWorkspaceSchema;

export const addMemberSchema = z.object({
  email: emailSchema,
  role: workspaceRoleSchema,
});
export type AddMemberInput = z.infer<typeof addMemberSchema>;

export const updateMemberSchema = z.object({
  role: workspaceRoleSchema,
});
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;

export const uuidSchema = z.string().uuid();
