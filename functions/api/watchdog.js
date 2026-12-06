// Cloudflare Pages Function: GET /api/watchdog
// 1-Click Approve / Schedule (+2h) / Hold endpoint for the Signal 24 Breaking News Watchdog.

async function signToken(slug, action, secret) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`${slug}:${action}`));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

function decodeBase64Utf8(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}

function htmlPage(title, badgeColor, badgeText, message, linkHref) {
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
  return new Response(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

async function githubApi(repo, endpoint, token, init = {}) {
  return fetch(`https://api.github.com/repos/${repo}/${endpoint}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Signal24-Watchdog',
      ...(init.headers || {}),
    },
  });
}

async function commitSingleTreeChange(repo, branch, token, message, treeItems) {
  const refRes = await githubApi(repo, `git/ref/heads/${branch}`, token);
  if (!refRes.ok) throw new Error(`Failed to read branch ref (${refRes.status})`);
  const refData = await refRes.json();
  const latestCommitSha = refData.object.sha;

  const commitRes = await githubApi(repo, `git/commits/${latestCommitSha}`, token);
  if (!commitRes.ok) throw new Error(`Failed to read latest commit (${commitRes.status})`);
  const commitData = await commitRes.json();
  const baseTreeSha = commitData.tree.sha;

  const treeRes = await githubApi(repo, 'git/trees', token, {
    method: 'POST',
    body: JSON.stringify({
      base_tree: baseTreeSha,
      tree: treeItems,
    }),
  });
  if (!treeRes.ok) throw new Error(`Failed to create Git tree (${treeRes.status}): ${await treeRes.text()}`);
  const treeData = await treeRes.json();

  const newCommitRes = await githubApi(repo, 'git/commits', token, {
    method: 'POST',
    body: JSON.stringify({
      message,
      tree: treeData.sha,
      parents: [latestCommitSha],
    }),
  });
  if (!newCommitRes.ok) throw new Error(`Failed to create commit (${newCommitRes.status})`);
  const newCommitData = await newCommitRes.json();

  const updateRefRes = await githubApi(repo, `git/refs/heads/${branch}`, token, {
    method: 'PATCH',
    body: JSON.stringify({ sha: newCommitData.sha }),
  });
  if (!updateRefRes.ok) throw new Error(`Failed to update branch ref (${updateRefRes.status})`);
}

export async function onRequestGet({ request, env }) {
  const repo = env.GITHUB_REPO || 'Signal24news/signal24-website';
  const branch = env.GITHUB_BRANCH || 'main';
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action') || '';
  const slug = (searchParams.get('slug') || '').replace(/[^a-z0-9-]/gi, '');
  const token = searchParams.get('token') || '';

  const secret = env.WATCHDOG_SECRET || env.GITHUB_CLIENT_SECRET || '';
  const ghToken = env.GITHUB_TOKEN || env.GH_TOKEN || '';

  if (!slug || !['approve', 'schedule2h', 'hold'].includes(action)) {
    return htmlPage('Invalid Request', '#DC2626', 'Error', 'Missing or invalid watchdog action or story slug.');
  }

  if (!secret) {
    return htmlPage(
      'Watchdog Secret Not Configured',
      '#D97706',
      'Configuration',
      'Set WATCHDOG_SECRET and GITHUB_TOKEN in your Cloudflare Pages environment variables to enable 1-click email approvals.',
    );
  }

  const expected = await signToken(slug, action, secret);
  if (token !== expected) {
    return htmlPage('Invalid or Expired Signature', '#DC2626', 'Unauthorized', 'The approval link signature did not match.');
  }

  if (!ghToken) {
    return htmlPage(
      'GitHub Token Missing',
      '#D97706',
      'Configuration',
      'Signature verified, but GITHUB_TOKEN is not set in Cloudflare Pages environment variables to move the draft in GitHub.',
    );
  }

  const draftPath = `content/drafts/${slug}.md`;
  const livePath = `content/articles/${slug}.md`;

  const draftRes = await githubApi(repo, `contents/${draftPath}?ref=${branch}`, ghToken);
  if (!draftRes.ok) {
    return htmlPage(
      'Draft Already Processed or Not Found',
      '#2563EB',
      'Notice',
      `Could not find ${draftPath} on branch ${branch}. It may have already been approved or held.`,
      `https://signal24.info/article/${slug}`,
    );
  }

  const draftJson = await draftRes.json();
  const markdown = decodeBase64Utf8(draftJson.content);

  if (action === 'approve' || action === 'schedule2h') {
    const isScheduled = action === 'schedule2h';
    const scheduledIso = isScheduled ? new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString() : '';
    let liveMarkdown = markdown.replace(/^scheduled:\s*.*$/m, `scheduled: "${scheduledIso}"`);
    if (isScheduled) {
      liveMarkdown = liveMarkdown.replace(/^breaking:\s*true\s*$/m, 'breaking: false');
    }

    const treeUpdates = [
      { path: livePath, mode: '100644', type: 'blob', content: liveMarkdown },
      { path: draftPath, mode: '100644', type: 'blob', sha: null },
    ];

    try {
      const msg = isScheduled
        ? `[watchdog] Schedule ${slug} (+2h: ${scheduledIso})`
        : `[watchdog] Approve & publish ${slug}`;
      await commitSingleTreeChange(repo, branch, ghToken, msg, treeUpdates);
    } catch (err) {
      try {
        const liveCheck = await githubApi(repo, `contents/${livePath}?ref=${branch}`, ghToken);
        if (liveCheck.ok) {
          return htmlPage(
            isScheduled ? 'Story Already Scheduled (+2 Hours)' : 'Story Already Approved & Live',
            isScheduled ? '#2563EB' : '#16A34A',
            'Success',
            `Good news: "${slug}" was already committed to Signal 24 (your browser sent a duplicate request while the first one finished).`,
            isScheduled ? 'https://signal24.info' : `https://signal24.info/article/${slug}`,
          );
        }
      } catch {
        // fall through
      }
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

    const isBreakingStory = /^breaking:\s*true\s*$/m.test(liveMarkdown);
    return htmlPage(
      isBreakingStory ? 'Breaking Story Published (1 Build)' : 'Standard Story Published (1 Build)',
      '#16A34A',
      isBreakingStory ? 'Approved · Breaking Live' : 'Approved · Standard Live',
      `The ${isBreakingStory ? 'breaking' : 'standard'} story "${slug}" has been moved to content/articles/ in a single atomic commit. Cloudflare Pages is now deploying it live.`,
      `https://signal24.info/article/${slug}`,
    );
  }

  try {
    await commitSingleTreeChange(repo, branch, ghToken, `[watchdog] Hold/discard draft ${slug} [skip ci]`, [
      { path: draftPath, mode: '100644', type: 'blob', sha: null },
    ]);
  } catch (err) {
    return htmlPage('Failed to Hold Draft', '#DC2626', 'Error', String(err?.message || err));
  }

  return htmlPage(
    'Story Held & Removed from Queue',
    '#D97706',
    'Held',
    `The draft "${slug}" has been held and removed from the queue (0 builds triggered).`,
  );
}
