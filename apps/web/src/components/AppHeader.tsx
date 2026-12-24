'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BookOpen, LogOut } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';

interface AppHeaderProps {
  breadcrumbs?: Array<{ label: string; href?: string }>;
}

export function AppHeader({ breadcrumbs = [] }: AppHeaderProps) {
  const { user, logout } = useAuth();
  const router = useRouter();

  const handleLogout = async () => {
    await logout();
    router.push('/login');
  };

  return (
    <header className="sticky top-0 z-20 h-14 border-b border-stone-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex h-full max-w-7xl items-center justify-between px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <Link
            href="/workspaces"
            className="flex shrink-0 items-center gap-2 font-serif-editorial text-lg font-semibold text-stone-900"
          >
            <BookOpen className="h-4 w-4 text-stone-800" />
            <span>Collab Docs</span>
          </Link>

          {breadcrumbs.map((crumb, idx) => (
            <div key={idx} className="flex min-w-0 items-center gap-2">
              <span className="text-stone-300">/</span>
              {crumb.href ? (
                <Link
                  href={crumb.href}
                  className="truncate text-stone-600 transition hover:text-stone-900"
                >
                  {crumb.label}
                </Link>
              ) : (
                <span className="truncate font-medium text-stone-900">{crumb.label}</span>
              )}
            </div>
          ))}
        </div>

        {user && (
          <div className="flex shrink-0 items-center gap-3">
            <div className="hidden text-right sm:block">
              <div className="text-xs font-medium text-stone-900">{user.name}</div>
              <div className="text-[11px] text-stone-500">{user.email}</div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-md border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 transition hover:bg-stone-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign out</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
