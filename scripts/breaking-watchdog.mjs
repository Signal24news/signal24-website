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
import { buildCleanSlug, validatePublishGates } from './lib/publish-gates.mjs';
import { CONTROLLED_TAGS } from './lib/controlled-tags.mjs';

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
    desk: 'world',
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

const HARD_BREAKING_RE =
  /\b(killed|dead|deaths|attack|attacks|airstrike|strike|strikes|missile|missiles|explosion|blast|earthquake|tsunami|coup|ceasefire|nuclear|invasion|invades|assassination|hostage|sanctions|tariffs|emergency|collapse|resigns|resignation|ousted|convicted|sentenced|verdict|shooting|crash|floods|arrested|indicted|blockade|declares war|martial law|evacuation)\b/i;

const EXPLAINER_OR_FEATURE_RE =
  /^(inside |why |how |what is |what are |what to know|what we know|explained|explainer|meet the |a look at |behind the |opinion|analysis|in pictures|watch:|listen:|podcast:|q&a)/i;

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
  /\b(quail|spotify wrapped|recipe|podcast|crossword|horoscope|celebrity|fashion|dating|movie review|book review|watch:|listen:|opinion:|letters:|how to |quiz:|influencer|marbles and bells|why votes are|explained:|in pictures)\b/i;

function cleanNewsUrl(rawUrl = '') {
  try {
    const u = new URL(rawUrl);
    for (const k of [...u.searchParams.keys()]) {
      if (/^(at_|utm_|cmp|ocid|ref|fbclid|gclid|traffic_source)/i.test(k)) u.searchParams.delete(k);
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
    if (/\/(video|videos|audio|podcasts?)\//i.test(link)) continue;
    if (FLUFF_SKIP_RE.test(title) || EXPLAINER_OR_FEATURE_RE.test(title)) continue;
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
  const hay = ` ${String(title || '').toLowerCase()} `;
  const deskTag =
    desk === 'middle-east'
      ? 'Middle East'
      : desk === 'ai-tech'
        ? 'AI & Tech'
        : desk === 'business'
          ? 'Business'
          : desk === 'sports'
            ? 'Sports'
            : desk === 'fact-check'
              ? 'Fact Check'
              : desk === 'explainers'
                ? 'Explainers'
                : 'World';

  const matched = [];
  for (const tag of CONTROLLED_TAGS) {
    if (tag === deskTag) continue;
    const escaped = tag.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(hay)) {
      matched.push(tag);
    }
  }
  return [...new Set([deskTag, ...matched])].slice(0, 5);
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

function classifyUrgency(sources, isMajorBreaking) {
  const newestSource = sources.reduce(
    (latest, s) => (new Date(s.pubDate || 0).getTime() > new Date(latest.pubDate || 0).getTime() ? s : latest),
    sources[0] || {},
  );
  const { ageMins, label: wireAgeLabel } = formatWireAge(newestSource.pubDate);
  const isFresh = ageMins <= 120;
  const hasTier1Multi = sources.length >= 2 && sources.some((s) => s.tier1);
  const isUrgent = Boolean((isMajorBreaking && isFresh) || (hasTier1Multi && isFresh));
  return { isUrgent, wireAgeLabel, newestSource, ageMins };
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
  isUrgent = false,
  wireAgeLabel = 'just now',
  newestSource = {},
  wordCount = 0,
  reportMode = 'multi-source',
}) {
  const approveToken = signApprovalToken(slug, 'approve');
  const schedule2hToken = signApprovalToken(slug, 'schedule2h');
  const holdToken = signApprovalToken(slug, 'hold');
  const approveUrl = `${SITE_URL}/api/watchdog?action=approve&slug=${encodeURIComponent(slug)}&token=${approveToken}`;
  const schedule2hUrl = `${SITE_URL}/api/watchdog?action=schedule2h&slug=${encodeURIComponent(slug)}&token=${schedule2hToken}`;
  const holdUrl = `${SITE_URL}/api/watchdog?action=hold&slug=${encodeURIComponent(slug)}&token=${holdToken}`;
  const liveUrl = `${SITE_URL}/article/${slug}`;

  const urgencyBadgeBg = isUrgent ? '#DC2626' : '#2563EB';
  const urgencyBadgeText = isUrgent
    ? `🔴 URGENT BREAKING · ${newestSource.sourceName || 'Wire'} ${wireAgeLabel} · ${sources.length} source${sources.length === 1 ? '' : 's'} · ${wordCount} words`
    : `🔵 STANDARD NEWS · ${newestSource.sourceName || 'Wire'} ${wireAgeLabel} · ${sources.length} source${sources.length === 1 ? '' : 's'} · ${wordCount} words`;
  const recommendationText = isUrgent
    ? 'Recommended: Click "Publish Now (Breaking)" (fresh major breaking story; will appear with red BREAKING badge).'
    : 'Recommended: Click "Schedule +2h" for spacing, or "Publish Now (Standard)" to publish immediately WITHOUT a breaking badge.';
  const publishBtnLabel = isUrgent ? '✓ Publish Now (Breaking)' : '✓ Publish Now (Standard)';

  const subject = autoPublished
    ? `[Signal 24 Auto-Published] ${title}`
    : isUrgent
      ? `🔴 [URGENT · Breaking] ${title}`
      : `🔵 [STANDARD · Schedule +2h] ${title}`;

  const html = `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:640px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">
    <div style="margin:0 0 12px;">
      <span style="display:inline-block;background:${urgencyBadgeBg};color:#fff;font-size:11px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;padding:5px 10px;border-radius:999px;">
        ${urgencyBadgeText}
      </span>
    </div>
    <p style="font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:0.14em;color:#4467FE;margin:0 0 6px;">
      Signal 24 · Newsroom Watchdog (${desk.toUpperCase()} · ${wordCount} words · ${reportMode})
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
          : `<a href="${approveUrl}" style="display:inline-block;background:#16A34A;color:#fff;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:8px;margin-right:8px;margin-bottom:8px;">${publishBtnLabel}</a>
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

const BOILERPLATE_P_RE =
  /\b(cookie|subscribe|sign in|sign up|newsletter|all rights reserved|privacy policy|terms of use|advertisement|follow us|download the app|bbc is not responsible|watch live|listen live|share this|copyright|more on this story|related topics|read more|get the latest|support the guardian|make a contribution|already a subscriber)\b/i;

async function fetchSourceParagraphs(url) {
  if (!url) return [];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Signal24Newsroom/1.0; +https://signal24.info)',
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: ctrl.signal,
    });
    if (!res.ok) return [];
    const html = await res.text();
    const cleaned = html
      .replace(/<(script|style|nav|footer|header|aside|noscript|svg|form)[\s\S]*?<\/\1>/gi, ' ');
    const paras = [];
    const seen = new Set();
    for (const m of cleaned.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)) {
      const txt = decodeXml(m[1])
        .replace(/^(?:Image source,\s*[^.]{2,60}\s+)?(?:By\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3}\s+)?(?:Published\s+\d+\s+[A-Za-z]+\s+\d{4},?\s+\d{1,2}:\d{2}\s*(?:GMT|UTC|BST|EST|EDT)\s*)?(?:Updated\s+\d+\s+(?:minutes?|hours?)\s+ago\s*)?/i, '')
        .replace(/\s*—\s*/g, ', ')
        .replace(/\s+/g, ' ')
        .trim();
      if (txt.length < 60 || txt.length > 650) continue;
      if (/^(Image source,|Getty Images|Reuters|PA Media|AFP|Published \d)/i.test(txt)) continue;
      if (BOILERPLATE_P_RE.test(txt)) continue;
      const key = txt.slice(0, 60).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      paras.push(txt);
      if (paras.length >= 14) break;
    }
    return paras;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGoogleNewsCorroboration(title, existingSources) {
  const existingNames = new Set(existingSources.map((s) => s.sourceName.toLowerCase()));
  const q = encodeURIComponent(title.replace(/[^\w\s'-]/g, ' ').slice(0, 100));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 7000);
  try {
    const res = await fetch(`https://news.google.com/rss/search?q=${q}&hl=en-US&gl=US&ceid=US:en`, {
      headers: { 'User-Agent': USER_AGENT },
      signal: ctrl.signal,
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const extra = [];
    const blocks = xml.match(/<item[\s\S]*?<\/item>/gi) || [];
    for (const b of blocks.slice(0, 8)) {
      const rawTitle = decodeXml((b.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
      const srcName = decodeXml((b.match(/<source[^>]*>([\s\S]*?)<\/source>/i) || [])[1] || '');
      const link = cleanNewsUrl(decodeXml((b.match(/<link[^>]*>([\s\S]*?)<\/link>/i) || [])[1] || ''));
      const pubDate = decodeXml((b.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i) || [])[1] || '');
      if (!srcName || !link || existingNames.has(srcName.toLowerCase())) continue;
      const cleanTitle = rawTitle.replace(new RegExp(`\\s*-\\s*${srcName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), '').trim();
      existingNames.add(srcName.toLowerCase());
      extra.push({
        title: cleanTitle || rawTitle,
        link,
        description: '',
        pubDate: pubDate && !Number.isNaN(new Date(pubDate).getTime()) ? new Date(pubDate).toISOString() : new Date().toISOString(),
        sourceName: srcName,
        tier1: /\b(Reuters|Associated Press|AP News|BBC|Al Jazeera|The Guardian|AFP|DW|Bloomberg|Financial Times|NPR|PBS|CBS News|CNN)\b/i.test(srcName),
      });
      if (extra.length >= 3) break;
    }
    return extra;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function synthesizeWithGemini({ title, desk, sources, extractedParagraphs, imageAlt = '' }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !extractedParagraphs.length) return null;

  const directSources = sources.filter((s) => s.link && !/news\.google\.com\/rss\/articles/i.test(s.link));
  const usableSources = directSources.length ? directSources : sources.slice(0, 1);
  const sourceBlock = usableSources
    .map((s, i) => `[${i + 1}] ${s.sourceName}: "${s.title}" (${s.link})`)
    .join('\n');
  const factBlock = extractedParagraphs.slice(0, 12).map((p) => `- ${p}`).join('\n');

  const prompt = `You are a senior newsroom editor at Signal 24 (signal24.info).
Write an ORIGINAL, neutral, AP/Reuters-style breaking news report strictly based on the verified source notes below.

STRICT RULES:
1. Length: 420 to 520 words in the Markdown body.
2. NEVER copy sentences verbatim from the source notes; rewrite everything in crisp, original journalistic English.
3. NEVER invent facts, dates, quotes, or numbers not present in the source notes.
4. NEVER use em dashes (—) anywhere in excerpt, signal, or body. Use commas, parentheses, or periods instead.
5. Weave 2 to 4 clean inline markdown source links using ONLY the exact direct publisher URLs provided below (e.g., [BBC World reported](URL)). NEVER output numeric bracket citations like [1], [2], [3], [4], or [5], and NEVER include news.google.com redirect links.
6. Structure the body with 2 to 3 clear ## subheadings and end with a "## Sources" bullet list of ONLY the direct publisher sources provided below.
7. Keep tone objective, separating allegations/claims from confirmed facts.
8. STRICT PHOTO CHECK: Evaluate CANDIDATE PHOTO CAPTION below. Set "photoRelevant" to false UNLESS it clearly describes a real modern photograph directly related to the country/region, leader, institution, or subject of this story. ALWAYS set "photoRelevant" to false for mosaics, paintings, museum artifacts, sculptures, prayer flags, unrelated scenic mountain highways, screenshots/maps, captions with "label QS:" or foreign gibberish, or wrong country/region/person.

HEADLINE: ${title}
DESK: ${desk}
CANDIDATE PHOTO CAPTION: ${imageAlt}
SOURCES:
${sourceBlock}

VERIFIED SOURCE NOTES:
${factBlock}

Return ONLY valid JSON with this exact schema:
{
  "photoRelevant": true,
  "excerpt": "1 complete SEO sentence (120-155 chars, never cut mid-sentence, no em dashes)",
  "signal": {
    "whatHappened": "1 crisp sentence summarizing the core event",
    "whyItMatters": "1 crisp sentence explaining regional/global impact",
    "whatsNext": "1 crisp sentence explaining what officials/markets/observers watch next"
  },
  "body": "Full 420-520 word markdown article body starting with the lead paragraph (NO H1 title, NO frontmatter, NO [1]/[2] citation numbers)"
}`;

  const models = [
    process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    'gemini-flash-latest',
    'gemini-3.6-flash',
    'gemini-3.8-flash',
  ];

  for (const model of [...new Set(models)]) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.25,
              responseMimeType: 'application/json',
            },
          }),
        },
      );
      if (!res.ok) {
        console.warn(`[watchdog] Gemini model "${model}" returned ${res.status}; trying next model...`);
        continue;
      }
      const json = await res.json();
      const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const parsed = JSON.parse(rawText);
      if (parsed?.photoRelevant === false) {
        console.log(`[watchdog] Gemini flagged candidate photo as irrelevant ("${imageAlt.slice(0, 70)}"); rejecting.`);
        return { rejectedPhoto: true };
      }
      if (!parsed?.body || parsed.body.split(/\s+/).length < 240) {
        console.warn(`[watchdog] Gemini model "${model}" returned too-short body; trying next model...`);
        continue;
      }

      const cleanStr = (s) =>
        String(s || '')
          .replace(/\s*\[\d+\]/g, '')
          .replace(/\s*—\s*/g, ', ')
          .trim();
      console.log(`[watchdog] Gemini AI synthesis succeeded with model "${model}".`);
      return {
        excerpt: cleanStr(parsed.excerpt).slice(0, 160),
        signal: {
          whatHappened: cleanStr(parsed.signal?.whatHappened),
          whyItMatters: cleanStr(parsed.signal?.whyItMatters),
          whatsNext: cleanStr(parsed.signal?.whatsNext),
        },
        body: cleanStr(parsed.body),
        reportMode: `Gemini AI Full Report (${model})`,
      };
    } catch (err) {
      console.warn(`[watchdog] Gemini model "${model}" error:`, err?.message || err);
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

function buildFallbackFullReport({ title, desk, sources, extractedParagraphs, leadDescription }) {
  const primary = sources[0];
  const secondary = sources[1];
  const clean = (s) => String(s || '').replace(/\s*—\s*/g, ', ').replace(/\s+/g, ' ').trim();
  const paras = extractedParagraphs.map(clean).filter((p) => p.length >= 60);

  const leadPara = paras[0]
    ? `${paras[0]} [${primary.sourceName} reported](${primary.link}).`
    : `${clean(leadDescription || title)}. [${primary.sourceName} reported](${primary.link}).`;

  const keyDetails = paras.slice(1, 3);
  const contextDetails = paras.slice(3, 5);

  const sourceList = sources
    .map((s) => `- [${s.sourceName}: ${clean(s.title)}](${s.link})`)
    .join('\n');

  const corroborationLine = secondary
    ? `Additional coverage from [${secondary.sourceName}](${secondary.link})${sources[2] ? ` and [${sources[2].sourceName}](${sources[2].link})` : ''} tracked the same developments across the ${desk.replace('-', ' ')} desk.`
    : `Wire desks continued monitoring official statements and follow-up briefings linked to the report from [${primary.sourceName}](${primary.link}).`;

  const keySection = keyDetails.length
    ? keyDetails.join('\n\n')
    : `${clean(leadDescription || title)}. ${corroborationLine}`;

  const contextSection = contextDetails.length
    ? `${contextDetails.join('\n\n')}\n\n${corroborationLine}`
    : `${corroborationLine} Observers on the ${desk.replace('-', ' ')} desk noted that further official statements, policy responses, and independent verification are expected as the situation develops.`;

  const whatHappened = clean(leadDescription && leadDescription.length >= 45 ? leadDescription : paras[0] || title).slice(0, 210);
  const whyItMatters = clean(
    paras[2] && paras[2].length <= 210
      ? paras[2]
      : `The development is drawing rapid international scrutiny across the ${desk.replace('-', ' ')} desk, with ${sources.length} outlet${sources.length === 1 ? '' : 's'} tracking official reaction and wider fallout.`,
  ).slice(0, 210);
  const whatsNext = clean(
    paras[paras.length - 1] && paras[paras.length - 1].length <= 210 && paras.length > 3
      ? paras[paras.length - 1]
      : 'Officials, regional governments, and international wire services are expected to issue updated details and responses over the coming hours.',
  ).slice(0, 210);

  const rawExcerpt = clean(whatHappened.length >= 60 ? whatHappened : `${title}. Full developing coverage from Signal 24.`);
  const excerpt =
    (rawExcerpt.length <= 155
      ? rawExcerpt
      : rawExcerpt
          .slice(0, 155)
          .replace(/\s+\S*$/, '')
          .replace(/\s+(to|the|a|an|of|in|on|at|for|with|and|or|by|as|from|that|this)$/i, ''))
      .replace(/\.+$/, '') + '.';

  const body = `
${leadPara}

## Key developments

${keySection}

## Broader context and reaction

${contextSection}

## Sources

${sourceList}
`.trim();

  return {
    excerpt,
    signal: { whatHappened, whyItMatters, whatsNext },
    body,
    reportMode: paras.length >= 4 ? 'Multi-Source Full Brief' : 'Wire Brief',
  };
}

function buildDraftMarkdown({ title, excerpt, desk, image, imageAlt, tags, signal, body, isUrgent, primarySources = [] }) {
  const nowIso = new Date().toISOString();

  const fm = [
    '---',
    `title: ${JSON.stringify(title)}`,
    'scheduled: ""',
    `excerpt: ${JSON.stringify(excerpt)}`,
    `category: ${desk}`,
    'storyType: news',
    `date: ${nowIso}`,
    'updated: ""',
    'updateNote: ""',
    'corrections: []',
    'author: ""',
    'automatedDraft: true',
    `image: ${image}`,
    `imageAlt: ${JSON.stringify(imageAlt)}`,
    `featured: ${isUrgent ? 'true' : 'false'}`,
    `breaking: ${isUrgent ? 'true' : 'false'}`,
    'tags:',
    ...tags.map((t) => `  - ${JSON.stringify(t)}`),
    ...(primarySources.length
      ? ['primarySources:', ...primarySources.map((u) => `  - ${JSON.stringify(u)}`)]
      : ['primarySources: []']),
    'signal:',
    `  whatHappened: ${JSON.stringify(signal.whatHappened)}`,
    `  whyItMatters: ${JSON.stringify(signal.whyItMatters)}`,
    `  whatsNext: ${JSON.stringify(signal.whatsNext)}`,
    '---',
  ].join('\n');

  return `${fm}\n${body.trim()}\n`;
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

  // Prioritize hard breaking news and multi-source corroborated stories
  clusters.sort(
    (a, b) =>
      Number(HARD_BREAKING_RE.test(b.lead.title)) - Number(HARD_BREAKING_RE.test(a.lead.title)) ||
      b.sources.length - a.sources.length ||
      Number(b.lead.tier1) - Number(a.lead.tier1),
  );

  // High-Impact Gate: only draft/email genuine hard breaking news (< 3h) OR multi-source corroborated news (>= 2 outlets).
  // Prevents flooding the editor's inbox with random single-source regional features or explainers.
  const qualifiedClusters = clusters.filter((c) => {
    const isHardBreaking = HARD_BREAKING_RE.test(c.lead.title) && !EXPLAINER_OR_FEATURE_RE.test(c.lead.title);
    const { ageMins } = classifyUrgency(c.sources, isHardBreaking);
    const isCorroborated = c.sources.length >= 2;
    return isCorroborated || (isHardBreaking && ageMins <= 180);
  });

  if (!qualifiedClusters.length) {
    console.log('[watchdog] No high-impact hard-breaking or multi-source corroborated stories found (skipping low-impact filler).');
    return [];
  }

  const results = [];

  for (const cluster of qualifiedClusters.slice(0, 6)) {
    if (results.length >= max) break;
    const lead = cluster.lead;
    const desk = classifyDesk(`${lead.title} ${lead.description}`, lead.defaultDesk);
    const isHardBreaking = HARD_BREAKING_RE.test(lead.title) && !EXPLAINER_OR_FEATURE_RE.test(lead.title);
    const slug = buildCleanSlug(lead.title, 6) || `story-${Date.now()}`;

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

    // Fetch full source paragraphs + Google News corroboration so every draft is 350-520 words (never a thin stub)
    const [primaryParas, extraSources] = await Promise.all([
      fetchSourceParagraphs(lead.link),
      fetchGoogleNewsCorroboration(lead.title, cluster.sources),
    ]);
    const secondaryParas =
      cluster.sources[1]?.link ? await fetchSourceParagraphs(cluster.sources[1].link) : [];
    const extractedParagraphs = [...primaryParas, ...secondaryParas].slice(0, 14);
    const allSources = [...cluster.sources, ...extraSources].slice(0, 5);

    const { isUrgent, wireAgeLabel, newestSource } = classifyUrgency(cluster.sources, isHardBreaking);

    const aiDraft = await synthesizeWithGemini({
      title: lead.title,
      desk,
      sources: allSources,
      extractedParagraphs,
      imageAlt: imgMeta.imageAlt,
    });
    if (aiDraft?.rejectedPhoto) {
      if (!dryRun && imgMeta.image?.startsWith('/uploads/')) {
        const imgPath = path.join(process.cwd(), 'public', imgMeta.image);
        if (fs.existsSync(imgPath)) fs.unlinkSync(imgPath);
      }
      console.log(`[watchdog] Skipping "${lead.title}" (AI photo-relevance check rejected mismatched photo).`);
      continue;
    }
    if (process.env.GEMINI_API_KEY && !aiDraft) {
      if (!dryRun && imgMeta.image?.startsWith('/uploads/')) {
        const imgPath = path.join(process.cwd(), 'public', imgMeta.image);
        if (fs.existsSync(imgPath)) fs.unlinkSync(imgPath);
      }
      console.log(`[watchdog] Skipping "${lead.title}" (Gemini temporarily unavailable; will retry on next run instead of sending thin unverified fallback).`);
      continue;
    }
    const report =
      aiDraft ||
      buildFallbackFullReport({
        title: lead.title,
        desk,
        sources: allSources,
        extractedParagraphs,
        leadDescription: lead.description,
      });

    const wordCount = report.body.trim().split(/\s+/).filter(Boolean).length;
    const tags = extractTags(lead.title, desk);
    const primarySources = allSources
      .map((s) => s.link)
      .filter((u) => u && !/news\.google\.com/i.test(u))
      .slice(0, 3);
    const markdown = buildDraftMarkdown({
      title: lead.title.slice(0, 90).trim(),
      excerpt: report.excerpt,
      desk,
      image: imgMeta.image,
      imageAlt: imgMeta.imageAlt,
      tags,
      signal: report.signal,
      body: report.body,
      isUrgent,
      primarySources,
    });

    // Hard policy: automation may ONLY prepare drafts and NEVER publish directly.
    if (autoPublish) {
      console.warn('[watchdog] Direct auto-publish is disabled by editorial policy; staging draft for named human approval instead.');
    }
    const shouldAutoPublish = false;

    const parsedDraft = matter(markdown);
    const gateCheck = validatePublishGates({
      slug,
      frontmatter: parsedDraft.data,
      body: parsedDraft.content,
      options: { isAutomatedDraft: true },
    });
    if (!gateCheck.passed) {
      console.log(
        `[watchdog] Draft "${slug}" requires human editor completion before publishing (${gateCheck.failures.map((f) => f.gate).join(', ')}).`,
      );
    }

    if (!dryRun) {
      if (!fs.existsSync(DRAFTS_DIR)) fs.mkdirSync(DRAFTS_DIR, { recursive: true });
      const targetPath = path.join(DRAFTS_DIR, `${slug}.md`);
      fs.writeFileSync(targetPath, markdown, 'utf8');
      console.log(`[watchdog] Wrote pending draft (${wordCount}w, urgent=${isUrgent}, mode=${report.reportMode}): ${targetPath}`);
    } else {
      console.log(`[watchdog] (dry-run) Candidate: "${lead.title}" [${desk}] | ${wordCount}w (${report.reportMode}) | urgent=${isUrgent} | sources=${allSources.length} | photo="${imgMeta.imageAlt.slice(0, 80)}"`);
    }

    await sendApprovalEmail({
      slug,
      title: lead.title,
      desk,
      excerpt: report.excerpt,
      signal: report.signal,
      sources: allSources,
      image: imgMeta.image,
      imageAlt: imgMeta.imageAlt,
      autoPublished: shouldAutoPublish,
      isUrgent,
      wireAgeLabel,
      newestSource,
      wordCount,
      reportMode: report.reportMode,
    });

    results.push({ slug, title: lead.title, desk, sources: allSources.length, wordCount, isUrgent, autoPublished: shouldAutoPublish });
  }

  return results;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const maxArg = args.find((a) => a.startsWith('--max='));
  const max = maxArg ? Math.max(1, Number(maxArg.split('=')[1]) || 1) : 1;

  runWatchdog({ dryRun, autoPublish: false, max })
    .then((res) => {
      console.log(`[watchdog] Completed (${res.length} candidate(s) processed).`);
    })
    .catch((err) => {
      console.error('[watchdog] Error:', err);
      process.exit(1);
    });
}
