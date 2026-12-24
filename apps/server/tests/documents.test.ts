import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { pool } from '../src/db';

const app = createApp();
const PASSWORD = 'password123';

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

beforeAll(async () => {
  await pool.query('TRUNCATE TABLE users, workspaces RESTART IDENTITY CASCADE');
});

afterAll(async () => {
  await pool.query('TRUNCATE TABLE users, workspaces RESTART IDENTITY CASCADE');
  await pool.end();
});

describe('documents API and tenant isolation', () => {
  it('enforces RBAC, workspace isolation, archive, and delete', async () => {
    const owner = await register('doc-owner@example.com', 'Owner');
    const editor = await register('doc-editor@example.com', 'Editor');
    const viewer = await register('doc-viewer@example.com', 'Viewer');
    const outsider = await register('doc-outsider@example.com', 'Outsider');

    const ownerAuth = auth(owner.tokens.accessToken);
    const editorAuth = auth(editor.tokens.accessToken);
    const viewerAuth = auth(viewer.tokens.accessToken);
    const outsiderAuth = auth(outsider.tokens.accessToken);

    const ws1 = (
      await request(app).post('/api/workspaces').set(ownerAuth).send({ name: 'Workspace One' })
    ).body.workspace;
    const ws2 = (
      await request(app).post('/api/workspaces').set(outsiderAuth).send({ name: 'Workspace Two' })
    ).body.workspace;

    await request(app)
      .post(`/api/workspaces/${ws1.id}/members`)
      .set(ownerAuth)
      .send({ email: editor.user.email, role: 'EDITOR' });

    await request(app)
      .post(`/api/workspaces/${ws1.id}/members`)
      .set(ownerAuth)
      .send({ email: viewer.user.email, role: 'VIEWER' });

    // Viewer cannot create documents
    const viewerCreate = await request(app)
      .post(`/api/workspaces/${ws1.id}/documents`)
      .set(viewerAuth)
      .send({ title: 'Should Fail' });
    expect(viewerCreate.status).toBe(403);
    expect(viewerCreate.body.error).toBe('forbidden');

    // Outsider gets 404 (no existence leak)
    const outsiderList = await request(app)
      .get(`/api/workspaces/${ws1.id}/documents`)
      .set(outsiderAuth);
    expect(outsiderList.status).toBe(404);
    expect(outsiderList.body.error).toBe('workspace_not_found');

    // Editor creates a document
    const created = await request(app)
      .post(`/api/workspaces/${ws1.id}/documents`)
      .set(editorAuth)
      .send({ title: 'Architecture Spec' });
    expect(created.status).toBe(201);
    expect(created.body.document.title).toBe('Architecture Spec');
    expect(created.body.document.workspaceId).toBe(ws1.id);
    const docId: string = created.body.document.id;

    // Cross-workspace tenant isolation: outsider cannot fetch ws1 doc via ws2
    const crossTenant = await request(app)
      .get(`/api/workspaces/${ws2.id}/documents/${docId}`)
      .set(outsiderAuth);
    expect(crossTenant.status).toBe(404);
    expect(crossTenant.body.error).toBe('document_not_found');

    // Invalid UUID returns 404 cleanly
    const badUuid = await request(app)
      .get(`/api/workspaces/${ws1.id}/documents/not-a-uuid`)
      .set(ownerAuth);
    expect(badUuid.status).toBe(404);

    // Viewer can list and read
    const viewerList = await request(app)
      .get(`/api/workspaces/${ws1.id}/documents`)
      .set(viewerAuth);
    expect(viewerList.status).toBe(200);
    expect(viewerList.body.documents).toHaveLength(1);
    expect(viewerList.body.documents[0].yjsState).toBeUndefined();

    const viewerRead = await request(app)
      .get(`/api/workspaces/${ws1.id}/documents/${docId}`)
      .set(viewerAuth);
    expect(viewerRead.status).toBe(200);
    expect(viewerRead.body.role).toBe('VIEWER');

    // Viewer cannot rename or delete
    expect(
      (
        await request(app)
          .patch(`/api/workspaces/${ws1.id}/documents/${docId}`)
          .set(viewerAuth)
          .send({ title: 'Hacked' })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .delete(`/api/workspaces/${ws1.id}/documents/${docId}`)
          .set(viewerAuth)
      ).status,
    ).toBe(403);

    // Editor renames and archives
    const renamed = await request(app)
      .patch(`/api/workspaces/${ws1.id}/documents/${docId}`)
      .set(editorAuth)
      .send({ title: 'Architecture Spec v2' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.document.title).toBe('Architecture Spec v2');

    const archived = await request(app)
      .patch(`/api/workspaces/${ws1.id}/documents/${docId}`)
      .set(editorAuth)
      .send({ archived: true });
    expect(archived.status).toBe(200);
    expect(archived.body.document.archivedAt).not.toBeNull();

    // Archived excluded by default, returned when includeArchived=true
    const defaultList = await request(app)
      .get(`/api/workspaces/${ws1.id}/documents`)
      .set(ownerAuth);
    expect(defaultList.body.documents).toHaveLength(0);

    const allList = await request(app)
      .get(`/api/workspaces/${ws1.id}/documents?includeArchived=true`)
      .set(ownerAuth);
    expect(allList.body.documents).toHaveLength(1);

    // Unarchive then delete
    const restored = await request(app)
      .patch(`/api/workspaces/${ws1.id}/documents/${docId}`)
      .set(ownerAuth)
      .send({ archived: false });
    expect(restored.status).toBe(200);
    expect(restored.body.document.archivedAt).toBeNull();

    const deleted = await request(app)
      .delete(`/api/workspaces/${ws1.id}/documents/${docId}`)
      .set(ownerAuth);
    expect(deleted.status).toBe(204);

    const afterDelete = await request(app)
      .get(`/api/workspaces/${ws1.id}/documents/${docId}`)
      .set(ownerAuth);
    expect(afterDelete.status).toBe(404);
  });

  it('returns 413 for oversized JSON payloads', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ email: 'a@example.com', password: 'x'.repeat(1_200_000) }));
    expect(res.status).toBe(413);
    expect(res.body.error).toBe('payload_too_large');
  });
});
