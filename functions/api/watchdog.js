// Cloudflare Pages Function: GET /api/watchdog
// 1-Click Approve / Schedule (+2h) / Hold endpoint for BOTH:
//   1) Signal 24 Breaking News Watchdog drafts
//   2) Signal 24 Autonomous Intern Desk drafts (auto-syncing Google Sheet row + Interns leaderboard!)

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

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function splitFrontmatter(markdown = '') {
  const m = String(markdown).match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { fm: '', body: markdown };
  return { fm: m[1], body: m[2] };
}

function extractYamlTopLevelField(fm = '', key = '') {
  const lines = fm.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(new RegExp(`^${key}:\\s*(.*)$`));
    if (!m) continue;
    const first = m[1].trim();
    if (first && !/^[>|][+-]?$/.test(first)) {
      const cont = [];
      for (let j = i + 1; j < lines.length && /^[ \t]+\S/.test(lines[j]); j++) {
        cont.push(lines[j].trim());
      }
      return [first, ...cont].join(' ').trim().replace(/^['"]|['"]$/g, '');
    }
    const blockLines = [];
    for (let j = i + 1; j < lines.length && (/^[ \t]+/.test(lines[j]) || lines[j].trim() === ''); j++) {
      if (lines[j].trim()) blockLines.push(lines[j].trim());
    }
    return blockLines.join(' ').trim();
  }
  return '';
}

function parseInternDraftMeta(markdown = '') {
  const { fm } = splitFrontmatter(markdown);
  return {
    internStoryId: extractYamlTopLevelField(fm, 'internStoryId'),
    internSheetRow: Number(extractYamlTopLevelField(fm, 'internSheetRow') || 0),
    internFeedback: extractYamlTopLevelField(fm, 'internFeedback'),
    author: extractYamlTopLevelField(fm, 'author'),
    title: extractYamlTopLevelField(fm, 'title'),
  };
}

function stripInternalStagingFrontmatter(markdown = '') {
  const { fm, body } = splitFrontmatter(markdown);
  if (!fm) return markdown;
  const dropKeys = new Set(['internStoryId', 'internSheetRow', 'internFeedback']);
  const lines = fm.split(/\r?\n/);
  const kept = [];
  let skippingBlock = false;
  for (const line of lines) {
    const topKeyMatch = line.match(/^([A-Za-z0-9_-]+):/);
    if (topKeyMatch) {
      skippingBlock = dropKeys.has(topKeyMatch[1]);
      if (!skippingBlock) kept.push(line);
      continue;
    }
    if (skippingBlock && (/^[ \t]+/.test(line) || line.trim() === '')) {
      continue;
    }
    skippingBlock = false;
    kept.push(line);
  }
  return `---\n${kept.join('\n')}\n---\n${body}`;
}

const DEFAULT_SHEET_BRIDGE_URL =
  'https://script.google.com/macros/s/AKfycbwXHpPI2sOaGBSghhdFcUto0S3g-JpfWHsSXRIlEaeZRo_ViaZEfbKaaHJ_DtEIjQRG/exec';

async function syncGoogleSheetOnApproval(env, secret, { storyId, row, feedback, liveUrl, isScheduled }) {
  const bridgeUrl = env.SHEET_BRIDGE_URL || DEFAULT_SHEET_BRIDGE_URL;
  if (!bridgeUrl || !storyId) return { synced: false };
  try {
    const res = await fetch(bridgeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secret,
        action: 'update_row',
        storyId,
        row: row || undefined,
        stage: 'Approved',
        editorFeedback: feedback || `Approved and published on Signal 24: ${liveUrl}`,
        publishedUrl: liveUrl,
        status: isScheduled ? 'Scheduled' : 'Published',
      }),
    });
    if (!res.ok) return { synced: false, status: res.status };
    const data = await res.json().catch(() => ({}));
    return { synced: Boolean(data?.ok) };
  } catch {
    return { synced: false };
  }
}

function htmlPage(title, badgeColor, badgeText, message, linkHref, extraHtml = '') {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)} · Signal 24 Watchdog</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0E1733; color: #fff; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 20px; }
    .card { max-width: 560px; width: 100%; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.16); border-radius: 16px; padding: 28px; box-sizing: border-box; }
    .badge { display: inline-block; background: ${badgeColor}; color: #fff; font-weight: 800; font-size: 11px; text-transform: uppercase; letter-spacing: 0.12em; padding: 4px 10px; border-radius: 6px; }
    h1 { font-size: 22px; margin: 14px 0 10px; line-height: 1.3; }
    p { font-size: 15px; line-height: 1.6; color: rgba(255,255,255,0.82); margin: 0 0 18px; }
    .wa-box { background: rgba(255,255,255,0.08); border-left: 4px solid #16A34A; border-radius: 8px; padding: 12px 14px; margin: 0 0 18px; font-size: 13.5px; line-height: 1.55; color: #f3f4f6; }
    a.btn, button.btn { display: inline-block; background: #4467FE; color: #fff; text-decoration: none; border: none; cursor: pointer; font-weight: 700; font-size: 14px; padding: 10px 18px; border-radius: 8px; margin-right: 8px; margin-bottom: 8px; }
    button.btn-copy { background: #16A34A; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">${escapeHtml(badgeText)}</span>
    <h1>${escapeHtml(title)}</h1>
    <p>${message}</p>
    ${extraHtml}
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
      `Could not find ${escapeHtml(draftPath)} on branch ${escapeHtml(branch)}. It may have already been approved or held.`,
      `https://signal24.info/article/${slug}`,
    );
  }

  const draftJson = await draftRes.json();
  const rawMarkdown = decodeBase64Utf8(draftJson.content);
  const internMeta = parseInternDraftMeta(rawMarkdown);
  const cleanMarkdown = stripInternalStagingFrontmatter(rawMarkdown);
  const liveArticleUrl = `https://signal24.info/article/${slug}`;

  if (action === 'approve' || action === 'schedule2h') {
    const isScheduled = action === 'schedule2h';
    const scheduledIso = isScheduled ? new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString() : '';
    let liveMarkdown = cleanMarkdown.replace(/^scheduled:\s*.*$/m, `scheduled: "${scheduledIso}"`);
    if (isScheduled) {
      liveMarkdown = liveMarkdown.replace(/^breaking:\s*true\s*$/m, 'breaking: false');
    }

    const treeUpdates = [
      { path: livePath, mode: '100644', type: 'blob', content: liveMarkdown },
      { path: draftPath, mode: '100644', type: 'blob', sha: null },
    ];

    try {
      const commitTag = internMeta.internStoryId
        ? `Publish ${internMeta.author} (${internMeta.internStoryId}): ${slug}`
        : `[watchdog] ${isScheduled ? `Schedule ${slug} (+2h: ${scheduledIso})` : `Approve & publish ${slug}`}`;
      await commitSingleTreeChange(repo, branch, ghToken, commitTag, treeUpdates);
    } catch (err) {
      try {
        const liveCheck = await githubApi(repo, `contents/${livePath}?ref=${branch}`, ghToken);
        if (liveCheck.ok) {
          return htmlPage(
            isScheduled ? 'Story Already Scheduled (+2 Hours)' : 'Story Already Approved & Live',
            isScheduled ? '#2563EB' : '#16A34A',
            'Success',
            `Good news: "${escapeHtml(slug)}" was already committed to Signal 24 (duplicate browser prefetch ignored).`,
            isScheduled ? 'https://signal24.info' : liveArticleUrl,
          );
        }
      } catch {
        // fall through
      }
      return htmlPage('Failed to Publish Draft', '#DC2626', 'GitHub Error', escapeHtml(String(err?.message || err)));
    }

    // Sync Google Sheet row automatically if this was an Intern Desk submission!
    let sheetSyncHtml = '';
    if (internMeta.internStoryId) {
      const syncRes = await syncGoogleSheetOnApproval(env, secret, {
        storyId: internMeta.internStoryId,
        row: internMeta.internSheetRow,
        feedback: internMeta.internFeedback,
        liveUrl: liveArticleUrl,
        isScheduled,
      });
      const firstName = (internMeta.author || 'there').split(' ')[0];
      const waMsg = isScheduled
        ? `Hi ${firstName}, your ${internMeta.internStoryId} report passed final approval and is scheduled to publish shortly at: ${liveArticleUrl}`
        : `Hi ${firstName}, great work on ${internMeta.internStoryId}! Your report is now approved and live on Signal 24: ${liveArticleUrl}`;

      sheetSyncHtml = `
        <div class="wa-box" id="waText">${escapeHtml(waMsg)}</div>
        <div>
          <button class="btn btn-copy" onclick="navigator.clipboard.writeText(document.getElementById('waText').innerText);this.innerText='✓ Copied Message!';">
            📋 Copy Message for ${escapeHtml(firstName)}
          </button>
        </div>
        <p style="font-size:12.5px;color:rgba(255,255,255,0.68);margin-top:6px;">
          ${syncRes.synced ? `✓ Google Sheet row ${escapeHtml(internMeta.internStoryId)} &amp; Interns leaderboard updated automatically.` : `Tip: Add SHEET_BRIDGE_URL in Cloudflare Pages env vars to auto-mark ${escapeHtml(internMeta.internStoryId)} Published on the Google Sheet.`}
        </p>`;
    }

    if (isScheduled) {
      return htmlPage(
        internMeta.internStoryId
          ? `${internMeta.internStoryId} (${internMeta.author}) Scheduled (+2h)`
          : 'Story Scheduled for +2 Hours',
        '#2563EB',
        'Scheduled · Auto-Publish',
        `The story "${escapeHtml(slug)}" will go live automatically at ${escapeHtml(scheduledIso)} (2 hours from now).`,
        'https://signal24.info',
        sheetSyncHtml,
      );
    }

    const isBreakingStory = /^breaking:\s*true\s*$/m.test(liveMarkdown);
    return htmlPage(
      internMeta.internStoryId
        ? `${internMeta.internStoryId} (${internMeta.author}) Approved & Live!`
        : isBreakingStory
          ? 'Breaking Story Published (1 Build)'
          : 'Standard Story Published (1 Build)',
      '#16A34A',
      internMeta.internStoryId
        ? `Approved · ${internMeta.internStoryId} Live`
        : isBreakingStory
          ? 'Approved · Breaking Live'
          : 'Approved · Standard Live',
      `Committed to <code>content/articles/${escapeHtml(slug)}.md</code> in 1 atomic build. Cloudflare Pages is deploying it live now.`,
      liveArticleUrl,
      sheetSyncHtml,
    );
  }

  try {
    await commitSingleTreeChange(repo, branch, ghToken, `[watchdog] Hold/discard draft ${slug} [skip ci]`, [
      { path: draftPath, mode: '100644', type: 'blob', sha: null },
    ]);
  } catch (err) {
    return htmlPage('Failed to Hold Draft', '#DC2626', 'Error', escapeHtml(String(err?.message || err)));
  }

  return htmlPage(
    'Story Held & Removed from Queue',
    '#D97706',
    'Held',
    `The draft "${escapeHtml(slug)}" has been held and removed from the queue (0 builds triggered).`,
  );
}
