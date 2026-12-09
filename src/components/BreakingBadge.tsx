'use client';

import { useEffect, useState } from 'react';

export const BREAKING_MAX_AGE_MS = 4.5 * 60 * 60 * 1000;

export function isFreshBreaking(
  breaking: boolean | undefined,
  date: string,
  nowMs: number
): boolean {
  if (!breaking) return false;
  const publishedMs = Date.parse(date);
  if (Number.isNaN(publishedMs)) return false;
  return nowMs - publishedMs <= BREAKING_MAX_AGE_MS;
}

/**
 * Renders the red "Breaking" pill and automatically expires it client-side
 * after 4.5 hours even on statically exported pages with no rebuild.
 */
export function BreakingBadge({
  breaking,
  date,
  className = 'rounded bg-breaking px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-white',
}: {
  breaking?: boolean;
  date: string;
  className?: string;
}) {
  const [active, setActive] = useState(Boolean(breaking));

  useEffect(() => {
    if (!breaking) {
      setActive(false);
      return;
    }
    const check = () => setActive(isFreshBreaking(breaking, date, Date.now()));
    check();
    const timer = setInterval(check, 60_000);
    return () => clearInterval(timer);
  }, [breaking, date]);

  if (!active) return null;

  return <span className={className}>Breaking</span>;
}
