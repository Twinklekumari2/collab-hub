'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createWorkspaceSchema } from '@collab-docs/shared';
import { ArrowRight, FolderOpen, Pencil, Plus, Trash2 } from 'lucide-react';
import { apiRequest, ApiError, type WorkspaceSummary } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { AppHeader } from '@/components/AppHeader';

export default function WorkspacesPage() {
  const { user, isLoading } = useAuth();
  const router = useRouter();

  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  const loadWorkspaces = useCallback(async () => {
    try {
      const data = await apiRequest<{ workspaces: WorkspaceSummary[] }>('/api/workspaces');
      setWorkspaces(data.workspaces);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load workspaces');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isLoading) return;
    if (!user) {
      router.replace('/login');
      return;
    }
    void loadWorkspaces();
  }, [user, isLoading, router, loadWorkspaces]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsed = createWorkspaceSchema.safeParse({ name: newName });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid workspace name');
      return;
    }

    setCreating(true);
    try {
      const data = await apiRequest<{ workspace: WorkspaceSummary }>('/api/workspaces', {
        method: 'POST',
        body: { name: parsed.data.name },
      });
      setWorkspaces((prev) => [...prev, data.workspace]);
      setNewName('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create workspace');
    } finally {
      setCreating(false);
    }
  };

  const handleRename = async (workspaceId: string) => {
    setError(null);
    const parsed = createWorkspaceSchema.safeParse({ name: editingName });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid workspace name');
      return;
    }
    try {
      const data = await apiRequest<{ workspace: WorkspaceSummary }>(
        `/api/workspaces/${workspaceId}`,
        { method: 'PATCH', body: { name: parsed.data.name } },
      );
      setWorkspaces((prev) => prev.map((w) => (w.id === workspaceId ? data.workspace : w)));
      setEditingId(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not rename workspace');
    }
  };

  const handleDelete = async (workspace: WorkspaceSummary) => {
    if (!window.confirm(`Delete "${workspace.name}" and all of its documents?`)) return;
    setError(null);
    try {
      await apiRequest(`/api/workspaces/${workspace.id}`, { method: 'DELETE' });
      setWorkspaces((prev) => prev.filter((w) => w.id !== workspace.id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete workspace');
    }
  };

  return (
    <div className="min-h-screen bg-[#fafaf9]">
      <AppHeader breadcrumbs={[{ label: 'Workspaces' }]} />

      <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <div className="flex flex-col justify-between gap-4 border-b border-stone-200 pb-6 sm:flex-row sm:items-end">
          <div>
            <h1 className="font-serif-editorial text-3xl font-semibold tracking-tight text-stone-900">
              Your workspaces
            </h1>
            <p className="mt-1 text-sm text-stone-500">
              Select a workspace to manage documents, members, and real-time editing.
            </p>
          </div>
        </div>

        <form onSubmit={handleCreate} className="mt-6 flex gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="New workspace name (e.g. Engineering Hub)"
            className="flex-1 rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none focus:border-stone-900"
          />
          <button
            type="submit"
            disabled={creating || !newName.trim()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-stone-800 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            <span>Create</span>
          </button>
        </form>

        {error && (
          <div className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        <div className="mt-6 space-y-3">
          {loading ? (
            <div className="rounded-xl border border-stone-200 bg-white p-8 text-center text-sm text-stone-500">
              Loading workspaces…
            </div>
          ) : workspaces.length === 0 ? (
            <div className="rounded-xl border border-dashed border-stone-300 bg-white p-10 text-center">
              <FolderOpen className="mx-auto h-8 w-8 text-stone-300" />
              <p className="mt-3 text-sm font-medium text-stone-800">No workspaces yet</p>
              <p className="mt-1 text-xs text-stone-500">
                Create your first workspace above to start writing together.
              </p>
            </div>
          ) : (
            workspaces.map((ws) => (
              <div
                key={ws.id}
                className="flex items-center justify-between gap-4 rounded-xl border border-stone-200 bg-white p-4 transition hover:border-stone-300"
              >
                {editingId === ws.id ? (
                  <div className="flex flex-1 items-center gap-2">
                    <input
                      type="text"
                      value={editingName}
                      onChange={(e) => setEditingName(e.target.value)}
                      autoFocus
                      className="flex-1 rounded-md border border-stone-300 px-2.5 py-1.5 text-sm outline-none focus:border-stone-900"
                    />
                    <button
                      type="button"
                      onClick={() => handleRename(ws.id)}
                      className="rounded-md bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="rounded-md border border-stone-200 px-3 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-50"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <>
                    <Link
                      href={`/workspaces/${ws.id}`}
                      className="flex min-w-0 flex-1 items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-serif-editorial text-lg font-semibold text-stone-900">
                          {ws.name}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-xs text-stone-500">
                          <span className="rounded bg-stone-100 px-1.5 py-0.5 font-medium text-stone-700">
                            {ws.role}
                          </span>
                          <span>
                            Created {new Date(ws.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                      </div>
                      <ArrowRight className="h-4 w-4 shrink-0 text-stone-400" />
                    </Link>

                    {ws.role === 'OWNER' && (
                      <div className="flex shrink-0 items-center gap-1 border-l border-stone-100 pl-3">
                        <button
                          type="button"
                          title="Rename workspace"
                          onClick={() => {
                            setEditingId(ws.id);
                            setEditingName(ws.name);
                          }}
                          className="rounded p-1.5 text-stone-500 transition hover:bg-stone-100 hover:text-stone-900"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          title="Delete workspace"
                          onClick={() => handleDelete(ws)}
                          className="rounded p-1.5 text-stone-500 transition hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            ))
          )}
        </div>
      </main>
    </div>
  );
}
