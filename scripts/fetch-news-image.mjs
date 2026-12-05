#!/usr/bin/env node
/**
 * Multi-Source Public Domain & Official Image Fetcher for Signal 24
 * (`scripts/fetch-news-image.mjs`)
 *
 * Searches and downloads high-resolution (>= 1200px, ideally >= 1600px)
 * real news/reference photographs from:
 *   a) Wikimedia Commons API (prioritizing recent uploads, US Gov / DoD /
 *      CENTCOM / US Navy / US Air Force / White House / NASA / USGS public
 *      domain releases, plus CC0, CC-BY, and CC-BY-SA).
 *   b) Official NASA Images API (`images-api.nasa.gov`) for satellite,
 *      Earth observation, Strait of Hormuz, climate, and space events
 *      (100% Public Domain).
 *
 * Automatically downloads into `public/uploads/<slug>.jpg` and returns a
 * 100% complete, un-truncated `imageAlt` string ready for Signal 24 frontmatter:
 *   "<Description, year>. Photo: <Author> / <Source> (<License>)"
 *
 * CLI usage:
 *   node scripts/fetch-news-image.mjs "Strait of Hormuz" --source=auto --slug=hormuz-satellite
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const USER_AGENT = 'Signal24Newsroom/1.0 (https://signal24.info; news@signal24.info)';
const UPLOADS_DIR = path.join(process.cwd(), 'public', 'uploads');

const OFFICIAL_PD_KEYWORDS =
  /\b(US Navy|U\.S\. Navy|US Air Force|U\.S\. Air Force|CENTCOM|Department of Defense|DoD|White House|State Department|USGS|NASA|NOAA|US Coast Guard|public domain|PD-USGov)\b/i;

function stripHtml(html = '') {
  return String(html)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeLicense(shortName = '', usageTerms = '') {
  const s = `${shortName} ${usageTerms}`.toLowerCase();
  if (s.includes('public domain') || s.includes('pd-')) return 'public domain';
  if (s.includes('cc0') || s.includes('zero')) return 'CC0';
  if (s.includes('cc by-sa 4.0') || s.includes('cc-by-sa-4.0')) return 'CC BY-SA 4.0';
  if (s.includes('cc by-sa 3.0') || s.includes('cc-by-sa-3.0')) return 'CC BY-SA 3.0';
  if (s.includes('cc by-sa 2.0') || s.includes('cc-by-sa-2.0')) return 'CC BY-SA 2.0';
  if (s.includes('cc by 4.0') || s.includes('cc-by-4.0')) return 'CC BY 4.0';
  if (s.includes('cc by 3.0') || s.includes('cc-by-3.0')) return 'CC BY 3.0';
  if (s.includes('cc by 2.0') || s.includes('cc-by-2.0')) return 'CC BY 2.0';
  return null;
}

function extractYear(dateStr = '') {
  const m = String(dateStr).match(/\b(19\d{2}|20\d{2})\b/);
  return m ? m[1] : new Date().getFullYear().toString();
}

function sanitizeSlug(str = '') {
  return (
    String(str)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'news-image'
  );
}

const JUNK_IMAGE_RE =
  /\b(map|diagram|chart|graph|logo|icon|coat of arms|emblem|seal|stamp|coin|medal|painting|drawing|illustration|engraving|sculpture|statue|caricature|cartoon|comic|bible|manuscript|book cover|title page|scan|reproduction|screenshot|poster|flyer|signature|ternary|plaque|stonewall|camel|historical|cemetery|gravestone|ropeway|satellite map|mosaic|mosaique|fresco|museum|artifact|archaeolog|mytholog|neptune|bardo|prayer flag|infographic|ibu kota|artwork)\b|label\s+qs:/i;

const QUERY_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'after', 'over', 'into',
  'says', 'said', 'news', 'world', 'new', 'over', 'amid', 'could', 'would', 'about',
]);

/**
 * Search Wikimedia Commons API for high-res (>= 1200px) PD/CC photographs,
 * prioritizing query relevance and modern news photography (>= 2012) while
 * rejecting maps, diagrams, sculptures, archival scans, and unrelated files.
 */
export async function searchWikimediaImages(query, { preferOfficialPd = true, limit = 20 } = {}) {
  const gsrsearch = `filetype:bitmap ${query}`;
  const apiUrl = new URL('https://commons.wikimedia.org/w/api.php');
  apiUrl.searchParams.set('action', 'query');
  apiUrl.searchParams.set('generator', 'search');
  apiUrl.searchParams.set('gsrnamespace', '6');
  apiUrl.searchParams.set('gsrsearch', gsrsearch);
  apiUrl.searchParams.set('gsrlimit', String(limit));
  apiUrl.searchParams.set('prop', 'imageinfo');
  apiUrl.searchParams.set('iiprop', 'url|dimensions|extmetadata|timestamp|mime');
  apiUrl.searchParams.set('iiurlwidth', '1280');
  apiUrl.searchParams.set('format', 'json');

  const res = await fetch(apiUrl, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) return [];
  const json = await res.json();
  const pages = Object.values(json?.query?.pages ?? {});

  const stripAccents = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const queryTokens = stripAccents(query)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !QUERY_STOPWORDS.has(w));
  const minMatches = 1;

  const results = [];
  for (const page of pages) {
    const ii = page?.imageinfo?.[0];
    if (!ii) continue;
    const mime = String(ii.mime ?? '');
    if (!/^image\/(jpeg|png|webp)$/i.test(mime)) continue;

    const width = Number(ii.thumbwidth || ii.width || 0);
    const height = Number(ii.thumbheight || ii.height || 0);
    const origWidth = Number(ii.width || 0);
    const origHeight = Number(ii.height || 0);
    if (origWidth < 1200) continue;
    // Prefer landscape aspect ratio for 16:9 hero slots
    if (origHeight >= origWidth) continue;

    const ext = ii.extmetadata ?? {};
    const licenseShort = stripHtml(ext.LicenseShortName?.value ?? '');
    const usageTerms = stripHtml(ext.UsageTerms?.value ?? '');
    const license = normalizeLicense(licenseShort, usageTerms);
    if (!license) continue;

    const rawAuthor = stripHtml(ext.Artist?.value ?? ext.Credit?.value ?? '');
    const author =
      rawAuthor
        .replace(/^(Own work|Unknown author|Photo by)\s*:?\s*/i, '')
        .split(/[;\n]/)[0]
        .trim()
        .slice(0, 80) || 'Wikimedia Commons contributor';

    const rawDesc = stripHtml(ext.ImageDescription?.value ?? ext.ObjectName?.value ?? page.title.replace(/^File:/, ''));
    const cleanDesc = rawDesc
      .replace(/\.(jpg|jpeg|png|webp)$/i, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180);

    const searchableText = stripAccents(`${page.title} ${cleanDesc}`).toLowerCase();
    // Reject non-news junk (maps, diagrams, Bibles, sculptures, archival scans, etc.)
    if (JUNK_IMAGE_RE.test(searchableText)) continue;

    // Reject mostly non-ASCII/non-English descriptions to prevent random foreign celebrity mismatches
    const asciiChars = cleanDesc.replace(/[^\x20-\x7E]/g, '').length;
    if (cleanDesc.length > 20 && asciiChars / cleanDesc.length < 0.75) continue;

    const dateVal = stripHtml(ext.DateTimeOriginal?.value ?? ext.DateTime?.value ?? ii.timestamp ?? '');
    const year = extractYear(dateVal);
    // Reject old archival/historical photos (pre-2012) for breaking news slots
    if (Number(year) < 2012) continue;

    // Require genuine lexical relevance between the query and the image title/description
    let matchedTokens = 0;
    for (const tok of new Set(queryTokens)) {
      const re = new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i');
      if (re.test(searchableText)) matchedTokens++;
    }
    if (queryTokens.length > 0 && matchedTokens < minMatches) continue;

    const isOfficialPd =
      license === 'public domain' ||
      OFFICIAL_PD_KEYWORDS.test(`${rawAuthor} ${usageTerms} ${rawDesc} ${licenseShort}`);

    const recencyScore = Math.max(0, Number(year) - 2012) * 2;
    const score =
      matchedTokens * 40 +
      recencyScore +
      (preferOfficialPd && isOfficialPd ? 10 : 0) +
      (license === 'public domain' ? 5 : 4);

    const descWithYear = /\b(19\d{2}|20\d{2})\b/.test(cleanDesc)
      ? cleanDesc.replace(/\.$/, '')
      : `${cleanDesc.replace(/\.$/, '')}, in ${year}`;

    const imageAlt = `${descWithYear}. Photo: ${author} / Wikimedia Commons (${license})`;

    results.push({
      provider: 'wikimedia',
      title: page.title,
      downloadUrl: ii.thumburl || ii.url,
      pageUrl: ii.descriptionurl,
      width: width >= 1200 ? width : origWidth,
      height: width >= 1200 ? height : origHeight,
      author,
      license,
      year,
      imageAlt,
      score,
    });
  }

  return results.sort((a, b) => b.score - a.score);
}

/**
 * Search Official NASA Images API (`images-api.nasa.gov`) for 100% Public Domain
 * satellite, Earth observation, space, and geopolitical geography photos.
 */
export async function searchNasaImages(query, { limit = 10 } = {}) {
  const apiUrl = new URL('https://images-api.nasa.gov/search');
  apiUrl.searchParams.set('q', query);
  apiUrl.searchParams.set('media_type', 'image');

  const res = await fetch(apiUrl, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) return [];
  const json = await res.json();
  const items = (json?.collection?.items ?? []).slice(0, limit);

  const results = [];
  for (const item of items) {
    const data = item?.data?.[0];
    const previewLink = (item?.links ?? []).find((l) => l.rel === 'preview' && l.href)?.href;
    if (!data || !previewLink) continue;

    // Upgrade NASA thumb/medium preview URL to ~large or ~orig when available
    const largeUrl = previewLink.replace(/~(thumb|small|medium)\./i, '~large.');
    const year = extractYear(data.date_created ?? '');
    const photographer = stripHtml(data.photographer || data.secondary_creator || data.center || 'NASA')
      .split(/[;\n]/)[0]
      .trim()
      .slice(0, 70);
    const authorCredit = photographer.toUpperCase().includes('NASA') ? photographer : `NASA / ${photographer}`;

    const rawTitleText = stripHtml(data.title || '');
    const rawDescText = stripHtml(data.description || '');
    const isCodeOnly = /^[a-z]{2,5}\d{2,}[a-z0-9_-]*$/i.test(rawTitleText);
    const chosenText = (isCodeOnly && rawDescText ? rawDescText : rawTitleText || rawDescText || query)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160);
    const descWithYear = /\b(19\d{2}|20\d{2})\b/.test(chosenText)
      ? chosenText.replace(/\.$/, '')
      : `${chosenText.replace(/\.$/, '')}, in ${year}`;

    const imageAlt = `${descWithYear}. Photo: ${authorCredit} (public domain)`;

    results.push({
      provider: 'nasa',
      title: data.title || data.nasa_id,
      downloadUrl: largeUrl,
      fallbackUrl: previewLink,
      pageUrl: `https://images.nasa.gov/details/${data.nasa_id}`,
      width: 1600,
      height: 900,
      author: authorCredit,
      license: 'public domain',
      year,
      imageAlt,
      score: 40 + Math.max(0, Number(year) - 2015),
    });
  }

  return results.sort((a, b) => b.score - a.score);
}

/**
 * Buffer dimension reader for PNG/JPEG/WebP to verify downloaded image width.
 */
function readBufferDimensions(buf) {
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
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
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) };
      }
      offset += 2 + len;
    }
  }
  return null;
}

/**
 * Fetches the best matching Public Domain / Wikimedia / NASA image for a query,
 * downloads it into `public/uploads/<slug>.jpg` (ensuring >= 1200px width),
 * and returns `{ image, imageAlt, provider, width, height, sourceUrl }`.
 */
export async function fetchNewsImage(
  query,
  { source = 'auto', slug, dryRun = false } = {},
) {
  const isSpaceOrSatellite =
    source === 'nasa' ||
    (source === 'auto' &&
      /\b(nasa|satellite|strait of hormuz|earth from space|iss|hurricane|typhoon|eclipse|asteroid|planet|orbit|qeshm)\b/i.test(
        query,
      ));

  let candidates = [];
  if (source === 'nasa') {
    candidates = await searchNasaImages(query);
  } else if (source === 'wikimedia') {
    candidates = await searchWikimediaImages(query);
  } else if (isSpaceOrSatellite) {
    const [wikimedia, nasa] = await Promise.all([
      searchWikimediaImages(query),
      searchNasaImages(query),
    ]);
    candidates = [...wikimedia, ...nasa].sort((a, b) => b.score - a.score);
  } else {
    candidates = await searchWikimediaImages(query);
  }

  if (!candidates.length) {
    throw new Error(`No public-domain or CC-licensed images (>=1200px) found for query: "${query}"`);
  }

  if (dryRun) {
    return {
      ...candidates[0],
      image: `/uploads/${sanitizeSlug(slug || query)}.jpg`,
    };
  }

  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }

  for (const cand of candidates.slice(0, 6)) {
    const urlsToTry = [cand.downloadUrl, cand.fallbackUrl].filter(Boolean);
    for (const u of urlsToTry) {
      try {
        const res = await fetch(u, { headers: { 'User-Agent': USER_AGENT } });
        if (!res.ok) continue;
        const arr = await res.arrayBuffer();
        const buf = Buffer.from(arr);
        const dims = readBufferDimensions(buf);
        if (!dims || dims.width < 1200) continue;

        const ext = u.toLowerCase().endsWith('.png') ? 'png' : 'jpg';
        const fileSlug = sanitizeSlug(slug || query);
        const fileName = `${fileSlug}.${ext}`;
        const outPath = path.join(UPLOADS_DIR, fileName);
        fs.writeFileSync(outPath, buf);

        return {
          image: `/uploads/${fileName}`,
          imageAlt: cand.imageAlt,
          provider: cand.provider,
          width: dims.width,
          height: dims.height,
          sourceUrl: cand.pageUrl,
          author: cand.author,
          license: cand.license,
        };
      } catch {
        // try next candidate
      }
    }
  }

  throw new Error(`Found candidates for "${query}", but none downloaded with width >= 1200px.`);
}

// Allow direct CLI execution
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = process.argv.slice(2);
  const queryParts = [];
  let source = 'auto';
  let slug = '';
  let dryRun = false;

  for (const a of args) {
    if (a.startsWith('--source=')) source = a.slice('--source='.length);
    else if (a.startsWith('--slug=')) slug = a.slice('--slug='.length);
    else if (a === '--dry-run') dryRun = true;
    else queryParts.push(a);
  }

  const query = queryParts.join(' ').trim();
  if (!query) {
    console.log(
      'Usage: node scripts/fetch-news-image.mjs "<search query>" [--source=auto|wikimedia|nasa] [--slug=custom-file-name] [--dry-run]',
    );
    process.exit(0);
  }

  fetchNewsImage(query, { source, slug, dryRun })
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
    })
    .catch((err) => {
      console.error('[fetch-news-image] Error:', err.message);
      process.exit(1);
    });
}
