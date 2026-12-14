// Cloudflare Pages Function: POST & GET /api/intern-trigger
// Instant webhook receiver from the Signal 24 Google Sheet Apps Script (`onNewsroomEdit`).
// Immediately dispatches `.github/workflows/intern-desk-watchdog.yml` on GitHub Actions
// with the submitted intern row payload so review, fact-checking, copy-editing, and
// editor email alerts happen within ~45 seconds — 24/7, even when Saad is offline.

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function encodeUtf8Base64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

async function handleTrigger({ request, env }) {
  const repo = env.GITHUB_REPO || 'Signal24news/signal24-website';
  const branch = env.GITHUB_BRANCH || 'main';
  const workflowFile = 'intern-desk-watchdog.yml';

  const { searchParams } = new URL(request.url);
  let body = {};
  if (request.method === 'POST') {
    try {
      body = await request.json();
    } catch {
      body = {};
    }
  }

  const suppliedSecret =
    searchParams.get('secret') ||
    (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim() ||
    String(body.secret || '').trim();

  const expectedSecret = env.WATCHDOG_SECRET || env.CRON_SECRET || '';
  const ghToken = env.GITHUB_TOKEN || env.GH_TOKEN || '';

  if (!expectedSecret) {
    return json(
      { ok: false, error: 'WATCHDOG_SECRET is not configured in Cloudflare Pages environment variables.' },
      500,
    );
  }

  if (!suppliedSecret || suppliedSecret !== expectedSecret) {
    return json({ ok: false, error: 'Unauthorized' }, 401);
  }

  if (!ghToken) {
    return json(
      { ok: false, error: 'GITHUB_TOKEN is not configured in Cloudflare Pages environment variables.' },
      500,
    );
  }

  const inputs = {};
  if (body && body.submission && typeof body.submission === 'object') {
    const compact = {
      row: body.submission.row || 0,
      storyId: String(body.submission.storyId || '').slice(0, 40),
      assignedOn: String(body.submission.assignedOn || '').slice(0, 40),
      intern: String(body.submission.intern || '').slice(0, 120),
      desk: String(body.submission.desk || '').slice(0, 60),
      brief: String(body.submission.brief || '').slice(0, 6000),
      startingSources: String(body.submission.startingSources || '').slice(0, 1000),
      storyType: String(body.submission.storyType || 'News').slice(0, 40),
      deadline: String(body.submission.deadline || '').slice(0, 60),
      stage: String(body.submission.stage || 'Submitted').slice(0, 40),
      docUrl: String(body.submission.docUrl || '').slice(0, 500),
      submittedOn: String(body.submission.submittedOn || '').slice(0, 40),
    };
    inputs.story_id = compact.storyId;
    inputs.submission_b64 = encodeUtf8Base64(JSON.stringify(compact));
  } else if (searchParams.get('story_id')) {
    inputs.story_id = searchParams.get('story_id').slice(0, 40);
  }

  const res = await fetch(
    `https://api.github.com/repos/${repo}/actions/workflows/${workflowFile}/dispatches`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ghToken}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'Signal24-Intern-Trigger',
      },
      body: JSON.stringify({
        ref: branch,
        inputs,
      }),
    },
  );

  if (!res.ok) {
    const errText = await res.text();
    return json({ ok: false, status: res.status, error: errText.slice(0, 400) }, 502);
  }

  return json(
    {
      ok: true,
      triggered: workflowFile,
      storyId: inputs.story_id || 'sweep',
      ref: branch,
      at: new Date().toISOString(),
    },
    200,
  );
}

export async function onRequestPost(context) {
  return handleTrigger(context);
}

export async function onRequestGet(context) {
  return handleTrigger(context);
}
