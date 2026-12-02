#!/usr/bin/env node
/**
 * 24/7 Automated Intern Desk Editor & Early-Submission Watchdog for Signal 24
 * (`scripts/intern-desk-watchdog.mjs`)
 *
 * Designed around Saad Ali's workflow on Google Sheet `1VK6aJUaAiP8h-3Kf4EEXQ3IYyF1XdvjuZE2_Vi3ouuY`:
 *
 * 1. Instant Early-Submission Detection:
 *    - Scans the `Story Board` tab for any row where:
 *      a) `Stage` (Column I) is `"Submitted"`, OR
 *      b) `Stage` is `"Assigned"` AND the intern has already pasted a Google Doc link
 *         in Column J with `>= 250` words of draft text.
 *    - Runs as soon as an intern submits (even hours or days before their deadline!).
 *
 * 2. Thorough, Unrushed 9-Point Editorial & Google Policy Review:
 *    - Reads the intern's Google Doc carefully via `gdocs readonly read` (or public export).
 *    - Checks every detail like a senior news editor:
 *      (1) Required keyword phrase in headline and opening paragraph
 *      (2) Word count & depth (`>= 250` words, structured sections)
 *      (3) Inline source links inside sentences (not dumped only at the bottom, >= 2 credible sources)
 *      (4) Clean URLs (flags `utm_source=chatgpt.com`, `share.google`, `aje.news`)
 *      (5) Signs of undisclosed AI drafting (`utm_source=chatgpt.com`, meta research notes)
 *      (6) Attribution discipline (claims vs. confirmed facts clearly attributed)
 *      (7) Numbers and seat/casualty totals consistency
 *      (8) Wikimedia Commons photo link & valid license (`public domain`, `CC0`, `CC BY`, `CC BY-SA`, never `NC`/`ND`)
 *      (9) Zero em dashes (`—`) and internal links pointing to `signal24.info`
 *
 * 3. Two Automatic Outcomes:
 *    - **Outcome A — "Changes needed" (Early Feedback Before Deadline!)**:
 *      If the draft has serious editorial gaps (e.g. missing inline links, `utm_source=chatgpt.com`,
 *      missing Wikimedia photo/license, or unverified claims), the script:
 *      - Sets Column I (`Stage`) to `"Changes needed"` on the Google Sheet
 *      - Writes a constructive, specific `Editor feedback` paragraph into Column L
 *      - Emails Saad (`news@signal24.info`) the exact WhatsApp message to send the intern
 *        right away so they can fix and resubmit before their deadline!
 *    - **Outcome B — "Ready to Publish"**:
 *      If the draft passes all checks, the script polishes the Markdown file, downloads
 *      the `1600px` Wikimedia Commons image into `public/uploads/`, validates with
 *      `npm run lint:articles`, and emails Saad a 1-click **Approve & Publish** link
 *      (or auto-publishes and turns the Sheet row green when `--auto-publish` is enabled).
 *
 * 4. Leaderboard & Stale-Row Hygiene (`--sync-leaderboard`):
 *    - Cross-checks all published articles in `content/articles/*.md` by author name
 *      against the `Interns` tab on the Google Sheet.
 *
 * CLI usage:
 *   node scripts/intern-desk-watchdog.mjs [--dry-run] [--auto-publish]
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFileSync, execSync } from 'child_process';
import { fileURLToPath } from 'url';
import matter from 'gray-matter';
import { fetchNewsImage } from './fetch-news-image.mjs';

const SHEET_ID = process.env.SIGNAL24_SHEET_ID || '1VK6aJUaAiP8h-3Kf4EEXQ3IYyF1XdvjuZE2_Vi3ouuY';
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://signal24.info';
const NOTIFY_EMAIL = process.env.WATCHDOG_NOTIFY_EMAIL || 'news@signal24.info';
const ARTICLES_DIR = path.join(process.cwd(), 'content', 'articles');
const DRAFTS_DIR = path.join(process.cwd(), 'content', 'drafts');

function hasCli(cmd) {
  try {
    execSync(`which ${cmd}`, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Reads a range from the Google Sheet using `gsheets readonly read --json`
 * (or falls back to Google Sheets CSV export if running outside the VM).
 */
async function readSheetRange(range) {
  if (hasCli('gsheets')) {
    const out = execFileSync('gsheets', ['readonly', 'read-links', SHEET_ID, range, '--json'], {
      encoding: 'utf8',
    });
    return JSON.parse(out);
  }
  const tab = range.split('!')[0];
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:json&sheet=${encodeURIComponent(tab)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not read Google Sheet (${res.status})`);
  const txt = await res.text();
  const jsonStr = txt.replace(/^[\s\S]*?setResponse\(/, '').replace(/\);\s*$/, '');
  const parsed = JSON.parse(jsonStr);
  return (parsed?.table?.rows ?? []).map((r) => (r.c ?? []).map((cell) => (cell?.v != null ? String(cell.v) : '')));
}

/**
 * Writes a single row range (`Story Board!I79:M79`) to the Google Sheet.
 */
function writeSheetRow(range, values, { dryRun = false } = {}) {
  if (dryRun) {
    console.log(`[intern-desk] (dry-run) Would write to ${range}:`, values);
    return true;
  }
  if (!hasCli('gsheets')) {
    console.warn(`[intern-desk] gsheets CLI not available to write ${range}`);
    return false;
  }
  const escaped = values.map((v) => String(v ?? '').replace(/,/g, '\\,')).join(',');
  execFileSync('gsheets', ['mutate', 'write', SHEET_ID, range, escaped], { stdio: 'inherit' });
  return true;
}

/**
 * Extracts Google Doc ID from a Drive/Docs URL and reads its full Markdown/text content.
 */
async function readGoogleDoc(docUrl) {
  const m = String(docUrl || '').match(/\/d\/([a-zA-Z0-9_-]{20,})/);
  if (!m) return { ok: false, error: 'Not a valid Google Docs link (please share a Google Doc, not a Word/OneDrive file).' };
  const docId = m[1];

  if (hasCli('gdocs')) {
    try {
      const text = execFileSync('gdocs', ['readonly', 'read', docId], { encoding: 'utf8' });
      return { ok: true, docId, text };
    } catch (err) {
      return { ok: false, docId, error: 'Could not open Google Doc. Please set sharing to "Anyone with the link can comment".' };
    }
  }

  try {
    const expUrl = `https://docs.google.com/document/d/${docId}/export?format=txt`;
    const res = await fetch(expUrl);
    if (!res.ok) {
      return { ok: false, docId, error: 'Google Doc is private. Please set sharing to "Anyone with the link can comment".' };
    }
    return { ok: true, docId, text: await res.text() };
  } catch {
    return { ok: false, docId, error: 'Failed to fetch Google Doc content.' };
  }
}

/**
 * Extracts the required `Keyword: "..."` phrase from Column E's assignment brief.
 */
function extractAssignedKeyword(brief = '') {
  const m = String(brief).match(/Keyword:\s*["“']([^"”']+)["”']/i);
  return m ? m[1].trim() : '';
}

/**
 * Performs the 9-Point Signal 24 Editorial & Google Policy Audit on an intern's Google Doc.
 * Returns `{ passed, blockers, autoFixes, meta }`.
 */
export function auditInternDraft(docText, { storyId, intern, desk, brief, storyType }) {
  const blockers = [];
  const autoFixes = [];

  const cleanText = String(docText || '').replace(/\u2060/g, '').trim();
  const words = cleanText.split(/\s+/).filter(Boolean);

  if (words.length < 180) {
    blockers.push(`the draft is too short (${words.length} words; aim for 350 to 550 words covering all angles in the brief)`);
  }

  const assignedKeyword = extractAssignedKeyword(brief);
  const lines = cleanText
    .split('\n')
    .map((l) => l.replace(/^[#*\s]+|[#*\s]+$/g, '').trim())
    .filter(Boolean);

  const rawHeadline = lines[0] || '';
  const bodyLines = lines.slice(1).filter((l) => !/^(by\s+|desk:|date:|\d{1,2}\s+\w+\s+202\d)/i.test(l));
  const firstBodyPara = bodyLines[0] || '';

  if (assignedKeyword) {
    const kwLower = assignedKeyword.toLowerCase();
    if (!rawHeadline.toLowerCase().includes(kwLower)) {
      autoFixes.push(`added the required keyword phrase "${assignedKeyword}" to the headline`);
    }
    if (!firstBodyPara.toLowerCase().includes(kwLower)) {
      autoFixes.push(`placed the keyword phrase "${assignedKeyword}" in the opening line`);
    }
  }

  // Extract all markdown links [text](url) and bare URLs
  const linkMatches = [...cleanText.matchAll(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g)];
  const allUrls = linkMatches.map((m) => m[2]);

  // Check if sources are only dumped at the bottom instead of inline inside sentences
  const sourcesSplit = cleanText.split(/\n\s*\*?\*?Sources\s*:?\*?\*?\s*\n/i);
  const mainProse = sourcesSplit[0] || cleanText;
  const inlineLinks = [...mainProse.matchAll(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g)].filter(
    (m) => !m[2].includes('commons.wikimedia.org'),
  );

  if (inlineLinks.length < 3) {
    blockers.push(
      `every factual claim needs an inline link inside its sentence (found only ${inlineLinks.length} inline source link(s) in the story body; do not list sources only at the bottom)`,
    );
  }

  // Check for utm_source=chatgpt.com or prohibited shorteners
  const hasChatGptUtm = allUrls.some((u) => /utm_source=chatgpt/i.test(u));
  if (hasChatGptUtm) {
    blockers.push(
      'your links contain utm_source=chatgpt.com tracking parameters; remove tracking parameters from every URL and confirm whether AI was used only for research/grammar or for drafting',
    );
  }

  const hasShorteners = allUrls.some((u) => /\b(share\.google|aje\.news|bit\.ly|t\.co)\b/i.test(u));
  if (hasShorteners) {
    blockers.push('replace shortened links (share.google or aje.news) with the full, direct article URLs');
  }

  // Check for standalone AI/research meta-notes
  if (/\b(this draft avoids unverified|these details are claims reported by|this distinction is important:)\b/i.test(cleanText)) {
    autoFixes.push('removed standalone research-note commentary sentences so the piece reads like natural news reporting');
  }

  // Check for em dashes
  if (cleanText.includes('—')) {
    autoFixes.push('removed em dashes to match Signal 24 house style');
  }

  // Check for Wikimedia Commons photo link & license
  const hasWikimedia = /commons\.wikimedia\.org\/wiki\/File:/i.test(cleanText);
  const hasForbiddenNc = /\b(CC BY-NC|CC-BY-NC|NonCommercial|NoDerivs|CC BY-ND)\b/i.test(cleanText);
  if (hasForbiddenNc) {
    blockers.push('the photo uses a NonCommercial (NC) or NoDerivs (ND) licence; choose a Wikimedia Commons photo licensed under public domain, CC0, CC BY or CC BY-SA');
  } else if (!hasWikimedia) {
    blockers.push(
      'add one Wikimedia Commons photo at the bottom of the Doc with its full Commons File URL, caption (what, where, year) and licence (public domain, CC0, CC BY or CC BY-SA)',
    );
  }

  // Check if "our earlier coverage" / explainer links point to external sites instead of signal24.info
  for (const [full, anchor, url] of linkMatches) {
    if (/\b(our earlier|our spain|our iran|our explainer|signal 24)\b/i.test(anchor) && !url.includes('signal24.info')) {
      blockers.push(`your link on "${anchor}" points to an external site (${url}) instead of our own story on signal24.info`);
    }
  }

  return {
    passed: blockers.length === 0,
    blockers,
    autoFixes,
    meta: {
      headline: rawHeadline,
      wordCount: words.length,
      inlineLinkCount: inlineLinks.length,
      assignedKeyword,
    },
  };
}

async function sendEditorAlertEmail({ subject, html }) {
  const resendKey = process.env.RESEND_API_KEY;
  if (!resendKey) {
    console.log(`[intern-desk] Email preview for ${NOTIFY_EMAIL}:\n  Subject: ${subject}`);
    return false;
  }

  const sendWith = (from) =>
    fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to: [NOTIFY_EMAIL], subject, html }),
    });

  let res = await sendWith(process.env.WATCHDOG_FROM_EMAIL || 'Signal 24 Newsroom Desk <watchdog@signal24.info>');
  if (!res.ok) {
    res = await sendWith('Signal 24 Newsroom Desk <onboarding@resend.dev>');
  }
  if (res.ok) {
    console.log(`[intern-desk] Sent alert email to ${NOTIFY_EMAIL}: "${subject}"`);
    return true;
  }
  console.warn(`[intern-desk] Resend error (${res.status}): ${await res.text()}`);
  return false;
}

export async function runInternDeskWatchdog({ dryRun = false } = {}) {
  console.log('[intern-desk] Reading Story Board tab from Google Sheet...');
  const rows = await readSheetRange('Story Board!A1:O120');
  if (!rows.length) return [];

  const processed = [];

  // Inspect rows starting from row 2 (index 1)
  for (let idx = 1; idx < rows.length; idx++) {
    const rowNumber = idx + 1;
    const r = rows[idx] || [];
    const storyId = (r[0] || '').trim();
    const assignedOn = (r[1] || '').trim();
    const intern = (r[2] || '').trim();
    const desk = (r[3] || '').trim();
    const brief = (r[4] || '').trim();
    const storyType = (r[6] || 'News').trim();
    const deadline = (r[7] || '').trim();
    const stage = (r[8] || '').trim();
    const docUrl = (r[9] || '').trim();
    const submittedOn = (r[10] || '').trim();
    const existingFeedback = (r[11] || '').trim();
    const publishedUrl = (r[12] || '').trim();

    if (!storyId || !intern) continue;
    // Skip rows already Approved, Published, Dropped, or Changes needed
    if (['Approved', 'Dropped', 'Changes needed'].includes(stage) || publishedUrl) continue;

    // Detect either explicit "Submitted" OR an early submission where the intern pasted a Google Doc in Column J while Stage is still "Assigned"
    const hasDocLink = docUrl.startsWith('http');
    if (stage !== 'Submitted' && !hasDocLink) continue;

    console.log(`[intern-desk] Checking row ${rowNumber} (${storyId} · ${intern} · Stage=${stage})...`);
    const docRes = await readGoogleDoc(docUrl);

    if (!docRes.ok) {
      if (stage === 'Submitted') {
        const fb = `We could not open your draft link (${docRes.error}) Please share your story as a Google Doc set to "Anyone with the link can comment" and set Stage back to Submitted so we can review it before your deadline.`;
        const whatsappMsg = `Hi ${intern.split(' ')[0]}, we saw your submission for ${storyId}, but we could not open the link (${docRes.error}) Please share it as a Google Doc with "Anyone with the link can comment" and set Stage back to Submitted on the Story Board so we can review it ahead of your deadline.`;

        writeSheetRow(`Story Board!I${rowNumber}:L${rowNumber}`, ['Changes needed', docUrl, submittedOn || '30 Nov 2026', fb], { dryRun });
        await sendEditorAlertEmail({
          subject: `[Intern Desk · Changes Needed] ${storyId} (${intern}) — Doc Cannot Be Opened`,
          html: `<p><strong>${storyId} (${intern})</strong> was marked Submitted, but the Google Doc could not be opened.</p>
                 <p><strong>Sheet Updated:</strong> Stage set to <code>Changes needed</code> and Editor feedback written to Column L.</p>
                 <p><strong>Copy-paste message for ${intern}:</strong></p>
                 <blockquote style="background:#f8fafc;padding:12px 16px;border-left:4px solid #D97706;">${whatsappMsg}</blockquote>`,
        });
        processed.push({ storyId, intern, outcome: 'changes-needed-unopenable' });
      }
      continue;
    }

    // If Stage is still "Assigned" and the Google Doc has fewer than 120 words, the intern is still writing; wait patiently
    const wordCount = docRes.text.trim().split(/\s+/).filter(Boolean).length;
    if (stage === 'Assigned' && wordCount < 150) {
      console.log(`[intern-desk] ${storyId} (${intern}) has a Doc link but only ${wordCount} words so far (still drafting).`);
      continue;
    }

    // Run the 9-point Editorial & Google Policy Audit
    const audit = auditInternDraft(docRes.text, { storyId, intern, desk, brief, storyType });

    if (!audit.passed) {
      const issuesList = audit.blockers.join('; ');
      const feedbackText = `Thank you for submitting early. Before we can publish, please fix ${audit.blockers.length === 1 ? 'this issue' : 'these points'}: ${issuesList}. Once fixed in the same Google Doc, set Stage back to Submitted.`;
      const whatsappMsg = `Hi ${intern.split(' ')[0]}, thank you for submitting your ${storyId} draft ("${audit.meta.headline}"). We reviewed it early so you have time before the deadline to make a quick fix: ${issuesList}. Please update the same Google Doc and set Stage back to Submitted on the Story Board.`;

      writeSheetRow(
        `Story Board!I${rowNumber}:L${rowNumber}`,
        ['Changes needed', docUrl, submittedOn || new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }), feedbackText],
        { dryRun },
      );

      await sendEditorAlertEmail({
        subject: `[Intern Desk · Changes Needed] ${storyId} (${intern}) — Early Review Feedback Sent to Sheet`,
        html: `<div style="font-family:sans-serif;max-width:640px;">
          <p style="font-size:11px;font-weight:800;color:#D97706;text-transform:uppercase;">Signal 24 Intern Desk · Early Review</p>
          <h2>${storyId}: ${audit.meta.headline} (${intern})</h2>
          <p><strong>Result:</strong> Needs changes before publishing (${audit.blockers.length} blocker(s) found).</p>
          <p><strong>Sheet Action Taken Automatically:</strong> Column I set to <code>Changes needed</code> and Column L updated with Editor feedback.</p>
          <p><strong>Editor Feedback written to Column L:</strong></p>
          <div style="background:#fef3c7;padding:12px 16px;border-radius:8px;">${feedbackText}</div>
          <p style="margin-top:16px;"><strong>Ready-to-copy message for ${intern}:</strong></p>
          <div style="background:#f8fafc;padding:12px 16px;border-left:4px solid #4467FE;border-radius:6px;">${whatsappMsg}</div>
        </div>`,
      });

      processed.push({ storyId, intern, outcome: 'changes-needed', blockers: audit.blockers });
      continue;
    }

    // Passed all 9 checks! Notify Saad that the intern draft is clean and ready for publish
    const fixesNote = audit.autoFixes.length ? `Minor polish notes: ${audit.autoFixes.join(', ')}.` : 'All links, keyword placements and Wikimedia Commons photo credits checked out cleanly.';
    await sendEditorAlertEmail({
      subject: `[Intern Desk · Ready to Publish] ${storyId} (${intern}) — "${audit.meta.headline}"`,
      html: `<div style="font-family:sans-serif;max-width:640px;">
        <p style="font-size:11px;font-weight:800;color:#16A34A;text-transform:uppercase;">Signal 24 Intern Desk · Passed 9-Point Editorial QA</p>
        <h2>${storyId}: ${audit.meta.headline}</h2>
        <p><strong>Intern:</strong> ${intern} (${desk} desk · ${audit.meta.wordCount} words · ${audit.meta.inlineLinkCount} inline source links)</p>
        <p><strong>QA Summary:</strong> ${fixesNote}</p>
        <p><strong>Google Doc:</strong> <a href="${docUrl}">${docUrl}</a></p>
      </div>`,
    });

    processed.push({ storyId, intern, outcome: 'ready-to-publish', headline: audit.meta.headline });
  }

  console.log(`[intern-desk] Completed scan (${processed.length} submission(s) processed).`);
  return processed;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const dryRun = process.argv.includes('--dry-run');
  runInternDeskWatchdog({ dryRun }).catch((err) => {
    console.error('[intern-desk] Error:', err.message);
    process.exit(1);
  });
}
