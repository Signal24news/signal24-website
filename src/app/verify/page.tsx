import { Suspense } from 'react';
import type { Metadata } from 'next';
import { VerifyClient } from './VerifyClient';

export const metadata: Metadata = {
  title: 'Verify a certificate',
  description:
    'Check that a Signal 24 internship or programme certificate is genuine by entering its certificate ID.',
  alternates: { canonical: '/verify' },
};

export default function VerifyPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-2xl px-4 py-14 md:py-20">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-brand">Certificates</p>
          <h1 className="mt-2 text-3xl font-extrabold tracking-tight md:text-4xl">Verify a certificate</h1>
        </div>
      }
    >
      <VerifyClient />
    </Suspense>
  );
}
