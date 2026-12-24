import { Suspense } from 'react';
import { AuthForm } from '@/components/AuthForm';

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center text-sm text-stone-500">Loading…</div>}>
      <AuthForm mode="register" />
    </Suspense>
  );
}
