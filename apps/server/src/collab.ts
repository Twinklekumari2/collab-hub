import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { Database as DatabaseExtension } from '@hocuspocus/extension-database';
import { Hocuspocus } from '@hocuspocus/server';
import { and, eq, isNull } from 'drizzle-orm';
import { WebSocketServer, type WebSocket } from 'ws';
import { documents, users, workspaceMembers } from '@collab-docs/db';
import { getCollaboratorColor, type WorkspaceRole } from '@collab-docs/shared';
import { config } from './config';
import { db } from './db';
import { verifyAccessToken } from './lib/tokens';
import { isUuid } from './lib/uuid';
import { extractPlainTextFromYDoc } from './lib/yjs';
import { logger } from './logger';

export const COLLAB_WS_PATH = '/collab';
const MAX_WS_PAYLOAD_BYTES = 5 * 1024 * 1024; // 5 MiB

export interface CollabContext {
  user: {
    id: string;
    email: string;
    name: string;
    color: string;
  };
  workspaceId: string;
  documentId: string;
  role: WorkspaceRole;
}

export interface CollabServerOptions {
  debounce?: number;
  maxDebounce?: number;
  unloadImmediately?: boolean;
  allowedOrigins?: string[];
  path?: string;
}

async function resolveDocumentAccess(userId: string, documentId: string) {
  if (!isUuid(documentId)) {
    throw new Error('Invalid document id');
  }

  const [row] = await db
    .select({
      documentId: documents.id,
      workspaceId: documents.workspaceId,
      role: workspaceMembers.role,
    })
    .from(documents)
    .innerJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.workspaceId, documents.workspaceId),
        eq(workspaceMembers.userId, userId),
      ),
    )
    .where(and(eq(documents.id, documentId), isNull(documents.archivedAt)))
    .limit(1);

  if (!row) {
    throw new Error('Document not found or access denied');
  }

  return row;
}

function buildWebRequest(req: IncomingMessage): Request {
  const host = req.headers.host ?? 'localhost';
  const url = new URL(req.url ?? COLLAB_WS_PATH, `http://${host}`);
  const headers = new Headers();

  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item);
      }
    } else if (value !== undefined) {
      headers.set(key, value);
    }
  }

  return new Request(url, { method: req.method ?? 'GET', headers });
}

function rawDataToUint8Array(data: Buffer | ArrayBuffer | Buffer[]): Uint8Array {
  if (Buffer.isBuffer(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (Array.isArray(data)) {
    const merged = Buffer.concat(data);
    return new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength);
  }
  return new Uint8Array(data);
}

function isOriginAllowed(origin: string | undefined, allowedOrigins: string[]): boolean {
  // Non-browser clients (CLI, integration tests) do not send an Origin header.
  if (!origin) {
    return true;
  }
  return allowedOrigins.includes(origin);
}

export function createCollabServer(options: CollabServerOptions = {}) {
  const allowedOrigins = options.allowedOrigins ?? config.corsOrigins;
  const wsPath = options.path ?? COLLAB_WS_PATH;

  const hocuspocus = new Hocuspocus<CollabContext>({
    name: 'collab-docs',
    quiet: true,
    debounce: options.debounce ?? config.COLLAB_DEBOUNCE_MS,
    maxDebounce: options.maxDebounce ?? config.COLLAB_MAX_DEBOUNCE_MS,
    unloadImmediately: options.unloadImmediately ?? true,
    extensions: [
      new DatabaseExtension({
        async fetch({ documentName }) {
          if (!isUuid(documentName)) {
            return null;
          }

          const [row] = await db
            .select({ yjsState: documents.yjsState })
            .from(documents)
            .where(eq(documents.id, documentName))
            .limit(1);

          if (!row?.yjsState || row.yjsState.byteLength === 0) {
            return null;
          }

          return new Uint8Array(row.yjsState);
        },

        async store({ documentName, state, document }) {
          if (!isUuid(documentName)) {
            return;
          }

          const plainText = extractPlainTextFromYDoc(document, 'default');
          await db
            .update(documents)
            .set({
              yjsState: Buffer.from(state),
              plainText,
              updatedAt: new Date(),
            })
            .where(eq(documents.id, documentName));
        },
      }),
    ],

    async onAuthenticate({ token, documentName, connectionConfig }) {
      if (!token || typeof token !== 'string') {
        throw new Error('Authentication token required');
      }

      let userId: string;
      try {
        userId = verifyAccessToken(token);
      } catch {
        throw new Error('Invalid or expired access token');
      }

      const [user] = await db
        .select({ id: users.id, email: users.email, name: users.name })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      if (!user) {
        throw new Error('User no longer exists');
      }

      const access = await resolveDocumentAccess(user.id, documentName);
      connectionConfig.readOnly = access.role === 'VIEWER';

      return {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          color: getCollaboratorColor(user.id),
        },
        workspaceId: access.workspaceId,
        documentId: access.documentId,
        role: access.role,
      } satisfies CollabContext;
    },

    async onTokenSync({ token, connection, connectionConfig, documentName }) {
      if (!token || typeof token !== 'string') {
        throw new Error('Authentication token required');
      }

      let userId: string;
      try {
        userId = verifyAccessToken(token);
      } catch {
        throw new Error('Invalid or expired access token');
      }

      if (connection.context?.user?.id && userId !== connection.context.user.id) {
        throw new Error('Token user mismatch');
      }

      const access = await resolveDocumentAccess(userId, documentName);
      const readOnly = access.role === 'VIEWER';
      connection.readOnly = readOnly;
      connectionConfig.readOnly = readOnly;
      if (connection.context) {
        connection.context.role = access.role;
      }
    },

    async beforeHandleAwareness({ states, context }) {
      if (!context?.user) {
        return;
      }

      // Stamp server-verified user metadata so clients cannot spoof identity.
      for (const state of states.values()) {
        state.user = {
          id: context.user.id,
          name: context.user.name,
          color: context.user.color,
          role: context.role,
        };
      }
    },
  });

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_WS_PAYLOAD_BYTES,
  });

  let attachedServer: HttpServer | null = null;

  const handleUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (pathname !== wsPath && !pathname.startsWith(`${wsPath}/`)) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    if (!isOriginAllowed(req.headers.origin, allowedOrigins)) {
      logger.warn({ origin: req.headers.origin }, 'Rejected WebSocket upgrade from disallowed origin');
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
      const webRequest = buildWebRequest(req);
      const clientConnection = hocuspocus.handleConnection(ws, webRequest);

      ws.on('message', (data: Buffer | ArrayBuffer | Buffer[]) => {
        clientConnection.handleMessage(rawDataToUint8Array(data));
      });

      ws.on('pong', () => {
        clientConnection.touch();
      });

      ws.on('close', (code: number, reason: Buffer) => {
        clientConnection.handleClose({ code, reason: reason.toString() });
      });

      ws.on('error', (error: Error) => {
        logger.debug({ error }, 'WebSocket client error');
      });
    });
  };

  function attach(httpServer: HttpServer) {
    attachedServer = httpServer;
    httpServer.on('upgrade', handleUpgrade);
  }

  function disconnectUserFromWorkspace(workspaceId: string, userId: string) {
    for (const doc of hocuspocus.documents.values()) {
      for (const conn of doc.getConnections()) {
        if (conn.context?.workspaceId === workspaceId && conn.context?.user?.id === userId) {
          conn.close({ code: 4403, reason: 'Membership revoked' });
          try {
            conn.webSocket.close(4403, 'Membership revoked');
          } catch {
            // Socket may already be closing.
          }
        }
      }
    }
  }

  function updateUserRoleInWorkspace(workspaceId: string, userId: string, role: WorkspaceRole) {
    const readOnly = role === 'VIEWER';
    for (const doc of hocuspocus.documents.values()) {
      for (const conn of doc.getConnections()) {
        if (conn.context?.workspaceId === workspaceId && conn.context?.user?.id === userId) {
          conn.readOnly = readOnly;
          conn.context.role = role;
          try {
            conn.sendStateless(JSON.stringify({ type: 'role_changed', role }));
          } catch {
            // Ignore send errors on closing sockets.
          }
        }
      }
    }
  }

  function closeDocument(documentId: string) {
    hocuspocus.closeConnections(documentId);
  }

  async function destroy() {
    if (attachedServer) {
      attachedServer.off('upgrade', handleUpgrade);
      attachedServer = null;
    }

    for (const client of wss.clients) {
      client.close(1001, 'Server shutting down');
    }

    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });

    await hocuspocus.destroy();
  }

  return {
    hocuspocus,
    wss,
    attach,
    disconnectUserFromWorkspace,
    updateUserRoleInWorkspace,
    closeDocument,
    destroy,
  };
}

export type CollabServer = ReturnType<typeof createCollabServer>;
