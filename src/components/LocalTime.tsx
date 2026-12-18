import { formatDateTime } from '@/lib/format';

/**
 * Displays a consistent Pakistan Standard Time (PKT, Asia/Karachi) timestamp
 * across SSR and client rendering (e.g. "Dec 18, 2026, 03:00 PM PKT"), with
 * ISO-8601 `dateTime` and UTC tooltip for full precision.
 */
export function LocalTime({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} title={new Date(iso).toUTCString()}>
      {formatDateTime(iso)}
    </time>
  );
}
