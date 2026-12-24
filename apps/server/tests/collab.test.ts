import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { documents } from '@collab-docs/db';
import { createApp } from '../src/app';
import { COLLAB_WS_PATH, createCollabServer, type CollabServer } from '../src/collab';
import { db, pool } from '../src/db';
import { extractPlainTextFromYDoc } from '../src/lib/yjs';

const PASSWORD = 'password123';

let collab: CollabServer;
let server: HttpServer;
let wsUrl: string;
let app: ReturnType<typeof createApp>;

async function register(email: string, name: string) {
  const res = await request(app).post('/api/auth/register').send({ email, name, password: PASSWORD });
  expect(res.status).toBe(201);
  return res.body as {
    user: { id: string; email: string; name: string };
    tokens: { accessToken: string; refreshToken: string };
  };
}

function auth(token: string) {
  return { Authorization: `Bearer ${token}` };
}

function setParagraph(doc: Y.Doc, text: string, field = 'default') {
  const fragment = doc.getXmlFragment(field);
  const p = new Y.XmlElement('paragraph');
  const t = new Y.XmlText();
  t.insert(0, text);
  p.insert(0, [t]);
  fragment.insert(fragment.length, [p]);
}

function createProvider(documentId: string, token: string, doc = new Y.Doc()) {
  const provider = new HocuspocusProvider({
    url: wsUrl,
    name: documentId,
    document: doc,
    token,
    WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
  });
  return { doc, provider };
}

function waitForSync(provider: HocuspocusProvider, timeoutMs = 5000): Promise<void> {
  if (provider.isSynced) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for sync')), timeoutMs);
    const onSynced = ({ state }: { state: boolean }) => {
      if (state) {
        clearTimeout(timer);
        provider.off('synced', onSynced);
        resolve();
      }
    };
    const onAuthFailed = ({ reason }: { reason: string }) => {
      clearTimeout(timer);
      provider.off('synced', onSynced);
      provider.off('authenticationFailed', onAuthFailed);
      reject(new Error(`auth_failed:${reason}`));
    };
    provider.on('synced', onSynced);
    provider.on('authenticationFailed', onAuthFailed);
  });
}

function waitForCondition(
  check: () => boolean,
  label = 'condition',
  timeoutMs = 5000,
  intervalMs = 25,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      if (check()) return resolve();
      if (Date.now() - start >= timeoutMs) {
        return reject(new Error(`Timed out waiting for: ${label}`));
      }
      setTimeout(tick, intervalMs);
    };
    tick();
  });
}

beforeAll(async () => {
  await pool.query('TRUNCATE TABLE users, workspaces RESTART IDENTITY CASCADE');

  collab = createCollabServer({
    debounce: 100,
    maxDebounce: 300,
    unloadImmediately: true,
    allowedOrigins: ['http://localhost:3000'],
  });

  app = createApp({
    workspaceListener: {
      onMemberRoleChanged: (workspaceId, userId, role) => {
        collab.updateUserRoleInWorkspace(workspaceId, userId, role);
      },
      onMemberRemoved: (workspaceId, userId) => {
        collab.disconnectUserFromWorkspace(workspaceId, userId);
      },
    },
    documentListener: {
      onDocumentArchived: (documentId) => collab.closeDocument(documentId),
      onDocumentDeleted: (documentId) => collab.closeDocument(documentId),
    },
  });

  server = createServer(app);
  collab.attach(server);

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });

  const addr = server.address() as AddressInfo;
  wsUrl = `ws://127.0.0.1:${addr.port}${COLLAB_WS_PATH}`;
});

afterAll(async () => {
  await collab.destroy();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.query('TRUNCATE TABLE users, workspaces RESTART IDENTITY CASCADE');
  await pool.end();
});

describe('collaborative editor (Hocuspocus + Yjs)', () => {
  it('syncs edits live, propagates verified presence, enforces viewer read-only, persists, and merges offline edits', async () => {
    const owner = await register('collab-owner@example.com', 'Alice Owner');
    const editor = await register('collab-editor@example.com', 'Bob Editor');
    const viewer = await register('collab-viewer@example.com', 'Carol Viewer');
    const outsider = await register('collab-outsider@example.com', 'Eve Outsider');

    const ownerAuth = auth(owner.tokens.accessToken);

    const ws = (
      await request(app).post('/api/workspaces').set(ownerAuth).send({ name: 'Realtime Hub' })
    ).body.workspace;

    await request(app)
      .post(`/api/workspaces/${ws.id}/members`)
      .set(ownerAuth)
      .send({ email: editor.user.email, role: 'EDITOR' });

    await request(app)
      .post(`/api/workspaces/${ws.id}/members`)
      .set(ownerAuth)
      .send({ email: viewer.user.email, role: 'VIEWER' });

    const doc = (
      await request(app)
        .post(`/api/workspaces/${ws.id}/documents`)
        .set(ownerAuth)
        .send({ title: 'Live Notes' })
    ).body.document;

    // 1. Auth rejections: outsider, invalid token, invalid UUID
    const outsiderConn = createProvider(doc.id, outsider.tokens.accessToken);
    await expect(waitForSync(outsiderConn.provider)).rejects.toThrow(/auth_failed/);
    outsiderConn.provider.destroy();
    outsiderConn.doc.destroy();

    const badTokenConn = createProvider(doc.id, 'not-a-valid-jwt');
    await expect(waitForSync(badTokenConn.provider)).rejects.toThrow(/auth_failed/);
    badTokenConn.provider.destroy();
    badTokenConn.doc.destroy();

    const badDocConn = createProvider('not-a-uuid', owner.tokens.accessToken);
    await expect(waitForSync(badDocConn.provider)).rejects.toThrow(/auth_failed/);
    badDocConn.provider.destroy();
    badDocConn.doc.destroy();

    // 2. Owner, Editor, and Viewer connect
    const cOwner = createProvider(doc.id, owner.tokens.accessToken);
    const cEditor = createProvider(doc.id, editor.tokens.accessToken);
    const cViewer = createProvider(doc.id, viewer.tokens.accessToken);

    await Promise.all([
      waitForSync(cOwner.provider),
      waitForSync(cEditor.provider),
      waitForSync(cViewer.provider),
    ]);

    // 3. Awareness presence propagation + server-side anti-spoofing
    cEditor.provider.setAwarenessField('user', { name: 'SPOOFED NAME', color: '#000000' });
    await waitForCondition(() => {
      const states = Array.from(cOwner.provider.awareness?.getStates().values() ?? []);
      return states.some((s) => (s.user as { name?: string } | undefined)?.name === 'Bob Editor');
    }, 'awareness Bob Editor');

    // 4. Live edit sync: owner -> editor & viewer
    setParagraph(cOwner.doc, 'Hello from Alice');
    await waitForCondition(
      () =>
        extractPlainTextFromYDoc(cEditor.doc).includes('Hello from Alice') &&
        extractPlainTextFromYDoc(cViewer.doc).includes('Hello from Alice'),
      'owner edit synced to editor and viewer',
    );

    // Editor -> owner & viewer
    setParagraph(cEditor.doc, 'Reply from Bob');
    await waitForCondition(
      () =>
        extractPlainTextFromYDoc(cOwner.doc).includes('Reply from Bob') &&
        extractPlainTextFromYDoc(cViewer.doc).includes('Reply from Bob'),
      'editor edit synced to owner and viewer',
    );

    // 5. Viewer read-only enforcement (server drops viewer's write)
    setParagraph(cViewer.doc, 'UNAUTHORIZED VIEWER EDIT');
    await new Promise((r) => setTimeout(r, 400));
    expect(extractPlainTextFromYDoc(cOwner.doc)).not.toContain('UNAUTHORIZED VIEWER EDIT');
    expect(extractPlainTextFromYDoc(cEditor.doc)).not.toContain('UNAUTHORIZED VIEWER EDIT');

    // 6. Wait for debounced persistence to Postgres
    await new Promise((r) => setTimeout(r, 500));
    const [persisted] = await db
      .select({ yjsState: documents.yjsState, plainText: documents.plainText })
      .from(documents)
      .where(eq(documents.id, doc.id));

    expect(persisted.yjsState).not.toBeNull();
    expect(persisted.plainText).toContain('Hello from Alice');
    expect(persisted.plainText).toContain('Reply from Bob');
    expect(persisted.plainText).not.toContain('UNAUTHORIZED VIEWER EDIT');

    // 7. Offline reconnect merge
    cViewer.provider.destroy();
    cViewer.doc.destroy();

    cEditor.provider.disconnect();
    await new Promise((r) => setTimeout(r, 150));

    // Owner writes online while Editor writes offline
    setParagraph(cOwner.doc, 'Online edit by Alice');
    setParagraph(cEditor.doc, 'Offline edit by Bob');
    await new Promise((r) => setTimeout(r, 150));

    // Reconnect Editor — CRDT merges both!
    cEditor.provider.connect();
    await waitForSync(cEditor.provider);
    await waitForCondition(
      () =>
        extractPlainTextFromYDoc(cOwner.doc).includes('Offline edit by Bob') &&
        extractPlainTextFromYDoc(cEditor.doc).includes('Online edit by Alice'),
      'offline reconnect merge',
    );

    // 8. Live role demotion: EDITOR -> VIEWER blocks future edits immediately
    const demote = await request(app)
      .patch(`/api/workspaces/${ws.id}/members/${editor.user.id}`)
      .set(ownerAuth)
      .send({ role: 'VIEWER' });
    expect(demote.status).toBe(200);

    setParagraph(cEditor.doc, 'POST DEMOTION BLOCKED EDIT');
    await new Promise((r) => setTimeout(r, 350));
    expect(extractPlainTextFromYDoc(cOwner.doc)).not.toContain('POST DEMOTION BLOCKED EDIT');

    // 9. Member removal disconnects active WebSocket and blocks reconnect
    const closeEvents: Array<{ code?: number; reason?: string }> = [];
    let authFailedAfterRemoval = false;
    const onClose = ({ event }: { event: { code?: number; reason?: string } }) => {
      closeEvents.push(event);
    };
    const onAuthFailed = () => {
      authFailedAfterRemoval = true;
    };
    cEditor.provider.on('close', onClose);
    cEditor.provider.on('authenticationFailed', onAuthFailed);

    const removed = await request(app)
      .delete(`/api/workspaces/${ws.id}/members/${editor.user.id}`)
      .set(ownerAuth);
    expect(removed.status).toBe(204);

    await waitForCondition(
      () => closeEvents.some((e) => e.code === 4403 || e.reason === 'Membership revoked'),
      'membership revoked close',
    );
    await waitForCondition(() => authFailedAfterRemoval, 'reconnect denied after removal');
    cEditor.provider.off('close', onClose);
    cEditor.provider.off('authenticationFailed', onAuthFailed);

    // 10. Full disconnect + reload from Postgres persistence
    cEditor.provider.destroy();
    cEditor.doc.destroy();
    cOwner.provider.destroy();
    cOwner.doc.destroy();

    await waitForCondition(() => collab.hocuspocus.getDocumentsCount() === 0, 'doc unloaded');

    const reloaded = createProvider(doc.id, owner.tokens.accessToken);
    await waitForSync(reloaded.provider);
    const reloadedText = extractPlainTextFromYDoc(reloaded.doc);
    expect(reloadedText).toContain('Hello from Alice');
    expect(reloadedText).toContain('Reply from Bob');
    expect(reloadedText).toContain('Online edit by Alice');
    expect(reloadedText).toContain('Offline edit by Bob');
    expect(reloadedText).not.toContain('UNAUTHORIZED VIEWER EDIT');
    expect(reloadedText).not.toContain('POST DEMOTION BLOCKED EDIT');

    reloaded.provider.destroy();
    reloaded.doc.destroy();
  });
});
