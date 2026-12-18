import type { MetadataRoute } from 'next';
import { getAllArticles } from '@/lib/articles';
import { CATEGORIES, SITE } from '@/lib/constants';
import { getAuthors } from '@/lib/authors';
import { TOPICS } from '@/lib/topics';

export const dynamic = 'force-static';

function realArticleLastMod(a: {
  date: string;
  updated?: string;
  corrections?: { date: string }[];
}): Date {
  const pubMs = new Date(a.date).getTime();
  const latest = [a.updated, ...(a.corrections ?? []).map((c) => c.date)]
    .filter((d): d is string => Boolean(d) && new Date(d!).getTime() > pubMs)
    .sort()
    .pop();
  return new Date(latest ?? a.date);
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const articles = await getAllArticles();

  const newestOf = (list: typeof articles) =>
    list.length ? new Date(Math.max(...list.map((a) => realArticleLastMod(a).getTime()))) : undefined;

  const newest = newestOf(articles);
  const newestIn = (slug: string) => newestOf(articles.filter((a) => a.category === slug));
  const newestCheck = newestOf(
    articles.filter((a) => a.category === 'fact-check' || a.category === 'explainers'),
  );
  const allCorrectionDates = articles.flatMap((a) => a.corrections.map((c) => new Date(c.date).getTime()));
  const newestCorrection = allCorrectionDates.length
    ? new Date(Math.max(...allCorrectionDates))
    : undefined;

  const staticUrls: MetadataRoute.Sitemap = [
    { url: `${SITE.url}/`, lastModified: newest, changeFrequency: 'hourly', priority: 1 },
    { url: `${SITE.url}/check`, lastModified: newestCheck, changeFrequency: 'daily', priority: 0.9 },
    { url: `${SITE.url}/about`, changeFrequency: 'monthly', priority: 0.5 },
    { url: `${SITE.url}/team`, changeFrequency: 'weekly', priority: 0.6 },
    { url: `${SITE.url}/tip`, changeFrequency: 'yearly', priority: 0.4 },
    { url: `${SITE.url}/contact`, changeFrequency: 'monthly', priority: 0.4 },
    { url: `${SITE.url}/editorial-policy`, changeFrequency: 'monthly', priority: 0.4 },
    { url: `${SITE.url}/corrections`, lastModified: newestCorrection, changeFrequency: 'monthly', priority: 0.3 },
    { url: `${SITE.url}/privacy-policy`, changeFrequency: 'yearly', priority: 0.2 },
    { url: `${SITE.url}/terms`, changeFrequency: 'yearly', priority: 0.2 },
    { url: `${SITE.url}/internship`, changeFrequency: 'weekly', priority: 0.6 },
    { url: `${SITE.url}/verify`, changeFrequency: 'monthly', priority: 0.3 },
    ...getAuthors().map((a) => {
      const theirs = articles.filter((x) => x.author.trim().toLowerCase() === a.name.toLowerCase());
      return {
        url: `${SITE.url}/author/${a.slug}`,
        lastModified: newestOf(theirs),
        changeFrequency: 'weekly' as const,
        priority: 0.5,
      };
    }),
  ];

  const topicUrls: MetadataRoute.Sitemap = TOPICS.map((t) => {
    const matching = articles.filter((a) => t.matches(a));
    return {
      url: `${SITE.url}/topic/${t.slug}`,
      lastModified: newestOf(matching),
      changeFrequency: 'hourly' as const,
      priority: 0.9,
    };
  });

  const categoryUrls: MetadataRoute.Sitemap = CATEGORIES.map((c) => ({
    url: `${SITE.url}/category/${c.slug}`,
    lastModified: newestIn(c.slug),
    changeFrequency: 'hourly',
    priority: 0.8,
  }));

  const articleUrls: MetadataRoute.Sitemap = articles.map((a) => ({
    url: `${SITE.url}/article/${a.slug}`,
    lastModified: realArticleLastMod(a),
    changeFrequency: 'weekly',
    priority: 0.7,
    images: [a.image.startsWith('http') ? a.image : `${SITE.url}${a.image}`],
  }));

  return [...staticUrls, ...topicUrls, ...categoryUrls, ...articleUrls];
}
