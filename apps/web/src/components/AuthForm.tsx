'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { loginSchema, registerSchema } from '@collab-docs/shared';
import { BookOpen } from 'lucide-react';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

interface AuthFormProps {
  mode: 'login' | 'register';
}

export function AuthForm({ mode }: AuthFormProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get('next');
  const safeNext = nextPath && nextPath.startsWith('/') && !nextPath.startsWith('//')
    ? nextPath
    : '/workspaces';

  const { login, register } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'register') {
      const parsed = registerSchema.safeParse({ email, name, password });
      if (!parsed.success) {
        setError(parsed.error.issues[0]?.message ?? 'Invalid registration details');
        return;
      }
      setSubmitting(true);
      try {
        await register(parsed.data.email, parsed.data.name, parsed.data.password);
        router.push(safeNext);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Unable to create account');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid login details');
      return;
    }

    setSubmitting(true);
    try {
      await login(parsed.data.email, parsed.data.password);
      router.push(safeNext);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to sign in');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-md rounded-xl border border-stone-200 bg-white p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-stone-900 text-white">
            <BookOpen className="h-4 w-4" />
          </div>
          <div>
            <div className="font-serif-editorial text-xl font-semibold text-stone-900">
              Collab Docs
            </div>
            <div className="text-xs text-stone-500">Collaborative Docs &amp; Knowledge Hub</div>
          </div>
        </div>

        <h1 className="font-serif-editorial text-2xl font-semibold tracking-tight text-stone-900">
          {mode === 'login' ? 'Sign in to your workspace' : 'Create your account'}
        </h1>
        <p className="mt-1 text-sm text-stone-500">
          {mode === 'login'
            ? 'Collaborate in real time with your team.'
            : 'Start editing shared documents with live presence.'}
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {mode === 'register' && (
            <div>
              <label htmlFor="name" className="mb-1 block text-xs font-medium text-stone-700">
                Full name
              </label>
              <input
                id="name"
                type="text"
                autoComplete="name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Alice Morgan"
                className="w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-stone-900"
              />
            </div>
          )}

          <div>
            <label htmlFor="email" className="mb-1 block text-xs font-medium text-stone-700">
              Email address
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="alice@example.com"
              className="w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-stone-900"
            />
          </div>

          <div>
            <label htmlFor="password" className="mb-1 block text-xs font-medium text-stone-700">
              Password
            </label>
            <input
              id="password"
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === 'register' ? 'At least 8 characters' : 'Your password'}
              className="w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-stone-900"
            />
          </div>

          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-stone-800 disabled:opacity-50"
          >
            {submitting
              ? mode === 'login'
                ? 'Signing in…'
                : 'Creating account…'
              : mode === 'login'
                ? 'Sign in'
                : 'Create account'}
          </button>
        </form>

        <div className="mt-6 text-center text-xs text-stone-500">
          {mode === 'login' ? (
            <>
              Don&apos;t have an account?{' '}
              <Link
                href={nextPath ? `/register?next=${encodeURIComponent(nextPath)}` : '/register'}
                className="font-medium text-stone-900 underline underline-offset-2"
              >
                Create one
              </Link>
            </>
          ) : (
            <>
              Already have an account?{' '}
              <Link
                href={nextPath ? `/login?next=${encodeURIComponent(nextPath)}` : '/login'}
                className="font-medium text-stone-900 underline underline-offset-2"
              >
                Sign in
              </Link>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
