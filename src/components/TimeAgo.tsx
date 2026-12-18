'use client';

import { useEffect, useState } from 'react';
import { formatDate, formatDateTime, relativeTimePkt } from '@/lib/format';

/**
 * Shows relative times anchored strictly to Asia/Karachi (PKT) calendar dates:
 * same-day times as "X hours ago", previous PKT date as "Yesterday", 2-6 PKT
 * calendar days as "X days ago", and formatted PKT date beyond a week.
 */
export function relativeTime(iso: string, now = Date.now()): string {
  return relativeTimePkt(iso, now);
}

export function TimeAgo({ date, className }: { date: string; className?: string }) {
  const [label, setLabel] = useState(() => formatDate(date));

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
