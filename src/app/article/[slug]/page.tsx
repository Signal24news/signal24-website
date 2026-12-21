import { notFound } from 'next/navigation';
import Image from 'next/image';
import { AuthorAvatar } from '@/components/AuthorAvatar';
import Link from 'next/link';
import type { Metadata } from 'next';
import {
  getArticleBySlug,
  getArticleSlugs,
  getRelatedArticles,
  isLive,
} from '@/lib/articles';
import { ArticleCard } from '@/components/ArticleCard';
import { ShareButtons } from '@/components/ShareButtons';
import { CATEGORIES, SITE } from '@/lib/constants';
import { findAuthor } from '@/lib/authors';
import { stripPhotoCredit } from '@/lib/format';
import { SignalBox } from '@/components/SignalBox';
import { PreferredSource } from '@/components/PreferredSource';
import { LocalTime } from '@/components/LocalTime';
import { ListenButton } from '@/components/ListenButton';
import { SourcesBox } from '@/components/SourcesBox';
import { RelatedCoverage } from '@/components/RelatedCoverage';
import { FactCheckVerdictCard } from '@/components/FactCheckVerdictCard';
import { CorrectionBanner, CorrectionList } from '@/components/CorrectionNotes';
import { BreakingBadge } from '@/components/BreakingBadge';
import { extractSources } from '@/lib/sources';
import { STORY_TYPES } from '@/lib/types';

function absolute(src: string) {
  return src.startsWith('http') ? src : `${SITE.url}${src}`;
}

function verdictRatingValue(verdict?: string): number {
  const v = (verdict ?? '').toLowerCase();
  if (v.includes('false') || v.includes('fake') || v.includes('pants on fire')) return 1;
  if (v.includes('misleading') || v.includes('mostly false')) return 2;
  if (v.includes('half') || v.includes('mixed') || v.includes('unproven') || v.includes('unverified')) return 3;
  if (v.includes('mostly true')) return 4;
  if (v.includes('true')) return 5;
  return 1;
}

// Scheduled stories are omitted at build time and built automatically once their go-live time passes.
export const dynamicParams = false;

export async function generateStaticParams() {
  const all = await Promise.all(getArticleSlugs().map((slug) => getArticleBySlug(slug)));
  return all.filter((a) => a && isLive(a)).map((a) => ({ slug: a!.slug }));
}

export async function generateMetadata(
  { params }: { params: { slug: string } },
): Promise<Metadata> {
  const article = await getArticleBySlug(params.slug);
  if (!article || !isLive(article)) return {};
  const url = `${SITE.url}/article/${article.slug}`;
  const cleanAlt = stripPhotoCredit(article.imageAlt, article.title);
  const absImage = absolute(article.image);
  return {
    title: article.title,
    description: article.excerpt,
    alternates: { canonical: url },
    // Overrides the site-wide author in layout.tsx so the meta author
    // matches the byline.
    authors: [
      {
        name: findAuthor(article.author)?.name ?? article.author,
        url: findAuthor(article.author)
          ? `${SITE.url}/author/${findAuthor(article.author)!.slug}`
          : undefined,
      },
    ],
    robots: {
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
      'max-video-preview': -1,
      googleBot: {
        index: true,
        follow: true,
        'max-image-preview': 'large',
        'max-snippet': -1,
        'max-video-preview': -1,
      },
    },
    openGraph: {
      type: 'article',
      url,
      title: article.title,
      description: article.excerpt,
      publishedTime: article.date,
      modifiedTime:
        [article.updated, ...article.corrections.map((c) => c.date)]
          .filter((d): d is string => Boolean(d) && new Date(d!).getTime() > new Date(article.date).getTime())
          .sort()
          .pop() ?? article.date,
      section: CATEGORIES.find((c) => c.slug === article.category)?.name,
      tags: article.tags,
      authors: [findAuthor(article.author)?.name ?? article.author],
      images: [{ url: absImage, width: 1600, height: 900, alt: cleanAlt }],
    },
    twitter: {
      card: 'summary_large_image',
      title: article.title,
      description: article.excerpt,
      images: [absImage],
    },
  };
}

export default async function ArticlePage({ params }: { params: { slug: string } }) {
  const article = await getArticleBySlug(params.slug);
  if (!article || !isLive(article)) notFound();

  const related = await getRelatedArticles(article);
  const catName = CATEGORIES.find((c) => c.slug === article.category)?.name ?? article.category;
  const url = `${SITE.url}/article/${article.slug}`;
  const author = findAuthor(article.author);
  const authorName = author?.name ?? article.author;
  const type = STORY_TYPES[article.storyType];
  const sources = extractSources(article.body, 'signal24.info', article.primarySources);
  const pubMs = new Date(article.date).getTime();
  const updatedAfterPubIso = [article.updated, ...article.corrections.map((c) => c.date)]
    .filter((d): d is string => Boolean(d) && new Date(d!).getTime() > pubMs)
    .sort()
    .pop();
  const modifiedIso = updatedAfterPubIso ?? article.date;

  const publisherOrg = {
    '@type': 'NewsMediaOrganization',
    name: SITE.name,
    url: SITE.url,
    logo: { '@type': 'ImageObject', url: SITE.logo, width: 512, height: 512 },
  };

  const newsArticleJsonLd = {
    '@context': 'https://schema.org',
    '@type': type.schema,
    '@id': `${url}#article`,
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    url,
    headline: article.title,
    description: article.excerpt,
    image: [
      {
        '@type': 'ImageObject',
        url: absolute(article.image),
        width: 1600,
        height: 900,
        caption: article.imageAlt ?? article.title,
      },
    ],
    thumbnailUrl: absolute(article.image),
    datePublished: article.date,
    dateModified: modifiedIso,
    author: [
      author
        ? {
            '@type': 'Person',
            '@id': `${SITE.url}/author/${author.slug}#person`,
            name: author.name,
            url: `${SITE.url}/author/${author.slug}`,
            jobTitle: author.role,
            description: author.shortBio,
            image: absolute(author.image),
            worksFor: { '@type': 'NewsMediaOrganization', name: SITE.name, url: SITE.url },
            sameAs: author.linkedin ? [author.linkedin] : undefined,
          }
        : {
            '@type': 'Person',
            name: article.author,
            worksFor: { '@type': 'NewsMediaOrganization', name: SITE.name, url: SITE.url },
          },
    ],
    publisher: publisherOrg,
    isAccessibleForFree: true,
    inLanguage: 'en',
    keywords: article.tags?.join(', ') || undefined,
    articleSection: catName,
  };

  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: SITE.url },
      { '@type': 'ListItem', position: 2, name: catName, item: `${SITE.url}/category/${article.category}` },
      { '@type': 'ListItem', position: 3, name: article.title, item: url },
    ],
  };

  const isFactCheck = article.category === 'fact-check' || article.storyType === 'fact-check';
  const claimReviewJsonLd =
    isFactCheck && article.claimReviewed
      ? {
          '@context': 'https://schema.org',
          '@type': 'ClaimReview',
          url,
          datePublished: article.date,
          claimReviewed: article.claimReviewed,
          author: publisherOrg,
          itemReviewed: {
            '@type': 'Claim',
            author: {
              '@type': 'Organization',
              name: article.claimAuthor ?? 'Public claim',
            },
          },
          reviewRating: {
            '@type': 'Rating',
            ratingValue: verdictRatingValue(article.claimVerdict),
            bestRating: 5,
            worstRating: 1,
            alternateName: article.claimVerdict ?? 'False',
          },
        }
      : null;

  const jsonLdPayload = claimReviewJsonLd
    ? [newsArticleJsonLd, breadcrumbJsonLd, claimReviewJsonLd]
    : [newsArticleJsonLd, breadcrumbJsonLd];

  return (
    <article id="story" className="pb-16">
      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLdPayload) }}
      />

      <header className="mx-auto max-w-3xl px-4 pt-8 md:pt-12">
        <nav aria-label="Breadcrumb" className="mb-4 text-xs text-neutral-500">
          <Link href="/" className="hover:text-brand">
            Home
          </Link>{' '}
          <span aria-hidden>›</span>{' '}
          <Link href={`/category/${article.category}`} className="hover:text-brand">
            {catName}
          </Link>
        </nav>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Link
            href={`/category/${article.category}`}
            className="rounded bg-brand px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-white"
          >
            {catName}
          </Link>
          <span
            className={`rounded px-2 py-1 text-[11px] font-bold uppercase tracking-wider ring-1 ring-inset ${
              article.storyType === 'opinion'
                ? 'text-amber-800 ring-amber-400 dark:text-amber-200'
                : 'text-neutral-700 ring-neutral-300 dark:text-neutral-200 dark:ring-neutral-600'
            }`}
            title={type.hint}
          >
            {type.label}
          </span>
          <BreakingBadge
            breaking={article.breaking}
            date={article.date}
            className="rounded bg-breaking px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-white"
          />
        </div>

        <h1 data-listen className="mt-4 text-3xl font-extrabold leading-tight tracking-tight md:text-5xl">
          {article.title}
        </h1>

        <p className="mt-4 text-lg text-neutral-600 dark:text-neutral-300">{article.excerpt}</p>

        <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-neutral-200 py-4 text-sm dark:border-neutral-800">
          <div className="flex items-center gap-2">
            {author ? (
              <AuthorAvatar author={author} size={36} className="h-9 w-9" />
            ) : (
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-brand/10 text-sm font-bold text-brand">
                {authorName
                  .split(' ')
                  .map((n) => n[0])
                  .join('')
                  .slice(0, 2)
                  .toUpperCase()}
              </span>
            )}
            <div>
              <p className="font-semibold leading-tight">
                {author ? (
                  <Link href={`/author/${author.slug}`} className="hover:text-brand">
                    {author.name}
                  </Link>
                ) : (
                  authorName
                )}
                {author && (
                  <span className="font-normal text-neutral-500"> · {author.role}</span>
                )}
              </p>
              <p className="text-xs text-neutral-500">
                <span>Published <LocalTime iso={article.date} /></span>
                {updatedAfterPubIso && (
                  <>
                    <span aria-hidden> · </span>
                    <span className="font-semibold text-neutral-700 dark:text-neutral-300">
                      Updated <LocalTime iso={updatedAfterPubIso} />
                    </span>
                  </>
                )}
                <span aria-hidden> · </span>
                {article.readingTime}
              </p>
            </div>
          </div>
          <div className="ml-auto">
            <ShareButtons url={url} title={article.title} />
          </div>
        </div>
        {updatedAfterPubIso && article.updateNote && (
          <p className="mt-3 text-xs text-neutral-600 dark:text-neutral-400">
            <strong className="font-semibold text-neutral-800 dark:text-neutral-200">Update note:</strong>{' '}
            {article.updateNote}
          </p>
        )}
      </header>

      <figure className="mx-auto mt-8 max-w-5xl px-4">
        <div className="relative aspect-[16/9] w-full overflow-hidden rounded-xl bg-neutral-100 dark:bg-neutral-900">
          <Image
            src={article.image}
            alt={stripPhotoCredit(article.imageAlt, article.title)}
            fill
            sizes="(min-width: 1024px) 1024px, 100vw"
            className="object-cover object-[50%_20%]"
            priority
          />
        </div>
        {article.imageAlt && (
          <figcaption className="mt-2 text-center text-xs text-neutral-500">
            {article.imageAlt}
          </figcaption>
        )}
      </figure>

      <div className="mx-auto mt-10 max-w-3xl px-4">
        <CorrectionBanner corrections={article.corrections} />
        {article.storyType === 'opinion' && (
          <p className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
            <strong>Opinion.</strong> {type.hint}
          </p>
        )}
        <div className="mb-6">
          <ListenButton targetId="story" />
        </div>
        {isFactCheck && (
          <FactCheckVerdictCard
            claimReviewed={article.claimReviewed}
            claimAuthor={article.claimAuthor}
            claimVerdict={article.claimVerdict}
            summary={article.signal?.whyItMatters}
          />
        )}
        <SignalBox signal={article.signal} />
        <div
          data-listen
          className="prose-article"
          // eslint-disable-next-line react/no-danger
          dangerouslySetInnerHTML={{ __html: article.body }}
        />

        <CorrectionList corrections={article.corrections} />
        <SourcesBox sources={sources} />
        <RelatedCoverage articles={related} categorySlug={article.category} />

        {article.tags && article.tags.length > 0 && (
          <div aria-label="Article tags" className="mt-10 flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-neutral-500">Tags:</span>
            {article.tags.map((t) => (
              <span
                key={t}
                className="rounded-full bg-neutral-100 px-3 py-1 text-xs text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
              >
                {t}
              </span>
            ))}
          </div>
        )}

        {author && (
          <div className="mt-10 flex gap-4 border-t border-neutral-200 pt-8 dark:border-neutral-800">
            <AuthorAvatar author={author} size={56} className="h-14 w-14" />
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">Written by</p>
              <Link href={`/author/${author.slug}`} className="font-bold hover:text-brand">
                {author.name}
              </Link>
              <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">{author.shortBio}</p>
            </div>
          </div>
        )}

        <p className="mt-6 text-sm text-neutral-500">
          Spotted a mistake?{' '}
          <Link href="/corrections" className="font-medium text-brand hover:underline">
            Tell us
          </Link>{' '}
          and we will fix it.
        </p>

        <PreferredSource className="mt-10" />

        <div className="mt-6 rounded-xl border border-neutral-200 bg-neutral-50 p-5 dark:border-neutral-800 dark:bg-neutral-900">
          <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">Share this story</p>
          <div className="mt-3">
            <ShareButtons url={url} title={article.title} />
          </div>
        </div>
      </div>

      {related.length > 0 && (
        <section aria-labelledby="related" className="mx-auto mt-16 max-w-7xl px-4">
          <h2 id="related" className="mb-6 text-xl font-extrabold tracking-tight md:text-2xl">
            More related coverage on Signal 24
          </h2>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {related.map((a) => (
              <ArticleCard key={a.slug} article={a} />
            ))}
          </div>
        </section>
      )}
    </article>
  );
}
