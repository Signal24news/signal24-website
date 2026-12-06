'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArticleCard } from '@/components/ArticleCard';
import type { Article } from '@/lib/types';

export function SearchClient() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const q = (searchParams.get('q') ?? '').trim();
  const [input, setInput] = useState(q);
  const [articles, setArticles] = useState<Article[] | null>(null);

  useEffect(() => {
    setInput(q);
  }, [q]);

  useEffect(() => {
    let active = true;
    fetch('/search-index.json')
      .then((res) => (res.ok ? res.json() : []))
      .then((data: Article[]) => {
        if (active) setArticles(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (active) setArticles([]);
      });
    return () => {
      active = false;
    };
  }, []);

  const results = useMemo(() => {
    if (!q || !articles) return [];
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    return articles.filter((a) => {
      const hay = `${a.title} ${a.excerpt} ${a.author} ${a.tags?.join(' ') ?? ''} ${a.body}`.toLowerCase();
      return terms.every((term) => hay.includes(term));
    });
  }, [q, articles]);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = input.trim();
    router.push(trimmed ? `/search?q=${encodeURIComponent(trimmed)}` : '/search');
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-10">
      <header className="mb-8">
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-brand">Search</p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight md:text-4xl">
          {q ? <>Results for “{q}”</> : 'Search Signal 24'}
        </h1>
        <form onSubmit={onSubmit} action="/search" method="get" className="mt-5 flex max-w-xl gap-2" role="search">
          <input
            name="q"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            type="search"
            placeholder="Search news, topics, authors…"
            className="flex-1 rounded-md border border-neutral-200 bg-white px-4 py-2.5 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/30 dark:border-neutral-800 dark:bg-neutral-900"
          />
          <button
            type="submit"
            className="rounded-md bg-brand px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-600"
          >
            Search
          </button>
        </form>
      </header>

      {!q ? (
        <p className="text-sm text-neutral-500">
          Enter a query above. Tip: try a topic, a place, or an author.
        </p>
      ) : articles === null ? (
        <p className="text-sm text-neutral-500">Searching Signal 24 archive…</p>
      ) : results.length === 0 ? (
        <div className="rounded-lg border border-dashed border-neutral-300 p-10 text-center text-sm text-neutral-500 dark:border-neutral-700">
          No stories matched “{q}”. Try a broader term, or{' '}
          <Link href="/" className="text-brand underline">
            browse the homepage
          </Link>
          .
        </div>
      ) : (
        <>
          <p className="mb-5 text-sm text-neutral-500">
            {results.length} {results.length === 1 ? 'result' : 'results'}.
          </p>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {results.map((a) => (
              <ArticleCard key={a.slug} article={a} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
