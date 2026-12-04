#!/usr/bin/env node
/**
 * 15-Minute Breaking News Watchdog & Email Approval Pipeline for Signal 24
 * (`scripts/breaking-watchdog.mjs`)
 *
 * How it works:
 * 1. Scans Google Trends Daily RSS + multi-source Tier-1 breaking news feeds
 *    (BBC World/Middle East/Business/Tech/Sport, Al Jazeera, Guardian, USGS,
 *    Google News Top Stories) across Signal 24's 7 desks.
 * 2. Cross-checks story clusters across multiple independent reports and filters
 *    out stories already covered in `content/articles/` or `content/drafts/`.
 * 3. Prepares a complete Signal 24 Markdown draft with:
 *    - 3-part Signal Box (`whatHappened`, `whyItMatters`, `whatsNext`)
 *    - Multi-source inline links so `SourcesBox` renders automatically
 *    - Official Public Domain / Wikimedia Commons / NASA photo (`>= 1200px`)
 *      via `fetchNewsImage()` from `./fetch-news-image.mjs`
 * 4. Runs the pre-publish quality linter (`scripts/lint-articles.mjs`) on the draft.
 * 5. Sends an approval email to `news@signal24.info` (via Resend API or SMTP
 *    webhook) with 1-click **Approve & Publish** and **Hold / Discard** buttons
 *    pointing to `/api/watchdog?action=approve|hold&slug=...&token=...`.
 * 6. Supports configurable 15-minute auto-publish (`WATCHDOG_AUTO_PUBLISH=true`)
 *    for Tier-1 verified factual updates corroborated by >= 2 trusted feeds.
 *
 * CLI usage:
 *   node scripts/breaking-watchdog.mjs [--dry-run] [--auto-publish] [--max=1]
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import matter from 'gray-matter';
import { fetchNewsImage } from './fetch-news-image.mjs';

const USER_AGENT = 'Signal24Newsroom/1.0 (https://signal24.info; news@signal24.info)';
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://signal24.info';
const NOTIFY_EMAIL = process.env.WATCHDOG_NOTIFY_EMAIL || 'news@signal24.info';
const ARTICLES_DIR = path.join(process.cwd(), 'content', 'articles');
const DRAFTS_DIR = path.join(process.cwd(), 'content', 'drafts');

const FEEDS = [
  {
    name: 'Google Trends US',
    url: 'https://trends.google.com/trending/rss?geo=US',
    desk: 'world',
    tier1: false,
  },
  {
    name: 'BBC World',
    url: 'https://feeds.bbci.co.uk/news/world/rss.xml',
    desk: 'world',
    tier1: true,
  },
  {
    name: 'BBC Middle East',
    url: 'https://feeds.bbci.co.uk/news/world/middle_east/rss.xml',
    desk: 'middle-east',
    tier1: true,
  },
  {
    name: 'BBC Business',
    url: 'https://feeds.bbci.co.uk/news/business/rss.xml',
    desk: 'business',
    tier1: true,
  },
  {
    name: 'BBC Tech',
    url: 'https://feeds.bbci.co.uk/news/technology/rss.xml',
    desk: 'ai-tech',
    tier1: true,
  },
  {
    name: 'Al Jazeera',
    url: 'https://www.aljazeera.com/xml/rss/all.xml',
    desk: 'middle-east',
    tier1: true,
  },
  {
    name: 'The Guardian World',
    url: 'https://www.theguardian.com/world/rss',
    desk: 'world',
    tier1: true,
  },
];

const STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'with', 'from', 'this', 'after', 'over', 'into',
  'amid', 'says', 'said', 'will', 'what', 'when', 'where', 'how', 'why', 'more',
  'than', 'have', 'has', 'been', 'were', 'was', 'are', 'but', 'not', 'its', 'his',
  'her', 'their', 'about', 'could', 'would', 'new', 'first', 'news', 'report',
  'killed', 'kills', 'attack', 'attacks', 'dead', 'dies', 'injured', 'woman', 'man',
  'people', 'official', 'officials', 'police', 'year', 'years', 'still', 'back',
  'wave', 'strike', 'strikes', 'deadly', 'chaos', 'causes', 'civilians', 'reportedly',
  'covert', 'latest', 'updates', 'breaking', 'global', 'world', 'forces', 'troops',
  'warns', 'warning', 'urges', 'calls', 'amid', 'conflict', 'crisis', 'military',
]);

const MAJOR_BREAKING_RE =
  /\b(war|iran|hormuz|israel|gaza|ukraine|russia|trump|putin|xi|netanyahu|strike|missile|nuclear|earthquake|tsunami|coup|election|parliament|summit|opec|sanctions|blockade|nato|ceasefire|pentagon|centcom|tariff|crisis|crash)\b/i;

function decodeXml(str = '') {
  return String(str)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

const FLUFF_SKIP_RE =
  /\b(quail|spotify wrapped|recipe|podcast|crossword|horoscope|celebrity|fashion|dating|movie review|book review|watch:|listen:|opinion:|letters:|how to |quiz:|influencer)\b/i;

function cleanNewsUrl(rawUrl = '') {
  try {
    const u = new URL(rawUrl);
    for (const k of [...u.searchParams.keys()]) {
      if (/^(at_|utm_|cmp|ocid|ref|fbclid|gclid)/i.test(k)) u.searchParams.delete(k);
    }
    return u.toString();
  } catch {
    return rawUrl;
  }
}

function parseRssItems(xml, feedMeta) {
  const items = [];
  const blocks = xml.match(/<item[\s\S]*?<\/item>/gi) || [];
  const maxAgeMs = 12 * 60 * 60 * 1000;
  const now = Date.now();
  for (const b of blocks.slice(0, 20)) {
    const title = decodeXml((b.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
    const rawLink = decodeXml((b.match(/<link[^>]*>([\s\S]*?)<\/link>/i) || [])[1] || '');
    const link = cleanNewsUrl(rawLink);
    const desc = decodeXml((b.match(/<description[^>]*>([\s\S]*?)<\/description>/i) || [])[1] || '');
    const pubDate = decodeXml((b.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i) || [])[1] || '');
    if (!title || title.length < 12) continue;
    if (FLUFF_SKIP_RE.test(title)) continue;
    const parsedTs = pubDate && !Number.isNaN(new Date(pubDate).getTime()) ? new Date(pubDate).getTime() : now;
    if (now - parsedTs > maxAgeMs) continue;
    items.push({
      title,
      link,
      description: desc,
      pubDate: new Date(parsedTs).toISOString(),
      sourceName: feedMeta.name,
      defaultDesk: feedMeta.desk,
      tier1: feedMeta.tier1,
    });
  }
  return items;
}

function tokenize(text = '') {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOPWORDS.has(w));
}

function overlapScore(tokensA, tokensB) {
  const setB = new Set(tokensB);
  let shared = 0;
  for (const t of new Set(tokensA)) {
    if (setB.has(t)) shared++;
  }
  return shared;
}

function classifyDesk(text = '', fallback = 'world') {
  const s = text.toLowerCase();
  if (/\b(iran|hormuz|gaza|israel|lebanon|houthi|riyadh|saudi|syria|iraq|tehran|middle east|qatar|kuwait)\b/.test(s)) {
    return 'middle-east';
  }
  if (/\b(ai|openai|nvidia|apple|google|microsoft|cyber|chip|data center|robot|tech|software|deepseek)\b/.test(s)) {
    return 'ai-tech';
  }
  if (/\b(opec|oil|market|stock|nasdaq|bank|inflation|tariff|economy|trade|gdp|fed)\b/.test(s)) {
    return 'business';
  }
  if (/\b(football|cricket|fifa|uefa|premier league|champions league|nba|nfl|tennis|olympic|world cup|motogp)\b/.test(s)) {
    return 'sports';
  }
  if (/\b(fact check|viral|hoax|fake|false claim)\b/.test(s)) {
    return 'fact-check';
  }
  return fallback;
}

function extractImageQuery(title = '') {
  // Prioritize capitalized proper nouns (places, leaders, organizations) + concrete subject nouns
  const words = title
    .replace(/['"“”‘’:?,.]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w.toLowerCase()));

  const proper = words.filter((w, i) => i > 0 && /^[A-Z]/.test(w));
  const specificNouns = words.filter((w) => !proper.includes(w));
  const combined = [...proper, ...specificNouns].slice(0, 4).join(' ');
  return combined || 'world news';
}

function extractTags(title = '', desk = 'world') {
  const words = title
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => /^[A-Z]/.test(w) && w.length >= 3 && !STOPWORDS.has(w.toLowerCase()));
  const uniq = [...new Set(words)].slice(0, 4);
  const deskTag =
    desk === 'middle-east'
      ? 'MiddleEast'
      : desk === 'ai-tech'
        ? 'AITech'
        : desk === 'business'
          ? 'Business'
          : 'WorldNews';
  return [...new Set([deskTag, ...uniq])].slice(0, 5);
}

function loadExistingArticles() {
  const existing = [];
  for (const dir of [ARTICLES_DIR, DRAFTS_DIR]) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.md')) continue;
      const raw = fs.readFileSync(path.join(dir, f), 'utf8');
      const { data } = matter(raw);
      existing.push({
        slug: f.replace(/\.md$/, ''),
        title: String(data.title || ''),
        tokens: tokenize(`${data.title || ''} ${data.excerpt || ''}`),
      });
    }
  }
  return existing;
}

function signApprovalToken(slug, action) {
  const secret = process.env.WATCHDOG_SECRET || process.env.GITHUB_CLIENT_SECRET || 'signal24-local-dev-secret';
  return crypto.createHmac('sha256', secret).update(`${slug}:${action}`).digest('hex');
}

function formatWireAge(pubDateIso) {
  const ts = new Date(pubDateIso || Date.now()).getTime();
  const ageMins = Number.isNaN(ts) ? 1 : Math.max(1, Math.round((Date.now() - ts) / 60000));
  if (ageMins < 60) return { ageMins, label: `${ageMins} min${ageMins === 1 ? '' : 's'} ago` };
  const hrs = Math.floor(ageMins / 60);
  const rem = ageMins % 60;
  return { ageMins, label: rem > 0 ? `${hrs}h ${rem}m ago` : `${hrs}h ago` };
}

async function sendApprovalEmail({
  slug,
  title,
  desk,
  excerpt,
  signal,
  sources,
  image,
  imageAlt,
  autoPublished,
  isMajorBreaking = false,
}) {
  const approveToken = signApprovalToken(slug, 'approve');
  const schedule2hToken = signApprovalToken(slug, 'schedule2h');
  const holdToken = signApprovalToken(slug, 'hold');
  const approveUrl = `${SITE_URL}/api/watchdog?action=approve&slug=${encodeURIComponent(slug)}&token=${approveToken}`;
  const schedule2hUrl = `${SITE_URL}/api/watchdog?action=schedule2h&slug=${encodeURIComponent(slug)}&token=${schedule2hToken}`;
  const holdUrl = `${SITE_URL}/api/watchdog?action=hold&slug=${encodeURIComponent(slug)}&token=${holdToken}`;
  const liveUrl = `${SITE_URL}/article/${slug}`;

  const newestSource = sources.reduce(
    (latest, s) => (new Date(s.pubDate || 0).getTime() > new Date(latest.pubDate || 0).getTime() ? s : latest),
    sources[0] || {},
  );
  const { ageMins, label: wireAgeLabel } = formatWireAge(newestSource.pubDate);
  const isFresh = ageMins <= 120;
  const hasTier1Multi = sources.length >= 2 && sources.some((s) => s.tier1);
  const isUrgent = Boolean((isMajorBreaking && isFresh) || (hasTier1Multi && isFresh));

  const urgencyBadgeBg = isUrgent ? '#DC2626' : '#2563EB';
  const urgencyBadgeText = isUrgent
    ? `🔴 URGENT BREAKING · ${newestSource.sourceName || 'Wire'} ${wireAgeLabel} · ${sources.length} source${sources.length === 1 ? '' : 's'}`
    : `🔵 STANDARD NEWS · ${newestSource.sourceName || 'Wire'} ${wireAgeLabel} · ${sources.length} source${sources.length === 1 ? '' : 's'}`;
  const recommendationText = isUrgent
    ? 'Recommended: Click "Publish Now (Urgent)" (fresh major breaking story).'
    : 'Recommended: Click "Schedule +2h" to keep natural Google News spacing (or Hold/Discard if not needed).';

  const subject = autoPublished
    ? `[Signal 24 Auto-Published] ${title}`
    : isUrgent
      ? `🔴 [URGENT · Publish Now] ${title}`
      : `🔵 [STANDARD · Schedule +2h] ${title}`;

  const html = `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:640px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">
    <div style="margin:0 0 12px;">
      <span style="display:inline-block;background:${urgencyBadgeBg};color:#fff;font-size:11px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;padding:5px 10px;border-radius:999px;">
        ${urgencyBadgeText}
      </span>
    </div>
    <p style="font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:0.14em;color:#4467FE;margin:0 0 6px;">
      Signal 24 · Breaking News Watchdog (${desk.toUpperCase()})
    </p>
    <h1 style="font-size:22px;line-height:1.3;margin:0 0 12px;color:#0f0f0f;">${title}</h1>
    <p style="font-size:13px;line-height:1.5;color:${isUrgent ? '#991B1B' : '#1E40AF'};background:${isUrgent ? '#FEF2F2' : '#EFF6FF'};border:1px solid ${isUrgent ? '#FECACA' : '#BFDBFE'};padding:10px 12px;border-radius:8px;margin:0 0 14px;font-weight:600;">
      ${recommendationText}
    </p>
    <p style="font-size:15px;line-height:1.6;color:#374151;margin:0 0 16px;">${excerpt}</p>

    <div style="background:#f8fafc;border-left:4px solid #4467FE;padding:14px 16px;border-radius:8px;margin-bottom:18px;">
      <p style="margin:0 0 8px;font-size:13px;"><strong>What happened:</strong> ${signal.whatHappened}</p>
      <p style="margin:0 0 8px;font-size:13px;"><strong>Why it matters:</strong> ${signal.whyItMatters}</p>
      <p style="margin:0;font-size:13px;"><strong>What's next:</strong> ${signal.whatsNext}</p>
    </div>

    <div style="margin:0 0 14px;">
      <img src="https://raw.githubusercontent.com/Signal24news/signal24-website/main${image}" alt="Story preview" style="width:100%;max-height:280px;object-fit:cover;border-radius:8px;border:1px solid #e5e7eb;display:block;margin-bottom:6px;" />
      <p style="font-size:12px;color:#6b7280;margin:0;"><strong>Photo Credit:</strong> ${imageAlt}</p>
    </div>

    <p style="font-size:12px;color:#6b7280;margin:0 0 18px;">
      <strong>Corroborating sources (${sources.length}):</strong><br/>
      ${sources.map((s) => `• <a href="${s.link}">${s.sourceName}: ${s.title}</a>`).join('<br/>')}
    </p>

    <div style="margin-top:20px;">
      ${
        autoPublished
          ? `<a href="${liveUrl}" style="display:inline-block;background:#16A34A;color:#fff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:8px;margin-right:10px;">View Live Story →</a>`
          : `<a href="${approveUrl}" style="display:inline-block;background:#16A34A;color:#fff;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:8px;margin-right:8px;margin-bottom:8px;">✓ Publish Now (Urgent)</a>
             <a href="${schedule2hUrl}" style="display:inline-block;background:#2563EB;color:#fff;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:8px;margin-right:8px;margin-bottom:8px;">🕒 Schedule +2h</a>
             <a href="${holdUrl}" style="display:inline-block;background:#DC2626;color:#fff;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:8px;margin-bottom:8px;">✕ Hold / Discard</a>`
      }
    </div>
  </div>`;

  const resendKey = process.env.RESEND_API_KEY;
  if (resendKey) {
    const primaryFrom = process.env.WATCHDOG_FROM_EMAIL || 'Signal 24 Watchdog <watchdog@signal24.info>';
    const sendViaResend = async (fromAddr) =>
      fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromAddr,
          to: [NOTIFY_EMAIL],
          subject,
          html,
        }),
      });

    let res = await sendViaResend(primaryFrom);
    if (!res.ok && primaryFrom.includes('signal24.info')) {
      console.log('[watchdog] Custom domain not yet verified in Resend; retrying with onboarding@resend.dev...');
      res = await sendViaResend('Signal 24 Watchdog <onboarding@resend.dev>');
    }
    if (res.ok) {
      console.log(`[watchdog] Approval email sent to ${NOTIFY_EMAIL} via Resend.`);
      return true;
    }
    console.warn(`[watchdog] Resend API returned ${res.status}: ${await res.text()}`);
  }

  const webhookUrl = process.env.WATCHDOG_EMAIL_WEBHOOK_URL;
  if (webhookUrl) {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: NOTIFY_EMAIL, subject, html, approveUrl, holdUrl }),
    });
    if (res.ok) {
      console.log(`[watchdog] Approval email sent to ${NOTIFY_EMAIL} via webhook.`);
      return true;
    }
  }

  console.log(`[watchdog] Email preview for ${NOTIFY_EMAIL} (set RESEND_API_KEY to send live emails):`);
  console.log(`  Subject: ${subject}`);
  console.log(`  Approve URL: ${approveUrl}`);
  console.log(`  Hold URL:    ${holdUrl}`);
  return false;
}

function buildDraftMarkdown({ title, excerpt, desk, image, imageAlt, tags, signal, sources, isMajorBreaking }) {
  const nowIso = new Date().toISOString();
  const primary = sources[0];
  const secondary = sources[1] || sources[0];

  const fm = [
    '---',
    `title: ${JSON.stringify(title)}`,
    'scheduled: ""',
    `excerpt: ${JSON.stringify(excerpt)}`,
    `category: ${desk}`,
    'storyType: news',
    `date: ${nowIso}`,
    'updated: ""',
    'corrections: []',
    'author: Saad Ali',
    `image: ${image}`,
    `imageAlt: ${JSON.stringify(imageAlt)}`,
    `featured: ${isMajorBreaking ? 'true' : 'false'}`,
    `breaking: ${isMajorBreaking ? 'true' : 'false'}`,
    'tags:',
    `  - ${tags.join(' ')}`,
    'signal:',
    `  whatHappened: ${JSON.stringify(signal.whatHappened)}`,
    `  whyItMatters: ${JSON.stringify(signal.whyItMatters)}`,
    `  whatsNext: ${JSON.stringify(signal.whatsNext)}`,
    '---',
  ].join('\n');

  const sourceList = sources
    .map((s) => `- [${s.sourceName}: ${s.title}](${s.link})`)
    .join('\n');

  const secondNote =
    sources.length > 1
      ? `Corroborating coverage from [${secondary.sourceName}](${secondary.link}) confirmed the initial details as authorities and international news desks tracked developments.`
      : `Initial reporting from [${primary.sourceName}](${primary.link}) outlined the developing situation as officials and regional desks monitored further updates.`;

  const body = `
${signal.whatHappened} [${primary.sourceName} reported](${primary.link}).

## What we know so far

${primary.description || signal.whatHappened} ${secondNote}

## Why it matters

${signal.whyItMatters}

## Sources and next steps

${signal.whatsNext}

${sourceList}
`.trim();

  return `${fm}\n${body}\n`;
}

/**
 * Automatically lifts `breaking: true` from any existing articles in
 * `content/articles/` that are older than 4.5 hours, or from all older
 * articles whenever a new major breaking story is published.
 */
function expireOldBreakingTags({ clearAll = false } = {}) {
  if (!fs.existsSync(ARTICLES_DIR)) return;
  const maxAgeMs = 4.5 * 60 * 60 * 1000;
  const now = Date.now();
  for (const f of fs.readdirSync(ARTICLES_DIR)) {
    if (!f.endsWith('.md')) continue;
    const p = path.join(ARTICLES_DIR, f);
    const raw = fs.readFileSync(p, 'utf8');
    if (!/^breaking:\s*true\s*$/m.test(raw)) continue;
    const { data } = matter(raw);
    const ageMs = now - new Date(data.date || 0).getTime();
    if (clearAll || ageMs > maxAgeMs) {
      const updated = raw.replace(/^breaking:\s*true\s*$/m, 'breaking: false');
      fs.writeFileSync(p, updated, 'utf8');
      console.log(`[watchdog] Lifted breaking tag on older story: ${f}`);
    }
  }
}

function cleanupStaleDrafts() {
  if (!fs.existsSync(DRAFTS_DIR)) return;
  const maxDraftAgeMs = 24 * 60 * 60 * 1000;
  const now = Date.now();
  const uploadsDir = path.join(process.cwd(), 'public', 'uploads');
  const referencedInLive = new Set();
  if (fs.existsSync(ARTICLES_DIR)) {
    for (const f of fs.readdirSync(ARTICLES_DIR)) {
      if (!f.endsWith('.md')) continue;
      const raw = fs.readFileSync(path.join(ARTICLES_DIR, f), 'utf8');
      const m = raw.match(/^image:\s*['"]?\/uploads\/([^\s'"]+)/m);
      if (m) referencedInLive.add(m[1]);
    }
  }
  for (const f of fs.readdirSync(DRAFTS_DIR)) {
    if (!f.endsWith('.md')) continue;
    const p = path.join(DRAFTS_DIR, f);
    const raw = fs.readFileSync(p, 'utf8');
    const { data } = matter(raw);
    const ts = new Date(data.date || fs.statSync(p).mtimeMs).getTime();
    if (now - ts > maxDraftAgeMs) {
      fs.unlinkSync(p);
      const img = data.image && String(data.image).startsWith('/uploads/') ? path.basename(String(data.image)) : null;
      if (img && img.startsWith('watchdog-') && !referencedInLive.has(img)) {
        const imgPath = path.join(uploadsDir, img);
        if (fs.existsSync(imgPath)) fs.unlinkSync(imgPath);
      }
      console.log(`[watchdog] Cleaned stale draft (>24h): ${f}`);
    }
  }
}

export async function runWatchdog({ dryRun = false, autoPublish = false, max = 1 } = {}) {
  if (!dryRun) {
    cleanupStaleDrafts();
  }
  console.log(`[watchdog] Scanning ${FEEDS.length} breaking news & Google Trends feeds...`);
  const feedResults = await Promise.all(
    FEEDS.map(async (f) => {
      try {
        const res = await fetch(f.url, { headers: { 'User-Agent': USER_AGENT } });
        if (!res.ok) return [];
        const xml = await res.text();
        return parseRssItems(xml, f);
      } catch {
        return [];
      }
    }),
  );

  const allItems = feedResults.flat();
  console.log(`[watchdog] Retrieved ${allItems.length} feed items.`);

  const existing = loadExistingArticles();

  // Cluster items by title token overlap + shared capitalized entity so unrelated countries never merge
  const extractProperNouns = (str = '') =>
    String(str)
      .replace(/[^A-Za-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w, idx) => idx > 0 && /^[A-Z][a-z]{2,}/.test(w) && !STOPWORDS.has(w.toLowerCase()))
      .map((w) => w.toLowerCase());

  const clusters = [];
  for (const item of allItems) {
    const titleTokens = tokenize(item.title);
    const properNouns = extractProperNouns(item.title);
    const tokens = tokenize(`${item.title} ${item.description}`);
    if (titleTokens.length < 2 || tokens.length < 3) continue;

    // Skip if already covered on Signal 24
    const alreadyCovered = existing.some((ex) => overlapScore(tokens, ex.tokens) >= 3);
    if (alreadyCovered) continue;

    let matchedCluster = null;
    for (const c of clusters) {
      const hasSharedEntity =
        properNouns.length > 0 &&
        c.properNouns.length > 0 &&
        overlapScore(properNouns, c.properNouns) >= 1;
      if (
        hasSharedEntity &&
        overlapScore(titleTokens, c.titleTokens) >= 2 &&
        overlapScore(tokens, c.tokens) >= 4
      ) {
        matchedCluster = c;
        break;
      }
    }

    if (matchedCluster) {
      if (!matchedCluster.sources.some((s) => s.sourceName === item.sourceName)) {
        matchedCluster.sources.push(item);
      }
    } else {
      clusters.push({
        lead: item,
        sources: [item],
        titleTokens,
        properNouns,
        tokens,
      });
    }
  }

  // Prioritize major geopolitical/war/economic stories and multi-source stories
  clusters.sort(
    (a, b) =>
      Number(MAJOR_BREAKING_RE.test(b.lead.title)) - Number(MAJOR_BREAKING_RE.test(a.lead.title)) ||
      b.sources.length - a.sources.length ||
      Number(b.lead.tier1) - Number(a.lead.tier1),
  );

  if (!clusters.length) {
    console.log('[watchdog] No uncovered breaking news clusters found.');
    return [];
  }

  const picked = clusters.slice(0, max);
  const results = [];

  for (const cluster of picked) {
    const lead = cluster.lead;
    const desk = classifyDesk(`${lead.title} ${lead.description}`, lead.defaultDesk);
    const isMajorBreaking = MAJOR_BREAKING_RE.test(`${lead.title} ${lead.description}`);
    const slug = lead.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);

    const excerpt =
      (lead.description && lead.description.length >= 45
        ? lead.description.slice(0, 155).replace(/\s+\S*$/, '') + '.'
        : `${lead.title}. Verified breaking coverage from Signal 24.`)
        .replace(/\.\.+$/, '.');

    const signal = {
      whatHappened: lead.description && lead.description.length >= 40 ? lead.description.slice(0, 200) : `${lead.title}, according to initial wire reports.`,
      whyItMatters: `The development is drawing rapid international attention across the ${desk.replace('-', ' ')} desk, with multiple outlets tracking the fallout.`,
      whatsNext: 'Officials and wire agencies are expected to release further updates and reaction in the coming hours.',
    };

    const imgQuery = extractImageQuery(lead.title);
    const fallbackQuery = extractTags(lead.title, desk).slice(1, 3).join(' ');
    let imgMeta = null;

    for (const q of [imgQuery, fallbackQuery].filter((x) => x && x.trim().length >= 3)) {
      try {
        const fetched = await fetchNewsImage(q, {
          source: 'auto',
          slug: `watchdog-${slug.slice(0, 40)}`,
          dryRun,
        });
        if (fetched && fetched.image && fetched.imageAlt) {
          imgMeta = {
            image: fetched.image,
            imageAlt: fetched.imageAlt,
          };
          break;
        }
      } catch {
        // try next fallback query
      }
    }

    if (!imgMeta) {
      console.log(`[watchdog] Skipping "${lead.title}" (no verified matching PD/Wikimedia photo found; refusing unrelated fallback).`);
      continue;
    }

    const tags = extractTags(lead.title, desk);
    const markdown = buildDraftMarkdown({
      title: lead.title,
      excerpt,
      desk,
      image: imgMeta.image,
      imageAlt: imgMeta.imageAlt,
      tags,
      signal,
      sources: cluster.sources.slice(0, 4),
      isMajorBreaking,
    });

    const isTier1Verified =
      cluster.sources.filter((s) => s.tier1).length >= 2 ||
      (lead.tier1 && cluster.sources.length >= 2);
    const shouldAutoPublish = Boolean(autoPublish && isTier1Verified);

    if (!dryRun) {
      if (shouldAutoPublish && isMajorBreaking) {
        expireOldBreakingTags({ clearAll: true });
      }
      const targetDir = shouldAutoPublish ? ARTICLES_DIR : DRAFTS_DIR;
      if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
      const targetPath = path.join(targetDir, `${slug}.md`);
      fs.writeFileSync(targetPath, markdown, 'utf8');
      console.log(`[watchdog] Wrote ${shouldAutoPublish ? 'auto-published article' : 'pending draft'}: ${targetPath}`);

      // Run pre-publish quality linter to verify zero errors
      execSync('npm run lint:articles', { stdio: 'inherit' });
    } else {
      console.log(`[watchdog] (dry-run) Prepared candidate story: "${lead.title}" [${desk}] (${cluster.sources.length} source(s), majorBreaking=${isMajorBreaking})`);
    }

    await sendApprovalEmail({
      slug,
      title: lead.title,
      desk,
      excerpt,
      signal,
      sources: cluster.sources.slice(0, 4),
      image: imgMeta.image,
      imageAlt: imgMeta.imageAlt,
      autoPublished: shouldAutoPublish,
      isMajorBreaking,
    });

    results.push({ slug, title: lead.title, desk, sources: cluster.sources.length, autoPublished: shouldAutoPublish });
  }

  return results;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const autoPublish = args.includes('--auto-publish') || process.env.WATCHDOG_AUTO_PUBLISH === 'true';
  const maxArg = args.find((a) => a.startsWith('--max='));
  const max = maxArg ? Math.max(1, Number(maxArg.split('=')[1]) || 1) : 1;

  runWatchdog({ dryRun, autoPublish, max })
    .then((res) => {
      console.log(`[watchdog] Completed (${res.length} candidate(s) processed).`);
    })
    .catch((err) => {
      console.error('[watchdog] Error:', err);
      process.exit(1);
    });
}
