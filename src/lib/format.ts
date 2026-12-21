/** Signal 24 is edited in Pakistan, so dates and times are shown in Pakistan time (PKT). */
export const TIME_ZONE = 'Asia/Karachi';

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: TIME_ZONE,
  });
}

export function formatDateTime(iso: string): string {
  const s = new Date(iso).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: TIME_ZONE,
  });
  return `${s} PKT`;
}

export function formatShortDateTimePkt(iso: string): string {
  const s = new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: TIME_ZONE,
  });
  return `${s} PKT`;
}

/**
 * Returns the calendar date in Asia/Karachi as UTC midnight timestamp (ms)
 * so calendar day differences ("Today", "Yesterday", "2 days ago") match PKT dates exactly.
 */
function pktCalendarDayUtcMs(timestampMs: number): number {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(timestampMs));

  const year = Number(parts.find((p) => p.type === 'year')?.value ?? 1970);
  const month = Number(parts.find((p) => p.type === 'month')?.value ?? 1);
  const day = Number(parts.find((p) => p.type === 'day')?.value ?? 1);
  return Date.UTC(year, month - 1, day);
}

/**
 * Calendar-accurate relative time labels anchored to Asia/Karachi (PKT) dates.
 * Overnight stories published less than 6 hours ago stay as "X hours ago" across
 * PKT midnight so fresh late-evening coverage is not prematurely labeled "Yesterday".
 */
export function relativeTimePkt(iso: string, now = Date.now()): string {
  const targetMs = new Date(iso).getTime();
  if (Number.isNaN(targetMs)) return '';

  const diffMs = now - targetMs;
  if (diffMs < 0) return formatDate(iso);

  const dayDiff = Math.round((pktCalendarDayUtcMs(now) - pktCalendarDayUtcMs(targetMs)) / 86_400_000);

  if (dayDiff <= 0 || diffMs < 6 * 3_600_000) {
    const min = Math.floor(diffMs / 60_000);
    if (min < 1) return 'Just now';
    if (min < 60) return `${min} min ago`;
    const hrs = Math.floor(min / 60);
    return `${hrs} ${hrs === 1 ? 'hour' : 'hours'} ago`;
  }

  if (dayDiff === 1) return 'Yesterday';
  if (dayDiff < 7) return `${dayDiff} days ago`;
  return formatDate(iso);
}

/**
 * Strips trailing "Photo: ...", "Image: ...", "Map: ...", or "Graphic: ..."
 * credit lines from imageAlt so card thumbnails and screen-reader alt text stay
 * concise and never render truncated "Photo: Name /" strings, while full
 * article pages keep the complete credit inside <figcaption>.
 */
export function stripPhotoCredit(alt?: string, fallback = ''): string {
  if (!alt) return fallback;
  const cleaned = alt
    .replace(/\s+/g, ' ')
    .replace(/\s*(?<!\bFile\s)\b(Photo|Image|Map|Graphic):\s*.*$/i, '')
    .trim();
  return cleaned || fallback;
}
