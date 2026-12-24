'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { getCollaboratorColor, type WorkspaceRole } from '@collab-docs/shared';
import { HocuspocusProvider } from '@hocuspocus/provider';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import Placeholder from '@tiptap/extension-placeholder';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  Bold,
  Code,
  Code2,
  Eye,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Minus,
  Quote,
  Redo2,
  Strikethrough,
  Undo2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';
import { COLLAB_WS_URL, getAccessToken, refreshAccessToken, type AuthUser } from '@/lib/api';

interface CollaboratorPresence {
  clientId: number;
  id?: string;
  name: string;
  color: string;
  role?: WorkspaceRole;
}

interface CollaborativeEditorProps {
  documentId: string;
  user: AuthUser;
  initialRole: WorkspaceRole;
  onRoleChanged?: (role: WorkspaceRole) => void;
}

interface CollabSession {
  ydoc: Y.Doc;
  provider: HocuspocusProvider;
  persistence: IndexeddbPersistence;
}

export function CollaborativeEditor({
  documentId,
  user,
  initialRole,
  onRoleChanged,
}: CollaborativeEditorProps) {
  const [session, setSession] = useState<CollabSession | null>(null);
  const [role, setRole] = useState<WorkspaceRole>(initialRole);
  const [status, setStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const [synced, setSynced] = useState(false);
  const [localLoaded, setLocalLoaded] = useState(false);
  const [unsyncedChanges, setUnsyncedChanges] = useState(0);
  const [simulatedOffline, setSimulatedOffline] = useState(false);
  const [browserOffline, setBrowserOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [authError, setAuthError] = useState<string | null>(null);
  const [collaborators, setCollaborators] = useState<CollaboratorPresence[]>([]);

  const userColor = useMemo(() => getCollaboratorColor(user.id), [user.id]);

  useEffect(() => {
    setRole(initialRole);
  }, [initialRole]);

  useEffect(() => {
    const onOnline = () => setBrowserOffline(false);
    const onOffline = () => setBrowserOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    const ydoc = new Y.Doc();
    const persistence = new IndexeddbPersistence(`collab-docs:${documentId}`, ydoc);

    persistence.on('synced', () => {
      setLocalLoaded(true);
    });

    const provider = new HocuspocusProvider({
      url: `${COLLAB_WS_URL}/collab`,
      name: documentId,
      document: ydoc,
      token: async () => {
        const existing = getAccessToken();
        if (existing) return existing;
        const refreshed = await refreshAccessToken();
        return refreshed?.accessToken ?? '';
      },
      onStatus({ status: nextStatus }) {
        setStatus(nextStatus);
        if (nextStatus === 'disconnected') {
          setSynced(false);
        }
      },
      onSynced({ state }) {
        setSynced(state);
      },
      onUnsyncedChanges({ number }) {
        setUnsyncedChanges(number);
      },
      async onAuthenticationFailed({ reason }) {
        // Attempt one token refresh if the JWT expired while editing.
        const refreshed = await refreshAccessToken();
        if (refreshed) {
          provider.sendToken();
          return;
        }
        setAuthError(reason || 'Authentication failed for this document.');
      },
      onStateless({ payload }) {
        try {
          const msg = JSON.parse(payload) as { type?: string; role?: WorkspaceRole };
          if (msg.type === 'role_changed' && msg.role) {
            setRole(msg.role);
            onRoleChanged?.(msg.role);
          }
        } catch {
          // Ignore unknown stateless payloads.
        }
      },
      onClose({ event }) {
        if (event.code === 4403 || event.reason === 'Membership revoked') {
          setAuthError('Your access to this workspace was revoked.');
        }
      },
      onAwarenessUpdate({ states }) {
        const byUser = new Map<string, CollaboratorPresence>();
        for (const state of states) {
          const u = state.user as
            | { id?: string; name?: string; color?: string; role?: WorkspaceRole }
            | undefined;
          if (!u?.name) continue;
          const key = u.id ?? `${state.clientId}`;
          byUser.set(key, {
            clientId: state.clientId,
            id: u.id,
            name: u.name,
            color: u.color ?? '#57534e',
            role: u.role,
          });
        }
        setCollaborators(Array.from(byUser.values()));
      },
    });

    setSession({ ydoc, provider, persistence });

    return () => {
      provider.destroy();
      void persistence.destroy();
      ydoc.destroy();
      setSession(null);
    };
  }, [documentId, onRoleChanged]);

  // Toggle manual offline simulation to test offline edits + CRDT reconnect merge.
  const toggleOffline = () => {
    if (!session) return;
    if (simulatedOffline) {
      setSimulatedOffline(false);
      session.provider.connect();
    } else {
      setSimulatedOffline(true);
      session.provider.disconnect();
    }
  };

  if (authError) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
        <p className="font-medium">Unable to connect to document</p>
        <p className="mt-1 text-xs">{authError}</p>
        <Link
          href="/workspaces"
          className="mt-4 inline-block text-xs font-medium underline underline-offset-2"
        >
          Back to workspaces
        </Link>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="rounded-xl border border-stone-200 bg-white p-10 text-center text-sm text-stone-500">
        Preparing collaborative editor…
      </div>
    );
  }

  const isOffline = simulatedOffline || browserOffline || status === 'disconnected';
  const statusLabel = isOffline
    ? unsyncedChanges > 0
      ? `Offline · ${unsyncedChanges} pending`
      : 'Offline (cached locally)'
    : status === 'connecting'
      ? 'Connecting…'
      : synced && unsyncedChanges === 0
        ? 'Saved'
        : 'Syncing…';

  return (
    <div className="space-y-3">
      {/* Status & presence bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-stone-200 bg-white px-3.5 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span
            className={`inline-flex items-center gap-1.5 font-medium ${
              isOffline
                ? 'text-amber-700'
                : synced && unsyncedChanges === 0
                  ? 'text-emerald-700'
                  : 'text-stone-600'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                isOffline
                  ? 'bg-amber-500'
                  : synced && unsyncedChanges === 0
                    ? 'bg-emerald-500'
                    : 'animate-pulse bg-stone-400'
              }`}
            />
            {statusLabel}
          </span>

          {localLoaded && isOffline && (
            <span className="text-[11px] text-stone-400">IndexedDB active</span>
          )}

          <button
            type="button"
            onClick={toggleOffline}
            className="inline-flex items-center gap-1 rounded border border-stone-200 px-2 py-0.5 text-[11px] font-medium text-stone-600 transition hover:bg-stone-50 hover:text-stone-900"
          >
            {simulatedOffline ? (
              <>
                <Wifi className="h-3 w-3 text-emerald-600" />
                <span>Reconnect</span>
              </>
            ) : (
              <>
                <WifiOff className="h-3 w-3 text-stone-500" />
                <span>Go offline</span>
              </>
            )}
          </button>
        </div>

        {/* Active collaborators / live presence */}
        <div className="flex items-center gap-1.5">
          {collaborators.map((c) => (
            <div
              key={c.id ?? c.clientId}
              title={`${c.name}${c.role ? ` (${c.role})` : ''}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-stone-50 px-2 py-0.5 text-[11px] text-stone-700"
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: c.color }}
              />
              <span className="max-w-[100px] truncate">{c.name}</span>
            </div>
          ))}
        </div>
      </div>

      {role === 'VIEWER' && (
        <div className="flex items-center gap-2 rounded-lg border border-stone-200 bg-stone-100 px-3.5 py-2 text-xs text-stone-700">
          <Eye className="h-3.5 w-3.5 shrink-0 text-stone-500" />
          <span>
            <strong>Read-only mode.</strong> You have <code>VIEWER</code> access — edits are blocked
            on both client and server.
          </span>
        </div>
      )}

      <EditorCanvas
        ydoc={session.ydoc}
        provider={session.provider}
        user={user}
        userColor={userColor}
        role={role}
      />
    </div>
  );
}

interface EditorCanvasProps {
  ydoc: Y.Doc;
  provider: HocuspocusProvider;
  user: AuthUser;
  userColor: string;
  role: WorkspaceRole;
}

function EditorCanvas({ ydoc, provider, user, userColor, role }: EditorCanvasProps) {
  const isEditable = role !== 'VIEWER';

  const editor = useEditor({
    immediatelyRender: false,
    editable: isEditable,
    extensions: [
      StarterKit.configure({
        undoRedo: false,
      }),
      Placeholder.configure({
        placeholder: isEditable
          ? 'Start writing… changes sync in real time across everyone in this document.'
          : 'This document is empty.',
      }),
      Collaboration.configure({
        document: ydoc,
        field: 'default',
      }),
      CollaborationCaret.configure({
        provider,
        user: {
          id: user.id,
          name: user.name,
          color: userColor,
          role,
        },
      }),
    ],
  });

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(isEditable);
  }, [editor, isEditable]);

  useEffect(() => {
    if (!editor) return;
    provider.setAwarenessField('user', {
      id: user.id,
      name: user.name,
      color: userColor,
      role,
    });
  }, [editor, provider, user.id, user.name, userColor, role]);

  const toolbarBtn = (active: boolean) =>
    `rounded p-1.5 transition ${
      active
        ? 'bg-stone-900 text-white'
        : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
    } disabled:opacity-30`;

  return (
    <div className="overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm">
      {isEditable && editor && (
        <div className="flex flex-wrap items-center gap-0.5 border-b border-stone-200 bg-stone-50/70 px-3 py-1.5">
          <button
            type="button"
            title="Bold"
            onClick={() => editor.chain().focus().toggleBold().run()}
            className={toolbarBtn(editor.isActive('bold'))}
          >
            <Bold className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Italic"
            onClick={() => editor.chain().focus().toggleItalic().run()}
            className={toolbarBtn(editor.isActive('italic'))}
          >
            <Italic className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Strikethrough"
            onClick={() => editor.chain().focus().toggleStrike().run()}
            className={toolbarBtn(editor.isActive('strike'))}
          >
            <Strikethrough className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Inline code"
            onClick={() => editor.chain().focus().toggleCode().run()}
            className={toolbarBtn(editor.isActive('code'))}
          >
            <Code className="h-4 w-4" />
          </button>

          <div className="mx-1.5 h-5 w-px bg-stone-200" />

          <button
            type="button"
            title="Heading 1"
            onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
            className={toolbarBtn(editor.isActive('heading', { level: 1 }))}
          >
            <Heading1 className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Heading 2"
            onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
            className={toolbarBtn(editor.isActive('heading', { level: 2 }))}
          >
            <Heading2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Heading 3"
            onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
            className={toolbarBtn(editor.isActive('heading', { level: 3 }))}
          >
            <Heading3 className="h-4 w-4" />
          </button>

          <div className="mx-1.5 h-5 w-px bg-stone-200" />

          <button
            type="button"
            title="Bullet list"
            onClick={() => editor.chain().focus().toggleBulletList().run()}
            className={toolbarBtn(editor.isActive('bulletList'))}
          >
            <List className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Ordered list"
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
            className={toolbarBtn(editor.isActive('orderedList'))}
          >
            <ListOrdered className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Blockquote"
            onClick={() => editor.chain().focus().toggleBlockquote().run()}
            className={toolbarBtn(editor.isActive('blockquote'))}
          >
            <Quote className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Code block"
            onClick={() => editor.chain().focus().toggleCodeBlock().run()}
            className={toolbarBtn(editor.isActive('codeBlock'))}
          >
            <Code2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Horizontal rule"
            onClick={() => editor.chain().focus().setHorizontalRule().run()}
            className={toolbarBtn(false)}
          >
            <Minus className="h-4 w-4" />
          </button>

          <div className="mx-1.5 h-5 w-px bg-stone-200" />

          <button
            type="button"
            title="Undo"
            onClick={() => editor.chain().focus().undo().run()}
            disabled={!editor.can().undo()}
            className={toolbarBtn(false)}
          >
            <Undo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Redo"
            onClick={() => editor.chain().focus().redo().run()}
            disabled={!editor.can().redo()}
            className={toolbarBtn(false)}
          >
            <Redo2 className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="px-6 py-6 sm:px-10 sm:py-8">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}
