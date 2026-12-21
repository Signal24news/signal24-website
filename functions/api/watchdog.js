// Cloudflare Pages Function: GET & POST /api/watchdog
// Human-Gated Approval / Schedule (+2h) / Hold endpoint for BOTH:
//   1) Signal 24 Breaking News Watchdog drafts
//   2) Signal 24 Autonomous Intern Desk drafts (auto-syncing Google Sheet row + Interns leaderboard)
//
// Security & Editorial Integrity:
//   - GET NEVER publishes directly (prevents email link prefetchers & automated bots from publishing).
//   - Every draft MUST pass all Signal 24 Phase 1 validation gates before publishing.
//   - Publishing requires a named human approver submitted via POST.
//   - Failed gates block publishing and render a clear checklist in this review UI — NEVER inside CMS content files.

import { validatePublishGates } from '../../scripts/lib/publish-gates.mjs';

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

function stripYamlQuotes(val = '') {
  const t = String(val || '').trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1).replace(/''/g, "'").replace(/\\"/g, '"');
  }
  return t;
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
      return stripYamlQuotes([first, ...cont].join(' ').trim());
    }
    const blockLines = [];
    for (let j = i + 1; j < lines.length && (/^[ \t]+/.test(lines[j]) || lines[j].trim() === ''); j++) {
      if (lines[j].trim()) blockLines.push(lines[j].trim());
    }
    return stripYamlQuotes(blockLines.join(' ').trim());
  }
  return '';
}

function extractYamlListField(fm = '', key = '') {
  const lines = fm.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(new RegExp(`^${key}:\\s*(.*)$`));
    if (!m) continue;
    const inline = m[1].trim();
    if (inline.startsWith('[') && inline.endsWith(']')) {
      return inline
        .slice(1, -1)
        .split(',')
        .map((s) => stripYamlQuotes(s))
        .filter(Boolean);
    }
    const items = [];
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j];
      if (/^[A-Za-z0-9_-]+:/.test(line)) break;
      const itemMatch = line.match(/^\s*-\s+(.*)$/);
      if (itemMatch) items.push(stripYamlQuotes(itemMatch[1]));
    }
    return items.filter(Boolean);
  }
  return [];
}

function parseDraftFrontmatter(markdown = '') {
  const { fm, body } = splitFrontmatter(markdown);
  return {
    frontmatter: {
      title: extractYamlTopLevelField(fm, 'title'),
      excerpt: extractYamlTopLevelField(fm, 'excerpt'),
      category: extractYamlTopLevelField(fm, 'category'),
      date: extractYamlTopLevelField(fm, 'date'),
      updated: extractYamlTopLevelField(fm, 'updated'),
      author: extractYamlTopLevelField(fm, 'author'),
      image: extractYamlTopLevelField(fm, 'image'),
      imageAlt: extractYamlTopLevelField(fm, 'imageAlt'),
      tags: extractYamlListField(fm, 'tags'),
      primarySources: extractYamlListField(fm, 'primarySources'),
      automatedDraft: extractYamlTopLevelField(fm, 'automatedDraft') === 'true',
      internStoryId: extractYamlTopLevelField(fm, 'internStoryId'),
      internSheetRow: Number(extractYamlTopLevelField(fm, 'internSheetRow') || 0),
      internFeedback: extractYamlTopLevelField(fm, 'internFeedback'),
    },
    body,
  };
}

function stripInternalStagingFrontmatter(markdown = '') {
  const { fm, body } = splitFrontmatter(markdown);
  if (!fm) return markdown;
  const dropKeys = new Set([
    'internStoryId',
    'internSheetRow',
    'internFeedback',
    'automatedDraft',
  ]);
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
      signal: AbortSignal.timeout(4500),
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
    return { synced: false, timedOut: true };
  }
}

function htmlPage(title, badgeColor, badgeText, message, linkHref, extraHtml = '', status = 200) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="robots" content="noindex,nofollow" />
  <title>${escapeHtml(title)} · Signal 24 Editorial Gate</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0E1733; color: #fff; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 20px; }
    .card { max-width: 620px; width: 100%; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.16); border-radius: 16px; padding: 28px; box-sizing: border-box; }
    .badge { display: inline-block; background: ${badgeColor}; color: #fff; font-weight: 800; font-size: 11px; text-transform: uppercase; letter-spacing: 0.12em; padding: 4px 10px; border-radius: 6px; }
    h1 { font-size: 22px; margin: 14px 0 10px; line-height: 1.3; }
    p { font-size: 15px; line-height: 1.6; color: rgba(255,255,255,0.84); margin: 0 0 16px; }
    .wa-box { background: rgba(255,255,255,0.08); border-left: 4px solid #16A34A; border-radius: 8px; padding: 12px 14px; margin: 0 0 18px; font-size: 13.5px; line-height: 1.55; color: #f3f4f6; }
    .fail-list { background: rgba(220,38,38,0.14); border: 1px solid rgba(248,113,113,0.45); border-radius: 10px; padding: 14px 18px; margin: 0 0 18px; }
    .fail-list ul { margin: 8px 0 0; padding-left: 18px; font-size: 13.5px; line-height: 1.6; color: #fecaca; }
    .meta-box { background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.14); border-radius: 10px; padding: 14px 16px; margin: 0 0 18px; font-size: 13.5px; line-height: 1.6; }
    label { display: block; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: rgba(255,255,255,0.75); margin-bottom: 6px; }
    input[type="text"] { width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.28); background: rgba(15,23,42,0.8); color: #fff; font-size: 14px; margin-bottom: 14px; }
    a.btn, button.btn { display: inline-block; background: #4467FE; color: #fff; text-decoration: none; border: none; cursor: pointer; font-weight: 700; font-size: 14px; padding: 10px 18px; border-radius: 8px; margin-right: 8px; margin-bottom: 8px; }
    button.btn-approve { background: #16A34A; }
    button.btn-copy { background: #16A34A; }
    button.btn-danger { background: #DC2626; }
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
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function renderGateFailuresHtml(failures) {
  return `
    <div class="fail-list">
      <strong>Failed validation gates (${failures.length}):</strong>
      <ul>
        ${failures
          .map(
            (f) =>
              `<li><strong>${escapeHtml(f.label)}:</strong> ${escapeHtml(f.reason)}</li>`,
          )
          .join('')}
      </ul>
    </div>
    <p style="font-size:13px;color:rgba(255,255,255,0.72);">
      This draft remains in <code>content/drafts/</code> and was NOT published. Fix the failed gates above in review/CMS and re-submit.
    </p>`;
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

async function loadDraftOrError({ repo, branch, ghToken, slug }) {
  const draftPath = `content/drafts/${slug}.md`;
  const draftRes = await githubApi(repo, `contents/${draftPath}?ref=${branch}`, ghToken);
  if (!draftRes.ok) {
    // Check if the article was already approved and moved to content/articles/
    const livePath = `content/articles/${slug}.md`;
    const liveRes = await githubApi(repo, `contents/${livePath}?ref=${branch}`, ghToken);
    if (liveRes.ok) {
      return {
        errorResponse: htmlPage(
          'Already Approved & Published',
          '#16A34A',
          'Already Live',
          `This story (<code>${escapeHtml(slug)}</code>) has already been approved and committed to <code>${escapeHtml(livePath)}</code>. If you just approved it, Cloudflare Pages takes about 60 seconds to finish deploying the live URL.`,
          `https://signal24.info/article/${slug}`,
          '',
          200,
        ),
      };
    }
    return {
      errorResponse: htmlPage(
        'Draft Already Processed or Not Found',
        '#2563EB',
        'Notice',
        `Could not find ${escapeHtml(draftPath)} on branch ${escapeHtml(branch)}. It may have already been held or removed.`,
        `https://signal24.info`,
        '',
        404,
      ),
    };
  }
  const draftJson = await draftRes.json();
  const rawMarkdown = decodeBase64Utf8(draftJson.content);
  return { draftPath, rawMarkdown };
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
    return htmlPage('Invalid Request', '#DC2626', 'Error', 'Missing or invalid watchdog action or story slug.', '', '', 400);
  }
  if (!secret) {
    return htmlPage(
      'Watchdog Secret Not Configured',
      '#D97706',
      'Configuration',
      'Set WATCHDOG_SECRET and GITHUB_TOKEN in your Cloudflare Pages environment variables to enable approvals.',
      '',
      '',
      500,
    );
  }
  const expected = await signToken(slug, action, secret);
  if (token !== expected) {
    return htmlPage('Invalid or Expired Signature', '#DC2626', 'Unauthorized', 'The approval link signature did not match.', '', '', 401);
  }
  if (!ghToken) {
    return htmlPage(
      'GitHub Token Missing',
      '#D97706',
      'Configuration',
      'Signature verified, but GITHUB_TOKEN is not set in Cloudflare Pages environment variables.',
      '',
      '',
      500,
    );
  }

  const loaded = await loadDraftOrError({ repo, branch, ghToken, slug });
  if (loaded.errorResponse) return loaded.errorResponse;

  const { frontmatter, body } = parseDraftFrontmatter(loaded.rawMarkdown);

  // If approving or scheduling, run all hard validation gates BEFORE showing the human sign-off form
  if (action === 'approve' || action === 'schedule2h') {
    const gateResult = validatePublishGates({
      slug,
      frontmatter,
      body,
      options: {
        isAutomatedDraft: Boolean(frontmatter.automatedDraft),
        requireApprover: false,
      },
    });

    if (!gateResult.passed) {
      return htmlPage(
        'Publishing Blocked — Validation Gates Failed',
        '#DC2626',
        `Blocked · ${gateResult.failures.length} Failed Gate${gateResult.failures.length === 1 ? '' : 's'}`,
        `Draft <code>${escapeHtml(slug)}</code> failed mandatory Signal 24 pre-publish checks and was returned to draft/review.`,
        'https://signal24.info/admin',
        renderGateFailuresHtml(gateResult.failures),
        422,
      );
    }

    const actionLabel = action === 'schedule2h' ? 'Approve & Schedule (+2h)' : 'Approve & Publish Now';
    const formHtml = `
      <div class="meta-box">
        <strong>Headline:</strong> ${escapeHtml(frontmatter.title)} (${frontmatter.title.length} chars)<br/>
        <strong>Slug:</strong> <code>/article/${escapeHtml(slug)}</code><br/>
        <strong>Author:</strong> ${escapeHtml(frontmatter.author)}<br/>
        <strong>Tags:</strong> ${escapeHtml((frontmatter.tags || []).join(', '))}<br/>
        <strong>Checks passed:</strong> ✓ Headline · ✓ Single H1 &amp; clean markdown · ✓ Short slug · ✓ Alt text · ✓ Controlled tags · ✓ Primary source (${gateResult.summary.primarySourceCount}) · ✓ Internal links (${gateResult.summary.internalLinkCount}) · ✓ Single story · ✓ Byline
      </div>
      <form method="POST" action="/api/watchdog" onsubmit="var b=this.querySelector('button[type=submit]');b.disabled=true;b.innerText='Publishing... please wait';">
        <input type="hidden" name="action" value="${escapeHtml(action)}" />
        <input type="hidden" name="slug" value="${escapeHtml(slug)}" />
        <input type="hidden" name="token" value="${escapeHtml(token)}" />
        <label for="approvedBy">Named Human Approver (required)</label>
        <input id="approvedBy" name="approvedBy" type="text" required minlength="3" placeholder="e.g. Saad Ali" autocomplete="name" />
        <button class="btn btn-approve" type="submit">✓ Confirm ${escapeHtml(actionLabel)}</button>
      </form>`;

    return htmlPage(
      'Human Editorial Sign-Off Required',
      '#16A34A',
      'All Validation Gates Passed',
      'Review the metadata below, enter your full name as the approving editor, and confirm to publish.',
      '',
      formHtml,
      200,
    );
  }

  // Hold action confirmation form (POST so email prefetchers cannot accidentally discard a draft)
  const holdFormHtml = `
    <form method="POST" action="/api/watchdog" onsubmit="var b=this.querySelector('button[type=submit]');b.disabled=true;b.innerText='Processing...';">
      <input type="hidden" name="action" value="hold" />
      <input type="hidden" name="slug" value="${escapeHtml(slug)}" />
      <input type="hidden" name="token" value="${escapeHtml(token)}" />
      <label for="approvedBy">Editor Name (optional)</label>
      <input id="approvedBy" name="approvedBy" type="text" placeholder="e.g. Saad Ali" />
      <button class="btn btn-danger" type="submit">✕ Confirm Hold &amp; Remove Draft</button>
    </form>`;

  return htmlPage(
    `Hold Draft "${slug}"?`,
    '#D97706',
    'Confirm Hold',
    'Confirm below to remove this draft from the publishing queue (0 builds triggered).',
    '',
    holdFormHtml,
    200,
  );
}

export async function onRequestPost({ request, env }) {
  const repo = env.GITHUB_REPO || 'Signal24news/signal24-website';
  const branch = env.GITHUB_BRANCH || 'main';
  const secret = env.WATCHDOG_SECRET || env.GITHUB_CLIENT_SECRET || '';
  const ghToken = env.GITHUB_TOKEN || env.GH_TOKEN || '';

  let form;
  try {
    form = await request.formData();
  } catch {
    return htmlPage('Invalid Request Body', '#DC2626', 'Error', 'Expected form submission.', '', '', 400);
  }

  const action = String(form.get('action') || '').trim();
  const slug = String(form.get('slug') || '').replace(/[^a-z0-9-]/gi, '');
  const token = String(form.get('token') || '').trim();
  const approvedBy = String(form.get('approvedBy') || '').trim();

  if (!slug || !['approve', 'schedule2h', 'hold'].includes(action)) {
    return htmlPage('Invalid Request', '#DC2626', 'Error', 'Missing or invalid watchdog action or story slug.', '', '', 400);
  }
  if (!secret || !ghToken) {
    return htmlPage('Configuration Error', '#D97706', 'Configuration', 'WATCHDOG_SECRET and GITHUB_TOKEN must be configured.', '', '', 500);
  }
  const expected = await signToken(slug, action, secret);
  if (token !== expected) {
    return htmlPage('Invalid or Expired Signature', '#DC2626', 'Unauthorized', 'The approval signature did not match.', '', '', 401);
  }

  const loaded = await loadDraftOrError({ repo, branch, ghToken, slug });
  if (loaded.errorResponse) return loaded.errorResponse;

  const { draftPath, rawMarkdown } = loaded;
  const livePath = `content/articles/${slug}.md`;
  const { frontmatter, body } = parseDraftFrontmatter(rawMarkdown);
  const cleanMarkdown = stripInternalStagingFrontmatter(rawMarkdown);
  const liveArticleUrl = `https://signal24.info/article/${slug}`;

  if (action === 'approve' || action === 'schedule2h') {
    // Re-run ALL validation gates including mandatory named human approver
    const gateResult = validatePublishGates({
      slug,
      frontmatter,
      body,
      options: {
        isAutomatedDraft: Boolean(frontmatter.automatedDraft),
        requireApprover: true,
        approvedBy,
      },
    });

    if (!gateResult.passed) {
      return htmlPage(
        'Publishing Blocked — Validation Gates Failed',
        '#DC2626',
        `Blocked · ${gateResult.failures.length} Failed Gate${gateResult.failures.length === 1 ? '' : 's'}`,
        `Draft <code>${escapeHtml(slug)}</code> failed mandatory Signal 24 pre-publish checks and remains in draft/review.`,
        'https://signal24.info/admin',
        renderGateFailuresHtml(gateResult.failures),
        422,
      );
    }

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
      const commitTag = frontmatter.internStoryId
        ? `Publish ${frontmatter.author} (${frontmatter.internStoryId}): ${slug} [Approved-By: ${approvedBy}]`
        : `[watchdog] ${isScheduled ? `Schedule ${slug} (+2h: ${scheduledIso})` : `Approve & publish ${slug}`} [Approved-By: ${approvedBy}]`;
      await commitSingleTreeChange(repo, branch, ghToken, commitTag, treeUpdates);
    } catch (err) {
      return htmlPage('Failed to Publish Draft', '#DC2626', 'GitHub Error', escapeHtml(String(err?.message || err)), '', '', 500);
    }

    let sheetSyncHtml = '';
    if (frontmatter.internStoryId) {
      const syncRes = await syncGoogleSheetOnApproval(env, secret, {
        storyId: frontmatter.internStoryId,
        row: frontmatter.internSheetRow,
        feedback: frontmatter.internFeedback,
        liveUrl: liveArticleUrl,
        isScheduled,
      });
      const firstName = (frontmatter.author || 'there').split(' ')[0];
      const waMsg = isScheduled
        ? `Hi ${firstName}, your ${frontmatter.internStoryId} report passed final approval and is scheduled to publish shortly at: ${liveArticleUrl}`
        : `Hi ${firstName}, great work on ${frontmatter.internStoryId}! Your report is now approved and live on Signal 24: ${liveArticleUrl}`;

      sheetSyncHtml = `
        <div class="wa-box" id="waText">${escapeHtml(waMsg)}</div>
        <div>
          <button class="btn btn-copy" onclick="navigator.clipboard.writeText(document.getElementById('waText').innerText);this.innerText='✓ Copied Message!';">
            📋 Copy Message for ${escapeHtml(firstName)}
          </button>
        </div>
        <p style="font-size:12.5px;color:rgba(255,255,255,0.68);margin-top:6px;">
          ${syncRes.synced ? `✓ Google Sheet row ${escapeHtml(frontmatter.internStoryId)} &amp; Interns leaderboard updated automatically.` : `Tip: Add SHEET_BRIDGE_URL in Cloudflare Pages env vars to auto-mark ${escapeHtml(frontmatter.internStoryId)} Published on the Google Sheet.`}
        </p>`;
    }

    if (isScheduled) {
      return htmlPage(
        frontmatter.internStoryId
          ? `${frontmatter.internStoryId} (${frontmatter.author}) Scheduled (+2h)`
          : 'Story Scheduled for +2 Hours',
        '#2563EB',
        `Scheduled · Approved by ${approvedBy}`,
        `The story "${escapeHtml(slug)}" was approved by <strong>${escapeHtml(approvedBy)}</strong> and will go live at ${escapeHtml(scheduledIso)}.`,
        'https://signal24.info',
        sheetSyncHtml,
      );
    }

    return htmlPage(
      frontmatter.internStoryId
        ? `${frontmatter.internStoryId} (${frontmatter.author}) Approved & Live!`
        : 'Story Approved & Published',
      '#16A34A',
      `Approved by ${approvedBy}`,
      `Committed to <code>content/articles/${escapeHtml(slug)}.md</code> by <strong>${escapeHtml(approvedBy)}</strong>. Cloudflare Pages is deploying it live now.`,
      liveArticleUrl,
      sheetSyncHtml,
    );
  }

  try {
    await commitSingleTreeChange(
      repo,
      branch,
      ghToken,
      `[watchdog] Hold/discard draft ${slug}${approvedBy ? ` [By: ${approvedBy}]` : ''} [skip ci]`,
      [{ path: draftPath, mode: '100644', type: 'blob', sha: null }],
    );
  } catch (err) {
    return htmlPage('Failed to Hold Draft', '#DC2626', 'Error', escapeHtml(String(err?.message || err)), '', '', 500);
  }

  return htmlPage(
    'Story Held & Removed from Queue',
    '#D97706',
    'Held',
    `The draft "${escapeHtml(slug)}" has been held and removed from the queue (0 builds triggered).`,
  );
}
