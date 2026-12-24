'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import type { WorkspaceRole } from '@collab-docs/shared';
import { Sparkles } from 'lucide-react';
import {
  apiRequest,
  ApiError,
  type DocumentDetail,
  type WorkspaceSummary,
} from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { AppHeader } from '@/components/AppHeader';
import { CollaborativeEditor } from '@/components/CollaborativeEditor';

export default function DocumentEditorPage() {
  const params = useParams<{ workspaceId: string; documentId: string }>();
  const { workspaceId, documentId } = params;
  const router = useRouter();
  const { user, isLoading } = useAuth();

  const [workspace, setWorkspace] = useState<WorkspaceSummary | null>(null);
  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [role, setRole] = useState<WorkspaceRole>('VIEWER');
  const [title, setTitle] = useState('');
  const [savingTitle, setSavingTitle] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadDocument = useCallback(async () => {
    setError(null);
    try {
      const [wsRes, docRes] = await Promise.all([
        apiRequest<{ workspace: WorkspaceSummary }>(`/api/workspaces/${workspaceId}`),
        apiRequest<{ document: DocumentDetail; role: WorkspaceRole }>(
          `/api/workspaces/${workspaceId}/documents/${documentId}`,
        ),
      ]);
      setWorkspace(wsRes.workspace);
      setDoc(docRes.document);
      setRole(docRes.role);
      setTitle(docRes.document.title);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Document could not be loaded');
    } finally {
      setLoading(false);
    }
  }, [workspaceId, documentId]);

  useEffect(() => {
    if (isLoading) return;
    if (!user) {
      router.replace('/login');
      return;
    }
    void loadDocument();
  }, [user, isLoading, router, loadDocument]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, []);

  const persistTitle = useCallback(
    async (nextTitle: string) => {
      const trimmed = nextTitle.trim();
      if (!trimmed) return;
      setSavingTitle(true);
      try {
        const res = await apiRequest<{ document: DocumentDetail }>(
          `/api/workspaces/${workspaceId}/documents/${documentId}`,
          { method: 'PATCH', body: { title: trimmed } },
        );
        setDoc(res.document);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Failed to save title');
      } finally {
        setSavingTitle(false);
      }
    },
    [workspaceId, documentId],
  );

  const handleTitleChange = (value: string) => {
    setTitle(value);
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      void persistTitle(value);
    }, 600);
  };

  const canEdit = role === 'OWNER' || role === 'EDITOR';

  return (
    <div className="min-h-screen bg-[#fafaf9]">
      <AppHeader
        breadcrumbs={[
          { label: 'Workspaces', href: '/workspaces' },
          { label: workspace?.name ?? 'Workspace', href: `/workspaces/${workspaceId}` },
          { label: title || doc?.title || 'Document' },
        ]}
      />

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        {loading ? (
          <div className="rounded-xl border border-stone-200 bg-white p-10 text-center text-sm text-stone-500">
            Loading document…
          </div>
        ) : !doc || !user ? (
          <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
            {error ?? 'Document not found.'}{' '}
            <Link href={`/workspaces/${workspaceId}`} className="font-medium underline">
              Back to workspace
            </Link>
          </div>
        ) : doc.archivedAt ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
            This document is archived and cannot be edited. Restore it from the{' '}
            <Link href={`/workspaces/${workspaceId}`} className="font-medium underline">
              workspace page
            </Link>{' '}
            to resume live collaboration.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* Editor column (2/3) */}
            <div className="space-y-4 lg:col-span-2">
              <div className="flex items-center gap-3">
                <input
                  type="text"
                  value={title}
                  readOnly={!canEdit}
                  onChange={(e) => handleTitleChange(e.target.value)}
                  onBlur={() => void persistTitle(title)}
                  placeholder="Untitled document"
                  className="min-w-0 flex-1 bg-transparent font-serif-editorial text-3xl font-semibold tracking-tight text-stone-900 outline-none placeholder:text-stone-300"
                />
                <span className="shrink-0 rounded bg-stone-200/70 px-2 py-0.5 text-[11px] font-semibold text-stone-700">
                  {role}
                </span>
                {savingTitle && (
                  <span className="shrink-0 text-[11px] text-stone-400">Saving…</span>
                )}
              </div>

              {error && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {error}
                </div>
              )}

              <CollaborativeEditor
                documentId={doc.id}
                user={user}
                initialRole={role}
                onRoleChanged={setRole}
              />
            </div>

            {/* AI sidebar placeholder (1/3) */}
            <aside className="lg:col-span-1">
              <div className="sticky top-20 rounded-xl border border-stone-200 bg-white p-5">
                <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
                  <Sparkles className="h-4 w-4 text-stone-700" />
                  <span>AI Assistant</span>
                  <span className="ml-auto rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium text-stone-500">
                    Sprint 5
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-stone-500">
                  Ask questions grounded in your workspace docs with cited sources, summaries,
                  and inline writing actions. RAG indexing arrives in Sprint 4 and streaming
                  chat in Sprint 5.
                </p>
                <div className="mt-4 rounded-lg border border-dashed border-stone-200 bg-stone-50 px-3 py-6 text-center text-[11px] text-stone-400">
                  Chat &amp; citations panel coming soon
                </div>
              </div>
            </aside>
          </div>
        )}
      </main>
    </div>
  );
}
