import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { pool } from '../src/db';

const app = createApp();
const PASSWORD = 'password123';

async function register(email: string, name = 'Test User') {
  return request(app)
    .post('/api/auth/register')
    .send({ email, name, password: PASSWORD });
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

describe('auth', () => {
  it('registers a user, normalizes email, and rejects duplicates', async () => {
    const res = await register('Alice@Example.com', 'Alice');

    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe('alice@example.com');
    expect(res.body.user.name).toBe('Alice');
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(typeof res.body.tokens.accessToken).toBe('string');
    expect(typeof res.body.tokens.refreshToken).toBe('string');

    const duplicate = await register('alice@example.com', 'Alice 2');
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toBe('email_taken');
  });

  it('validates registration input', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'not-an-email', name: 'A', password: 'short' });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('validation_error');
  });

  it('logs in and protects /me', async () => {
    await register('bob@example.com', 'Bob');

    const badPassword = await request(app)
      .post('/api/auth/login')
      .send({ email: 'bob@example.com', password: 'wrong-password' });
    expect(badPassword.status).toBe(401);
    expect(badPassword.body.error).toBe('invalid_credentials');

    const badEmail = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: PASSWORD });
    expect(badEmail.status).toBe(401);
    expect(badEmail.body.error).toBe('invalid_credentials');

    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'bob@example.com', password: PASSWORD });
    expect(login.status).toBe(200);
    const token: string = login.body.tokens.accessToken;

    const me = await request(app).get('/api/auth/me').set(auth(token));
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('bob@example.com');

    const anonymous = await request(app).get('/api/auth/me');
    expect(anonymous.status).toBe(401);
  });

  it('rotates refresh tokens and revokes them on logout', async () => {
    const created = await register('carol@example.com', 'Carol');
    const firstRefresh: string = created.body.tokens.refreshToken;

    const firstRotation = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: firstRefresh });
    expect(firstRotation.status).toBe(200);
    const secondRefresh: string = firstRotation.body.tokens.refreshToken;
    expect(secondRefresh).not.toBe(firstRefresh);

    // Reusing a rotated token fails.
    const replay = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: firstRefresh });
    expect(replay.status).toBe(401);
    expect(replay.body.error).toBe('invalid_refresh_token');

    const logout = await request(app)
      .post('/api/auth/logout')
      .send({ refreshToken: secondRefresh });
    expect(logout.status).toBe(204);

    const afterLogout = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: secondRefresh });
    expect(afterLogout.status).toBe(401);
  });
});

describe('workspaces and RBAC', () => {
  it('enforces membership and role permissions', async () => {
    const owner = (await register('owner@example.com', 'Owner')).body;
    const editor = (await register('member@example.com', 'Member')).body;
    const outsider = (await register('outsider@example.com', 'Outsider')).body;
    const ownerAuth = auth(owner.tokens.accessToken);
    const memberAuth = auth(editor.tokens.accessToken);
    const outsiderAuth = auth(outsider.tokens.accessToken);

    const created = await request(app)
      .post('/api/workspaces')
      .set(ownerAuth)
      .send({ name: 'Engineering Hub' });
    expect(created.status).toBe(201);
    expect(created.body.workspace.role).toBe('OWNER');
    const workspaceId: string = created.body.workspace.id;

    const ownerList = await request(app).get('/api/workspaces').set(ownerAuth);
    expect(ownerList.status).toBe(200);
    expect(ownerList.body.workspaces).toHaveLength(1);
    expect(ownerList.body.workspaces[0].role).toBe('OWNER');

    const outsiderList = await request(app).get('/api/workspaces').set(outsiderAuth);
    expect(outsiderList.body.workspaces).toHaveLength(0);

    const outsiderRead = await request(app)
      .get(`/api/workspaces/${workspaceId}`)
      .set(outsiderAuth);
    expect(outsiderRead.status).toBe(404);
    expect(outsiderRead.body.error).toBe('workspace_not_found');

    // Add an existing user directly as VIEWER.
    const added = await request(app)
      .post(`/api/workspaces/${workspaceId}/members`)
      .set(ownerAuth)
      .send({ email: 'member@example.com', role: 'VIEWER' });
    expect(added.status).toBe(201);
    expect(added.body.type).toBe('member');
    expect(added.body.member.role).toBe('VIEWER');

    const viewerRead = await request(app)
      .get(`/api/workspaces/${workspaceId}`)
      .set(memberAuth);
    expect(viewerRead.status).toBe(200);
    expect(viewerRead.body.workspace.role).toBe('VIEWER');

    const viewerMembers = await request(app)
      .get(`/api/workspaces/${workspaceId}/members`)
      .set(memberAuth);
    expect(viewerMembers.status).toBe(200);
    expect(viewerMembers.body.members).toHaveLength(2);

    const viewerRename = await request(app)
      .patch(`/api/workspaces/${workspaceId}`)
      .set(memberAuth)
      .send({ name: 'Hacked' });
    expect(viewerRename.status).toBe(403);
    expect(viewerRename.body.error).toBe('forbidden');

    const viewerInvite = await request(app)
      .post(`/api/workspaces/${workspaceId}/members`)
      .set(memberAuth)
      .send({ email: 'someone@example.com', role: 'EDITOR' });
    expect(viewerInvite.status).toBe(403);

    // Owner promotes the member to EDITOR.
    const promoted = await request(app)
      .patch(`/api/workspaces/${workspaceId}/members/${editor.user.id}`)
      .set(ownerAuth)
      .send({ role: 'EDITOR' });
    expect(promoted.status).toBe(200);
    expect(promoted.body.member.role).toBe('EDITOR');

    const editorInvite = await request(app)
      .post(`/api/workspaces/${workspaceId}/members`)
      .set(memberAuth)
      .send({ email: 'someone@example.com', role: 'EDITOR' });
    expect(editorInvite.status).toBe(403);

    // The last owner cannot be demoted.
    const demoteLastOwner = await request(app)
      .patch(`/api/workspaces/${workspaceId}/members/${owner.user.id}`)
      .set(ownerAuth)
      .send({ role: 'EDITOR' });
    expect(demoteLastOwner.status).toBe(409);
    expect(demoteLastOwner.body.error).toBe('last_owner');

    const renamed = await request(app)
      .patch(`/api/workspaces/${workspaceId}`)
      .set(ownerAuth)
      .send({ name: 'Engineering Knowledge Hub' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.workspace.name).toBe('Engineering Knowledge Hub');

    const removed = await request(app)
      .delete(`/api/workspaces/${workspaceId}/members/${editor.user.id}`)
      .set(ownerAuth);
    expect(removed.status).toBe(204);

    const afterRemoval = await request(app)
      .get(`/api/workspaces/${workspaceId}`)
      .set(memberAuth);
    expect(afterRemoval.status).toBe(404);

    const deleted = await request(app)
      .delete(`/api/workspaces/${workspaceId}`)
      .set(ownerAuth);
    expect(deleted.status).toBe(204);

    const afterDelete = await request(app)
      .get(`/api/workspaces/${workspaceId}`)
      .set(ownerAuth);
    expect(afterDelete.status).toBe(404);
  });
});

describe('invitations', () => {
  it('invites a non-existing user and accepts the token once', async () => {
    const owner = (await register('inviter@example.com', 'Inviter')).body;
    const ownerAuth = auth(owner.tokens.accessToken);

    const created = await request(app)
      .post('/api/workspaces')
      .set(ownerAuth)
      .send({ name: 'Design Team' });
    const workspaceId: string = created.body.workspace.id;

    const invite = await request(app)
      .post(`/api/workspaces/${workspaceId}/members`)
      .set(ownerAuth)
      .send({ email: 'newbie@example.com', role: 'EDITOR' });
    expect(invite.status).toBe(202);
    expect(invite.body.type).toBe('invitation');
    expect(typeof invite.body.invitation.token).toBe('string');
    const inviteToken: string = invite.body.invitation.token;

    const newbie = (await register('newbie@example.com', 'Newbie')).body;
    const newbieAuth = auth(newbie.tokens.accessToken);

    const accepted = await request(app)
      .post(`/api/invitations/${inviteToken}/accept`)
      .set(newbieAuth);
    expect(accepted.status).toBe(200);
    expect(accepted.body.workspace.id).toBe(workspaceId);
    expect(accepted.body.workspace.role).toBe('EDITOR');

    const read = await request(app)
      .get(`/api/workspaces/${workspaceId}`)
      .set(newbieAuth);
    expect(read.status).toBe(200);
    expect(read.body.workspace.role).toBe('EDITOR');

    const reuse = await request(app)
      .post(`/api/invitations/${inviteToken}/accept`)
      .set(newbieAuth);
    expect(reuse.status).toBe(410);
    expect(reuse.body.error).toBe('invitation_invalid');

    const garbage = await request(app)
      .post(`/api/invitations/${'x'.repeat(40)}/accept`)
      .set(newbieAuth);
    expect(garbage.status).toBe(410);
  });
});
