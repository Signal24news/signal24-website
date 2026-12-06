// Cloudflare Pages Function: GET /api/watchdog-trigger
// External cron trigger for the Signal 24 Breaking News Watchdog GitHub Action.

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export async function onRequestGet({ request, env }) {
  const repo = env.GITHUB_REPO || 'Signal24news/signal24-website';
  const branch = env.GITHUB_BRANCH || 'main';
  const workflowFile = 'breaking-watchdog.yml';

  const { searchParams } = new URL(request.url);
  const suppliedSecret =
    searchParams.get('secret') ||
    (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim() ||
    '';

  const expectedSecret = env.WATCHDOG_SECRET || env.CRON_SECRET || '';
  const ghToken = env.GITHUB_TOKEN || env.GH_TOKEN || '';

  if (!expectedSecret) {
    return json({ ok: false, error: 'WATCHDOG_SECRET is not configured in Cloudflare Pages environment variables.' }, 500);
  }

  if (!suppliedSecret || suppliedSecret !== expectedSecret) {
    return json({ ok: false, error: 'Unauthorized' }, 401);
  }

  if (!ghToken) {
    return json({ ok: false, error: 'GITHUB_TOKEN is not configured in Cloudflare Pages environment variables.' }, 500);
  }

  const res = await fetch(
    `https://api.github.com/repos/${repo}/actions/workflows/${workflowFile}/dispatches`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ghToken}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'Signal24-Watchdog-Trigger',
      },
      body: JSON.stringify({
        ref: branch,
        inputs: { auto_publish: 'false' },
      }),
    },
  );

  if (!res.ok) {
    const body = await res.text();
    return json({ ok: false, status: res.status, error: body.slice(0, 400) }, 502);
  }

  return json({ ok: true, triggered: workflowFile, ref: branch, at: new Date().toISOString() }, 200);
}
