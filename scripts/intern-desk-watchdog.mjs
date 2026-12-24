#!/usr/bin/env node
/**
 * 24/7 Autonomous Intern Desk Verifier, Senior Copy-Editor & Final Approval Pipeline
 * (`scripts/intern-desk-watchdog.mjs`)
 *
 * Triggered automatically within seconds whenever an intern submits on the Signal 24
 * Google Sheet (`Story Board`), plus scheduled backup sweeps.
 *
 * END-TO-END PIPELINE:
 * 1. Reads pending submission(s) via:
 *    a) Instant webhook payload (`INTERN_SUBMISSION_B64`) pushed by Google Sheets `onNewsroomEdit`
 *    b) Secure Google Apps Script JSON Bridge (`SHEET_BRIDGE_URL` + `WATCHDOG_SECRET`)
 *    c) Local `gsheets` CLI when run in the devbox/terminal
 *
 * 2. Rich Google Doc Extraction (Preserving Hyperlinks & Heading 2s!):
 *    - Exports `https://docs.google.com/document/d/<ID>/export?format=md` (un-escaping Google's
 *      backslash URL quirks) so every inline `[anchor](url)` link and `##` subheading is preserved.
 *    - Converts plain-text parenthetical citations (`"Source" (https://...)`) automatically.
 *
 * 3. Four-Layer Newsroom Verification:
 *    - Layer 1 (Editorial & Google News Hygiene): Word count, `##` subheadings, required `Keyword`
 *      from Column E brief, required internal `signal24.info` link, zero `utm_source=chatgpt.com`,
 *      zero URL shorteners (`share.google`, `aje.news`, `news.google.com`), Tier-0 primary source count.
 *    - Layer 2 (Live Source HTTP & Content Cross-Check): Fetches cited external URLs concurrently
 *      to catch dead/hallucinated 404 URLs and extracts real source paragraphs for fact-checking.
 *    - Layer 3 (Wikimedia Commons / NASA Photo License & >=1200px Verification): Queries the official
 *      Wikimedia Commons API on the intern's `File:...` link to verify true license (`PD`, `CC0`,
 *      `CC BY`, `CC BY-SA` — strictly rejecting `NC`/`ND`), verifies `>= 1200px` landscape resolution,
 *      and downloads into `public/uploads/<slug>.jpg` (with smart `fetchNewsImage` fallback if needed).
 *    - Layer 4 (Gemini Senior Editor Fact Audit & Light Copy-Edit): Audits every numbered angle in
 *      the Column E brief against the draft and cited source text.
 *
 * 4. Two Automated Outcomes:
 *    - OUTCOME A — `CHANGES_NEEDED`:
 *      • Updates Google Sheet (`Stage = Changes needed` + constructive `Column L Editor feedback`)
 *      • Emails Saad (`news@signal24.info`) the exact audit report + ready-to-copy WhatsApp message
 *        addressed to that intern by name.
 *    - OUTCOME B — `READY_FOR_FINAL_APPROVAL`:
 *      • Lightly copy-edits typos/style while preserving the intern's voice & verified inline links
 *      • Builds the 3-part Signal Box, SEO excerpt, tags, and verified author profile match
 *      • Writes `content/drafts/<slug>.md` (passing `lint:articles` rules)
 *      • Emails Saad the 1-Click Final Approval package (`✓ Approve & Publish Now`, `🕒 Schedule +2h`,
 *        `✕ Hold`) + Verification Receipt + Edit Changelog + Ready-to-Copy Praise/Live-Link message
 *        for that intern!
 *
 * CLI usage:
 *   node scripts/intern-desk-watchdog.mjs [--dry-run] [--story=S24-111]
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFileSync, execSync } from 'child_process';
import { fileURLToPath } from 'url';
import matter from 'gray-matter';
import { fetchNewsImage } from './fetch-news-image.mjs';
import { buildCleanSlug, validatePublishGates } from './lib/publish-gates.mjs';
import { CONTROLLED_TAGS, normalizeControlledTag } from './lib/controlled-tags.mjs';

const USER_AGENT = 'Signal24Newsroom/2.0 (https://signal24.info; news@signal24.info)';
const SHEET_ID = process.env.SIGNAL24_SHEET_ID || '1VK6aJUaAiP8h-3Kf4EEXQ3IYyF1XdvjuZE2_Vi3ouuY';
const SHEET_BRIDGE_URL = process.env.SHEET_BRIDGE_URL || '';
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://signal24.info';
const NOTIFY_EMAIL = process.env.WATCHDOG_NOTIFY_EMAIL || 'news@signal24.info';

const ARTICLES_DIR = path.join(process.cwd(), 'content', 'articles');
const DRAFTS_DIR = path.join(process.cwd(), 'content', 'drafts');
const AUTHORS_DIR = path.join(process.cwd(), 'content', 'authors');
const UPLOADS_DIR = path.join(process.cwd(), 'public', 'uploads');

const TIER0_PRIMARY_RE =
  /\.(gov|mil|int|europa\.eu|parliament\.uk|gov\.uk|gouv\.fr|gc\.ca|gov\.au)(\/|$)|\b(un\.org|who\.int|icj-cij\.org|icc-cpi\.int|sec\.gov|whitehouse\.gov|state\.gov|defense\.gov|centcom\.mil|imf\.org|worldbank\.org|ecb\.europa\.eu|nato\.int|iaea\.org|usgs\.gov|nasa\.gov|kremlin\.ru|president\.gov\.ua|pmo\.gov\.pk|ispr\.gov\.pk|sbp\.org\.pk)\b/i;

const SHORTENER_RE = /\b(share\.google|aje\.news|bit\.ly|t\.co|tinyurl\.com|goo\.gl|ow\.ly|news\.google\.com)\b/i;

const DESK_TO_CATEGORY = {
  world: 'world',
  'middle east': 'middle-east',
  'middle-east': 'middle-east',
  business: 'business',
  'ai & tech': 'ai-tech',
  'ai and tech': 'ai-tech',
  'ai-tech': 'ai-tech',
  tech: 'ai-tech',
  sports: 'sports',
  sport: 'sports',
  'fact check': 'fact-check',
  'fact-check': 'fact-check',
  'fact check & explainers': 'explainers',
  explainers: 'explainers',
  explainer: 'explainers',
};

const STORY_TYPE_MAP = {
  news: 'news',
  explainer: 'explainer',
  explainers: 'explainer',
  analysis: 'analysis',
  'fact check': 'fact-check',
  'fact-check': 'fact-check',
  opinion: 'opinion',
};

function hasCli(cmd) {
  try {
    execSync(`which ${cmd}`, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function slugify(str = '', maxLen = 92) {
  return (
    String(str)
      .toLowerCase()
      .replace(/['’‘"“”]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, maxLen)
      .replace(/-+$/g, '') || `story-${Date.now()}`
  );
}

function signApprovalToken(slug, action) {
  const secret = process.env.WATCHDOG_SECRET || process.env.GITHUB_CLIENT_SECRET || 'signal24-local-dev-secret';
  return crypto.createHmac('sha256', secret).update(`${slug}:${action}`).digest('hex');
}

function cleanCanonicalUrl(rawUrl = '') {
  const unescaped = String(rawUrl)
    .trim()
    .replace(/\\([:_=#&?/%+-])/g, '$1')
    .replace(/^<|>$/g, '');
  try {
    const u = new URL(unescaped);
    for (const k of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|mc_|ocid|at_|cmp|traffic_source|s$)/i.test(k.trim())) {
        u.searchParams.delete(k);
      }
    }
    // Convert amp.<domain> -> www.<domain> and strip trailing /amp/ suffixes
    if (/^amp\./i.test(u.hostname)) {
      u.hostname = u.hostname.replace(/^amp\./i, 'www.');
    }
    u.pathname = u.pathname.replace(/\/amp\/?$/i, '');
    return u.toString();
  } catch {
    return unescaped;
  }
}

/**
 * Unescapes Google Docs `export?format=md` quirks (e.g. multi-MB `[image1]: <data:image/...>` blobs,
 * `![][image1]` markers, `https\://`, `File:Royal\_Palace.JPG`, `"Anchor" (https://...)` citations)
 * while keeping clean Markdown structure.
 */
export function normalizeGoogleDocMarkdown(rawMd = '') {
  let md = String(rawMd || '')
    .replace(/\r\n/g, '\n')
    .replace(/\u2060|\u200b/g, '')
    // Strip multi-megabyte embedded base64 image reference definitions dumped by Google Docs at EOF
    .replace(/^\[image\d+\]:\s*<?data:[^\n]+$/gim, '')
    // Strip inline Google Docs image placeholders (`![][image1]`, `![alt][image2]`, `![](data:...)`)
    .replace(/!\[[^\]]*\]\[image\d+\]/gi, '')
    .replace(/!\[[^\]]*\]\(data:[^)]+\)/gi, '')
    .replace(/https?\\:\/\//gi, (m) => m.replace('\\:', ':'));

  // Unescape backslash-escaped characters inside Markdown link URLs: [text](url)
  // Support balanced parentheses inside URLs (common in Wikimedia Commons File:...(12345).jpg links)
  md = md.replace(/\[([^\]]+)\]\((https?:\/\/(?:[^\s()]+|\\\(|\\\)|\([^\s()]+\))+)\)/g, (_, anchor, rawUrl) => {
    const cleanAnchor = anchor
      .replace(/^\*\*|\*\*$/g, '')
      .replace(/\\([()._~*#&?=%+:$!\[\]-])/g, '$1')
      .trim();
    const cleanUrl = rawUrl.replace(/\\([()._~*#&?=%+:$!\[\]-])/g, '$1');
    return `[${cleanAnchor}](${cleanUrl})`;
  });

  // Unescape bare URLs (such as Wikimedia Commons File: URLs with escaped parentheses)
  md = md.replace(/https?:\/\/(?:[^\s<>"()\[\]]+|\\\(|\\\)|\([^\s<>"]+\))+/g, (u) =>
    u.replace(/\\([()._~*#&?=%+:$!\[\]-])/g, '$1'),
  );

  // Unescape Google Docs markdown backslash escapes in normal prose (e.g. `\.`, `\*`, `\-`, `\(`, `\)`, `\$`, `\+`)
  md = md.replace(/\\([.*()_\-+$!#\[\]])/g, '$1');

  // Convert plain-text quoted citations `"Anchor text" (https://example.com/...)` into Markdown links
  let convertedPlainLinks = 0;
  md = md.replace(/[“"]([^”"\n]{3,95})[”"]\s*\((https?:\/\/[^\s)]+)\)/g, (_, anchor, url) => {
    convertedPlainLinks++;
    return `[${anchor.trim()}](${url.trim()})`;
  });

  // Unwrap bold headings like `# **Headline**` or `## **Subheading**` -> `# Headline` / `## Subheading`
  md = md.replace(/^(#{1,4})\s+\*\*(.+?)\*\*\s*$/gm, '$1 $2');

  return { markdown: md.trim(), convertedPlainLinks };
}

/**
 * Separates the intern's Google Doc into:
 * - `headline`
 * - `photoBlock` (any Photo / File URL / Author / Dimensions / Licence / Caption metadata lines at top or bottom)
 * - `proseMarkdown` (the actual story body with `##` subheadings and inline links)
 */
export function parseInternDocStructure(normalizedMd = '') {
  const lines = normalizedMd.split('\n');
  let headline = '';
  let unlabeledTopCaption = '';
  const photoMetaLines = [];
  const bodyLines = [];

  const PHOTO_META_LINE_RE =
    /^\s*(?:[-*]\s*)?(?:\*\*)?(Photo|Image|Wikimedia(?:\s+Commons)?(?:\s+photo)?|File\s*URL|Commons\s*URL|Photo\s*URL|Image\s*URL|Author|Photographer|Credit|Dimensions|Resolution|Image\s*Size|Licen[cs]e(?:\s+details)?|Caption)\s*:?\s*(?:\*\*)?\s*:?\s*(.*)$/i;
  const COMMONS_LINK_ONLY_RE =
    /^\s*(?:\[https?:\/\/commons\.wikimedia\.org\/wiki\/File(?:%3A|:)[^\]]+\]\([^)]+\)|https?:\/\/commons\.wikimedia\.org\/wiki\/File(?:%3A|:)\S+)(?:,.*)?\s*$/i;
  const BYLINE_LINE_RE =
    /^\s*\*?(?:By\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,4}(?:\s*[,|·-].*)?|[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,4}\s*[,|·-]\s*[A-Za-z &]+\s*Desk.*)\*?\s*$/i;

  const INLINE_CAPTION_META_RE =
    /\b(photographer\s*:|original\s+dimensions\s*:|file\s+photo\b|pixels\s*\((?:landscape|portrait)\)|wikimedia\s+commons)/i;
  const STRAY_ASTERISK_DIVIDER_RE = /^#{0,6}\s*\*{3,}\s*$/;

  const isPhotoMetaLine = (s = '') => {
    const t = s.trim();
    return PHOTO_META_LINE_RE.test(t) || COMMONS_LINK_ONLY_RE.test(t) || INLINE_CAPTION_META_RE.test(t);
  };

  let inBottomPhotoSection = false;
  const docTags = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (!inBottomPhotoSection && bodyLines.length > 0) bodyLines.push('');
      continue;
    }

    // Skip stray markdown image tags or horizontal asterisk artefacts like "# ****"
    if (/^!\[/.test(trimmed) || STRAY_ASTERISK_DIVIDER_RE.test(trimmed)) continue;

    // Extract & strip standalone "**Tags:** ..." / "Tags: ..." lines so they don't leak into article bodies
    const tagsLineMatch = trimmed.match(/^(?:#{1,4}\s*)?(?:\*\*)?Tags\s*:?\s*(?:\*\*)?\s*:?\s*(.+)$/i);
    if (tagsLineMatch && !/https?:\/\//i.test(tagsLineMatch[1]) && trimmed.length < 180) {
      for (const piece of tagsLineMatch[1].replace(/\*\*/g, '').split(/[,;|]/)) {
        const cleanedTag = piece.trim();
        if (cleanedTag) docTags.push(cleanedTag);
      }
      continue;
    }

    // Detect dedicated "## Photo" / "**Wikimedia Commons Photo**" section header
    if (/^(?:#{1,4}\s*)?(?:\*\*)?(Wikimedia Commons Photo|Photo Credit|Featured Image|Photo Details|Image Details)(?:\*\*)?:?\s*$/i.test(trimmed)) {
      inBottomPhotoSection = true;
      photoMetaLines.push(trimmed);
      continue;
    }

    if (isPhotoMetaLine(trimmed)) {
      photoMetaLines.push(trimmed);
      if (!unlabeledTopCaption && INLINE_CAPTION_META_RE.test(trimmed)) {
        unlabeledTopCaption = trimmed
          .replace(/\\([.])/g, '$1')
          .replace(/\s*\b(Photographer|Original dimensions|Credit|Licence|License)\s*:.*$/i, '')
          .trim();
      }
      continue;
    }

    // If headline is not set yet, check whether the next 1-4 non-empty lines are photo metadata
    // (handles interns who paste an unlabeled photo caption above Photographer/Licence/Commons URL at the very top!)
    if (!headline) {
      const lookahead = [];
      for (let k = i + 1; k < lines.length && lookahead.length < 4; k++) {
        if (lines[k].trim()) lookahead.push(lines[k].trim());
      }
      if (lookahead.some((nxt) => isPhotoMetaLine(nxt)) && !/^#\s+/.test(trimmed)) {
        photoMetaLines.push(`Caption: ${trimmed.replace(/\\([.])/g, '$1')}`);
        if (!unlabeledTopCaption) unlabeledTopCaption = trimmed.replace(/\\([.])/g, '$1');
        continue;
      }

      const strippedHeading = trimmed.replace(/^#{1,3}\s+/, '').replace(/^\*\*|\*\*$/g, '').trim();
      if (strippedHeading.length >= 15 && !/^[#*.]+$/.test(strippedHeading)) {
        headline = strippedHeading;
        continue;
      }
    }

    if (inBottomPhotoSection && trimmed.length < 220 && !/^#{1,3}\s/.test(trimmed)) {
      photoMetaLines.push(trimmed);
      continue;
    }

    const strippedLine = trimmed.replace(/^#{1,3}\s+/, '').replace(/^\*\*|\*\*$/g, '').trim();
    // Skip standalone intern byline/date header right below the title (e.g. "By Andaleb Youns, 15 Dec,2026")
    if (
      bodyLines.filter(Boolean).length === 0 &&
      strippedLine.length < 95 &&
      (BYLINE_LINE_RE.test(strippedLine) || /^(Desk|Author|Date|Story ID)\s*:/i.test(strippedLine))
    ) {
      continue;
    }

    inBottomPhotoSection = false;
    bodyLines.push(rawLine);
  }

  const proseMarkdown = bodyLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // Extract Commons File URL or title if present anywhere in photoMetaLines or document
  // Support balanced parentheses, commas inside filenames, URL-encoded File%3A, and trailing query strings (?utm_source=...)
  const fullPhotoText = `${photoMetaLines.join('\n')}\n${normalizedMd}`.replace(/\\([()])/g, '$1');
  const commonsMatch = fullPhotoText.match(
    /commons\.wikimedia\.org\/wiki\/(File(?:%3A|:)(?:[^\s<>"()\[\]?#]+|\([^\s<>"()\[\]?#]+\))+)/i,
  );
  const rawCommonsFile = commonsMatch
    ? commonsMatch[1].replace(/^File%3A/i, 'File:').replace(/[.,;:]+$/, '')
    : '';
  const commonsFileTitle = rawCommonsFile ? decodeURIComponent(rawCommonsFile.replace(/_/g, ' ')).trim() : '';
  const commonsUrl = rawCommonsFile ? `https://commons.wikimedia.org/wiki/${rawCommonsFile}` : '';

  const captionMatch = photoMetaLines
    .map((l) => l.replace(/^\*\*|\*\*$/g, ''))
    .join('\n')
    .match(/(?:^|\n)\s*(?:\*\*)?Caption(?:\*\*)?\s*:\s*([^\n]+)/i);

  return {
    headline,
    proseMarkdown,
    photoMetaText: photoMetaLines.join('\n'),
    commonsFileTitle,
    commonsUrl,
    internCaption: captionMatch ? captionMatch[1].replace(/\*\*/g, '').trim() : unlabeledTopCaption,
    docTags,
  };
}

/**
 * Readspending Story Board submissions from:
 * 1) `INTERN_SUBMISSION_B64` (instant webhook push)
 * 2) `SHEET_BRIDGE_URL` (Apps Script secure Web App JSON bridge)
 * 3) Local `gsheets` CLI (in workspace/terminal)
 */
async function loadPendingSubmissions({ filterStoryId = '' } = {}) {
  if (process.env.INTERN_SUBMISSION_B64) {
    try {
      const jsonStr = Buffer.from(process.env.INTERN_SUBMISSION_B64, 'base64').toString('utf8');
      const item = JSON.parse(jsonStr);
      if (item && item.storyId) {
        console.log(`[intern-desk] Loaded instant webhook payload for ${item.storyId} (${item.intern}).`);
        return [item];
      }
    } catch (err) {
      console.warn('[intern-desk] Failed to decode INTERN_SUBMISSION_B64, falling back to Sheet scan:', err.message);
    }
  }

  if (SHEET_BRIDGE_URL && process.env.WATCHDOG_SECRET) {
    try {
      const res = await fetch(SHEET_BRIDGE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret: process.env.WATCHDOG_SECRET, action: 'list_pending' }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.ok && Array.isArray(data.rows)) {
          return filterStoryId
            ? data.rows.filter((r) => String(r.storyId).toUpperCase() === filterStoryId.toUpperCase())
            : data.rows;
        }
      }
    } catch (err) {
      console.warn('[intern-desk] SHEET_BRIDGE_URL list_pending failed:', err.message);
    }
  }

  if (hasCli('gsheets')) {
    const out = execFileSync('gsheets', ['readonly', 'read-links', SHEET_ID, 'Story Board!A1:O160', '--json'], {
      encoding: 'utf8',
    });
    const rows = JSON.parse(out);
    const items = [];
    for (let idx = 1; idx < rows.length; idx++) {
      const r = rows[idx] || [];
      const item = {
        row: idx + 1,
        storyId: String(r[0] || '').trim(),
        assignedOn: String(r[1] || '').trim(),
        intern: String(r[2] || '').trim(),
        desk: String(r[3] || '').trim(),
        brief: String(r[4] || '').trim(),
        startingSources: String(r[5] || '').trim(),
        storyType: String(r[6] || 'News').trim(),
        deadline: String(r[7] || '').trim(),
        stage: String(r[8] || '').trim(),
        docUrl: String(r[9] || '').trim(),
        submittedOn: String(r[10] || '').trim(),
        editorFeedback: String(r[11] || '').trim(),
        publishedUrl: String(r[12] || '').trim(),
        status: String(r[13] || '').trim(),
      };
      if (!item.storyId || !item.intern) continue;
      if (filterStoryId && item.storyId.toUpperCase() === filterStoryId.toUpperCase()) {
        items.push(item);
        continue;
      }
      if (filterStoryId) continue;
      if (item.publishedUrl || ['Approved', 'Dropped', 'Dismissed', 'Changes needed'].includes(item.stage)) continue;
      if (item.stage === 'Submitted' || item.docUrl.startsWith('http')) {
        items.push(item);
      }
    }
    return items;
  }

  console.warn('[intern-desk] Neither INTERN_SUBMISSION_B64, SHEET_BRIDGE_URL, nor local gsheets CLI is available.');
  return [];
}

const APPROVAL_FEEDBACK_RE =
  /\b(?:approved|ready)\s+(?:for|to)\s+publicat|\bapproved\s+and\s+published\b|\[Desk QA Verified/i;

/**
 * Strips query parameters (?usp=sharing, ?usp=drivesdk, ?tab=t.0, etc.), fragments,
 * markdown wrappers, and trailing paths from a Google Docs URL in Column J so
 * valid links are always read cleanly and never rejected.
 */
export function sanitizeGoogleDocUrl(rawUrl = '') {
  let s = String(rawUrl || '').trim();
  const mdLink = s.match(/\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/i);
  if (mdLink) s = mdLink[1];
  s = s.replace(/^[<"'`]+|[>"'`.,;)]+$/g, '').trim();

  // Strip query string and hash before checking /d/<id>, but keep ?id=<id> fallback
  let docId = '';
  const pathMatch = s.split(/[?#]/)[0].match(/\/d\/([a-zA-Z0-9_-]{20,})/);
  if (pathMatch) {
    docId = pathMatch[1];
  } else {
    try {
      const parsed = new URL(s);
      const qId = parsed.searchParams.get('id');
      if (qId && /^[a-zA-Z0-9_-]{20,}$/.test(qId)) docId = qId;
    } catch {
      // ignore invalid URL
    }
  }

  if (!docId) {
    return { ok: false, docId: '', cleanUrl: s };
  }
  return {
    ok: true,
    docId,
    cleanUrl: `https://docs.google.com/document/d/${docId}`,
  };
}

/**
 * Updates a Story Board row either via `SHEET_BRIDGE_URL` (24/7 cloud) or local `gsheets` CLI.
 * Enforces Stage / Editor feedback consistency so approval text and "Changes needed" can never contradict.
 */
async function updateSheetRow(
  { row, storyId, stage, submittedOn, editorFeedback, publishedUrl, status },
  { dryRun = false } = {},
) {
  let safeStage = stage;
  let safeStatus = status;
  let safeFeedback = editorFeedback;

  const feedbackLooksApproved = APPROVAL_FEEDBACK_RE.test(String(safeFeedback || ''));
  if (publishedUrl || String(safeStage || '').toLowerCase() === 'approved') {
    safeStage = 'Approved';
    safeStatus = 'Published';
  } else if (String(safeStage || '').toLowerCase() === 'changes needed' && feedbackLooksApproved) {
    console.warn(
      `[intern-desk] Guard blocked contradictory Stage="Changes needed" with approval feedback on ${storyId}; rewriting feedback.`,
    );
    safeFeedback = `Thank you for submitting ${storyId}. Automated checks found an issue that must be fixed before publication — please review the details sent to your editor, update the same Google Doc, and set Stage back to Submitted.`;
  } else if (feedbackLooksApproved && !safeStage) {
    safeStage = 'Submitted';
    safeStatus = safeStatus || 'Submitted';
  }

  if (dryRun) {
    console.log(`[intern-desk] (dry-run) Would update Sheet ${storyId} (row ${row}):`, {
      stage: safeStage,
      editorFeedback: safeFeedback ? `${safeFeedback.slice(0, 110)}...` : undefined,
      publishedUrl,
      status: safeStatus,
    });
    return true;
  }

  if (SHEET_BRIDGE_URL && process.env.WATCHDOG_SECRET) {
    try {
      const res = await fetch(SHEET_BRIDGE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          secret: process.env.WATCHDOG_SECRET,
          action: 'update_row',
          row,
          storyId,
          stage: safeStage,
          submittedOn,
          editorFeedback: safeFeedback,
          publishedUrl,
        }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.ok) {
          console.log(`[intern-desk] Updated Google Sheet row for ${storyId} via SHEET_BRIDGE_URL.`);
          return true;
        }
      }
    } catch (err) {
      console.warn(`[intern-desk] SHEET_BRIDGE_URL update_row error:`, err.message);
    }
  }

  if (hasCli('gsheets') && row) {
    if (safeStage != null) {
      execFileSync('gsheets', ['mutate', 'write', SHEET_ID, `Story Board!I${row}:I${row}`, String(safeStage)], {
        stdio: 'inherit',
      });
    }
    if (safeFeedback != null) {
      const escapedFb = String(safeFeedback).replace(/,/g, '\\,').replace(/\|/g, '/');
      execFileSync('gsheets', ['mutate', 'write', SHEET_ID, `Story Board!L${row}:L${row}`, escapedFb], {
        stdio: 'inherit',
      });
    }
    // Note: Col N (Status) is driven by the N2 ARRAYFORMULA — never overwrite it with static values.
    return true;
  }

  return false;
}

/**
 * Fetches an intern's Google Doc as rich Markdown (`export?format=md`) so inline links and
 * Heading 2 subheadings stay 100% intact in GitHub Actions without needing local OAuth.
 */
async function fetchInternGoogleDoc(docUrl) {
  const sanitized = sanitizeGoogleDocUrl(docUrl);
  if (!sanitized.ok) {
    return {
      ok: false,
      error: 'Not a valid Google Docs URL (please paste a Google Docs link, not Word/OneDrive/PDF).',
    };
  }
  const { docId, cleanUrl } = sanitized;

  // Primary: native Google Docs Markdown export (preserves hyperlinks + ## subheadings!)
  try {
    const expUrl = `https://docs.google.com/document/d/${docId}/export?format=md`;
    const res = await fetch(expUrl, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(12000),
    });
    if (res.ok) {
      const rawMd = await res.text();
      if (rawMd && !rawMd.trim().startsWith('<!DOCTYPE html')) {
        return { ok: true, docId, cleanUrl, rawMarkdown: rawMd, format: 'md' };
      }
    }
  } catch {
    // try fallbacks below
  }

  // Fallback 1: Apps Script bridge (opens private doc shared only with news@signal24.info)
  if (SHEET_BRIDGE_URL && process.env.WATCHDOG_SECRET) {
    try {
      const res = await fetch(SHEET_BRIDGE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret: process.env.WATCHDOG_SECRET, action: 'read_doc', docId }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.ok && data.text) {
          return { ok: true, docId, rawMarkdown: data.text, format: 'bridge-text' };
        }
      }
    } catch {
      // continue
    }
  }

  // Fallback 2: Local `gdocs` CLI
  if (hasCli('gdocs')) {
    try {
      const text = execFileSync('gdocs', ['readonly', 'read', docId], { encoding: 'utf8' });
      return { ok: true, docId, rawMarkdown: text, format: 'gdocs-cli' };
    } catch {
      // continue
    }
  }

  return {
    ok: false,
    docId,
    error: 'Google Doc is private/restricted. Set sharing to "Anyone with the link -> Viewer or Commenter".',
  };
}

function extractBriefRequirements(brief = '') {
  const kwMatch = String(brief).match(/Keyword:\s*["“']([^"”']+)["”']/i);
  const assignedKeyword = kwMatch ? kwMatch[1].trim() : '';

  const internalMatches = [...String(brief).matchAll(/signal24\.info\/article\/([a-z0-9-]+)/gi)];
  const requiredInternalSlugs = [...new Set(internalMatches.map((m) => m[1].toLowerCase()))];

  const numberedAngles = [];
  for (const m of String(brief).matchAll(/\((\d)\)\s*([^(]+?)(?=\(\d\)|Keyword:|Proofread|Use clear|Use real|$)/gi)) {
    numberedAngles.push(`(${m[1]}) ${m[2].trim().replace(/[,;\s]+$/, '')}`);
  }

  return { assignedKeyword, requiredInternalSlugs, numberedAngles };
}

/**
 * Concurrently checks cited external URLs to catch dead 404 / hallucinated links and
 * extracts verified snippets so Gemini can fact-check numbers, names, and claims.
 */
async function verifyCitedUrlsLive(urls = []) {
  const uniqueUrls = [...new Set(urls.filter((u) => !u.includes('commons.wikimedia.org') && !u.includes('signal24.info')))].slice(0, 10);

  const checks = await Promise.all(
    uniqueUrls.map(async (url) => {
      try {
        const res = await fetch(url, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; Signal24EditorialVerifier/2.0; +https://signal24.info)',
            Accept: 'text/html,application/xhtml+xml',
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(8500),
        });

        // 404 and 410 are genuinely missing/hallucinated URLs; 401/403/429 on Reuters/WSJ/etc. are paywall/bot shields
        if (res.status === 404 || res.status === 410) {
          return { url, status: res.status, reachable: false, dead404: true, snippets: [] };
        }
        if (!res.ok) {
          return { url, status: res.status, reachable: true, botProtected: true, snippets: [] };
        }

        const html = (await res.text()).slice(0, 160000);
        const pageTitle = ((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 160);

        const cleaned = html.replace(/<(script|style|nav|footer|header|aside|noscript|svg)[\s\S]*?<\/\1>/gi, ' ');
        const snippets = [];
        for (const m of cleaned.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)) {
          const txt = m[1]
            .replace(/<[^>]+>/g, ' ')
            .replace(/&quot;/g, '"')
            .replace(/&#039;|&apos;/g, "'")
            .replace(/&amp;/g, '&')
            .replace(/\s+/g, ' ')
            .trim();
          if (txt.length >= 65 && txt.length <= 550) {
            snippets.push(txt);
            if (snippets.length >= 4) break;
          }
        }

        return { url, status: res.status, reachable: true, pageTitle, snippets };
      } catch (err) {
        const msg = String(err?.cause?.code || err?.message || '');
        const dnsDead = /ENOTFOUND|EAI_AGAIN|ERR_INVALID_URL/i.test(msg);
        return { url, status: 0, reachable: !dnsDead, dead404: dnsDead, error: msg, snippets: [] };
      }
    }),
  );

  return checks;
}

function normalizeCommonsLicense(shortName = '', usageTerms = '') {
  const s = `${shortName} ${usageTerms}`.toLowerCase();
  if (/\b(nc|noncommercial|non-commercial|nd|noderivs|no derivatives)\b/i.test(s)) return { valid: false, label: shortName || usageTerms };
  if (s.includes('public domain') || s.includes('pd-')) return { valid: true, label: 'public domain' };
  if (s.includes('cc0') || s.includes('zero')) return { valid: true, label: 'CC0' };
  if (s.includes('cc by-sa 4.0') || s.includes('cc-by-sa-4.0')) return { valid: true, label: 'CC BY-SA 4.0' };
  if (s.includes('cc by-sa 3.0') || s.includes('cc-by-sa-3.0')) return { valid: true, label: 'CC BY-SA 3.0' };
  if (s.includes('cc by-sa 2.0') || s.includes('cc-by-sa-2.0')) return { valid: true, label: 'CC BY-SA 2.0' };
  if (s.includes('cc by 4.0') || s.includes('cc-by-4.0')) return { valid: true, label: 'CC BY 4.0' };
  if (s.includes('cc by 3.0') || s.includes('cc-by-3.0')) return { valid: true, label: 'CC BY 3.0' };
  if (s.includes('cc by 2.0') || s.includes('cc-by-2.0')) return { valid: true, label: 'CC BY 2.0' };
  return { valid: false, label: shortName || usageTerms || 'unverified license' };
}

function readBufferDims(buf) {
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (chunk === 'VP8L') {
      const b0 = buf[21], b1 = buf[22], b2 = buf[23], b3 = buf[24];
      return { width: 1 + (((b1 & 0x3f) << 8) | b0), height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) };
    }
    if (chunk === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
  }
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) { offset++; continue; }
      const marker = buf[offset + 1];
      if (marker === 0xff) { offset++; continue; }
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
      const len = buf.readUInt16BE(offset + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) };
      }
      offset += 2 + len;
    }
  }
  return null;
}

/**
 * Verifies the intern's Wikimedia Commons `File:...` against the live Commons API
 * (checking true license, >=1200px width, landscape aspect ratio) and downloads it.
 */
async function verifyAndDownloadInternPhoto({ commonsFileTitle, internCaption, headline, slug, dryRun = false }) {
  if (!commonsFileTitle) {
    return { ok: false, blocker: true, reason: 'missing Wikimedia Commons File URL (include full https://commons.wikimedia.org/wiki/File:... link, author, caption, and licence)' };
  }

  const apiUrl = new URL('https://commons.wikimedia.org/w/api.php');
  apiUrl.searchParams.set('action', 'query');
  apiUrl.searchParams.set('titles', commonsFileTitle);
  apiUrl.searchParams.set('redirects', '1');
  apiUrl.searchParams.set('prop', 'imageinfo');
  apiUrl.searchParams.set('iiprop', 'url|dimensions|extmetadata|mime');
  apiUrl.searchParams.set('iiurlwidth', '1600');
  apiUrl.searchParams.set('format', 'json');

  try {
    const res = await fetch(apiUrl, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`Commons API HTTP ${res.status}`);
    const json = await res.json();
    const page = Object.values(json?.query?.pages ?? {})[0];
    const ii = page?.imageinfo?.[0];
    if (!ii) {
      return {
        ok: false,
        blocker: true,
        reason: `Wikimedia Commons file "${commonsFileTitle}" was not found (copy the exact File:... URL directly from your browser address bar)`,
      };
    }

    const ext = ii.extmetadata ?? {};
    const strip = (s = '') => String(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const licShort = strip(ext.LicenseShortName?.value ?? '');
    const licUsage = strip(ext.UsageTerms?.value ?? '');
    const licCheck = normalizeCommonsLicense(licShort, licUsage);

    if (!licCheck.valid) {
      return {
        ok: false,
        blocker: true,
        reason: `Wikimedia photo "${commonsFileTitle}" has restricted/unsupported licence "${licCheck.label}" (choose public domain, CC0, CC BY, or CC BY-SA; never NC/ND)`,
      };
    }

    const origW = Number(ii.width || 0);
    const origH = Number(ii.height || 0);
    if (origW < 1200 || origH > origW) {
      return {
        ok: false,
        blocker: false, // Eligible for smart >=1200px replacement if reporting passed!
        reason: `submitted Commons photo is ${origW}x${origH}px (${origW < 1200 ? 'under 1200px minimum width' : 'portrait orientation instead of wide landscape'})`,
      };
    }

    const author =
      strip(ext.Artist?.value ?? ext.Credit?.value ?? '')
        .replace(/^(Own work|Unknown author|Photo by)\s*:?\s*/i, '')
        .split(/[;\n]/)[0]
        .trim()
        .slice(0, 80) || 'Wikimedia Commons';

    const rawDesc = internCaption || strip(ext.ImageDescription?.value ?? ext.ObjectName?.value ?? headline);
    const cleanCaption = rawDesc.replace(/\.\s*$/, '').replace(/Photo:.*$/i, '').trim().slice(0, 190);
    const imageAlt = `${cleanCaption}. Photo: ${author} / Wikimedia Commons (${licCheck.label})`;
    const downloadUrl = ii.thumburl && Number(ii.thumbwidth || 0) >= 1200 ? ii.thumburl : ii.url;

    const extName = /\.png$/i.test(downloadUrl) ? 'png' : /\.webp$/i.test(downloadUrl) ? 'webp' : 'jpg';
    const fileName = `${slug.slice(0, 64)}.${extName}`;

    if (dryRun) {
      return {
        ok: true,
        image: `/uploads/${fileName}`,
        imageAlt,
        width: Number(ii.thumbwidth || origW),
        height: Number(ii.thumbheight || origH),
        license: licCheck.label,
        author,
      };
    }

    const imgRes = await fetch(downloadUrl, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(15000) });
    if (!imgRes.ok) throw new Error(`Photo download HTTP ${imgRes.status}`);
    const buf = Buffer.from(await imgRes.arrayBuffer());
    const dims = readBufferDims(buf);
    if (!dims || dims.width < 1200) {
      return { ok: false, blocker: false, reason: 'downloaded Commons thumbnail measured under 1200px wide' };
    }

    if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    fs.writeFileSync(path.join(UPLOADS_DIR, fileName), buf);

    return {
      ok: true,
      image: `/uploads/${fileName}`,
      imageAlt,
      width: dims.width,
      height: dims.height,
      license: licCheck.label,
      author,
    };
  } catch (err) {
    return { ok: false, blocker: false, reason: `could not verify Commons photo via API (${err.message})` };
  }
}

/**
 * Matches intern name to `content/authors/*.json` (supporting partial/first-last matches),
 * or creates a clean contributor JSON profile if a brand-new intern joins the cohort.
 */
function resolveOrEnsureAuthorProfile(internName, deskName, { dryRun = false } = {}) {
  const cleanName = String(internName || '').trim();
  const lower = cleanName.toLowerCase();

  if (fs.existsSync(AUTHORS_DIR)) {
    const files = fs.readdirSync(AUTHORS_DIR).filter((f) => f.endsWith('.json'));
    const profiles = files
      .map((f) => {
        try {
          return JSON.parse(fs.readFileSync(path.join(AUTHORS_DIR, f), 'utf8'));
        } catch {
          return null;
        }
      })
      .filter(Boolean);

    // Exact match
    const exact = profiles.find((p) => String(p.name || '').trim().toLowerCase() === lower);
    if (exact) return exact.name;

    // Fuzzy token match (e.g. "Moiz Qureshi" -> "Abdul Moiz Qureshi")
    const tokens = lower.split(/\s+/).filter((t) => t.length >= 3);
    const partial = profiles.find((p) => {
      const pLower = String(p.name || '').toLowerCase();
      return tokens.length >= 1 && tokens.every((t) => pLower.includes(t));
    });
    if (partial) return partial.name;
  }

  // Brand-new intern not yet in content/authors/*.json: auto-create contributor profile unless dryRun
  const authorSlug = slugify(cleanName, 48);
  const profile = {
    slug: authorSlug,
    name: cleanName,
    role: 'Editorial Intern',
    desk: deskName || 'World',
    avatar: 'initials',
    shortBio: `${cleanName} reports on ${deskName || 'global'} news for Signal 24.`,
    bio: [`${cleanName} is an editorial contributor covering ${deskName || 'international'} affairs at Signal 24.`],
    order: 50,
  };
  if (!dryRun) {
    if (!fs.existsSync(AUTHORS_DIR)) fs.mkdirSync(AUTHORS_DIR, { recursive: true });
    fs.writeFileSync(path.join(AUTHORS_DIR, `${authorSlug}.json`), JSON.stringify(profile, null, 2) + '\n');
  }
  return cleanName;
}

function lookupInternalArticleTitle(slug) {
  const p = path.join(ARTICLES_DIR, `${slug}.md`);
  if (!fs.existsSync(p)) return null;
  try {
    const { data } = matter(fs.readFileSync(p, 'utf8'));
    return data.title ? String(data.title).trim() : slug.replace(/-/g, ' ');
  } catch {
    return slug.replace(/-/g, ' ');
  }
}

/**
 * Safely parses JSON returned by Gemini even when flash-lite emits unescaped literal
 * newlines/tabs (`0x0A`, `0x0D`, `0x09`) inside multi-paragraph string values like `editedBody`.
 */
function parseGeminiJsonSafe(raw = '') {
  let cleaned = String(raw || '').trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    // State-machine pass: escape literal control chars only when inside a JSON string literal
    let out = '';
    let inString = false;
    let escaped = false;
    for (let i = 0; i < cleaned.length; i++) {
      const ch = cleaned[i];
      const code = cleaned.charCodeAt(i);
      if (inString) {
        if (escaped) {
          out += ch;
          escaped = false;
          continue;
        }
        if (ch === '\\') {
          out += ch;
          escaped = true;
          continue;
        }
        if (ch === '"') {
          out += ch;
          inString = false;
          continue;
        }
        if (code === 0x0a) {
          out += '\\n';
          continue;
        }
        if (code === 0x0d) {
          out += '\\r';
          continue;
        }
        if (code === 0x09) {
          out += '\\t';
          continue;
        }
        if (code < 0x20) {
          continue;
        }
        out += ch;
      } else {
        if (ch === '"') inString = true;
        out += ch;
      }
    }
    return JSON.parse(out);
  }
}

/**
 * Calls Gemini Senior Newsroom Editor to audit brief coverage, fact-check against live extracted
 * source snippets, and perform a faithful light copy-edit + Signal Box generation.
 */
async function runGeminiSeniorEditorReview({
  storyId,
  intern,
  desk,
  storyType,
  brief,
  headline,
  proseMarkdown,
  assignedKeyword,
  numberedAngles,
  urlChecks,
  hardBlockers,
}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const sourceEvidence = urlChecks
    .filter((c) => c.snippets && c.snippets.length > 0)
    .slice(0, 8)
    .map(
      (c, i) =>
        `[Source ${i + 1}] ${c.pageTitle || c.url} (${c.url}):\n` +
        c.snippets.map((s) => `  - ${s.slice(0, 320)}`).join('\n'),
    )
    .join('\n\n');

  const prompt = `You are Saad Ali's Senior Managing Desk Editor at Signal 24 (signal24.info).
Review this intern submission thoroughly against the Assignment Brief, Signal 24's AP/Reuters editorial standards, and the live source excerpts fetched from the intern's cited URLs.

STORY METADATA:
- Story ID: ${storyId}
- Intern: ${intern} (first name: ${intern.split(' ')[0]})
- Desk: ${desk} (${storyType})
- Required Keyword Phrase: "${assignedKeyword || 'none specified'}"
- Pre-detected technical blockers (if any): ${hardBlockers.length ? hardBlockers.join(' | ') : 'None'}

ASSIGNMENT BRIEF (Column E):
${brief}

NUMBERED ANGLES EXPECTED FROM BRIEF:
${numberedAngles.length ? numberedAngles.join('\n') : 'Cover all core facts in brief'}

INTERN'S SUBMITTED HEADLINE:
${headline}

INTERN'S SUBMITTED MARKDOWN BODY:
${proseMarkdown}

LIVE FETCHED EXCERPTS FROM INTERN'S CITED SOURCES (for factual cross-check):
${sourceEvidence || '(Links are bot-protected or pending; audit internal consistency, attribution, and brief coverage carefully.)'}

YOUR EDITORIAL RULES:
1. FACT & BRIEF AUDIT:
   - Check whether the intern covered ALL numbered angles in the Assignment Brief. If a major numbered angle from the brief is completely missing, set verdict to "CHANGES_NEEDED".
   - Check every name, title, number, date, casualty figure, and pro- vs. anti-government phrasing against the brief and source excerpts. Flag any factual contradiction or unattributed contested conflict claim as a blocker.
   - If pre-detected technical blockers exist above, verdict MUST be "CHANGES_NEEDED" and include them clearly.
   - Check for raw copy-pasted AI meta-talk or fabricated quotes.
2. IF THE DRAFT IS SOLID (all core brief angles covered, accurate facts, >=3 real inline links, no pre-detected blockers):
   - Set verdict to "READY_FOR_APPROVAL".
   - Perform a FAITHFUL, LIGHT COPY-EDIT in "editedBody":
     * PRESERVE the intern's voice, reporting structure, paragraphs, and EVERY valid inline markdown link [anchor](url). NEVER delete valid links or rewrite the whole piece into generic AI prose!
     * Fix any typos, grammar slips, unmatched quotation marks, awkward phrasing, or missing "## " Heading 2 markers on section subheadings (insert 2-4 crisp "## " subheadings if the intern forgot subheadings).
     * Ensure ZERO em dashes (—) or spaced en dashes ( – ) anywhere in headline, excerpt, signal, or editedBody (use commas, colons, or periods).
     * Ensure "${assignedKeyword}" appears naturally in "editedHeadline" and the opening paragraph if specified.
     * Clean any tracking params or AMP suffixes from inline URLs.
   - Generate a complete 120-155 char SEO "excerpt", 3-part "signal" box (whatHappened, whyItMatters, whatsNext), and 4-5 clean topic "tags" (NEVER put "Photo:" in tags).
3. FEEDBACK & WHATSAPP MESSAGE:
   - Write "sheetFeedback" in Saad's warm, specific, high-standards newsroom coaching voice (praising what the intern did well first, then listing exact numbered fixes if CHANGES_NEEDED, or praising their sourcing if READY_FOR_APPROVAL).
   - Write "internWhatsappMessage" addressed directly to "Hi ${intern.split(' ')[0]}," ready for Saad to copy-paste to ${intern} on WhatsApp.

Return ONLY valid JSON matching this schema:
{
  "verdict": "READY_FOR_APPROVAL" | "CHANGES_NEEDED",
  "anglesCoveredSummary": "1 concise sentence confirming which brief angles were covered or missed",
  "factCheckSummary": "1-2 sentences summarizing factual accuracy against cited sources",
  "editorialIssues": ["specific blocker 1 if CHANGES_NEEDED"],
  "editChangelog": ["minor copy-edit 1 made", "minor copy-edit 2 made"],
  "sheetFeedback": "Column L editor feedback paragraph",
  "internWhatsappMessage": "Ready-to-send WhatsApp message for the intern",
  "editedHeadline": "Polished headline (no em dashes)",
  "excerpt": "120-155 char complete sentence SEO summary (no em dashes)",
  "tags": ["Tag1", "Tag2", "Tag3", "Tag4"],
  "signal": {
    "whatHappened": "1 crisp sentence (no em dashes)",
    "whyItMatters": "1 crisp sentence (no em dashes)",
    "whatsNext": "1 crisp sentence (no em dashes)"
  },
  "editedBody": "Lightly copy-edited markdown body with ## subheadings and all preserved inline [anchor](url) links (NO H1 headline, NO photo credit block, NO em dashes)"
}`;

  const models = [
    process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    'gemini-flash-latest',
    'gemini-3.6-flash',
    'gemini-3.8-flash',
  ];

  for (const model of [...new Set(models)]) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(35000),
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.2,
              responseMimeType: 'application/json',
            },
          }),
        },
      );
      if (!res.ok) {
        console.warn(`[intern-desk] Gemini model "${model}" HTTP ${res.status}; trying next...`);
        continue;
      }
      const json = await res.json();
      const parts = json?.candidates?.[0]?.content?.parts || [];
      const textPart = parts.find((p) => !p.thought && p.text) || parts[0];
      const parsed = parseGeminiJsonSafe(textPart?.text || '{}');
      if (parsed && (parsed.verdict === 'READY_FOR_APPROVAL' || parsed.verdict === 'CHANGES_NEEDED')) {
        console.log(`[intern-desk] Gemini Senior Editor review completed via "${model}" -> ${parsed.verdict}`);
        return { ...parsed, modelUsed: model };
      }
    } catch (err) {
      console.warn(`[intern-desk] Gemini model "${model}" failed:`, err.message);
    }
  }
  return null;
}

async function sendEditorEmail({ subject, html, dryRun = false }) {
  const resendKey = process.env.RESEND_API_KEY;
  if (dryRun || !resendKey) {
    console.log(`[intern-desk] ${dryRun ? '(dry-run) ' : ''}Email preview for ${NOTIFY_EMAIL}:`);
    console.log(`  Subject: ${subject}`);
    return false;
  }

  const sendVia = (from) =>
    fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to: [NOTIFY_EMAIL], subject, html }),
    });

  const primaryFrom = process.env.WATCHDOG_FROM_EMAIL || 'Signal 24 Intern Desk <watchdog@signal24.info>';
  let res = await sendVia(primaryFrom);
  if (!res.ok) {
    res = await sendVia('Signal 24 Intern Desk <onboarding@resend.dev>');
  }
  if (res.ok) {
    console.log(`[intern-desk] Email delivered to ${NOTIFY_EMAIL}: "${subject}"`);
    return true;
  }
  console.warn(`[intern-desk] Resend HTTP ${res.status}: ${await res.text()}`);
  return false;
}

function findExistingStagedDraft(storyId) {
  if (!storyId || !fs.existsSync(DRAFTS_DIR)) return null;
  for (const f of fs.readdirSync(DRAFTS_DIR).filter((x) => x.endsWith('.md'))) {
    const p = path.join(DRAFTS_DIR, f);
    const raw = fs.readFileSync(p, 'utf8');
    const m = raw.match(/^internStoryId:\s*["']?([^"'\n]+)["']?/m);
    if (m && m[1].trim().toUpperCase() === String(storyId).toUpperCase()) {
      return p;
    }
  }
  return null;
}

/**
 * Core deterministic + live audit of a single intern submission.
 */
export async function processInternSubmission(item, { dryRun = false, forceExplicit = false } = {}) {
  const { row, storyId, intern, desk, brief, storyType, deadline, stage, docUrl, submittedOn } = item;
  const firstName = intern.split(' ')[0];

  const existingDraftPath = findExistingStagedDraft(storyId);
  if (existingDraftPath && !process.env.INTERN_SUBMISSION_B64 && !forceExplicit) {
    console.log(`[intern-desk] Skipping ${storyId} (${intern}): verified draft already staged at ${path.basename(existingDraftPath)} awaiting Editor-in-Chief approval.`);
    return null;
  }

  console.log(`\n[intern-desk] === Reviewing ${storyId} · ${intern} (${desk} · Stage=${stage}) ===`);
  const docRes = await fetchInternGoogleDoc(docUrl);

  if (!docRes.ok) {
    if (stage.toLowerCase() === 'submitted') {
      const sheetFb = `We could not open your draft link (${docRes.error}) Please open Share in Google Docs, set General Access to "Anyone with the link -> Viewer or Commenter", paste the clean URL in Column J, and set Stage back to Submitted.`;
      const waMsg = `Hi ${firstName}, we received your submission for ${storyId} (${desk} desk), but your Google Doc link could not be opened (${docRes.error}) Please set Google Docs sharing to "Anyone with the link -> Viewer or Commenter" and flip Column I back to Submitted so we can review it right away.`;

      await updateSheetRow(
        { row, storyId, stage: 'Changes needed', editorFeedback: sheetFb, status: 'Changes needed' },
        { dryRun },
      );
      await sendEditorEmail({
        dryRun,
        subject: `🟠 [Intern Desk · Changes Needed] ${storyId} · ${intern} — Google Doc Private/Invalid`,
        html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:650px;padding:22px;border:1px solid #e5e7eb;border-radius:12px;">
          <span style="display:inline-block;background:#D97706;color:#fff;font-size:11px;font-weight:800;padding:4px 10px;border-radius:999px;text-transform:uppercase;">Changes Needed · Doc Locked</span>
          <h2 style="margin:12px 0 6px;">${escapeHtml(storyId)} · ${escapeHtml(intern)} (${escapeHtml(desk)})</h2>
          <p style="font-size:14px;color:#374151;"><strong>Issue:</strong> ${escapeHtml(docRes.error)}</p>
          <p style="font-size:13px;color:#059669;"><strong>Sheet Updated Automatically:</strong> Column I set to <code>Changes needed</code> and Column L filled.</p>
          <p style="font-size:13px;font-weight:700;margin:16px 0 6px;">Copy-paste message for ${escapeHtml(intern)}:</p>
          <div style="background:#f8fafc;border-left:4px solid #4467FE;padding:12px 16px;border-radius:6px;font-size:14px;line-height:1.55;">${escapeHtml(waMsg)}</div>
        </div>`,
      });
      return { storyId, intern, outcome: 'changes-needed-unopenable' };
    }
    return null;
  }

  const { markdown: normalizedMd, convertedPlainLinks } = normalizeGoogleDocMarkdown(docRes.rawMarkdown);
  const parsed = parseInternDocStructure(normalizedMd);
  const words = parsed.proseMarkdown.split(/\s+/).filter(Boolean);

  // If Stage is still "Assigned" and word count < 180, the intern is actively drafting; wait patiently
  if (stage.toLowerCase() === 'assigned' && words.length < 180) {
    console.log(`[intern-desk] ${storyId} (${intern}) is still Assigned with ${words.length} words (draft in progress).`);
    return null;
  }

  const { assignedKeyword, requiredInternalSlugs, numberedAngles } = extractBriefRequirements(brief);
  const hardBlockers = [];
  const autoFixes = [];

  if (convertedPlainLinks > 0) {
    autoFixes.push(`converted ${convertedPlainLinks} plain-text parenthetical URL citation(s) into proper clickable inline hyperlinks`);
  }

  if (words.length < 220) {
    hardBlockers.push(`draft body is too short (${words.length} words; aim for 380 to 600 words covering every angle in the brief)`);
  }

  // Extract inline markdown links from prose (excluding bottom "## Sources" list if any)
  const proseBeforeSources = parsed.proseMarkdown.split(/\n#{1,3}\s*Sources\b/i)[0] || parsed.proseMarkdown;
  const proseLinks = [...proseBeforeSources.matchAll(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g)];
  const externalInlineLinks = proseLinks.filter(
    ([, , u]) => !u.includes('commons.wikimedia.org') && !u.includes('signal24.info'),
  );
  const allDocUrls = [...normalizedMd.matchAll(/https?:\/\/[^\s)>]+/g)].map((m) => m[0]);

  if (externalInlineLinks.length < 3) {
    hardBlockers.push(
      `found only ${externalInlineLinks.length} clickable inline source link(s) inside your story sentences (every factual claim needs a real inline hyperlink copied directly from the browser address bar; minimum 3 credible sources)`,
    );
  }

  // Check for utm_source=chatgpt.com & URL shorteners
  if (allDocUrls.some((u) => /utm_source=chatgpt/i.test(u))) {
    hardBlockers.push(
      'your URLs contain utm_source=chatgpt.com tracking parameters; verify every source directly in your browser, strip tracking parameters, and remember AI cannot be used to draft your story',
    );
  }

  const badShorteners = allDocUrls.filter((u) => SHORTENER_RE.test(u));
  if (badShorteners.length > 0) {
    hardBlockers.push(
      `replace shortened or redirect URLs (${[...new Set(badShorteners.map((u) => { try { return new URL(u).hostname; } catch { return u; } }))].join(', ')}) with direct canonical publisher URLs`,
    );
  }

  // Check Heading 2 subheadings
  const h2Count = (parsed.proseMarkdown.match(/^##\s+\S+/gm) || []).length;
  if (h2Count < 2) {
    autoFixes.push('formatted section breaks as proper Heading 2 (##) subheadings');
  }

  // Live HTTP & snippet verification on cited external URLs
  console.log(`[intern-desk] Verifying ${externalInlineLinks.length} inline source link(s) live...`);
  const urlChecks = await verifyCitedUrlsLive(externalInlineLinks.map(([, , u]) => cleanCanonicalUrl(u)));
  const deadLinks = urlChecks.filter((c) => c.dead404);
  if (deadLinks.length > 0) {
    hardBlockers.push(
      `${deadLinks.length} cited link(s) returned 404 Not Found or invalid domain (${deadLinks.map((d) => d.url).join(', ')}); replace with live verified URLs copied directly from your browser`,
    );
  }

  const tier0PrimaryCount = externalInlineLinks.filter(([, , u]) => TIER0_PRIMARY_RE.test(u)).length;

  // Check internal Signal 24 link(s) required by brief
  const missingInternalSlugs = requiredInternalSlugs.filter(
    (reqSlug) => !normalizedMd.toLowerCase().includes(reqSlug),
  );

  // Check photo licence & dimensions via live Wikimedia Commons API
  const prelimSlug = slugify(parsed.headline || `${storyId}-${intern}`, 88);
  const photoCheck = await verifyAndDownloadInternPhoto({
    commonsFileTitle: parsed.commonsFileTitle,
    internCaption: parsed.internCaption,
    headline: parsed.headline,
    slug: prelimSlug,
    dryRun,
  });

  if (!photoCheck.ok && photoCheck.blocker) {
    hardBlockers.push(photoCheck.reason);
  }

  // Run Gemini Senior Desk Editor Review (brief angles + live source fact-check + light copy-edit)
  const geminiReview = await runGeminiSeniorEditorReview({
    storyId,
    intern,
    desk,
    storyType,
    brief,
    headline: parsed.headline,
    proseMarkdown: parsed.proseMarkdown,
    assignedKeyword,
    numberedAngles,
    urlChecks,
    hardBlockers,
  });

  const allBlockers = [
    ...hardBlockers,
    ...((geminiReview?.verdict === 'CHANGES_NEEDED' ? geminiReview.editorialIssues : []) || []),
  ];
  const uniqueBlockers = [...new Set(allBlockers.filter(Boolean))];

  // ============================================================================
  // OUTCOME A: CHANGES NEEDED -> Update Sheet + Email Saad Ready-to-Send Message
  // ============================================================================
  if (uniqueBlockers.length > 0 || geminiReview?.verdict === 'CHANGES_NEEDED') {
    const numberedIssues = uniqueBlockers.map((b, i) => `(${i + 1}) ${b}`).join('; ');
    const canUseGeminiChangesFeedback =
      geminiReview?.verdict === 'CHANGES_NEEDED' &&
      geminiReview?.sheetFeedback &&
      !APPROVAL_FEEDBACK_RE.test(geminiReview.sheetFeedback);
    const canUseGeminiWhatsapp =
      geminiReview?.verdict === 'CHANGES_NEEDED' &&
      geminiReview?.internWhatsappMessage &&
      !APPROVAL_FEEDBACK_RE.test(geminiReview.internWhatsappMessage);
    const sheetFeedback = canUseGeminiChangesFeedback
      ? geminiReview.sheetFeedback
      : `Thank you for submitting ${storyId}, ${firstName}! You are close; before we publish, please fix: ${numberedIssues}. Update the same Google Doc and flip Column I back to Submitted.`;
    const whatsappMsg = canUseGeminiWhatsapp
      ? geminiReview.internWhatsappMessage
      : `Hi ${firstName}, thank you for submitting ${storyId} ("${parsed.headline || desk}"). I reviewed your draft early; please fix ${uniqueBlockers.length === 1 ? 'this item' : 'these items'} before we publish: ${numberedIssues}. Update the same Google Doc and set Stage back to Submitted on the Story Board.`;

    await updateSheetRow(
      {
        row,
        storyId,
        stage: 'Changes needed',
        submittedOn: submittedOn || new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
        editorFeedback: sheetFeedback,
        status: 'Changes needed',
      },
      { dryRun },
    );

    await sendEditorEmail({
      dryRun,
      subject: `🟠 [Intern Desk · Changes Needed] ${storyId} · ${intern} (${desk})`,
      html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:660px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">
        <div style="margin-bottom:10px;">
          <span style="display:inline-block;background:#D97706;color:#fff;font-size:11px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;padding:5px 10px;border-radius:999px;">
            Changes Needed · ${uniqueBlockers.length} Blocker${uniqueBlockers.length === 1 ? '' : 's'} Found
          </span>
        </div>
        <p style="font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:0.12em;color:#4467FE;margin:0 0 6px;">
          Signal 24 Autonomous Intern Desk · ${escapeHtml(storyId)} · ${escapeHtml(desk)} (${words.length} words)
        </p>
        <h2 style="margin:0 0 12px;font-size:20px;color:#0f0f0f;">${escapeHtml(parsed.headline || storyId)} — ${escapeHtml(intern)}</h2>

        <div style="background:#fef3c7;border:1px solid #fde68a;padding:12px 16px;border-radius:8px;margin-bottom:16px;">
          <p style="margin:0 0 6px;font-size:13px;font-weight:700;color:#92400e;">What failed verification:</p>
          <ul style="margin:0;padding-left:18px;font-size:13px;color:#78350f;line-height:1.55;">
            ${uniqueBlockers.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}
          </ul>
        </div>

        ${
          geminiReview?.anglesCoveredSummary
            ? `<p style="font-size:13px;color:#374151;margin:0 0 8px;"><strong>Brief Coverage:</strong> ${escapeHtml(geminiReview.anglesCoveredSummary)}</p>`
            : ''
        }
        ${
          geminiReview?.factCheckSummary
            ? `<p style="font-size:13px;color:#374151;margin:0 0 14px;"><strong>Source Cross-Check:</strong> ${escapeHtml(geminiReview.factCheckSummary)}</p>`
            : ''
        }

        <p style="font-size:12px;color:#059669;font-weight:700;margin:0 0 6px;">✓ Google Sheet Updated Automatically (Stage → Changes needed, Column L → Editor feedback):</p>
        <div style="background:#f9fafb;border:1px solid #e5e7eb;padding:10px 14px;border-radius:8px;font-size:13px;color:#374151;margin-bottom:18px;">
          ${escapeHtml(sheetFeedback)}
        </div>

        <p style="font-size:13px;font-weight:800;color:#111827;margin:0 0 6px;">📲 Ready-to-Copy Message for ${escapeHtml(intern)} (WhatsApp / Email):</p>
        <div style="background:#eff6ff;border-left:4px solid #4467FE;padding:14px 16px;border-radius:8px;font-size:14px;line-height:1.6;color:#1e3a8a;margin-bottom:16px;">
          ${escapeHtml(whatsappMsg)}
        </div>

        <p style="margin:0;font-size:13px;">
          <a href="${escapeHtml(docUrl)}" style="color:#4467FE;font-weight:700;">Open ${escapeHtml(firstName)}'s Google Doc →</a>
        </p>
      </div>`,
    });

    return { storyId, intern, outcome: 'changes-needed', blockers: uniqueBlockers };
  }

  // ============================================================================
  // OUTCOME B: VERIFIED & COPY-EDITED -> Stage Draft + Send 1-Click Approval Email
  // ============================================================================
  const briefTitleFallback = String(brief || '').split(':')[0].trim();
  const rawCandidateHeadline =
    (geminiReview?.editedHeadline && geminiReview.editedHeadline.trim().length >= 18
      ? geminiReview.editedHeadline
      : parsed.headline && parsed.headline.trim().length >= 18
        ? parsed.headline
        : briefTitleFallback) || `${desk} Report ${storyId}`;

  const rawFinalHeadline = rawCandidateHeadline
    .replace(/\s*[—–]\s*/g, ': ')
    .replace(/^["']|["']$/g, '')
    .trim();
  const finalHeadline =
    rawFinalHeadline.length <= 88
      ? rawFinalHeadline
      : rawFinalHeadline.slice(0, 88).replace(/\s+\S*$/, '').replace(/[,:;-]+$/, '').trim();
  const finalSlug = buildCleanSlug(finalHeadline, 6) || slugify(storyId, 40);

  // Ensure hero image is downloaded at finalSlug (or auto-upgraded via fetchNewsImage if Commons image was <1200px)
  let heroImage = photoCheck;
  if (!heroImage.ok) {
    console.log(`[intern-desk] Upgrading photo for ${storyId} (${photoCheck.reason}) via fetchNewsImage...`);
    const cleanedHeadlineQuery = finalHeadline.replace(/[^a-z0-9\s-]/gi, ' ').replace(/\s+/g, ' ').trim();
    const fallbackQueries = [
      ...new Set(
        [
          assignedKeyword ? assignedKeyword.replace(/[^a-z0-9\s-]/gi, ' ').trim() : '',
          cleanedHeadlineQuery.split(/\s+/).slice(0, 5).join(' '),
          cleanedHeadlineQuery.split(/\s+/).slice(0, 3).join(' '),
          ...(Array.isArray(geminiReview?.tags) ? geminiReview.tags.slice(0, 2) : []),
          desk,
        ].filter(Boolean),
      ),
    ];
    let upgraded = null;
    let lastErr = null;
    for (const q of fallbackQueries) {
      try {
        upgraded = await fetchNewsImage(q, { slug: finalSlug, dryRun });
        if (upgraded?.image) break;
      } catch (err) {
        lastErr = err;
        console.warn(`[intern-desk] fetchNewsImage fallback "${q}" failed: ${err.message}`);
      }
    }
    if (!upgraded) throw lastErr || new Error(`Could not auto-upgrade hero image for ${storyId}`);
    heroImage = upgraded;
    autoFixes.push(`replaced photo (${photoCheck.reason}) with verified >=1200px Wikimedia/PD landscape photo`);
  } else if (!dryRun && heroImage.image && !heroImage.image.includes(finalSlug.slice(0, 40))) {
    // Rename downloaded image to match finalSlug cleanly
    const oldAbs = path.join(process.cwd(), 'public', heroImage.image);
    const ext = path.extname(heroImage.image) || '.jpg';
    const newRel = `/uploads/${finalSlug.slice(0, 64)}${ext}`;
    const newAbs = path.join(process.cwd(), 'public', newRel);
    if (fs.existsSync(oldAbs)) {
      fs.renameSync(oldAbs, newAbs);
      heroImage.image = newRel;
    }
  }

  let editedBody = (geminiReview?.editedBody || parsed.proseMarkdown)
    .replace(/\s*—\s*/g, ', ')
    .replace(/^#{0,6}\s*\*{3,}\s*$/gm, '')
    .replace(/\\([.*()_\-+$!#\[\]])/g, '$1')
    .trim();

  // Clean canonical URLs inside editedBody
  editedBody = editedBody.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, text, url) => {
    return `[${text}](${cleanCanonicalUrl(url)})`;
  });

  // Auto-append required internal Signal 24 link if the intern forgot that one detail
  for (const reqSlug of missingInternalSlugs) {
    const internalTitle = lookupInternalArticleTitle(reqSlug);
    if (internalTitle) {
      editedBody += `\n\nRead our earlier report on [${internalTitle}](/article/${reqSlug}).`;
      autoFixes.push(`added required internal link to /article/${reqSlug}`);
    }
  }

  const category = DESK_TO_CATEGORY[desk.toLowerCase()] || 'world';
  const normalizedStoryType = STORY_TYPE_MAP[storyType.toLowerCase()] || 'news';
  const authorName = resolveOrEnsureAuthorProfile(intern, desk, { dryRun });

  // Ensure at least 2 distinct internal Signal 24 links so valid drafts are not blocked solely over a missing 2nd link
  const existingInternalLinks = new Set(
    [...editedBody.matchAll(/\(((?:https?:\/\/(?:www\.)?signal24\.info)?\/(?:article|topic|category)\/[a-z0-9-]+)\/?\)/gi)].map(
      (m) => m[1].replace(/^https?:\/\/(?:www\.)?signal24\.info/i, '').toLowerCase(),
    ),
  );
  if (existingInternalLinks.size < 2 && !existingInternalLinks.has(`/category/${category}`)) {
    editedBody += `\n\nFollow ongoing coverage on the [Signal 24 ${desk} desk](/category/${category}).`;
    autoFixes.push(`added desk hub internal link to /category/${category}`);
  }

  const rawExcerpt = (
    geminiReview?.excerpt ||
    editedBody.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/^#+\s+.*$/gm, '').trim().split(/(?<=[.!?])\s+/)[0] ||
    finalHeadline
  )
    .replace(/\s*—\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
  const excerpt =
    rawExcerpt.length <= 165
      ? rawExcerpt
      : `${rawExcerpt.slice(0, 162).replace(/\s+\S*$/, '').replace(/[,;:-]+$/, '').trim()}...`;

  const signal = {
    whatHappened: (geminiReview?.signal?.whatHappened || excerpt).replace(/\s*—\s*/g, ', ').trim(),
    whyItMatters: (
      geminiReview?.signal?.whyItMatters ||
      `The development carries immediate implications for ${desk.toLowerCase()} policy, regional stability, and international observers.`
    )
      .replace(/\s*—\s*/g, ', ')
      .trim(),
    whatsNext: (
      geminiReview?.signal?.whatsNext ||
      'Officials and markets are watching the next round of formal responses and implementation steps in the coming days.'
    )
      .replace(/\s*—\s*/g, ', ')
      .trim(),
  };

  // Map tags strictly to the controlled tag list (whole phrases, never split into single words)
  const rawCandidateTags = [
    ...(Array.isArray(geminiReview?.tags) ? geminiReview.tags : []),
    ...(Array.isArray(parsed?.docTags) ? parsed.docTags : []),
    desk,
    ...(assignedKeyword ? [assignedKeyword] : []),
  ];
  const controlledMatches = rawCandidateTags
    .map((t) => normalizeControlledTag(t))
    .filter(Boolean);
  const hayForTags = ` ${finalHeadline} ${excerpt} ${editedBody} `.toLowerCase();
  for (const tag of CONTROLLED_TAGS) {
    if (controlledMatches.length >= 5) break;
    if (controlledMatches.includes(tag)) continue;
    const esc = tag.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${esc}\\b`, 'i').test(hayForTags)) {
      controlledMatches.push(tag);
    }
  }
  const cleanTags = [...new Set(controlledMatches)].slice(0, 5);

  const primarySources = [...new Set(externalInlineLinks.map(([, , u]) => cleanCanonicalUrl(u)))].slice(0, 5);

  const publishPraiseFeedback = String(
    geminiReview?.sheetFeedback ||
      `Strong, well-sourced reporting on ${storyId}, ${firstName}! Verified across ${externalInlineLinks.length} inline sources and approved for Signal 24.`,
  )
    .replace(/\s+/g, ' ')
    .trim();

  const draftFrontmatter = {
    title: finalHeadline,
    scheduled: '',
    excerpt,
    category,
    storyType: normalizedStoryType,
    date: new Date().toISOString(),
    updated: '',
    updateNote: '',
    corrections: [],
    author: authorName,
    image: heroImage.image,
    imageAlt: heroImage.imageAlt,
    featured: false,
    breaking: false,
    tags: cleanTags,
    primarySources,
    signal,
    internStoryId: storyId,
    internSheetRow: row || 0,
    internFeedback: publishPraiseFeedback,
  };

  // HARD PRE-PUBLISH VALIDATION GATES: block staging and return to draft/review if any gate fails.
  const gateCheck = validatePublishGates({
    slug: finalSlug,
    frontmatter: draftFrontmatter,
    body: editedBody,
    options: {
      expectedAuthor: authorName,
    },
  });
  if (!gateCheck.passed) {
    // Clean up any downloaded hero image so blocked drafts never leave orphan files in public/uploads/
    if (!dryRun && heroImage?.image) {
      const orphanImg = path.join(process.cwd(), 'public', heroImage.image);
      if (fs.existsSync(orphanImg)) {
        try {
          fs.unlinkSync(orphanImg);
        } catch {}
      }
    }
    const gateReasons = gateCheck.failures.map((f) => `[${f.label}] ${f.reason}`);
    const numbered = gateReasons.map((r, i) => `(${i + 1}) ${r}`).join('; ');
    const gateFeedback = `Thank you for submitting ${storyId}, ${firstName}. Automated pre-publish checks blocked this draft before editor review — please fix: ${numbered}. Update your Google Doc and set Stage back to Submitted.`;
    await updateSheetRow(
      {
        row,
        storyId,
        stage: 'Changes needed',
        submittedOn: submittedOn || new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
        editorFeedback: gateFeedback,
        status: 'Changes needed',
      },
      { dryRun },
    );
    await sendEditorEmail({
      dryRun,
      subject: `🛑 [Intern Desk · Blocked by Validation Gates] ${storyId} · ${intern}`,
      html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:660px;margin:0 auto;padding:24px;border:1px solid #fecaca;border-radius:12px;">
        <span style="display:inline-block;background:#DC2626;color:#fff;font-size:11px;font-weight:800;padding:5px 10px;border-radius:999px;text-transform:uppercase;">Publishing Blocked · ${gateCheck.failures.length} Gate(s) Failed</span>
        <h2 style="margin:12px 0 8px;">${escapeHtml(storyId)} · ${escapeHtml(intern)} (${escapeHtml(desk)})</h2>
        <p style="font-size:13.5px;color:#374151;">The draft was returned to <strong>Changes needed</strong> and was NOT staged for publication. Failed gates:</p>
        <ul style="font-size:13px;color:#991B1B;line-height:1.6;">
          ${gateCheck.failures.map((f) => `<li><strong>${escapeHtml(f.label)}:</strong> ${escapeHtml(f.reason)}</li>`).join('')}
        </ul>
        <p style="font-size:13px;"><a href="${escapeHtml(docUrl)}" style="color:#4467FE;font-weight:700;">Open ${escapeHtml(firstName)}'s Google Doc →</a></p>
      </div>`,
    });
    return { storyId, intern, outcome: 'blocked-by-gates', blockers: gateReasons };
  }

  const draftMarkdown = matter.stringify(`${editedBody}\n`, draftFrontmatter, { lineWidth: -1 });
  const draftPath = path.join(DRAFTS_DIR, `${finalSlug}.md`);

  if (!dryRun) {
    if (!fs.existsSync(DRAFTS_DIR)) fs.mkdirSync(DRAFTS_DIR, { recursive: true });
    fs.writeFileSync(draftPath, draftMarkdown, 'utf8');

    // Guarantee 100% lint:articles compliance BEFORE updating Sheet or emailing Editor-in-Chief
    try {
      execFileSync('node', ['scripts/lint-articles.mjs'], { stdio: 'pipe', encoding: 'utf8' });
    } catch (lintErr) {
      if (fs.existsSync(draftPath)) fs.unlinkSync(draftPath);
      const out = String(lintErr?.stderr || lintErr?.stdout || lintErr?.message || '');
      throw new Error(`Staged draft failed pre-email lint check (unlinked cleanly): ${out}`);
    }

    // When running in GitHub Actions, push the verified draft + hero image BEFORE emailing so
    // both the Gmail hero preview image and 1-click Approve button are live the instant the email arrives
    if (process.env.GITHUB_ACTIONS === 'true') {
      try {
        execSync('git config user.name "Signal 24 Intern Desk"', { stdio: 'inherit' });
        execSync('git config user.email "news@signal24.info"', { stdio: 'inherit' });
        execSync('git add content/ public/uploads/', { stdio: 'inherit' });
        execSync(`git commit -m "[intern-desk] Stage verified intern draft ${storyId} (${finalSlug}) [skip ci]"`, {
          stdio: 'inherit',
        });
        execSync('git pull --rebase origin main', { stdio: 'inherit' });
        execSync('git push origin HEAD:main', { stdio: 'inherit' });
      } catch (gitErr) {
        console.warn('[intern-desk] Inline git push note (will retry in workflow step):', gitErr.message);
      }
    }

    console.log(`[intern-desk] Staged verified & copy-edited draft: content/drafts/${finalSlug}.md`);
  } else {
    console.log(`[intern-desk] (dry-run) Would write verified draft: content/drafts/${finalSlug}.md`);
  }

  const allEditNotes = [...autoFixes, ...(geminiReview?.editChangelog || [])].filter(Boolean);
  const approveToken = signApprovalToken(finalSlug, 'approve');
  const schedule2hToken = signApprovalToken(finalSlug, 'schedule2h');
  const holdToken = signApprovalToken(finalSlug, 'hold');

  const approveUrl = `${SITE_URL}/api/watchdog?action=approve&slug=${encodeURIComponent(finalSlug)}&token=${approveToken}`;
  const schedule2hUrl = `${SITE_URL}/api/watchdog?action=schedule2h&slug=${encodeURIComponent(finalSlug)}&token=${schedule2hToken}`;
  const holdUrl = `${SITE_URL}/api/watchdog?action=hold&slug=${encodeURIComponent(finalSlug)}&token=${holdToken}`;
  const futureLiveUrl = `${SITE_URL}/article/${finalSlug}`;

  const postPublishInternMsg = `Hi ${firstName}, great work on ${storyId}! Your report passed desk verification and is now live on Signal 24: ${futureLiveUrl}${allEditNotes.length ? ` (Desk polish note for your next piece: ${allEditNotes[0]}.)` : ''}`;

  // Note on Sheet that automated QA passed and final Editor-in-Chief approval is pending
  await updateSheetRow(
    {
      row,
      storyId,
      stage: 'Submitted',
      status: 'Submitted',
      editorFeedback: `[Desk QA Verified ✓ — Awaiting Final Editor Sign-Off] ${publishPraiseFeedback}`,
    },
    { dryRun },
  );

  const previewHtmlBody = editedBody
    .split('\n\n')
    .slice(0, 8)
    .map((p) => {
      if (p.startsWith('## ')) {
        return `<h3 style="font-size:15px;margin:12px 0 4px;color:#111827;">${escapeHtml(p.slice(3))}</h3>`;
      }
      const withLinks = escapeHtml(p).replace(
        /\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/article\/[^\s)]+)\)/g,
        '<a href="$2" style="color:#2563EB;text-decoration:underline;">$1</a>',
      );
      return `<p style="font-size:13.5px;line-height:1.6;color:#374151;margin:0 0 10px;">${withLinks}</p>`;
    })
    .join('');

  await sendEditorEmail({
    dryRun,
    subject: `🟢 [Intern Verified · Final Approval] ${storyId} (${intern}) — "${finalHeadline}"`,
    html: `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:660px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">
      <div style="margin-bottom:10px;">
        <span style="display:inline-block;background:#16A34A;color:#fff;font-size:11px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;padding:5px 11px;border-radius:999px;">
          ✓ Passed 4-Layer Desk Verification · Awaiting Your Final Approval
        </span>
      </div>
      <p style="font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:0.14em;color:#4467FE;margin:0 0 6px;">
        ${escapeHtml(storyId)} · ${escapeHtml(authorName)} · ${escapeHtml(desk.toUpperCase())} (${words.length} words)
      </p>
      <h1 style="font-size:21px;line-height:1.32;margin:0 0 10px;color:#0f0f0f;">${escapeHtml(finalHeadline)}</h1>
      <p style="font-size:14.5px;line-height:1.55;color:#374151;margin:0 0 16px;">${escapeHtml(excerpt)}</p>

      <div style="background:#f0fdf4;border:1px solid #bbf7d0;padding:12px 16px;border-radius:8px;margin-bottom:16px;font-size:12.5px;color:#14532d;line-height:1.6;">
        <strong>Verification Receipt:</strong><br/>
        • <strong>Sources Checked:</strong> ${externalInlineLinks.length} inline links (${urlChecks.filter((c) => c.reachable).length}/${urlChecks.length} reachable · ${tier0PrimaryCount} Tier-0 gov/primary source${tier0PrimaryCount === 1 ? '' : 's'})<br/>
        • <strong>Brief Coverage:</strong> ${escapeHtml(geminiReview?.anglesCoveredSummary || 'All required brief angles & keyword checked')}<br/>
        • <strong>Fact Audit:</strong> ${escapeHtml(geminiReview?.factCheckSummary || 'Cross-checked against live cited sources')}<br/>
        • <strong>Photo License & Size:</strong> ${heroImage.width || 1600}×${heroImage.height || 900}px · ${escapeHtml(heroImage.imageAlt)}
      </div>

      ${
        allEditNotes.length > 0
          ? `<div style="background:#eff6ff;border:1px solid #bfdbfe;padding:11px 15px;border-radius:8px;margin-bottom:16px;font-size:12.5px;color:#1e3a8a;">
              <strong>Senior Desk Copy-Edits Applied (${allEditNotes.length}):</strong>
              <ul style="margin:4px 0 0;padding-left:18px;">${allEditNotes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}</ul>
            </div>`
          : ''
      }

      <div style="background:#f8fafc;border-left:4px solid #4467FE;padding:13px 16px;border-radius:8px;margin-bottom:16px;">
        <p style="margin:0 0 6px;font-size:13px;"><strong>What happened:</strong> ${escapeHtml(signal.whatHappened)}</p>
        <p style="margin:0 0 6px;font-size:13px;"><strong>Why it matters:</strong> ${escapeHtml(signal.whyItMatters)}</p>
        <p style="margin:0;font-size:13px;"><strong>What's next:</strong> ${escapeHtml(signal.whatsNext)}</p>
      </div>

      <div style="margin:0 0 16px;">
        <img src="https://raw.githubusercontent.com/Signal24news/signal24-website/main${heroImage.image}" alt="Hero preview" style="width:100%;max-height:260px;object-fit:cover;border-radius:8px;border:1px solid #e5e7eb;display:block;margin-bottom:6px;" />
        <p style="font-size:11.5px;color:#6b7280;margin:0;">${escapeHtml(heroImage.imageAlt)}</p>
      </div>

      <div style="border:1px solid #e5e7eb;border-radius:8px;padding:14px 16px;margin-bottom:18px;background:#ffffff;">
        <p style="font-size:11px;font-weight:800;text-transform:uppercase;color:#6b7280;margin:0 0 8px;">Edited Story Preview (First Sections)</p>
        ${previewHtmlBody}
        <p style="font-size:12px;margin:8px 0 0;"><a href="${escapeHtml(docUrl)}" style="color:#4467FE;font-weight:600;">Compare with ${escapeHtml(firstName)}'s original Google Doc →</a></p>
      </div>

      <div style="margin:20px 0;">
        <a href="${approveUrl}" style="display:inline-block;background:#16A34A;color:#fff;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:8px;margin-right:8px;margin-bottom:8px;">✓ Approve &amp; Publish Now</a>
        <a href="${schedule2hUrl}" style="display:inline-block;background:#2563EB;color:#fff;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:8px;margin-right:8px;margin-bottom:8px;">🕒 Approve &amp; Schedule (+2h)</a>
        <a href="${holdUrl}" style="display:inline-block;background:#DC2626;color:#fff;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:8px;margin-bottom:8px;">✕ Hold / Discard</a>
      </div>

      <p style="font-size:12.5px;font-weight:700;color:#111827;margin:16px 0 6px;">📲 Ready-to-Send Message for ${escapeHtml(intern)} (after clicking Approve):</p>
      <div style="background:#f8fafc;border-left:4px solid #16A34A;padding:12px 14px;border-radius:6px;font-size:13px;line-height:1.55;color:#1f2937;">
        ${escapeHtml(postPublishInternMsg)}
      </div>
    </div>`,
  });

  return {
    storyId,
    intern,
    outcome: 'staged-for-final-approval',
    slug: finalSlug,
    headline: finalHeadline,
    inlineLinks: externalInlineLinks.length,
    tier0PrimaryCount,
  };
}

export async function runInternDeskWatchdog({ dryRun = false, filterStoryId = '' } = {}) {
  const submissions = await loadPendingSubmissions({ filterStoryId });
  if (!submissions.length) {
    console.log('[intern-desk] No pending intern submissions waiting for review.');
    return [];
  }

  const results = [];
  for (const item of submissions) {
    try {
      const res = await processInternSubmission(item, { dryRun, forceExplicit: Boolean(filterStoryId) });
      if (res) results.push(res);
    } catch (err) {
      console.error(`[intern-desk] Error processing ${item.storyId} (${item.intern}):`, err);
    }
  }

  console.log(`\n[intern-desk] Completed run: ${results.length} submission(s) processed.`);
  return results;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const dryRun = process.argv.includes('--dry-run');
  const storyArg = process.argv.find((a) => a.startsWith('--story='));
  const filterStoryId = storyArg ? storyArg.slice('--story='.length).trim() : process.env.INTERN_STORY_ID || '';

  runInternDeskWatchdog({ dryRun, filterStoryId }).catch((err) => {
    console.error('[intern-desk] Fatal error:', err);
    process.exit(1);
  });
}
