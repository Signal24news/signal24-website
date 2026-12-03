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

async function githubApi(endpoint: string, token: string, init: RequestInit = {}) {
  return fetch(`https://api.github.com/repos/${REPO}/${endpoint}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Signal24-Watchdog',
      ...(init.headers || {}),
    },
  });
}

/**
 * Commits multiple file additions/deletions in a SINGLE atomic Git commit on
 * `main` so Vercel runs only 1 build when an article is approved (and 0 builds
 * when a draft is held with `[skip ci]`).
 */
async function commitSingleTreeChange(
  token: string,
  message: string,
  treeItems: { path: string; mode: '100644'; type: 'blob'; content?: string; sha?: string | null }[],
) {
  const refRes = await githubApi(`git/ref/heads/${BRANCH}`, token);
  if (!refRes.ok) throw new Error(`Failed to read branch ref (${refRes.status})`);
  const refData = await refRes.json();
  const latestCommitSha = refData.object.sha;

  const commitRes = await githubApi(`git/commits/${latestCommitSha}`, token);
  if (!commitRes.ok) throw new Error(`Failed to read latest commit (${commitRes.status})`);
  const commitData = await commitRes.json();
  const baseTreeSha = commitData.tree.sha;

  const treeRes = await githubApi('git/trees', token, {
    method: 'POST',
    body: JSON.stringify({
      base_tree: baseTreeSha,
      tree: treeItems,
    }),
  });
  if (!treeRes.ok) throw new Error(`Failed to create Git tree (${treeRes.status}): ${await treeRes.text()}`);
  const treeData = await treeRes.json();

  const newCommitRes = await githubApi('git/commits', token, {
    method: 'POST',
    body: JSON.stringify({
      message,
      tree: treeData.sha,
      parents: [latestCommitSha],
    }),
  });
  if (!newCommitRes.ok) throw new Error(`Failed to create commit (${newCommitRes.status})`);
  const newCommitData = await newCommitRes.json();

  const updateRefRes = await githubApi(`git/refs/heads/${BRANCH}`, token, {
    method: 'PATCH',
    body: JSON.stringify({ sha: newCommitData.sha }),
  });
  if (!updateRefRes.ok) throw new Error(`Failed to update branch ref (${updateRefRes.status})`);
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

  if (!slug || !['approve', 'schedule2h', 'hold'].includes(action)) {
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

  const draftRes = await githubApi(`contents/${draftPath}?ref=${BRANCH}`, ghToken);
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

  if (action === 'approve' || action === 'schedule2h') {
    const isScheduled = action === 'schedule2h';
    const scheduledIso = isScheduled ? new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString() : '';
    let liveMarkdown = markdown.replace(/^scheduled:\s*.*$/m, `scheduled: "${scheduledIso}"`);
    if (isScheduled) {
      liveMarkdown = liveMarkdown.replace(/^breaking:\s*true\s*$/m, 'breaking: false');
    }
    const isNewBreaking = !isScheduled && /^breaking:\s*true\s*$/m.test(liveMarkdown);
    const treeUpdates: { path: string; mode: '100644'; type: 'blob'; content?: string; sha?: string | null }[] = [
      { path: livePath, mode: '100644', type: 'blob', content: liveMarkdown },
      { path: draftPath, mode: '100644', type: 'blob', sha: null },
    ];

    // If the newly approved story is breaking news, lift `breaking: true` from any older stories in the same commit.
    if (isNewBreaking) {
      try {
        const listRes = await githubApi(`contents/content/articles?ref=${BRANCH}`, ghToken);
        if (listRes.ok) {
          const files = (await listRes.json()) as { name: string; path: string }[];
          for (const f of files.slice(0, 120)) {
            if (!f.name.endsWith('.md') || f.path === livePath) continue;
            const itemRes = await githubApi(`contents/${f.path}?ref=${BRANCH}`, ghToken);
            if (!itemRes.ok) continue;
            const itemJson = await itemRes.json();
            const itemMd = Buffer.from(String(itemJson.content || '').replace(/\n/g, ''), 'base64').toString('utf8');
            if (/^breaking:\s*true\s*$/m.test(itemMd)) {
              treeUpdates.push({
                path: f.path,
                mode: '100644',
                type: 'blob',
                content: itemMd.replace(/^breaking:\s*true\s*$/m, 'breaking: false'),
              });
            }
          }
        }
      } catch {
        // non-fatal; runtime 4.5h expiry in src/lib/articles.ts also enforces this
      }
    }

    try {
      const msg = isScheduled
        ? `[watchdog] Schedule ${slug} (+2h: ${scheduledIso})`
        : `[watchdog] Approve & publish ${slug}`;
      await commitSingleTreeChange(ghToken, msg, treeUpdates);
    } catch (err: any) {
      return htmlPage('Failed to Publish Draft', '#DC2626', 'GitHub Error', String(err?.message || err));
    }

    if (isScheduled) {
      return htmlPage(
        'Story Scheduled for +2 Hours',
        '#2563EB',
        'Scheduled · Auto-Publish',
        `The story "${slug}" has been scheduled to go live automatically at ${scheduledIso} (2 hours from now). It stays hidden until then so stories space out naturally for Google News.`,
        'https://signal24.info',
      );
    }

    return htmlPage(
      'Story Approved & Published (1 Build)',
      '#16A34A',
      'Approved · Live',
      `The breaking story "${slug}" has been moved to content/articles/ in a single atomic commit. Vercel is now deploying it live.`,
      `https://signal24.info/article/${slug}`,
    );
  }

  // action === 'hold' — include [skip ci] so holding a draft uses 0 Vercel build minutes
  try {
    await commitSingleTreeChange(ghToken, `[watchdog] Hold/discard draft ${slug} [skip ci]`, [
      { path: draftPath, mode: '100644', type: 'blob', sha: null },
    ]);
  } catch (err: any) {
    return htmlPage('Failed to Hold Draft', '#DC2626', 'Error', String(err?.message || err));
  }

  return htmlPage(
    'Story Held & Removed from Queue',
    '#D97706',
    'Held',
    `The draft "${slug}" has been held and removed from the queue (0 Vercel builds triggered).`,
  );
}
