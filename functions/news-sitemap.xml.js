// Cloudflare Pages Function: GET /news-sitemap.xml
// Reads the build-time static /news-sitemap.xml asset and enforces a strict
// real-time 48-hour window so articles older than 48 hours drop off immediately
// even if no site rebuild has occurred recently.
// Only bound to `/news-sitemap.xml` (does not intercept static HTML/assets).

const WINDOW_MS = 48 * 60 * 60 * 1000;

export function filterNewsSitemapXml(xml, nowMs = Date.now()) {
  const urlBlockRe = /[ \t]*<url>[\s\S]*?<\/url>\r?\n?/g;
  return String(xml).replace(urlBlockRe, (block) => {
    const pubMatch = block.match(/<news:publication_date>([^<]+)<\/news:publication_date>/);
    if (!pubMatch) return '';
    const pubMs = new Date(pubMatch[1].trim()).getTime();
    if (Number.isNaN(pubMs) || pubMs > nowMs || nowMs - pubMs > WINDOW_MS) {
      return '';
    }
    return block;
  });
}

export async function onRequestGet({ request, env }) {
  const assetUrl = new URL('/news-sitemap.xml', request.url);
  const assetRes = await env.ASSETS.fetch(new Request(assetUrl.toString(), { method: 'GET' }));
  if (!assetRes.ok) {
    return assetRes;
  }
  const xml = await assetRes.text();
  const filtered = filterNewsSitemapXml(xml, Date.now());
  return new Response(filtered, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
}
