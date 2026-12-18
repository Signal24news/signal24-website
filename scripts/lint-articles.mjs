// Pre-Publish Quality Linter for Signal 24 (npm run lint:articles)
// Verifies that every Markdown article in content/articles/:
// 1. Has valid frontmatter (title, excerpt, category, date, author, image, imageAlt).
// 2. Has a complete 3-part Signal Box (whatHappened, whyItMatters, whatsNext).
// 3. Has a valid Wikimedia Commons / Public Domain / Signal 24 Graphic credit in imageAlt.
// 4. Has a local hero image in public/uploads/ with width >= 1200px (Google Discover readiness).
// 5. Contains zero unreplaced template placeholders ([YEAR], [DATE], [TODO], [TBD], etc.).
// 6. Never swaps imageAlt and tags (no "Photo:" inside tags).

import fs from 'fs';
import path from 'path';
import matter from 'gray-matter';
import { validatePublishGates } from './lib/publish-gates.mjs';

const ARTICLES_DIR = path.join(process.cwd(), 'content', 'articles');
const DRAFTS_DIR = path.join(process.cwd(), 'content', 'drafts');
const PUBLIC_DIR = path.join(process.cwd(), 'public');
const AUTHORS_DIR = path.join(process.cwd(), 'content', 'authors');

const VALID_CATEGORIES = new Set([
  'world',
  'middle-east',
  'business',
  'ai-tech',
  'sports',
  'fact-check',
  'explainers',
]);

/** Pure Node buffer parser for PNG, JPEG, WebP, and AVIF image dimensions. */
function getImageDimensions(filePath) {
  const buf = fs.readFileSync(filePath);

  // PNG: 8-byte signature, then IHDR chunk with width at offset 16, height at 20
  if (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }

  // WebP: "RIFF" .... "WEBP"
  if (
    buf.length >= 30 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8 ' && buf.length >= 30) {
      return {
        width: buf.readUInt16LE(26) & 0x3fff,
        height: buf.readUInt16LE(28) & 0x3fff,
      };
    }
    if (chunk === 'VP8L' && buf.length >= 25) {
      const b0 = buf[21];
      const b1 = buf[22];
      const b2 = buf[23];
      const b3 = buf[24];
      const width = 1 + (((b1 & 0x3f) << 8) | b0);
      const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
      return { width, height };
    }
    if (chunk === 'VP8X' && buf.length >= 30) {
      const width = 1 + buf.readUIntLE(24, 3);
      const height = 1 + buf.readUIntLE(27, 3);
      return { width, height };
    }
  }

  // JPEG: scan SOF markers (0xFFC0..0xFFCF except 0xFFC4, 0xFFC8, 0xFFCC)
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = buf[offset + 1];
      if (marker === 0xff) {
        offset++;
        continue;
      }
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      const len = buf.readUInt16BE(offset + 2);
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      ) {
        const height = buf.readUInt16BE(offset + 5);
        const width = buf.readUInt16BE(offset + 7);
        return { width, height };
      }
      offset += 2 + len;
    }
  }

  return null;
}

function loadValidAuthors() {
  const names = new Set();
  if (!fs.existsSync(AUTHORS_DIR)) return names;
  for (const f of fs.readdirSync(AUTHORS_DIR)) {
    if (!f.endsWith('.json')) continue;
    try {
      const data = JSON.parse(fs.readFileSync(path.join(AUTHORS_DIR, f), 'utf8'));
      if (data.name) names.add(String(data.name).trim().toLowerCase());
    } catch {
      // ignore invalid json
    }
  }
  return names;
}

const validAuthors = loadValidAuthors();
const targets = [];
for (const [label, dir] of [
  ['articles', ARTICLES_DIR],
  ['drafts', DRAFTS_DIR],
]) {
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.md')).sort()) {
    targets.push({
      isDraft: label === 'drafts',
      slug: f.replace(/\.md$/, ''),
      label: label === 'drafts' ? `drafts/${f}` : f,
      fullPath: path.join(dir, f),
    });
  }
}

let errors = 0;

function fail(file, msg) {
  console.error(`❌ [${file}] ${msg}`);
  errors++;
}

const PLACEHOLDER_RE = /\[(YEAR|DATE|TODO|TBD|AUTHOR|SOURCE|LINK|INSERT[^\]]*)\]/i;
const CREDIT_RE = /\b(Photo|Image|Map|Graphic):\s+\S+/i;
const LICENSE_RE =
  /(Wikimedia Commons|public domain|CC BY|CC0|Creative Commons|Signal 24|Kremlin\.ru|US Navy|US Air Force|NASA)/i;
const CAPTION_HEADLINE_RE =
  /\b(photographer\s*:|original\s+dimensions\s*:|file\s+photo\b|pixels\s*\((?:landscape|portrait)\))/i;
const PLACEHOLDER_ALT_DESC_RE = /^(?:#\.?|file(?:\s+photo)?|image|photo|untitled|tbd|todo|n\/a)$/i;

for (const { isDraft, slug, label: file, fullPath } of targets) {
  const raw = fs.readFileSync(fullPath, 'utf8');
  const { data, content } = matter(raw);

  // 1. Check for leftover placeholders anywhere in frontmatter or body
  const placeholderMatch = raw.match(PLACEHOLDER_RE);
  if (placeholderMatch) {
    fail(file, `Contains unreplaced placeholder "${placeholderMatch[0]}"`);
  }

  // 2. Basic required frontmatter
  if (!data.title || String(data.title).trim().length < 15) {
    fail(file, 'Missing or too-short title');
  } else if (CAPTION_HEADLINE_RE.test(String(data.title))) {
    fail(file, 'Title looks like an image caption (contains Photographer:/Original dimensions/File photo)');
  }
  if (!data.excerpt || String(data.excerpt).trim().length < 30) {
    fail(file, 'Missing or too-short excerpt');
  }
  if (!data.category || !VALID_CATEGORIES.has(String(data.category))) {
    fail(file, `Invalid category "${data.category}"`);
  }
  if (!data.date || Number.isNaN(new Date(data.date).getTime())) {
    fail(file, `Invalid publish date "${data.date}"`);
  }
  if (!isDraft && (!data.author || !validAuthors.has(String(data.author).trim().toLowerCase()))) {
    fail(file, `Author "${data.author}" does not match any profile in content/authors/*.json`);
  }

  // 3. Complete 3-part Signal Box
  const sig = data.signal || {};
  if (!sig.whatHappened || String(sig.whatHappened).trim().length < 15) {
    fail(file, 'Signal Box missing "whatHappened"');
  }
  if (!sig.whyItMatters || String(sig.whyItMatters).trim().length < 15) {
    fail(file, 'Signal Box missing "whyItMatters"');
  }
  if (!sig.whatsNext || String(sig.whatsNext).trim().length < 15) {
    fail(file, 'Signal Box missing "whatsNext"');
  }

  // 4. Photo credit & tags hygiene
  const alt = String(data.imageAlt ?? '').trim();
  const altDesc = alt.replace(/\s*(?<!\bFile\s)\b(Photo|Image|Map|Graphic):\s*.*$/i, '').trim();
  if (!alt) {
    fail(file, 'Missing imageAlt caption');
  } else {
    if (!altDesc || PLACEHOLDER_ALT_DESC_RE.test(altDesc)) {
      fail(file, `imageAlt description is missing or a placeholder ("${alt}")`);
    }
    if (!CREDIT_RE.test(alt)) {
      fail(file, `imageAlt missing "Photo: / Image: / Map: / Graphic:" credit ("${alt}")`);
    }
    if (!LICENSE_RE.test(alt)) {
      fail(file, `imageAlt missing Wikimedia/Public Domain/CC license or source attribution ("${alt}")`);
    }
  }

  const rawTags = Array.isArray(data.tags) ? data.tags : data.tags ? [data.tags] : [];
  for (const t of rawTags) {
    if (/\b(Photo|Wikimedia|Commons|CC BY)\b/i.test(String(t))) {
      fail(file, `Tags contain photo credit text ("${t}") — check if imageAlt and tags were swapped`);
    }
  }

  // 5. Hero image existence & >= 1200px width check
  const img = String(data.image ?? '').trim();
  if (!img || !img.startsWith('/uploads/')) {
    fail(file, `Hero image must be a local path under /uploads/ (got "${img}")`);
  } else {
    const imgPath = path.join(PUBLIC_DIR, img);
    if (!fs.existsSync(imgPath)) {
      fail(file, `Hero image file not found at public${img}`);
    } else {
      const dims = getImageDimensions(imgPath);
      if (!dims) {
        fail(file, `Could not read image dimensions for public${img}`);
      } else if (dims.width < 1200) {
        fail(
          file,
          `Hero image public${img} is ${dims.width}x${dims.height}px (must be >= 1200px wide for Google Discover)`,
        );
      }
    }
  }

  // 6. Body structure & artefact checks (applies to all articles)
  if (!content || content.trim().length < 200) {
    fail(file, 'Article body is too short (< 200 chars)');
  }
  if (/^#\s+\S/m.test(content)) {
    fail(file, 'Article body contains an H1 (# ) heading — only the page title may be H1');
  }
  if (/\*{4,}/.test(content)) {
    fail(file, 'Article body contains leftover "****" markdown artefact');
  }

  // 7. Full Phase 1 pre-publish validation gates on all staged drafts
  if (isDraft) {
    const gateResult = validatePublishGates({
      slug,
      frontmatter: data,
      body: content,
      options: {
        validAuthors,
        isAutomatedDraft: Boolean(data.automatedDraft),
      },
    });
    if (!gateResult.passed) {
      for (const f of gateResult.failures) {
        fail(file, `[gate:${f.gate}] ${f.reason}`);
      }
    }
  }
}

if (errors > 0) {
  console.error(`\n[lint:articles] FAILED with ${errors} error(s) across ${targets.length} articles/drafts.`);
  process.exit(1);
} else {
  console.log(
    `✓ [lint:articles] All ${targets.length} articles passed Signal Box, photo credit, >=1200px hero image, H1/artefact, and publish gate checks (0 errors).`,
  );
}
