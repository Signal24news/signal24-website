// Generates compact static JSON indexes before each build so /search and /verify
// run 100% client-side with zero server CPU on Cloudflare Pages.
import fs from 'fs';
import path from 'path';
import matter from 'gray-matter';
import readingTime from 'reading-time';

const ARTICLES_DIR = path.join(process.cwd(), 'content', 'articles');
const CERTS_DIR = path.join(process.cwd(), 'content', 'certificates');
const PUBLIC_DIR = path.join(process.cwd(), 'public');

function parseSchedule(value) {
  if (!value) return undefined;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
}

function stripMarkdown(md) {
  return String(md || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#>*_`~|-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildSearchIndex() {
  const now = Date.now();
  const items = [];
  if (fs.existsSync(ARTICLES_DIR)) {
    for (const f of fs.readdirSync(ARTICLES_DIR).filter((x) => x.endsWith('.md'))) {
      const slug = f.replace(/\.md$/, '');
      const raw = fs.readFileSync(path.join(ARTICLES_DIR, f), 'utf8');
      const { data, content } = matter(raw);
      const scheduled = parseSchedule(data.scheduled);
      if (scheduled && new Date(scheduled).getTime() > now) continue;

      const date = scheduled ?? (data.date ? new Date(data.date).toISOString() : new Date().toISOString());
      const rt = readingTime(content);
      const tags = Array.from(
        new Map(
          (Array.isArray(data.tags) ? data.tags : data.tags ? [data.tags] : [])
            .flatMap((t) => String(t).split(','))
            .map((t) => t.replace(/^#/, '').replace(/\s+/g, ' ').trim())
            .filter(Boolean)
            .map((t) => [t.toLowerCase(), t]),
        ).values(),
      );

      items.push({
        slug,
        title: data.title ?? 'Untitled',
        excerpt: data.excerpt ?? stripMarkdown(content).slice(0, 180) + '...',
        category: data.category ?? 'world',
        date,
        author: typeof data.author === 'string' && data.author.trim() ? data.author.trim() : 'Signal 24 Desk',
        image: data.image ?? '/og-default.png',
        imageAlt: data.imageAlt ?? data.title ?? 'Untitled',
        featured: Boolean(data.featured),
        breaking: false,
        tags,
        storyType: data.storyType ?? (data.category === 'explainers' ? 'explainer' : data.category === 'fact-check' ? 'fact-check' : 'news'),
        corrections: [],
        body: stripMarkdown(content).slice(0, 1500),
        readingTime: rt.text,
        readingMinutes: Math.max(1, Math.round(rt.minutes)),
      });
    }
  }
  items.sort((a, b) => +new Date(b.date) - +new Date(a.date));
  fs.writeFileSync(path.join(PUBLIC_DIR, 'search-index.json'), JSON.stringify(items));
  console.log(`[indexes] wrote public/search-index.json (${items.length} live stories)`);
}

function normaliseCertId(raw) {
  return String(raw || '').trim().toUpperCase().replace(/\s+/g, '-');
}

function buildCertificatesIndex() {
  const certs = {};
  if (fs.existsSync(CERTS_DIR)) {
    for (const f of fs.readdirSync(CERTS_DIR).filter((x) => x.endsWith('.json'))) {
      try {
        const data = JSON.parse(fs.readFileSync(path.join(CERTS_DIR, f), 'utf8'));
        if (!data.id) continue;
        const id = normaliseCertId(data.id);
        certs[id] = {
          id,
          name: data.name ?? '',
          program: data.program || 'Signal 24 Newsroom Internship',
          cohort: data.cohort || undefined,
          desk: data.desk || undefined,
          startDate: data.startDate || undefined,
          endDate: data.endDate || undefined,
          issued: data.issued || undefined,
          status: data.status === 'revoked' ? 'revoked' : 'valid',
          authorSlug: data.authorSlug || undefined,
        };
      } catch {
        // skip unreadable files
      }
    }
  }
  fs.writeFileSync(path.join(PUBLIC_DIR, 'certificates-index.json'), JSON.stringify(certs));
  console.log(`[indexes] wrote public/certificates-index.json (${Object.keys(certs).length} certificates)`);
}

buildSearchIndex();
buildCertificatesIndex();
