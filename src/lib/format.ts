/** Signal 24 is edited in Pakistan, so dates and times are shown in Pakistan time (PKT). */
const TIME_ZONE = 'Asia/Karachi';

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
    .replace(/\s*\b(Photo|Image|Map|Graphic):\s*.*$/i, '')
    .trim();
  return cleaned || fallback;
}

