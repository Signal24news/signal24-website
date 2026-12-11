'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

type Props = {
  compact?: boolean;
};

export function SignalCheckBanner({ compact = false }: Props) {
  const [claim, setClaim] = useState('');
  const router = useRouter();

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = claim.trim();
    if (!trimmed) {
      router.push('/check');
      return;
    }
    router.push(`/check?claim=${encodeURIComponent(trimmed)}&auto=1`);
  }

  return (
    <section
      aria-label="Signal Check — Live AI Fact-Checker"
      className={`relative overflow-hidden rounded-2xl border border-brand/25 bg-gradient-to-br from-[#0E1733] via-[#131F45] to-[#0E1733] text-white shadow-lg ${
        compact ? 'my-6 p-5 md:p-6' : 'my-10 p-6 md:p-8'
      }`}
    >
      {/* Subtle brand glow */}
      <div
        aria-hidden
        className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-brand/25 blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-24 left-10 h-56 w-56 rounded-full bg-emerald-500/15 blur-3xl"
      />

      <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="max-w-xl">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-brand px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-[0.16em] text-white">
              <span className="h-1.5 w-1.5 rounded-full bg-white motion-safe:animate-pulse" />
              Signal Check AI
            </span>
            <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-brand-100">
              80+ Global Languages · Live Web Sources
            </span>
          </div>

          <h2 className="mt-3 text-xl font-extrabold tracking-tight text-white md:text-2xl">
            Saw a viral claim or WhatsApp forward? Verify it in seconds.
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-[#C9D2EA]">
            Paste any breaking headline, rumor, or social post in <strong className="text-white">any language worldwide</strong>.
            Signal Check searches live global reporting and gives you a sourced verdict card.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="w-full lg:max-w-lg">
          <div className="flex flex-col gap-2 sm:flex-row">
            <label htmlFor="home-signal-check-input" className="sr-only">
              Enter a viral claim or headline to verify
            </label>
            <input
              id="home-signal-check-input"
              type="text"
              value={claim}
              onChange={(e) => setClaim(e.target.value)}
              maxLength={400}
              placeholder="Paste a claim in English, اردو, العربية, Español, 中文…"
              className="min-w-0 flex-1 rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-sm text-white placeholder-[#A7B5DC] backdrop-blur-sm outline-none transition focus:border-brand-300 focus:bg-white/15 focus:ring-2 focus:ring-brand/40"
            />
            <button
              type="submit"
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-brand px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-brand-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M9 12.75 11.25 15 15 9.75m5.25 2.25a8.25 8.25 0 1 1-16.5 0 8.25 8.25 0 0 1 16.5 0Z"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              Verify Claim
            </button>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#A7B5DC]">
            <span>Works with Urdu, Arabic, Hindi, Spanish, French, Chinese &amp; 75+ more</span>
            <Link href="/check" className="font-semibold text-white underline-offset-2 hover:underline">
              Open full Signal Check →
            </Link>
          </div>
        </form>
      </div>
    </section>
  );
}
