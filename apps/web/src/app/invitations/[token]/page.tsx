'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { CheckCircle2, MailOpen } from 'lucide-react';
import { apiRequest, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { AppHeader } from '@/components/AppHeader';

export default function AcceptInvitationPage() {
  const params = useParams<{ token: string }>();
  const token = params.token;
  const router = useRouter();
  const { user, isLoading } = useAuth();

  const [status, setStatus] = useState<'idle' | 'accepting' | 'accepted' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState<{ id: string; name: string; role: string } | null>(null);

  useEffect(() => {
    if (isLoading) return;
    if (!user) {
      router.replace(`/login?next=${encodeURIComponent(`/invitations/${token}`)}`);
    }
  }, [user, isLoading, router, token]);

  const handleAccept = async () => {
    setStatus('accepting');
    setError(null);
    try {
      const data = await apiRequest<{ workspace: { id: string; name: string; role: string } }>(
        `/api/invitations/${encodeURIComponent(token)}/accept`,
        { method: 'POST' },
      );
      setWorkspace(data.workspace);
      setStatus('accepted');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not accept invitation');
      setStatus('error');
    }
  };

  return (
    <div className="min-h-screen bg-[#fafaf9]">
      <AppHeader breadcrumbs={[{ label: 'Invitation' }]} />
      <main className="mx-auto max-w-lg px-4 py-16">
        <div className="rounded-xl border border-stone-200 bg-white p-8 shadow-sm">
          {status === 'accepted' && workspace ? (
            <div className="text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
              <h1 className="mt-4 font-serif-editorial text-2xl font-semibold text-stone-900">
                Welcome to {workspace.name}
              </h1>
              <p className="mt-2 text-sm text-stone-600">
                You joined as <span className="font-medium">{workspace.role}</span>.
              </p>
              <Link
                href={`/workspaces/${workspace.id}`}
                className="mt-6 inline-flex items-center rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800"
              >
                Open workspace
              </Link>
            </div>
          ) : (
            <div>
              <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-lg bg-stone-100 text-stone-700">
                <MailOpen className="h-5 w-5" />
              </div>
              <h1 className="font-serif-editorial text-2xl font-semibold text-stone-900">
                Workspace invitation
              </h1>
              <p className="mt-1 text-sm text-stone-600">
                Accept this invitation to join the workspace as a collaborator.
              </p>

              {error && (
                <div className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {error}
                </div>
              )}

              <div className="mt-6 flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleAccept}
                  disabled={status === 'accepting' || isLoading || !user}
                  className="rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-stone-800 disabled:opacity-50"
                >
                  {status === 'accepting' ? 'Joining…' : 'Accept invitation'}
                </button>
                <Link
                  href="/workspaces"
                  className="rounded-md border border-stone-200 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50"
                >
                  Cancel
                </Link>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
