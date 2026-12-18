import 'server-only';
import fs from 'fs';
import path from 'path';
import matter from 'gray-matter';
import { remark } from 'remark';
import remarkHtml from 'remark-html';
import remarkGfm from 'remark-gfm';
import readingTime from 'reading-time';
import type { CategorySlug } from './constants';
import type { Article, Correction, StoryType } from './types';
import { STORY_TYPES } from './types';

export type { Article } from './types';
export { formatDate, formatDateTime } from './format';

const ARTICLES_DIR = path.join(process.cwd(), 'content', 'articles');

// Parsed stories are kept in memory, keyed by file change time. Without this,
// every page refresh turned all stories from Markdown into HTML again, which
// used most of the server CPU.
const parsedCache = new Map<string, { mtimeMs: number; article: Article }>();

function ensureDir() {
  if (!fs.existsSync(ARTICLES_DIR)) {
    try {
      fs.mkdirSync(ARTICLES_DIR, { recursive: true });
    } catch {
      // Read-only file system on the server: nothing to create.
    }
  }
}

/** A valid "Schedule" time from the CMS, or undefined when the story is not scheduled. */
function parseSchedule(value: unknown): string | undefined {
  if (!value) return undefined;
  const t = new Date(value as string).getTime();
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
}

/**
 * True once a story may be shown. Stories without a schedule are live at once;
 * scheduled stories stay hidden everywhere until their time has passed.
 */
export function isLive(article: Pick<Article, 'scheduled'>, now = Date.now()): boolean {
  return !article.scheduled || new Date(article.scheduled).getTime() <= now;
}

export function getArticleSlugs(): string[] {
  ensureDir();
  return fs
    .readdirSync(ARTICLES_DIR)
    .filter((f) => f.endsWith('.md'))
    .map((f) => f.replace(/\.md$/, ''));
}

export async function getArticleBySlug(slug: string): Promise<Article | null> {
  ensureDir();
  const filePath = path.join(ARTICLES_DIR, `${slug}.md`);
  if (!fs.existsSync(filePath)) return null;

  const mtimeMs = fs.statSync(filePath).mtimeMs;
  const cached = parsedCache.get(slug);
  if (cached && cached.mtimeMs === mtimeMs) return cached.article;

  const raw = fs.readFileSync(filePath, 'utf8');
  const { data, content } = matter(raw);

  const scheduled = parseSchedule(data.scheduled);

  const processed = await remark().use(remarkGfm).use(remarkHtml).process(content);
  const html = processed.toString();
  const rt = readingTime(content);

  const article: Article = {
    slug,
    title: data.title ?? 'Untitled',
    excerpt: data.excerpt ?? content.slice(0, 180).replace(/\s+/g, ' ').trim() + '…',
    category: (data.category ?? 'world') as CategorySlug,
    // A scheduled story's publish date is the time it goes live.
    date: scheduled ?? (data.date ? new Date(data.date).toISOString() : new Date().toISOString()),
    scheduled,
    updated:
      data.updated && !Number.isNaN(new Date(data.updated).getTime())
        ? new Date(data.updated).toISOString()
        : undefined,
    updateNote:
      typeof data.updateNote === 'string' && data.updateNote.trim()
        ? data.updateNote.trim()
        : undefined,
    author:
      typeof data.author === 'string' && data.author.trim()
        ? data.author.trim()
        : 'Signal 24 Desk',
    image: data.image ?? '/og-default.png',
    imageAlt: data.imageAlt ?? data.title,
    featured: Boolean(data.featured),
    breaking:
      Boolean(data.breaking) &&
      Date.now() - new Date(scheduled ?? (data.date || Date.now())).getTime() <= 4.5 * 60 * 60 * 1000,
    // Keep multi-word phrase tags intact (e.g. "Bank of England"); only split comma-separated strings.
    tags: Array.from(
      new Map(
        (Array.isArray(data.tags) ? data.tags : data.tags ? [data.tags] : [])
          .flatMap((t: unknown) => String(t).split(','))
          .map((t: string) => t.replace(/^#/, '').replace(/\s+/g, ' ').trim())
          .filter(Boolean)
          .map((t: string) => [t.toLowerCase(), t] as const),
      ).values(),
    ),
    primarySources: Array.isArray(data.primarySources)
      ? data.primarySources.map((u: unknown) => String(u ?? '').trim()).filter(Boolean)
      : undefined,
    signal:
      data.signal && (data.signal.whatHappened || data.signal.whyItMatters || data.signal.whatsNext)
        ? {
            whatHappened: data.signal.whatHappened || undefined,
            whyItMatters: data.signal.whyItMatters || undefined,
            whatsNext: data.signal.whatsNext || undefined,
          }
        : undefined,
    storyType: parseStoryType(data.storyType, data.category),
    ...parseClaimReview(data, content),
    corrections: parseCorrections(data.corrections),
    body: html,
    readingTime: rt.text,
    readingMinutes: Math.max(1, Math.round(rt.minutes)),
  };
  parsedCache.set(slug, { mtimeMs, article });
  return article;
}

export async function getAllArticles(): Promise<Article[]> {
  const slugs = getArticleSlugs();
  const articles = await Promise.all(slugs.map((s) => getArticleBySlug(s)));
  const now = Date.now();
  const sorted = articles
    .filter((a): a is Article => a !== null && isLive(a, now))
    .sort((a, b) => +new Date(b.date) - +new Date(a.date));

  // Editorial Rule:
  // 1. A "Breaking" tag lasts at most 4.5 hours (4 to 5 hours max).
  // 2. When a newer breaking story is published, older stories automatically
  //    drop their "Breaking" badge so only the latest breaking story carries it.
  const BREAKING_MAX_AGE_MS = 4.5 * 60 * 60 * 1000;
  let activeBreakingAssigned = false;

  return sorted.map((a) => {
    if (!a.breaking) return a;
    const ageMs = now - new Date(a.date).getTime();
    const isFresh = ageMs <= BREAKING_MAX_AGE_MS;
    if (isFresh && !activeBreakingAssigned) {
      activeBreakingAssigned = true;
      return a;
    }
    return { ...a, breaking: false };
  });
}

export async function getArticlesByCategory(category: CategorySlug): Promise<Article[]> {
  const all = await getAllArticles();
  return all.filter((a) => a.category === category);
}

export async function getFeaturedArticle(): Promise<Article | null> {
  const all = await getAllArticles();
  return all.find((a) => a.featured) ?? all[0] ?? null;
}

/**
 * Stories for the homepage top grid. Featured stories come first (newest
 * first), then the latest stories fill any empty slots.
 */
export async function getTopStories(limit = 3): Promise<Article[]> {
  const all = await getAllArticles();
  const featured = all.filter((a) => a.featured);
  const picked = featured.slice(0, limit);
  for (const a of all) {
    if (picked.length >= limit) break;
    if (!picked.includes(a)) picked.push(a);
  }
  return picked;
}

/**
 * Headlines for the ticker. Real breaking stories get the red "Breaking"
 * label. When nothing is marked breaking, the newest stories run under a
 * neutral "Latest" label instead, so readers are never misled.
 */
export async function getTickerItems(): Promise<{ items: Article[]; isBreaking: boolean }> {
  const all = await getAllArticles();
  const breaking = all.filter((a) => a.breaking);
  const breakingSlugs = new Set(breaking.map((a) => a.slug));
  const latest = all.filter((a) => !breakingSlugs.has(a.slug)).slice(0, Math.max(6, 8 - breaking.length));
  const combined = [...breaking, ...latest].slice(0, 8);
  return {
    items: combined,
    isBreaking: breaking.length > 0,
  };
}

export async function getBreakingHeadlines(): Promise<Article[]> {
  const all = await getAllArticles();
  const breaking = all.filter((a) => a.breaking);
  return breaking.length ? breaking : all.slice(0, 5);
}

export async function getRelatedArticles(article: Article, limit = 3): Promise<Article[]> {
  const all = await getAllArticles();
  const tagSet = new Set((article.tags ?? []).map((t) => t.toLowerCase()));
  return all
    .filter((a) => a.slug !== article.slug)
    .map((a) => {
      const sharedTags = (a.tags ?? []).filter((t) => tagSet.has(t.toLowerCase())).length;
      const sameCategory = a.category === article.category ? 1 : 0;
      const score = sharedTags * 3 + sameCategory * 2;
      return { article: a, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || +new Date(b.article.date) - +new Date(a.article.date))
    .slice(0, limit)
    .map((x) => x.article);
}

export async function getArticlesByAuthorName(name: string): Promise<Article[]> {
  const all = await getAllArticles();
  const n = name.trim().toLowerCase();
  return all.filter((a) => a.author.trim().toLowerCase() === n);
}

function parseStoryType(value: unknown, category: unknown): StoryType {
  if (typeof value === 'string' && value in STORY_TYPES) return value as StoryType;
  if (category === 'explainers') return 'explainer';
  if (category === 'fact-check') return 'fact-check';
  return 'news';
}

function parseClaimReview(
  data: Record<string, any>,
  rawContent: string,
): Pick<Article, 'claimReviewed' | 'claimAuthor' | 'claimVerdict'> {
  const isFactCheck = data.category === 'fact-check' || data.storyType === 'fact-check';
  if (!isFactCheck) return {};

  const verdictMatch = rawContent.match(/\*\*VERDICT:\s*([A-Z\s-]+?)\.\*\*/i);
  const inferredVerdict = verdictMatch ? verdictMatch[1].trim() : undefined;

  const claimReviewed =
    (typeof data.claimReviewed === 'string' && data.claimReviewed.trim()) ||
    (typeof data.signal?.whatHappened === 'string' && data.signal.whatHappened.trim()) ||
    (typeof data.excerpt === 'string' && data.excerpt.trim()) ||
    undefined;

  const claimVerdict =
    (typeof data.claimVerdict === 'string' && data.claimVerdict.trim()) ||
    inferredVerdict ||
    (typeof data.signal?.whyItMatters === 'string' && /\bfalse\b/i.test(data.signal.whyItMatters)
      ? 'False'
      : 'Unverified');

  const claimAuthor =
    (typeof data.claimAuthor === 'string' && data.claimAuthor.trim()) || 'Public claim';

  return { claimReviewed, claimAuthor, claimVerdict };
}

function parseCorrections(value: unknown): Correction[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((c) => c && typeof c.text === 'string' && c.text.trim() && c.date && !Number.isNaN(new Date(c.date).getTime()))
    .map((c) => ({
      date: new Date(c.date).toISOString(),
      kind: c.kind === 'clarification' ? 'clarification' : 'correction',
      text: String(c.text).trim(),
      top: Boolean(c.top),
    }))
    .sort((a, b) => +new Date(a.date) - +new Date(b.date)) as Correction[];
}

