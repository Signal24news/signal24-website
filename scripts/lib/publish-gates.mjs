// Hard Pre-Publish Validation Gates for Signal 24.
// Pure zero-dependency ESM so it runs identically in:
//   - Node.js CLI / CI (`scripts/lint-articles.mjs`, `scripts/validate-draft.mjs`)
//   - Automation pipelines (`scripts/intern-desk-watchdog.mjs`, `scripts/breaking-watchdog.mjs`)
//   - Cloudflare Pages Functions (`functions/api/watchdog.js`)
//
// IMPORTANT: Validation messages belong ONLY in admin/review UI, emails, or logs —
// never inside CMS content files or published article bodies.

import {
  CONTROLLED_TAG_MAP,
  MULTI_WORD_CONTROLLED_TAGS,
} from './controlled-tags.mjs';

export const MAX_HEADLINE_CHARS = 90;
export const MAX_SLUG_WORDS = 6;
export const MIN_INTERNAL_LINKS = 2;
export const MIN_TAGS = 2;

const CAPTION_HEADLINE_RE =
  /\b(photographer\s*:|original\s+dimensions\s*:|file\s+photo\b|wikimedia\s+commons|getty\s+images|reuters\s+photo|ap\s+photo|pixels\s*\((?:landscape|portrait)\)|image\s+credit\s*:|photo\s+credit\s*:|credit\s*:)/i;

const CAPTION_DATE_IN_HEADLINE_RE =
  /\b\d{1,2}\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{4}\\?\./i;

const CAPTION_LEAD_RE =
  /^(?:an?\s+|the\s+)?(?:file\s+photo|aerial\s+view|view\s+of|photo\s+of|image\s+of|picture\s+of|oil\s+tanker\s+docked\s+at)\b/i;

const CAPTION_SLUG_RE =
  /(?:^|-)(?:photographer|original-dimensions|file-photo|wikimedia|pixels|docked-at|operating-the)(?:-|$)/i;

const TRAILING_CUT_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'into', 'of',
  'on', 'or', 'over', 'the', 'to', 'with', 'without', 'but', 'than',
]);

const TRAILING_HEADLINE_CUT_WORDS = new Set([
  ...TRAILING_CUT_WORDS,
  'after', 'alleged', 'amid', 'before', 'claims', 'her', 'his', 'its',
  'reported', 'reports', 'says', 'suspected', 'tells', 'that', 'their',
  'under', 'which', 'while', 'who', 'whose',
]);

const PHOTO_CREDIT_RE = /\b(Photo|Image|Map|Graphic):\s+\S+/i;
const PHOTO_LICENSE_RE =
  /(Wikimedia Commons|public domain|CC BY|CC0|Creative Commons|Signal 24|Kremlin\.ru|US Navy|US Air Force|NASA)/i;
const WHAT_WE_KNOW_HEADING_RE =
  /^#{2,3}\s+what\s+(?:we\s+know|is\s+(?:known|confirmed)|remains\s+(?:unclear|unconfirmed))\b/im;

const ALT_PLACEHOLDER_RE =
  /^(?:#\.?|file(?:\s+photo)?|image|photo|picture|caption|untitled|tbd|todo|n\/a|none|placeholder|-+|\.+)$/i;

const SPLIT_TAG_STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'by', 'for', 'from', 'in', 'into',
  'is', 'of', 'on', 'or', 'the', 'to', 'was', 'were', 'with',
]);

const SHORTENER_RE =
  /\b(share\.google|aje\.news|bit\.ly|t\.co|tinyurl\.com|goo\.gl|ow\.ly|news\.google\.com)\b/i;

const DISALLOWED_BOT_APPROVERS = new Set([
  '', 'bot', 'watchdog', 'auto', 'automated', 'system', 'github',
  'github-actions', 'github actions', 'intern-desk', 'intern desk',
  'signal 24 watchdog', 'signal 24 intern desk', 'cron', 'ai', 'gemini',
]);

const GENERIC_TOPIC_WORDS = new Set([
  'about', 'after', 'against', 'amid', 'also', 'another', 'around', 'because',
  'before', 'being', 'between', 'could', 'country', 'countries', 'days', 'during',
  'early', 'first', 'following', 'former', 'further', 'government', 'group', 'have',
  'hours', 'however', 'including', 'international', 'latest', 'leaders', 'local',
  'major', 'media', 'million', 'month', 'months', 'more', 'most', 'national',
  'near', 'news', 'official', 'officials', 'other', 'people', 'percent', 'period',
  'public', 'recent', 'region', 'regional', 'report', 'reported', 'reports', 'said',
  'says', 'second', 'security', 'several', 'should', 'since', 'some', 'state',
  'statement', 'still', 'story', 'talks', 'their', 'there', 'these', 'third',
  'those', 'three', 'through', 'today', 'under', 'until', 'wednesday', 'thursday',
  'friday', 'saturday', 'sunday', 'monday', 'tuesday', 'week', 'weeks', 'were',
  'what', 'when', 'where', 'which', 'while', 'with', 'would', 'year', 'years',
]);

const MULTI_STORY_PIVOT_RE =
  /^(?:in the meantime|meanwhile,?\s+(?:at|in|on)|separately,?|in other news,?|elsewhere,?)\b/i;

const INTERNAL_BRIEF_PATTERNS = [
  { label: 'supplied reports', re: /\bsupplied\s+(?:reports?|sources?|materials?|links?)\b/i },
  { label: 'provided reports', re: /\b(?:the\s+)?(?:provided|attached)\s+(?:reports?|sources?|brief)\b/i },
  {
    label: 'internal report reference',
    re: /\bthe\s+reports?\s+(?:do|did)\s+not\s+(?:contain|mention|include|specify|provide)\b/i,
  },
  { label: 'assignment', re: /\bassignment\b/i },
  {
    label: 'internal brief',
    re: /\b(?:story|assignment|editorial|internal|newsroom|writer|intern|desk|attached|provided|supplied)\s+briefs?\b/i,
  },
  {
    label: 'brief reference',
    re: /\b(?:in|from|per|according\s+to|see|check|follow|outlined\s+in|noted\s+in|mentioned\s+in)\s+(?:the\s+|this\s+|your\s+|our\s+)?brief\b/i,
  },
  {
    label: 'brief wording',
    re: /\b(?:the|this)\s+brief\s+(?:says|states|notes|mentions|lists|includes|asks|requires|specifies|did\s+not|does\s+not|contains?|covers?)\b/i,
  },
  { label: 'Brief:', re: /(?:^|\n)\s*brief\s*:/i },
  { label: 'BRIEF', re: /\bBRIEF\b/ },
  { label: 'Column J / sheet column', re: /\bcolumn\s+[a-z]\b/i },
  { label: 'DUE', re: /\bDUE\b/ },
  { label: 'Due:', re: /\bdue\s*:/i },
  { label: 'checklist', re: /\bchecklist\b/i },
];

/**
 * Detects leaked internal newsroom/brief wording in reader-facing article text
 * (headline, excerpt, Signal Box, and body, ignoring URLs and code fences).
 */
export function detectInternalBriefWording(frontmatter = {}, body = '') {
  const cleanBody = extractBodyContentWithoutCode(body).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  const sig = frontmatter.signal || {};
  const readerText = [
    frontmatter.title,
    frontmatter.excerpt,
    sig.whatHappened,
    sig.whyItMatters,
    sig.whatsNext,
    cleanBody,
  ]
    .filter(Boolean)
    .join('\n');

  const hits = [];
  for (const { re } of INTERNAL_BRIEF_PATTERNS) {
    const m = readerText.match(re);
    if (m) {
      hits.push(m[0].trim());
    }
  }
  return [...new Set(hits)];
}

/**
 * Generates a clean 5-6 word SEO slug without mid-word truncation.
 */
export function buildCleanSlug(headline = '', maxWords = MAX_SLUG_WORDS) {
  const words = String(headline || '')
    .toLowerCase()
    .replace(/['’‘"“”]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (!words.length) return '';

  // Keep up to maxWords complete words, trimming trailing prepositions/articles
  let picked = words.slice(0, maxWords);
  while (picked.length > 3 && TRAILING_CUT_WORDS.has(picked[picked.length - 1])) {
    picked = picked.slice(0, -1);
  }
  return picked.join('-');
}

/**
 * Normalizes raw frontmatter tags into whole phrases (NEVER splits on whitespace).
 */
export function normalizeTagsList(rawTags) {
  const arr = Array.isArray(rawTags) ? rawTags : rawTags ? [rawTags] : [];
  const out = [];
  const seen = new Set();
  for (const item of arr) {
    for (const part of String(item ?? '').split(',')) {
      const cleaned = part.replace(/^#/, '').replace(/\s+/g, ' ').trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(cleaned);
      }
    }
  }
  return out;
}

function stripPhotoCreditText(alt = '') {
  return String(alt || '')
    .replace(/\s+/g, ' ')
    .replace(/\s*(?<!\bFile\s)\b(Photo|Image|Map|Graphic):\s*.*$/i, '')
    .trim();
}

function extractBodyContentWithoutCode(body = '') {
  return String(body || '').replace(/```[\s\S]*?```/g, '');
}

function extractContentTokens(text = '') {
  return new Set(
    String(text || '')
      .toLowerCase()
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !GENERIC_TOPIC_WORDS.has(w)),
  );
}

function countOverlap(setA, setB) {
  let n = 0;
  for (const w of setA) {
    if (setB.has(w)) n++;
  }
  return n;
}

/**
 * Detects whether a tag array contains a multi-word controlled tag split into single words,
 * e.g. ["Bank", "of", "England"] or ["Middle", "East"] or standalone stopwords.
 */
export function detectSplitTags(tags = []) {
  const issues = [];
  const lower = tags.map((t) => t.toLowerCase());

  // 1. Standalone stopword tags (e.g. "of", "the", "in", "and")
  const stopTags = tags.filter((t) => SPLIT_TAG_STOPWORDS.has(t.toLowerCase()));
  if (stopTags.length > 0) {
    issues.push(
      `contains split stopword fragment(s): ${stopTags.map((t) => `"${t}"`).join(', ')}`,
    );
  }

  // 2. Check consecutive single-word tags that form a known multi-word controlled tag
  for (const phrase of MULTI_WORD_CONTROLLED_TAGS) {
    const parts = phrase.toLowerCase().split(/\s+/);
    if (parts.length < 2) continue;
    for (let i = 0; i <= lower.length - parts.length; i++) {
      let matched = true;
      for (let j = 0; j < parts.length; j++) {
        if (lower[i + j] !== parts[j]) {
          matched = false;
          break;
        }
      }
      if (matched) {
        issues.push(
          `multi-word tag "${phrase}" was split into ${parts.map((p) => `"${p}"`).join(', ')}`,
        );
      }
    }
  }

  return [...new Set(issues)];
}

/**
 * Checks whether a slug appears truncated mid-word against the headline or ends awkwardly.
 */
function checkSlugTruncation(slug, title) {
  const words = slug.split('-').filter(Boolean);
  if (words.length === 0) return 'Slug is empty';

  const last = words[words.length - 1];
  if (words.length > 2 && TRAILING_CUT_WORDS.has(last)) {
    return `Slug ends with dangling word "-${last}" (appears truncated)`;
  }

  // Check if the last slug word is a strict prefix of a longer word in the headline
  // (e.g. "...-southern-oil-comp" when headline contains "Company")
  const headlineWords = String(title || '')
    .toLowerCase()
    .replace(/['’‘"“”]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (last.length >= 2 && headlineWords.length > 0) {
    const exactMatchInTitle = headlineWords.includes(last);
    const truncatedMatch = !exactMatchInTitle
      ? headlineWords.find((hw) => hw.length >= last.length + 2 && hw.startsWith(last))
      : null;
    if (truncatedMatch) {
      return `Slug appears truncated mid-word ("${last}" cut from "${truncatedMatch}")`;
    }
  }

  return null;
}

/**
 * Extracts external and internal links from article markdown body + frontmatter.
 */
export function inspectArticleLinks(frontmatter = {}, body = '') {
  const cleanedBody = extractBodyContentWithoutCode(body);
  const mdLinks = [...cleanedBody.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)].map((m) => ({
    anchor: m[1].trim(),
    url: m[2].trim(),
  }));

  const internalUrls = new Set();
  const externalLinks = [];
  const badShorteners = [];
  const chatgptTracked = [];

  for (const link of mdLinks) {
    const u = link.url;
    if (/^\/(?:article|topic|category)\/[a-z0-9-]+/i.test(u)) {
      internalUrls.add(u.replace(/\/+$/, '').toLowerCase());
      continue;
    }
    if (/^https?:\/\/(?:www\.)?signal24\.info\/(?:article|topic|category)\/[a-z0-9-]+/i.test(u)) {
      const pathOnly = u.replace(/^https?:\/\/(?:www\.)?signal24\.info/i, '').replace(/\/+$/, '').toLowerCase();
      internalUrls.add(pathOnly);
      continue;
    }
    if (/^https?:\/\//i.test(u)) {
      if (/utm_source=chatgpt/i.test(u)) chatgptTracked.push(u);
      if (SHORTENER_RE.test(u)) badShorteners.push(u);
      if (!/commons\.wikimedia\.org/i.test(u) && !/(?:^|\/\/)(?:www\.)?signal24\.info/i.test(u)) {
        externalLinks.push(link);
      }
    }
  }

  // Recorded primary sources in frontmatter (`primarySources: [...]` or `primarySource: "..."`)
  const fmPrimary = [];
  const rawPrimary = frontmatter.primarySources ?? frontmatter.primarySource ?? [];
  const list = Array.isArray(rawPrimary) ? rawPrimary : rawPrimary ? [rawPrimary] : [];
  for (const item of list) {
    const u = typeof item === 'string' ? item.trim() : String(item?.url || '').trim();
    if (/^https?:\/\//i.test(u) && !SHORTENER_RE.test(u) && !/utm_source=chatgpt/i.test(u)) {
      fmPrimary.push(u);
    }
  }

  return {
    internalLinks: [...internalUrls],
    externalLinks,
    frontmatterPrimarySources: fmPrimary,
    badShorteners,
    chatgptTracked,
  };
}

/**
 * Checks whether an article appears to bundle multiple unrelated stories.
 */
function detectBundledStories(title = '', body = '') {
  const reasons = [];
  const cleanBody = extractBodyContentWithoutCode(body);
  const bodyNoSources = cleanBody.split(/\n#{1,3}\s*Sources\b/i)[0] || cleanBody;

  // 1. Check for headline cramming 3+ separate news clauses ("... as ... and ...")
  const clauseSplits = String(title || '').split(/\s+(?:as|while|meanwhile|and)\s+/i);
  if (clauseSplits.length >= 3 && String(title).length > 85) {
    reasons.push('Headline combines 3+ separate news clauses (possible bundled multi-story roundup)');
  }

  // 2. Compare anchor tokens from headline + lead paragraph against pivoted paragraphs & sections
  const paragraphs = bodyNoSources
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p && !/^#{1,6}\s+/.test(p));

  const leadText = `${title} ${paragraphs[0] || ''}`;
  const anchorTokens = extractContentTokens(leadText);

  if (anchorTokens.size >= 3) {
    for (const para of paragraphs.slice(1)) {
      if (para.length < 90) continue;
      if (MULTI_STORY_PIVOT_RE.test(para)) {
        const paraTokens = extractContentTokens(para);
        const overlap = countOverlap(anchorTokens, paraTokens);
        if (overlap === 0) {
          reasons.push(
            `Paragraph starting "${para.slice(0, 65)}..." introduces an unrelated story with zero overlap to the lead`,
          );
        }
      }
    }

    // Check ## sections (excluding Sources / Related / Background / Context)
    const sections = bodyNoSources.split(/\n(?=##\s+)/).slice(1);
    let unrelatedSections = 0;
    for (const sec of sections) {
      const heading = (sec.match(/^##\s+([^\n]+)/) || [])[1] || '';
      if (/^(sources|related|background|context|what'?s next|reaction)/i.test(heading.trim())) continue;
      const secTokens = extractContentTokens(sec);
      if (secTokens.size >= 8 && countOverlap(anchorTokens, secTokens) === 0) {
        unrelatedSections++;
        reasons.push(`Section "## ${heading.trim()}" has zero topic overlap with the lead story`);
      }
    }
    if (unrelatedSections >= 2) {
      reasons.push(`Article contains ${unrelatedSections} unrelated sections — split into separate stories`);
    }
  }

  return reasons;
}

/**
 * Runs all Signal 24 Phase 1 hard pre-publish validation gates on an article draft.
 *
 * @param {object} input
 * @param {string} input.slug - Proposed article slug (without `.md`)
 * @param {object} input.frontmatter - Parsed YAML frontmatter object
 * @param {string} input.body - Raw Markdown body (without frontmatter)
 * @param {object} [input.options]
 * @param {Set<string>|string[]} [input.options.validAuthors] - Registered author names (lowercase or display)
 * @param {string} [input.options.expectedAuthor] - Known writer (e.g. intern name from Story Board)
 * @param {boolean} [input.options.isAutomatedDraft] - True for watchdog/automated drafts
 * @param {boolean} [input.options.requireApprover] - True when publishing live (requires named human approver)
 * @param {string} [input.options.approvedBy] - Name of human editor approving publication
 * @returns {{ passed: boolean, failures: Array<{ gate: string, label: string, reason: string }>, summary: object }}
 */
export function validatePublishGates({ slug = '', frontmatter = {}, body = '', options = {} }) {
  const failures = [];
  const addFail = (gate, label, reason) => failures.push({ gate, label, reason });

  const title = String(frontmatter.title ?? '').trim();
  const cleanSlug = String(slug ?? '').trim();
  const rawBody = String(body ?? '');
  const bodyNoCode = extractBodyContentWithoutCode(rawBody);

  // ---------------------------------------------------------------------------
  // GATE 1: Headline (non-empty, <= 90 chars, not an image caption, not truncated)
  // ---------------------------------------------------------------------------
  if (!title) {
    addFail('headline', 'Headline', 'Headline is empty.');
  } else {
    if (title.length > MAX_HEADLINE_CHARS) {
      addFail(
        'headline',
        'Headline',
        `Headline is ${title.length} characters (maximum allowed is ${MAX_HEADLINE_CHARS}).`,
      );
    }
    if (
      CAPTION_HEADLINE_RE.test(title) ||
      CAPTION_DATE_IN_HEADLINE_RE.test(title) ||
      CAPTION_LEAD_RE.test(title)
    ) {
      addFail(
        'headline',
        'Headline',
        'Headline looks like an image caption (contains photographer/dimensions/file-photo/caption-date text).',
      );
    }
    if (/(?:\.\.\.|…)\s*$/.test(title)) {
      addFail(
        'headline',
        'Headline',
        'Headline ends with an ellipsis and appears truncated. Write a complete headline.',
      );
    } else {
      const headlineWords = title
        .toLowerCase()
        .replace(/['’‘"“”.,:;!?]+$/g, '')
        .split(/\s+/)
        .filter(Boolean);
      const lastWord = headlineWords[headlineWords.length - 1] || '';
      if (headlineWords.length >= 4 && TRAILING_HEADLINE_CUT_WORDS.has(lastWord)) {
        addFail(
          'headline',
          'Headline',
          `Headline ends with dangling word "${lastWord}" and appears truncated. Write a complete headline.`,
        );
      }
    }
  }

  // ---------------------------------------------------------------------------
  // GATE 2: Single H1 & zero markdown artefacts in body
  // ---------------------------------------------------------------------------
  const h1Lines = bodyNoCode.match(/^#\s+\S.*$/gm) || [];
  const htmlH1s = bodyNoCode.match(/<h1\b[^>]*>/gi) || [];
  if (h1Lines.length > 0 || htmlH1s.length > 0) {
    addFail(
      'body_structure',
      'Body headings & markdown',
      `Article body contains ${h1Lines.length + htmlH1s.length} H1 heading(s) (the page template already renders the title as the sole H1; use ## subheadings in the body).`,
    );
  }

  if (/\*{4,}/.test(bodyNoCode)) {
    addFail(
      'body_structure',
      'Body headings & markdown',
      'Body contains leftover markdown artefact "****" (4+ asterisks).',
    );
  }
  if (/^#{1,6}\s*$/m.test(bodyNoCode) || /\S[ \t]+#{2,6}\s+\S/.test(bodyNoCode)) {
    addFail(
      'body_structure',
      'Body headings & markdown',
      'Body contains malformed or inline "##" markdown heading artefacts.',
    );
  }
  if (/\\\.|\\\*/.test(bodyNoCode)) {
    addFail(
      'body_structure',
      'Body headings & markdown',
      'Body contains raw escaped markdown punctuation (e.g. "\\." or "\\*").',
    );
  }
  if (/\[(YEAR|DATE|TODO|TBD|AUTHOR|SOURCE|LINK|INSERT[^\]]*|Desk QA[^\]]*|EDITOR NOTE[^\]]*)\]/i.test(rawBody)) {
    addFail(
      'body_structure',
      'No editor notes or placeholders',
      'Body contains an unreplaced template placeholder or internal editor note (editor notes must never be placed inside CMS content files).',
    );
  }

  // ---------------------------------------------------------------------------
  // GATE 3: Slug (<= 6 words, not truncated mid-word, not caption-derived)
  // ---------------------------------------------------------------------------
  if (!cleanSlug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(cleanSlug)) {
    addFail('slug', 'URL slug', `Slug "${cleanSlug}" is empty or not valid lowercase kebab-case.`);
  } else {
    const slugWords = cleanSlug.split('-').filter(Boolean);
    if (slugWords.length > MAX_SLUG_WORDS) {
      addFail(
        'slug',
        'URL slug',
        `Slug has ${slugWords.length} words ("${cleanSlug}"); maximum is ${MAX_SLUG_WORDS} words.`,
      );
    }
    const truncReason = checkSlugTruncation(cleanSlug, title);
    if (truncReason) {
      addFail('slug', 'URL slug', truncReason);
    }
    if (CAPTION_SLUG_RE.test(cleanSlug)) {
      addFail(
        'slug',
        'URL slug',
        `Slug "${cleanSlug}" appears auto-generated from an image caption.`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // GATE 4: Image alt text & photo credit (descriptive + credit + licence/source)
  // ---------------------------------------------------------------------------
  const rawAlt = String(frontmatter.imageAlt ?? '').trim();
  const descAlt = stripPhotoCreditText(rawAlt);
  if (!rawAlt) {
    addFail('image_alt', 'Image alt text', 'Image alt text (imageAlt) is missing.');
  } else {
    if (!descAlt || ALT_PLACEHOLDER_RE.test(descAlt) || descAlt.length < 12) {
      addFail(
        'image_alt',
        'Image alt text',
        `Image alt text description ("${descAlt || rawAlt}") is missing or a placeholder (such as "#." or "File"). Write a real description of the image.`,
      );
    }
    if (!PHOTO_CREDIT_RE.test(rawAlt)) {
      addFail(
        'image_alt',
        'Image credit',
        'imageAlt is missing a "Photo: / Image: / Map: / Graphic:" credit attribution.',
      );
    }
    if (!PHOTO_LICENSE_RE.test(rawAlt)) {
      addFail(
        'image_alt',
        'Image credit',
        'imageAlt is missing Wikimedia Commons / Public Domain / CC licence or source attribution.',
      );
    }
  }

  // ---------------------------------------------------------------------------
  // GATE 5: Tags (at least 2 controlled tags, no split multi-word tags)
  // ---------------------------------------------------------------------------
  const tags = normalizeTagsList(frontmatter.tags);
  if (tags.length < MIN_TAGS) {
    addFail(
      'tags',
      'Controlled tags',
      `Found ${tags.length} tag(s); add at least ${MIN_TAGS} (and up to 5) relevant tags from the controlled tag list.`,
    );
  }
  if (tags.length > 0) {
    const splitIssues = detectSplitTags(tags);
    if (splitIssues.length > 0) {
      addFail(
        'tags',
        'Controlled tags',
        `Multi-word tag split detected: ${splitIssues.join('; ')}. Keep multi-word phrases intact (e.g. "Bank of England").`,
      );
    }

    const outOfList = tags.filter((t) => !CONTROLLED_TAG_MAP.has(t.toLowerCase()));
    if (outOfList.length > 0) {
      addFail(
        'tags',
        'Controlled tags',
        `Tag(s) outside the controlled tag list (content/settings/tags.json): ${outOfList.map((t) => `"${t}"`).join(', ')}.`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // GATE 6: Primary-source link recorded
  // ---------------------------------------------------------------------------
  const linkStats = inspectArticleLinks(frontmatter, rawBody);
  const validExternalLinks = linkStats.externalLinks.filter(
    (l) => !SHORTENER_RE.test(l.url) && !/utm_source=chatgpt/i.test(l.url),
  );
  if (linkStats.frontmatterPrimarySources.length === 0 && validExternalLinks.length === 0) {
    addFail(
      'primary_source',
      'Primary source',
      'No primary-source link is recorded (add primarySources in frontmatter and/or direct primary source links in the article).',
    );
  }
  if (linkStats.badShorteners.length > 0) {
    addFail(
      'primary_source',
      'Primary source',
      `Shortened or redirect source URLs are not allowed: ${linkStats.badShorteners.join(', ')}.`,
    );
  }
  if (linkStats.chatgptTracked.length > 0) {
    addFail(
      'primary_source',
      'Primary source',
      'Source URLs contain utm_source=chatgpt tracking parameters; verify and link directly to primary sources.',
    );
  }

  // ---------------------------------------------------------------------------
  // GATE 7: At least 2 internal links
  // ---------------------------------------------------------------------------
  if (linkStats.internalLinks.length < MIN_INTERNAL_LINKS) {
    addFail(
      'internal_links',
      'Internal links',
      `Found ${linkStats.internalLinks.length} internal Signal 24 link(s); minimum required is ${MIN_INTERNAL_LINKS} (link to related /article/... or /topic/... pages).`,
    );
  }

  // ---------------------------------------------------------------------------
  // GATE 8: Single-story focus (no bundled unrelated stories)
  // ---------------------------------------------------------------------------
  const bundleReasons = detectBundledStories(title, rawBody);
  for (const r of bundleReasons) {
    addFail('single_story', 'Single-story focus', r);
  }

  // ---------------------------------------------------------------------------
  // GATE 9: Author / byline (never defaulted to Saad Ali instead of actual writer)
  // ---------------------------------------------------------------------------
  const author = String(frontmatter.author ?? '').trim();
  const validAuthorSet = options.validAuthors
    ? new Set([...options.validAuthors].map((a) => String(a).trim().toLowerCase()))
    : null;

  if (!author || /^(unassigned|tbd|todo|unknown|signal\s*24\s*bot|watchdog)$/i.test(author)) {
    addFail('author_byline', 'Author byline', 'Author/byline is missing or unassigned. Assign the actual writer.');
  } else {
    if (validAuthorSet && !validAuthorSet.has(author.toLowerCase())) {
      addFail(
        'author_byline',
        'Author byline',
        `Author "${author}" does not match any registered author profile in content/authors/*.json.`,
      );
    }

    const expectedAuthor = String(options.expectedAuthor || '').trim();
    if (expectedAuthor && author.toLowerCase() !== expectedAuthor.toLowerCase()) {
      addFail(
        'author_byline',
        'Author byline',
        `Author is set to "${author}" instead of the actual writer "${expectedAuthor}".`,
      );
    }

    if (
      author.toLowerCase() === 'saad ali' &&
      frontmatter.internStoryId &&
      (!expectedAuthor || expectedAuthor.toLowerCase() !== 'saad ali')
    ) {
      addFail(
        'author_byline',
        'Author byline',
        'Intern submission author defaulted to "Saad Ali" instead of the intern writer.',
      );
    }

    if (
      author.toLowerCase() === 'saad ali' &&
      options.isAutomatedDraft &&
      !frontmatter.authorConfirmed
    ) {
      addFail(
        'author_byline',
        'Author byline',
        'Automated draft defaulted author to "Saad Ali" — assign the actual writer before publishing.',
      );
    }

    // Check if body contains an explicit byline naming a different author
    const bodyByline = bodyNoCode.match(/^\s*By\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,3})\b/m);
    if (bodyByline && bodyByline[1].trim().toLowerCase() !== author.toLowerCase()) {
      addFail(
        'author_byline',
        'Author byline',
        `Frontmatter author ("${author}") conflicts with byline in body ("By ${bodyByline[1].trim()}"). Also remove duplicate bylines from body text.`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // GATE 10: Named human approver (required for publishing)
  // ---------------------------------------------------------------------------
  if (options.requireApprover) {
    const approver = String(options.approvedBy ?? '').trim();
    if (!approver || approver.length < 3 || DISALLOWED_BOT_APPROVERS.has(approver.toLowerCase())) {
      addFail(
        'human_approver',
        'Named human approver',
        'Publishing requires a named human approver (automation may prepare drafts, never publish directly).',
      );
    }
  }

  // ---------------------------------------------------------------------------
  // GATE 11: No internal brief or workflow wording in reader-facing copy
  // ---------------------------------------------------------------------------
  const internalBriefHits = detectInternalBriefWording(frontmatter, rawBody);
  if (internalBriefHits.length > 0) {
    addFail(
      'internal_brief_wording',
      'No internal brief wording',
      `Reader-facing copy contains internal brief/workflow wording (${internalBriefHits.map((h) => `"${h}"`).join(', ')}). Rewrite in reader-facing news language before publishing.`,
    );
  }

  // ---------------------------------------------------------------------------
  // GATE 12: Valid publish date
  // ---------------------------------------------------------------------------
  const rawDate = frontmatter.date;
  const parsedDateMs = rawDate ? new Date(rawDate).getTime() : Number.NaN;
  if (!rawDate || Number.isNaN(parsedDateMs)) {
    addFail(
      'publish_date',
      'Publish date',
      `Publish date ("${rawDate ?? ''}") is missing or invalid. Provide a valid ISO-8601 timestamp.`,
    );
  }

  // ---------------------------------------------------------------------------
  // GATE 13: "What we know / What we do not know" section for news drafts
  // ---------------------------------------------------------------------------
  const storyType = String(frontmatter.storyType || 'news').trim().toLowerCase();
  const category = String(frontmatter.category || '').trim().toLowerCase();
  const isNewsStory =
    storyType === 'news' && category !== 'explainers' && category !== 'fact-check';
  if (isNewsStory && !WHAT_WE_KNOW_HEADING_RE.test(bodyNoCode)) {
    addFail(
      'what_we_know',
      'What we know section',
      'News articles must include a "## What we know and what we do not know" (or "## What we know") section clearly separating confirmed facts from unconfirmed claims.',
    );
  }

  return {
    passed: failures.length === 0,
    failures,
    summary: {
      slug: cleanSlug,
      titleLength: title.length,
      slugWords: cleanSlug ? cleanSlug.split('-').filter(Boolean).length : 0,
      tags,
      primarySourceCount: linkStats.frontmatterPrimarySources.length + validExternalLinks.length,
      internalLinkCount: linkStats.internalLinks.length,
      author,
    },
  };
}
