import { notFound } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import type { Metadata } from 'next';
import { TOPICS, getArticlesByTopic, getTopicBySlug } from '@/lib/topics';
import { CATEGORIES, SITE, type CategorySlug } from '@/lib/constants';
import { formatDate, stripPhotoCredit } from '@/lib/format';
import { TimeAgo } from '@/components/TimeAgo';

export const dynamicParams = false;
export const revalidate = 21600;

export function generateStaticParams() {
  return TOPICS.map((t) => ({ slug: t.slug }));
}

export function generateMetadata({ params }: { params: { slug: string } }): Metadata {
  const topic = getTopicBySlug(params.slug);
  if (!topic) return {};
  const url = `${SITE.url}/topic/${topic.slug}`;
  return {
    title: `${topic.title} — Live Timeline & Briefing`,
    description: topic.description,
    alternates: { canonical: `/topic/${topic.slug}` },
    openGraph: {
      type: 'website',
      url,
      title: `${topic.title} | ${SITE.name}`,
      description: topic.description,
    },
  };
}

function catName(slug: CategorySlug) {
  return CATEGORIES.find((c) => c.slug === slug)?.name ?? slug;
}

export default async function TopicHubPage({ params }: { params: { slug: string } }) {
  const topic = getTopicBySlug(params.slug);
  if (!topic) notFound();

  const articles = await getArticlesByTopic(topic.slug);
  const url = `${SITE.url}/topic/${topic.slug}`;

  const middleEastCount = articles.filter((a) => a.category === 'middle-east').length;
  const businessCount = articles.filter((a) => a.category === 'business').length;
  const explainerCount = articles.filter(
    (a) => a.category === 'explainers' || a.storyType === 'explainer' || a.storyType === 'analysis',
  ).length;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: `${topic.title} — Signal 24 Topic Hub`,
    description: topic.description,
    url,
    isPartOf: { '@type': 'WebSite', name: SITE.name, url: SITE.url },
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: articles.length,
      itemListElement: articles.map((a, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        url: `${SITE.url}/article/${a.slug}`,
        name: a.title,
      })),
    },
  };

  return (
    <div className="pb-16">
      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />

      {/* Dark Navy Topic Header & Crisis Briefing */}
      <section className="bg-[#0E1733] text-white">
        <div className="mx-auto max-w-6xl px-4 py-10 md:py-14">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded bg-red-600 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-[0.12em] text-white">
              <span className="h-2 w-2 animate-pulse rounded-full bg-white" aria-hidden />
              Developing Focus
            </span>
            <span className="font-bold uppercase tracking-[0.14em] text-brand-300">
              {articles.length} verified reports across Middle East, Business &amp; Explainers
            </span>
          </div>

          <h1 className="mt-3 text-3xl font-extrabold tracking-tight md:text-5xl">{topic.title}</h1>
          <p className="mt-3 max-w-3xl text-base leading-relaxed text-white/80 md:text-lg">
            {topic.description}
          </p>

          {/* Summary Crisis Briefing Box */}
          <div className="mt-8 rounded-2xl border border-white/15 bg-white/5 p-6 backdrop-blur-sm md:p-8">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/15 pb-4">
              <div>
                <p className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-brand-300">
                  Signal 24 Crisis Briefing
                </p>
                <h2 className="mt-0.5 text-xl font-extrabold text-white">
                  The conflict and oil shock in 60 seconds
                </h2>
              </div>
              {articles[0] && (
                <p className="text-xs text-white/70">
                  Latest update: <strong className="text-white">{formatDate(articles[0].date)}</strong> (
                  <TimeAgo date={articles[0].date} />)
                </p>
              )}
            </div>

            <div className="mt-5 grid gap-6 md:grid-cols-3">
              <div>
                <p className="text-xs font-extrabold uppercase tracking-[0.12em] text-brand-300">
                  What happened
                </p>
                <p className="mt-1.5 text-sm leading-relaxed text-white/90">
                  {topic.briefing.whatHappened}
                </p>
              </div>
              <div>
                <p className="text-xs font-extrabold uppercase tracking-[0.12em] text-brand-300">
                  Why it matters
                </p>
                <p className="mt-1.5 text-sm leading-relaxed text-white/90">
                  {topic.briefing.whyItMatters}
                </p>
              </div>
              <div>
                <p className="text-xs font-extrabold uppercase tracking-[0.12em] text-brand-300">
                  What to watch next
                </p>
                <p className="mt-1.5 text-sm leading-relaxed text-white/90">
                  {topic.briefing.whatsNext}
                </p>
              </div>
            </div>

            <dl className="mt-6 grid grid-cols-2 gap-3 border-t border-white/15 pt-5 lg:grid-cols-4">
              {topic.briefing.keyFacts.map((fact) => (
                <div
                  key={fact.label}
                  className="rounded-xl border border-white/10 bg-black/20 px-4 py-3"
                >
                  <dt className="text-[11px] font-bold uppercase tracking-wider text-white/60">
                    {fact.label}
                  </dt>
                  <dd className="mt-1 text-sm font-bold text-white">{fact.value}</dd>
                </div>
              ))}
            </dl>
          </div>

          {/* Desk breakdown pills */}
          <div className="mt-6 flex flex-wrap items-center gap-2 text-xs">
            <span className="font-bold uppercase tracking-wider text-white/60">Coverage by desk:</span>
            <Link
              href="/category/middle-east"
              className="rounded-full border border-white/15 bg-white/10 px-3 py-1 font-semibold text-white transition hover:bg-white/20"
            >
              Middle East ({middleEastCount})
            </Link>
            <Link
              href="/category/business"
              className="rounded-full border border-white/15 bg-white/10 px-3 py-1 font-semibold text-white transition hover:bg-white/20"
            >
              Business &amp; Oil ({businessCount})
            </Link>
            <Link
              href="/category/explainers"
              className="rounded-full border border-white/15 bg-white/10 px-3 py-1 font-semibold text-white transition hover:bg-white/20"
            >
              Explainers &amp; Analysis ({explainerCount})
            </Link>
          </div>
        </div>
      </section>

      {/* Chronological Timeline */}
      <section aria-labelledby="timeline-heading" className="mx-auto max-w-5xl px-4 pt-10 md:pt-14">
        <div className="mb-8 flex items-baseline justify-between gap-4 border-b-[3px] border-[#0E1733] pb-3 dark:border-brand-300">
          <h2 id="timeline-heading" className="text-2xl font-black tracking-tight md:text-3xl">
            Chronological Timeline ({articles.length} stories)
          </h2>
          <span className="text-xs font-bold uppercase tracking-wider text-neutral-500">
            Newest first
          </span>
        </div>

        <ol className="relative border-l-2 border-brand/30 pl-6 md:pl-8 dark:border-brand/40">
          {articles.map((a, idx) => (
            <li key={a.slug} className="mb-10 last:mb-0">
              {/* Timeline dot */}
              <span
                aria-hidden
                className={`-left-[9px] absolute mt-1.5 h-4 w-4 rounded-full border-2 border-white dark:border-ink ${
                  idx === 0 ? 'bg-red-600 ring-4 ring-red-600/20' : 'bg-brand'
                }`}
              />

              <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
                <time dateTime={a.date} className="font-bold text-neutral-900 dark:text-white">
                  {formatDate(a.date)}
                </time>
                <span aria-hidden>·</span>
                <TimeAgo date={a.date} />
                <span aria-hidden>·</span>
                <Link
                  href={`/category/${a.category}`}
                  className="rounded bg-brand/10 px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-brand-700 hover:bg-brand/20 dark:bg-brand/20 dark:text-brand-300"
                >
                  {catName(a.category)}
                </Link>
                {idx === 0 && (
                  <span className="rounded bg-red-600 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white">
                    Latest
                  </span>
                )}
              </div>

              <article className="group mt-2.5 overflow-hidden rounded-xl border border-neutral-200 bg-white p-4 shadow-sm transition hover:border-brand hover:shadow-md md:p-5 dark:border-neutral-800 dark:bg-neutral-900">
                <Link
                  href={`/article/${a.slug}`}
                  className="flex flex-col gap-4 sm:flex-row sm:items-start"
                >
                  <div className="relative aspect-[16/10] w-full shrink-0 overflow-hidden rounded-lg bg-neutral-100 sm:w-52 md:w-60 dark:bg-neutral-800">
                    <Image
                      src={a.image}
                      alt={stripPhotoCredit(a.imageAlt, a.title)}
                      fill
                      sizes="(min-width: 640px) 240px, 100vw"
                      className="object-cover object-[50%_20%] transition duration-500 group-hover:scale-105"
                    />
                  </div>

                  <div className="min-w-0 flex-1">
                    <h3 className="text-lg font-extrabold leading-snug text-neutral-950 group-hover:text-brand-600 md:text-xl dark:text-white dark:group-hover:text-brand-300">
                      {a.title}
                    </h3>
                    <p className="clamp-2 mt-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                      {a.excerpt}
                    </p>
                    {a.signal?.whyItMatters && (
                      <p className="mt-2.5 rounded-md bg-neutral-50 px-3 py-2 text-xs leading-relaxed text-neutral-700 dark:bg-neutral-800/70 dark:text-neutral-300">
                        <strong className="font-extrabold uppercase tracking-wider text-brand-700 dark:text-brand-300">
                          Why it matters:{' '}
                        </strong>
                        {a.signal.whyItMatters}
                      </p>
                    )}
                    <p className="mt-3 text-xs text-neutral-500 dark:text-neutral-400">
                      By <span className="font-semibold text-neutral-700 dark:text-neutral-200">{a.author}</span> ·{' '}
                      {a.readingTime}
                    </p>
                  </div>
                </Link>
              </article>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
