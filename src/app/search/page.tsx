import { Suspense } from 'react';
import type { Metadata } from 'next';
import { SearchClient } from './SearchClient';

export const metadata: Metadata = {
  title: 'Search',
  description: 'Search Signal 24 for news, analysis, and live coverage.',
  alternates: { canonical: '/search' },
};

export default function SearchPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-7xl px-4 py-10">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-brand">Search</p>
          <h1 className="mt-2 text-3xl font-extrabold tracking-tight md:text-4xl">Search Signal 24</h1>
        </div>
      }
    >
      <SearchClient />
    </Suspense>
  );
}
