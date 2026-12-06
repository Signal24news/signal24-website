// Cloudflare Pages Function: POST /api/subscribe
// Proxies newsletter sign-ups to Beehiiv so BEEHIIV_API_KEY stays server-side.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export async function onRequestPost({ request, env }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }

  const email = String(body?.email ?? '').trim().toLowerCase();
  const source = String(body?.source ?? 'signal24-website').slice(0, 60);

  if (!EMAIL_RE.test(email) || email.length > 254) {
    return json({ error: 'Invalid email address.' }, 400);
  }

  const apiKey = String(env.BEEHIIV_API_KEY ?? '').trim();
  const publicationId = String(env.BEEHIIV_PUBLICATION_ID ?? '').trim();
  if (!apiKey || !publicationId) {
    console.error('[subscribe] BEEHIIV_* env vars are missing');
    return json({ error: 'Subscriptions are temporarily unavailable.' }, 503);
  }

  try {
    const upstream = await fetch(
      `https://api.beehiiv.com/v2/publications/${publicationId}/subscriptions`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          email,
          reactivate_existing: true,
          send_welcome_email: true,
          utm_source: source,
          utm_medium: 'popup',
          utm_campaign: 'site-subscribe',
          referring_site: 'https://signal24.info',
        }),
      },
    );

    if (!upstream.ok) {
      const text = await upstream.text();
      console.error(`[subscribe] beehiiv ${upstream.status}: ${text.slice(0, 300)}`);
      return json({ error: 'Could not complete sign-up. Please try again later.' }, 502);
    }

    return json({ ok: true }, 200);
  } catch (err) {
    console.error('[subscribe] fetch failed:', err?.message || err);
    return json({ error: 'Could not reach the newsletter service.' }, 504);
  }
}
