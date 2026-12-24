import type { Metadata } from 'next';
import { AuthProvider } from '@/lib/auth-context';
import './globals.css';

export const metadata: Metadata = {
  title: 'Collab Docs — Collaborative Knowledge Hub',
  description: 'Real-time collaborative documentation workspace.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#fafaf9] text-stone-900">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
