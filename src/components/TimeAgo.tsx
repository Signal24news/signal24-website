'use client';

import { useEffect, useState } from 'react';
import { formatDateTime, formatShortDateTimePkt, relativeTimePkt } from '@/lib/format';

/**
 * Shows relative times anchored strictly to Asia/Karachi (PKT) calendar dates:
 * recent stories (<6h or same PKT day) as "X hours ago", previous PKT date as
 * "Yesterday", 2-6 PKT calendar days as "X days ago", and formatted PKT date
 * beyond a week. SSR renders the exact short PKT timestamp so static HTML
 * always carries explicit PKT time labels.
 */
export function relativeTime(iso: string, now = Date.now()): string {
  return relativeTimePkt(iso, now);
}

export function TimeAgo({ date, className }: { date: string; className?: string }) {
  const [label, setLabel] = useState(() => formatShortDateTimePkt(date));

  useEffect(() => {
    const update = () => setLabel(relativeTimePkt(date));
    update();
    const id = window.setInterval(update, 60_000);
    return () => window.clearInterval(id);
  }, [date]);

  return (
    <time dateTime={date} title={formatDateTime(date)} className={className} suppressHydrationWarning>
      {label}
    </time>
  );
}
