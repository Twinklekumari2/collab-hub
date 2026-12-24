'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  addMemberSchema,
  createDocumentSchema,
  WORKSPACE_ROLES,
  type WorkspaceRole,
} from '@collab-docs/shared';
import {
  Archive,
  ArchiveRestore,
  Check,
  Copy,
  FileText,
  Plus,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  apiRequest,
  ApiError,
  type DocumentSummary,
  type WorkspaceMember,
  type WorkspaceSummary,
} from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { AppHeader } from '@/components/AppHeader';

export default function WorkspaceDetailPage() {
  const params = useParams<{ workspaceId: string }>();
  const workspaceId = params.workspaceId;
  const router = useRouter();
  const { user, isLoading } = useAuth();

  const [workspace, setWorkspace] = useState<WorkspaceSummary | null>(null);
  const [docs, setDocs] = useState<DocumentSummary[]>([]);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [activeTab, setActiveTab] = useState<'docs' | 'members'>('docs');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [newDocTitle, setNewDocTitle] = useState('');
  const [creatingDoc, setCreatingDoc] = useState(false);

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<WorkspaceRole>('EDITOR');
  const [inviting, setInviting] = useState(false);
  const [inviteNotice, setInviteNotice] = useState<{
    message: string;
    token?: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const canEdit = workspace?.role === 'OWNER' || workspace?.role === 'EDITOR';
  const isOwner = workspace?.role === 'OWNER';

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [wsRes, docsRes, membersRes] = await Promise.all([
        apiRequest<{ workspace: WorkspaceSummary }>(`/api/workspaces/${workspaceId}`),
        apiRequest<{ documents: DocumentSummary[] }>(
          `/api/workspaces/${workspaceId}/documents${includeArchived ? '?includeArchived=true' : ''}`,
        ),
        apiRequest<{ members: WorkspaceMember[] }>(`/api/workspaces/${workspaceId}/members`),
      ]);
      setWorkspace(wsRes.workspace);
      setDocs(docsRes.documents);
      setMembers(membersRes.members);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load workspace');
    } finally {
      setLoading(false);
    }
  }, [workspaceId, includeArchived]);

  useEffect(() => {
    if (isLoading) return;
    if (!user) {
      router.replace('/login');
      return;
    }
    void loadAll();
  }, [user, isLoading, router, loadAll]);

  const handleCreateDoc = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = newDocTitle.trim();
    const parsed = trimmed
      ? createDocumentSchema.safeParse({ title: trimmed })
      : { success: true as const, data: {} };
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid title');
      return;
    }

    setCreatingDoc(true);
    try {
      const data = await apiRequest<{ document: DocumentSummary }>(
        `/api/workspaces/${workspaceId}/documents`,
        { method: 'POST', body: parsed.data },
      );
      setNewDocTitle('');
      router.push(`/workspaces/${workspaceId}/documents/${data.document.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create document');
    } finally {
      setCreatingDoc(false);
    }
  };

  const handleToggleArchive = async (doc: DocumentSummary) => {
    setError(null);
    try {
      await apiRequest(`/api/workspaces/${workspaceId}/documents/${doc.id}`, {
        method: 'PATCH',
        body: { archived: !doc.archivedAt },
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update document');
    }
  };

  const handleDeleteDoc = async (doc: DocumentSummary) => {
    if (!window.confirm(`Permanently delete "${doc.title}"?`)) return;
    setError(null);
    try {
      await apiRequest(`/api/workspaces/${workspaceId}/documents/${doc.id}`, {
        method: 'DELETE',
      });
      setDocs((prev) => prev.filter((d) => d.id !== doc.id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete document');
    }
  };

  const handleAddMember = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInviteNotice(null);
    setCopied(false);

    const parsed = addMemberSchema.safeParse({ email: inviteEmail, role: inviteRole });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid invitation input');
      return;
    }

    setInviting(true);
    try {
      const res = await apiRequest<
        | { type: 'member'; member: WorkspaceMember }
        | { type: 'invitation'; invitation: { email: string; role: WorkspaceRole; token: string } }
      >(`/api/workspaces/${workspaceId}/members`, {
        method: 'POST',
        body: parsed.data,
      });

      setInviteEmail('');
      if (res.type === 'member') {
        setInviteNotice({
          message: `Added ${res.member.email} as ${res.member.role}.`,
        });
        await loadAll();
      } else {
        setInviteNotice({
          message: `Invitation created for ${res.invitation.email}. Share this one-time link:`,
          token: res.invitation.token,
        });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not add member');
    } finally {
      setInviting(false);
    }
  };

  const handleRoleChange = async (userId: string, role: WorkspaceRole) => {
    setError(null);
    try {
      const res = await apiRequest<{ member: WorkspaceMember }>(
        `/api/workspaces/${workspaceId}/members/${userId}`,
        { method: 'PATCH', body: { role } },
      );
      setMembers((prev) =>
        prev.map((m) => (m.userId === userId ? { ...m, role: res.member.role } : m)),
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update member role');
    }
  };

  const handleRemoveMember = async (member: WorkspaceMember) => {
    if (!window.confirm(`Remove ${member.email} from this workspace?`)) return;
    setError(null);
    try {
      await apiRequest(`/api/workspaces/${workspaceId}/members/${member.userId}`, {
        method: 'DELETE',
      });
      setMembers((prev) => prev.filter((m) => m.userId !== member.userId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not remove member');
    }
  };

  const copyInviteLink = async (token: string) => {
    const link = `${window.location.origin}/invitations/${token}`;
    await navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="min-h-screen bg-[#fafaf9]">
      <AppHeader
        breadcrumbs={[
          { label: 'Workspaces', href: '/workspaces' },
          { label: workspace?.name ?? 'Workspace' },
        ]}
      />

      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        {loading ? (
          <div className="rounded-xl border border-stone-200 bg-white p-8 text-center text-sm text-stone-500">
            Loading workspace…
          </div>
        ) : !workspace ? (
          <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
            {error ?? 'Workspace not found.'}{' '}
            <Link href="/workspaces" className="font-medium underline">
              Back to workspaces
            </Link>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-stone-200 pb-6">
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="font-serif-editorial text-3xl font-semibold tracking-tight text-stone-900">
                    {workspace.name}
                  </h1>
                  <span className="rounded bg-stone-200/70 px-2 py-0.5 text-[11px] font-semibold tracking-wide text-stone-700">
                    {workspace.role}
                  </span>
                </div>
                <p className="mt-1 text-sm text-stone-500">
                  {docs.length} document{docs.length === 1 ? '' : 's'} · {members.length} member
                  {members.length === 1 ? '' : 's'}
                </p>
              </div>

              <div className="flex rounded-lg border border-stone-200 bg-white p-0.5 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setActiveTab('docs')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
                    activeTab === 'docs'
                      ? 'bg-stone-900 text-white'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>Documents</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('members')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
                    activeTab === 'members'
                      ? 'bg-stone-900 text-white'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  <Users className="h-3.5 w-3.5" />
                  <span>Members</span>
                </button>
              </div>
            </div>

            {error && (
              <div className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {error}
              </div>
            )}

            {activeTab === 'docs' ? (
              <section className="mt-6">
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  {canEdit ? (
                    <form onSubmit={handleCreateDoc} className="flex flex-1 gap-2">
                      <input
                        type="text"
                        value={newDocTitle}
                        onChange={(e) => setNewDocTitle(e.target.value)}
                        placeholder="New document title (optional)…"
                        className="flex-1 rounded-md border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-stone-900"
                      />
                      <button
                        type="submit"
                        disabled={creatingDoc}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-stone-800 disabled:opacity-50"
                      >
                        <Plus className="h-4 w-4" />
                        <span>New doc</span>
                      </button>
                    </form>
                  ) : (
                    <div className="text-xs text-stone-500">
                      Read-only access — viewers can open and follow live edits.
                    </div>
                  )}

                  <label className="inline-flex shrink-0 cursor-pointer items-center gap-2 text-xs text-stone-600">
                    <input
                      type="checkbox"
                      checked={includeArchived}
                      onChange={(e) => setIncludeArchived(e.target.checked)}
                      className="rounded border-stone-300"
                    />
                    <span>Show archived</span>
                  </label>
                </div>

                <div className="mt-6 space-y-2.5">
                  {docs.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-stone-300 bg-white p-10 text-center">
                      <FileText className="mx-auto h-8 w-8 text-stone-300" />
                      <p className="mt-3 text-sm font-medium text-stone-800">No documents yet</p>
                      <p className="mt-1 text-xs text-stone-500">
                        {canEdit
                          ? 'Create a document to begin collaborating in real time.'
                          : 'Ask an owner or editor to create a document.'}
                      </p>
                    </div>
                  ) : (
                    docs.map((doc) => {
                      const isArchived = Boolean(doc.archivedAt);
                      return (
                        <div
                          key={doc.id}
                          className="flex items-center justify-between gap-4 rounded-xl border border-stone-200 bg-white px-4 py-3.5 transition hover:border-stone-300"
                        >
                          <Link
                            href={`/workspaces/${workspaceId}/documents/${doc.id}`}
                            className="flex min-w-0 flex-1 items-center gap-3"
                          >
                            <FileText className="h-4 w-4 shrink-0 text-stone-400" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="truncate font-serif-editorial text-base font-semibold text-stone-900">
                                  {doc.title}
                                </span>
                                {isArchived && (
                                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                                    Archived
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-stone-500">
                                Updated {new Date(doc.updatedAt).toLocaleString()}
                              </div>
                            </div>
                          </Link>

                          {canEdit && (
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                title={isArchived ? 'Restore document' : 'Archive document'}
                                onClick={() => handleToggleArchive(doc)}
                                className="rounded p-1.5 text-stone-500 transition hover:bg-stone-100 hover:text-stone-900"
                              >
                                {isArchived ? (
                                  <ArchiveRestore className="h-4 w-4" />
                                ) : (
                                  <Archive className="h-4 w-4" />
                                )}
                              </button>
                              <button
                                type="button"
                                title="Delete document"
                                onClick={() => handleDeleteDoc(doc)}
                                className="rounded p-1.5 text-stone-500 transition hover:bg-red-50 hover:text-red-600"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            ) : (
              <section className="mt-6 space-y-6">
                {isOwner && (
                  <div className="rounded-xl border border-stone-200 bg-white p-5">
                    <h2 className="flex items-center gap-2 text-sm font-semibold text-stone-900">
                      <UserPlus className="h-4 w-4" />
                      <span>Add or invite a collaborator</span>
                    </h2>
                    <form onSubmit={handleAddMember} className="mt-3 flex flex-col gap-2 sm:flex-row">
                      <input
                        type="email"
                        required
                        value={inviteEmail}
                        onChange={(e) => setInviteEmail(e.target.value)}
                        placeholder="colleague@example.com"
                        className="flex-1 rounded-md border border-stone-300 px-3 py-2 text-sm outline-none focus:border-stone-900"
                      />
                      <select
                        value={inviteRole}
                        onChange={(e) => setInviteRole(e.target.value as WorkspaceRole)}
                        className="rounded-md border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-stone-900"
                      >
                        {WORKSPACE_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                      <button
                        type="submit"
                        disabled={inviting}
                        className="shrink-0 rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                      >
                        {inviting ? 'Sending…' : 'Add / Invite'}
                      </button>
                    </form>

                    {inviteNotice && (
                      <div className="mt-3 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                        <div>{inviteNotice.message}</div>
                        {inviteNotice.token && (
                          <div className="mt-2 flex items-center gap-2">
                            <code className="flex-1 truncate rounded border border-emerald-200 bg-white px-2 py-1 text-[11px]">
                              {typeof window !== 'undefined'
                                ? `${window.location.origin}/invitations/${inviteNotice.token}`
                                : inviteNotice.token}
                            </code>
                            <button
                              type="button"
                              onClick={() => copyInviteLink(inviteNotice.token!)}
                              className="inline-flex shrink-0 items-center gap-1 rounded border border-emerald-300 bg-white px-2.5 py-1 text-xs font-medium text-emerald-900 hover:bg-emerald-100"
                            >
                              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                              <span>{copied ? 'Copied' : 'Copy'}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white">
                  {members.map((member) => (
                    <div
                      key={member.userId}
                      className="flex items-center justify-between gap-4 px-5 py-3.5"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-stone-900">
                          {member.name}
                          {member.userId === user?.id && (
                            <span className="ml-1.5 text-xs font-normal text-stone-400">(you)</span>
                          )}
                        </div>
                        <div className="truncate text-xs text-stone-500">{member.email}</div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {isOwner ? (
                          <>
                            <select
                              value={member.role}
                              onChange={(e) =>
                                handleRoleChange(member.userId, e.target.value as WorkspaceRole)
                              }
                              className="rounded-md border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 outline-none focus:border-stone-900"
                            >
                              {WORKSPACE_ROLES.map((r) => (
                                <option key={r} value={r}>
                                  {r}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              title="Remove member"
                              onClick={() => handleRemoveMember(member)}
                              className="rounded p-1.5 text-stone-400 transition hover:bg-red-50 hover:text-red-600"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </>
                        ) : (
                          <span className="rounded bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-700">
                            {member.role}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
