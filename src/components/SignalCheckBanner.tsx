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
      aria-label="Signal Check — Global Verification Desk"
      className={`border-y border-neutral-200 bg-[#F7F8FA] dark:border-neutral-800 dark:bg-[#141414] ${
        compact ? 'my-6 px-5 py-5 md:px-6' : 'my-10 px-5 py-6 md:px-8 md:py-7'
      }`}
    >
      <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between lg:gap-8">
        <div className="max-w-xl border-l-[3px] border-brand-600 pl-4">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.14em]">
            <span className="text-brand-600 dark:text-brand-300">Signal Check</span>
            <span className="text-neutral-400" aria-hidden>
              ·
            </span>
            <span className="text-neutral-600 dark:text-neutral-400">Verification Desk</span>
            <span className="text-neutral-400" aria-hidden>
              ·
            </span>
            <span className="text-neutral-500 dark:text-neutral-400">80+ Languages</span>
          </div>

          <h2 className="mt-1.5 text-xl font-extrabold tracking-tight text-neutral-950 md:text-[1.45rem] dark:text-white">
            Verify a circulating claim or breaking rumor
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
            Paste a headline, quote, or forwarded message in any language to cross-check it against
            international reporting and public records.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="w-full lg:max-w-lg">
          <div className="flex flex-col gap-2 sm:flex-row">
            <label htmlFor="home-signal-check-input" className="sr-only">
              Enter a claim or headline to verify
            </label>
            <input
              id="home-signal-check-input"
              type="text"
              value={claim}
              onChange={(e) => setClaim(e.target.value)}
              maxLength={400}
              placeholder="Enter a headline, quote, or viral claim…"
              className="min-w-0 flex-1 rounded-sm border border-neutral-300 bg-white px-3.5 py-2.5 text-sm text-neutral-950 placeholder-neutral-400 outline-none transition focus:border-brand-600 focus:ring-1 focus:ring-brand-600 dark:border-neutral-700 dark:bg-[#0F0F0F] dark:text-white dark:focus:border-brand-300"
            />
            <button
              type="submit"
              className="shrink-0 rounded-sm bg-[#0E1733] px-5 py-2.5 text-xs font-extrabold uppercase tracking-[0.12em] text-white transition hover:bg-brand-600 dark:bg-brand-600 dark:hover:bg-brand-500"
            >
              Verify Claim
            </button>
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-neutral-500 dark:text-neutral-400">
            <span>Global coverage · English, Urdu, Arabic, Spanish, Chinese &amp; more</span>
            <Link
              href="/check"
              className="shrink-0 font-bold text-brand-600 hover:underline dark:text-brand-300"
            >
              Open desk →
            </Link>
          </div>
        </form>
      </div>
    </section>
  );
}
