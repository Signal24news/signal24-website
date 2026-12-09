'use client';

import Link from 'next/link';
import { useEffect, useState, useCallback } from 'react';
import { CATEGORIES } from '@/lib/constants';
import { formatDate } from '@/lib/format';
import type { Article } from '@/lib/types';

import { isFreshBreaking } from './BreakingBadge';

const AUTO_SLIDE_MS = 4800;

export function BreakingTicker({
  items,
  isBreaking = false,
}: {
  items: Article[];
  isBreaking?: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [nowMs, setNowMs] = useState<number | null>(null);

  const total = items.length;
  const safeIndex = total > 0 ? index % total : 0;

  const next = useCallback(() => {
    if (total <= 1) return;
    setIndex((prev) => (prev + 1) % total);
  }, [total]);

  const prev = useCallback(() => {
    if (total <= 1) return;
    setIndex((prev) => (prev - 1 + total) % total);
  }, [total]);

  useEffect(() => {
    setNowMs(Date.now());
    const clock = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(clock);
  }, []);

  useEffect(() => {
    if (paused || total <= 1) return;
    const timer = setInterval(next, AUTO_SLIDE_MS);
    return () => clearInterval(timer);
  }, [paused, total, next]);

  if (!total) return null;

  const itemIsBreaking = (a: Article | undefined) =>
    Boolean(a?.breaking) && (nowMs === null || isFreshBreaking(a?.breaking, a!.date, nowMs));

  const current = items[safeIndex];
  const currentIsBreaking = itemIsBreaking(current);

  return (
    <section
      aria-label="Breaking and latest news headlines"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className={`relative overflow-hidden border-b text-white transition-colors duration-300 ${
        currentIsBreaking
          ? 'border-red-800/80 bg-gradient-to-r from-[#8B1111] via-[#B91C1C] to-[#7F1D1D]'
          : 'border-[#16224A] bg-gradient-to-r from-[#0A1128] via-[#0E1733] to-[#132046]'
      }`}
    >
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-2 sm:px-4">
        {/* Dynamic Mode Pill: switches automatically between BREAKING (Red) and LATEST (Brand Blue) */}
        <div className="flex shrink-0 items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-[0.12em] shadow-sm transition-colors duration-300 ${
              currentIsBreaking
                ? 'bg-white text-red-700'
                : isBreaking
                  ? 'bg-brand-600 text-white'
                  : 'bg-brand-600 text-white'
            }`}
          >
            <span className="relative flex h-2 w-2">
              <span
                className={`absolute inset-0 animate-ping rounded-full ${
                  currentIsBreaking ? 'bg-red-600/80' : 'bg-white/75'
                }`}
              />
              <span
                className={`relative h-2 w-2 rounded-full ${
                  currentIsBreaking ? 'bg-red-600' : 'bg-white'
                }`}
              />
            </span>
            {currentIsBreaking ? 'Breaking' : 'Latest'}
          </span>

          {/* Slide counter pill on tablet/desktop */}
          {total > 1 && (
            <span className="hidden rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white/80 sm:inline-block">
              {safeIndex + 1}/{total}
            </span>
          )}
        </div>

        {/* All slides rendered in the DOM as real crawlable <a> links for Googlebot */}
        <div className="relative min-w-0 flex-1 overflow-hidden">
          {items.map((article, i) => {
            const active = i === safeIndex;
            const catName =
              CATEGORIES.find((c) => c.slug === article.category)?.name ?? article.category;
            return (
              <div
                key={article.slug}
                aria-hidden={!active}
                className={
                  active
                    ? 'flex items-center gap-2.5 transition-all duration-300 ease-out opacity-100 translate-y-0'
                    : 'pointer-events-none absolute inset-0 flex items-center gap-2.5 opacity-0 -translate-y-2'
                }
              >
                <span className="hidden shrink-0 rounded bg-white/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white/90 md:inline-block">
                  {catName}
                </span>
                <Link
                  href={`/article/${article.slug}`}
                  tabIndex={active ? 0 : -1}
                  className="truncate text-[13.5px] font-semibold tracking-tight text-white hover:underline sm:text-sm"
                >
                  {article.title}
                </Link>
                <time
                  dateTime={article.date}
                  className="hidden shrink-0 text-[11px] font-medium text-white/70 lg:inline"
                >
                  · {formatDate(article.date)}
                </time>
              </div>
            );
          })}
        </div>

        {/* Dot indicators + Prev/Next navigation buttons */}
        {total > 1 && (
          <div className="flex shrink-0 items-center gap-1.5">
            <div className="mr-1 hidden items-center gap-1 md:flex" role="tablist" aria-label="Headline slides">
              {items.map((a, i) => {
                const active = i === safeIndex;
                return (
                  <button
                    key={a.slug}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-label={`Show headline ${i + 1}: ${a.title}`}
                    onClick={() => setIndex(i)}
                    className={`h-1.5 rounded-full transition-all ${
                      active
                        ? 'w-4 bg-white'
                        : itemIsBreaking(a)
                          ? 'w-1.5 bg-red-300/70 hover:bg-white/80'
                          : 'w-1.5 bg-white/35 hover:bg-white/75'
                    }`}
                  />
                );
              })}
            </div>

            <button
              type="button"
              onClick={prev}
              aria-label="Previous headline"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-white/10 text-white/90 transition hover:bg-white/20"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M15 18l-6-6 6-6"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            <button
              type="button"
              onClick={next}
              aria-label="Next headline"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-white/10 text-white/90 transition hover:bg-white/20"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M9 18l6-6-6-6"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

