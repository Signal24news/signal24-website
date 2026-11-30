import crypto from 'crypto';
import { NextResponse } from 'next/server';

const REPO = process.env.GITHUB_REPO || 'Signal24news/signal24-website';
const BRANCH = process.env.GITHUB_BRANCH || 'main';

function signToken(slug: string, action: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(`${slug}:${action}`).digest('hex');
}

function htmlPage(title: string, badgeColor: string, badgeText: string, message: string, linkHref?: string) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${title} · Signal 24 Watchdog</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0E1733; color: #fff; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 20px; }
    .card { max-width: 520px; width: 100%; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.16); border-radius: 16px; padding: 28px; box-sizing: border-box; }
    .badge { display: inline-block; background: ${badgeColor}; color: #fff; font-weight: 800; font-size: 11px; text-transform: uppercase; letter-spacing: 0.12em; padding: 4px 10px; border-radius: 6px; }
    h1 { font-size: 22px; margin: 14px 0 10px; line-height: 1.3; }
    p { font-size: 15px; line-height: 1.6; color: rgba(255,255,255,0.82); margin: 0 0 18px; }
    a.btn { display: inline-block; background: #4467FE; color: #fff; text-decoration: none; font-weight: 700; font-size: 14px; padding: 10px 18px; border-radius: 8px; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">${badgeText}</span>
    <h1>${title}</h1>
    <p>${message}</p>
    ${linkHref ? `<a class="btn" href="${linkHref}">Open on Signal 24 →</a>` : `<a class="btn" href="https://signal24.info">Back to Signal 24 →</a>`}
  </div>
</body>
</html>`;
  return new NextResponse(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

async function githubRequest(path: string, token: string, init: RequestInit = {}) {
  const res = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Signal24-Watchdog',
      ...(init.headers || {}),
    },
  });
  return res;
}

/**
 * 1-Click Approve / Hold endpoint for the Signal 24 15-Minute Breaking News Watchdog.
 * URL format sent to news@signal24.info:
 *   GET /api/watchdog?action=approve|hold&slug=<slug>&token=<hmac>
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action') || '';
  const slug = (searchParams.get('slug') || '').replace(/[^a-z0-9-]/gi, '');
  const token = searchParams.get('token') || '';

  const secret = process.env.WATCHDOG_SECRET || process.env.GITHUB_CLIENT_SECRET || '';
  const ghToken = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';

  if (!slug || !['approve', 'hold'].includes(action)) {
    return htmlPage('Invalid Request', '#DC2626', 'Error', 'Missing or invalid watchdog action or story slug.');
  }

  if (!secret) {
    return htmlPage(
      'Watchdog Secret Not Configured',
      '#D97706',
      'Configuration',
      'Set WATCHDOG_SECRET and GITHUB_TOKEN in your Vercel project environment variables to enable 1-click email approvals.',
    );
  }

  const expected = signToken(slug, action, secret);
  if (token !== expected) {
    return htmlPage('Invalid or Expired Signature', '#DC2626', 'Unauthorized', 'The approval link signature did not match.');
  }

  if (!ghToken) {
    return htmlPage(
      'GitHub Token Missing',
      '#D97706',
      'Configuration',
      'Signature verified, but GITHUB_TOKEN is not set in Vercel environment variables to move the draft in GitHub.',
    );
  }

  const draftPath = `content/drafts/${slug}.md`;
  const livePath = `content/articles/${slug}.md`;

  const draftRes = await githubRequest(`${draftPath}?ref=${BRANCH}`, ghToken);
  if (!draftRes.ok) {
    return htmlPage(
      'Draft Already Processed or Not Found',
      '#2563EB',
      'Notice',
      `Could not find ${draftPath} on branch ${BRANCH}. It may have already been approved or held.`,
      `https://signal24.info/article/${slug}`,
    );
  }

  const draftJson = await draftRes.json();
  const rawBase64 = String(draftJson.content || '').replace(/\n/g, '');
  const markdown = Buffer.from(rawBase64, 'base64').toString('utf8');

  if (action === 'approve') {
    // 1. Write to content/articles/<slug>.md with scheduled cleared
    const liveMarkdown = markdown.replace(/^scheduled:\s*.*$/m, 'scheduled: ""');
    const createRes = await githubRequest(livePath, ghToken, {
      method: 'PUT',
      body: JSON.stringify({
        message: `[watchdog] Approve & publish ${slug}`,
        content: Buffer.from(liveMarkdown, 'utf8').toString('base64'),
        branch: BRANCH,
      }),
    });

    if (!createRes.ok) {
      const errText = await createRes.text();
      return htmlPage('Failed to Publish Draft', '#DC2626', 'GitHub Error', `GitHub API error: ${errText.slice(0, 240)}`);
    }

    // 2. Remove from content/drafts/<slug>.md
    await githubRequest(draftPath, ghToken, {
      method: 'DELETE',
      body: JSON.stringify({
        message: `[watchdog] Remove approved draft ${slug}`,
        sha: draftJson.sha,
        branch: BRANCH,
      }),
    });

    return htmlPage(
      'Story Approved & Published',
      '#16A34A',
      'Approved · Live',
      `The breaking story "${slug}" has been moved to content/articles/ and committed to ${BRANCH}. Vercel is now deploying it live.`,
      `https://signal24.info/article/${slug}`,
    );
  }

  // action === 'hold'
  const delRes = await githubRequest(draftPath, ghToken, {
    method: 'DELETE',
    body: JSON.stringify({
      message: `[watchdog] Hold/discard draft ${slug}`,
      sha: draftJson.sha,
      branch: BRANCH,
    }),
  });

  if (!delRes.ok) {
    return htmlPage('Failed to Hold Draft', '#DC2626', 'Error', 'Could not remove the draft file from GitHub.');
  }

  return htmlPage(
    'Story Held & Removed from Queue',
    '#D97706',
    'Held',
    `The draft "${slug}" has been held and removed from the pending breaking news queue.`,
  );
}
