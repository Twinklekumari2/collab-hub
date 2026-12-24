import { Router } from 'express';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { documents } from '@collab-docs/db';
import {
  createDocumentSchema,
  listDocumentsQuerySchema,
  updateDocumentSchema,
} from '@collab-docs/shared';
import { db } from '../db';
import { AppError } from '../errors';
import { asyncHandler } from '../lib/async-handler';
import { isUuid } from '../lib/uuid';
import { requireAuth } from '../middleware/auth';
import { requireWorkspaceRole } from '../middleware/workspace';

export type DocumentLifecycleListener = {
  onDocumentDeleted?: (documentId: string) => void;
  onDocumentArchived?: (documentId: string) => void;
};

const documentListColumns = {
  id: documents.id,
  workspaceId: documents.workspaceId,
  title: documents.title,
  createdBy: documents.createdBy,
  archivedAt: documents.archivedAt,
  createdAt: documents.createdAt,
  updatedAt: documents.updatedAt,
};

const documentDetailColumns = {
  ...documentListColumns,
  plainText: documents.plainText,
};

export function createDocumentsRouter(listener: DocumentLifecycleListener = {}) {
  const router = Router({ mergeParams: true });

  router.use(requireAuth);

  // List documents inside a workspace. Non-members receive 404.
  router.get(
    '/',
    requireWorkspaceRole('OWNER', 'EDITOR', 'VIEWER'),
    asyncHandler(async (req, res) => {
      const query = listDocumentsQuerySchema.parse(req.query);
      const workspaceId = req.workspace!.id;

      const conditions = [eq(documents.workspaceId, workspaceId)];
      if (!query.includeArchived) {
        conditions.push(isNull(documents.archivedAt));
      }

      const rows = await db
        .select(documentListColumns)
        .from(documents)
        .where(and(...conditions))
        .orderBy(desc(documents.updatedAt), desc(documents.createdAt));

      res.json({ documents: rows, role: req.workspace!.role });
    }),
  );

  // Create a new document (OWNER or EDITOR only).
  router.post(
    '/',
    requireWorkspaceRole('OWNER', 'EDITOR'),
    asyncHandler(async (req, res) => {
      const input = createDocumentSchema.parse(req.body ?? {});
      const workspaceId = req.workspace!.id;

      const [created] = await db
        .insert(documents)
        .values({
          workspaceId,
          title: input.title ?? 'Untitled document',
          createdBy: req.user!.id,
        })
        .returning(documentDetailColumns);

      res.status(201).json({ document: created, role: req.workspace!.role });
    }),
  );

  // Fetch a single document's metadata (OWNER, EDITOR, or VIEWER).
  router.get(
    '/:documentId',
    requireWorkspaceRole('OWNER', 'EDITOR', 'VIEWER'),
    asyncHandler(async (req, res) => {
      const documentId = req.params.documentId;
      if (!isUuid(documentId)) {
        throw new AppError(404, 'document_not_found', 'Document not found');
      }

      const [doc] = await db
        .select(documentDetailColumns)
        .from(documents)
        .where(and(eq(documents.id, documentId), eq(documents.workspaceId, req.workspace!.id)))
        .limit(1);

      if (!doc) {
        throw new AppError(404, 'document_not_found', 'Document not found');
      }

      res.json({ document: doc, role: req.workspace!.role });
    }),
  );

  // Rename or archive/unarchive a document (OWNER or EDITOR only).
  router.patch(
    '/:documentId',
    requireWorkspaceRole('OWNER', 'EDITOR'),
    asyncHandler(async (req, res) => {
      const documentId = req.params.documentId;
      if (!isUuid(documentId)) {
        throw new AppError(404, 'document_not_found', 'Document not found');
      }

      const input = updateDocumentSchema.parse(req.body);

      const updates: {
        title?: string;
        archivedAt?: Date | null;
        updatedAt: Date;
      } = {
        updatedAt: new Date(),
      };

      if (input.title !== undefined) {
        updates.title = input.title;
      }
      if (input.archived !== undefined) {
        updates.archivedAt = input.archived ? new Date() : null;
      }

      const [updated] = await db
        .update(documents)
        .set(updates)
        .where(and(eq(documents.id, documentId), eq(documents.workspaceId, req.workspace!.id)))
        .returning(documentDetailColumns);

      if (!updated) {
        throw new AppError(404, 'document_not_found', 'Document not found');
      }

      if (input.archived === true) {
        listener.onDocumentArchived?.(documentId);
      }

      res.json({ document: updated, role: req.workspace!.role });
    }),
  );

  // Delete a document permanently (OWNER or EDITOR only).
  router.delete(
    '/:documentId',
    requireWorkspaceRole('OWNER', 'EDITOR'),
    asyncHandler(async (req, res) => {
      const documentId = req.params.documentId;
      if (!isUuid(documentId)) {
        throw new AppError(404, 'document_not_found', 'Document not found');
      }

      const [deleted] = await db
        .delete(documents)
        .where(and(eq(documents.id, documentId), eq(documents.workspaceId, req.workspace!.id)))
        .returning({ id: documents.id });

      if (!deleted) {
        throw new AppError(404, 'document_not_found', 'Document not found');
      }

      listener.onDocumentDeleted?.(documentId);
      res.status(204).send();
    }),
  );

  return router;
}

export const documentsRouter = createDocumentsRouter();
