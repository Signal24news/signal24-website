import { getAllArticles } from '@/lib/articles';
import { SITE } from '@/lib/constants';

// Built statically with the site on every publish and scheduled release.
// On Cloudflare Pages, `functions/news-sitemap.xml.js` also enforces the live
// 48-hour cutoff at request time so articles never age past 48h between builds.
export const dynamic = 'force-static';

/** Google News only accepts stories published within the last 48 hours. */
const WINDOW_MS = 48 * 60 * 60 * 1000;

const STOPWORD_FRAGMENTS = new Set([
  'a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'the', 'to', 'with',
]);

function esc(s: string) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function realLastMod(a: { date: string; updated?: string; corrections?: { date: string }[] }): string {
  const pubMs = new Date(a.date).getTime();
  const latest = [a.updated, ...(a.corrections ?? []).map((c) => c.date)]
    .filter((d): d is string => Boolean(d) && new Date(d!).getTime() > pubMs)
    .sort()
    .pop();
  return latest ?? a.date;
}

function cleanKeywordPhrases(tags?: string[]): string[] {
  if (!tags || tags.length === 0) return [];
  const seen = new Set<string>();
  const phrases: string[] = [];
  for (const raw of tags) {
    const phrase = String(raw ?? '').replace(/^#/, '').replace(/\s+/g, ' ').trim();
    if (!phrase || STOPWORD_FRAGMENTS.has(phrase.toLowerCase())) continue;
    const key = phrase.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      phrases.push(phrase);
    }
  }
  return phrases.slice(0, 10);
}

export async function GET() {
  const now = Date.now();
  const articles = (await getAllArticles()).filter((a) => {
    const t = new Date(a.date).getTime();
    return !Number.isNaN(t) && t <= now && now - t <= WINDOW_MS;
  });

  const items = articles
    .slice(0, 1000)
    .map((a) => {
      const imgUrl = a.image.startsWith('http') ? a.image : `${SITE.url}${a.image}`;
      const phrases = cleanKeywordPhrases(a.tags);
      const kw =
        phrases.length > 0 ? `\n      <news:keywords>${esc(phrases.join(', '))}</news:keywords>` : '';
      return `  <url>
    <loc>${SITE.url}/article/${a.slug}</loc>
    <lastmod>${realLastMod(a)}</lastmod>
    <news:news>
      <news:publication>
        <news:name>${esc(SITE.name)}</news:name>
        <news:language>en</news:language>
      </news:publication>
      <news:publication_date>${a.date}</news:publication_date>
      <news:title>${esc(a.title)}</news:title>${kw}
    </news:news>
    <image:image>
      <image:loc>${esc(imgUrl)}</image:loc>
      <image:title>${esc(a.title)}</image:title>
    </image:image>
  </url>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${items}
</urlset>
`;

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=0, s-maxage=300',
    },
  });
}
