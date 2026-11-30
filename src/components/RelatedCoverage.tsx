import Link from 'next/link';
import Image from 'next/image';
import type { Article } from '@/lib/types';
import { CATEGORIES } from '@/lib/constants';
import { stripPhotoCredit } from '@/lib/format';
import { TimeAgo } from './TimeAgo';

/**
 * Automatic "Related Coverage on Signal 24" box rendered inside every article
 * page so readers discover 2–3 related stories from the same desk/topic.
 */
export function RelatedCoverage({
  articles,
  categorySlug,
}: {
  articles: Article[];
  categorySlug: string;
}) {
  if (!articles.length) return null;
  const currentCat = CATEGORIES.find((c) => c.slug === categorySlug);

  return (
    <aside
      aria-labelledby="related-coverage-heading"
      className="mt-10 rounded-2xl border border-neutral-200 bg-neutral-50/70 p-5 md:p-6 dark:border-neutral-800 dark:bg-neutral-900/60"
    >
      <div className="flex items-baseline justify-between gap-4 border-b-2 border-[#0E1733] pb-2.5 dark:border-brand-300">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-brand" aria-hidden />
          <h2
            id="related-coverage-heading"
            className="text-xs font-extrabold uppercase tracking-[0.14em] text-neutral-900 dark:text-white"
          >
            Related Coverage on Signal 24
          </h2>
        </div>
        {currentCat && (
          <Link
            href={`/category/${currentCat.slug}`}
            className="shrink-0 text-xs font-bold text-brand hover:underline"
          >
            More {currentCat.name} →
          </Link>
        )}
      </div>

      <div className="mt-3 divide-y divide-neutral-200 dark:divide-neutral-800">
        {articles.slice(0, 3).map((a) => {
          const cat = CATEGORIES.find((c) => c.slug === a.category)?.name ?? a.category;
          return (
            <Link
              key={a.slug}
              href={`/article/${a.slug}`}
              className="group flex items-start gap-4 py-3.5 first:pt-1 last:pb-1"
            >
              <div className="relative h-[68px] w-[104px] shrink-0 overflow-hidden rounded-lg bg-neutral-200 dark:bg-neutral-800">
                <Image
                  src={a.image}
                  alt={stripPhotoCredit(a.imageAlt, a.title)}
                  fill
                  sizes="112px"
                  className="object-cover object-[50%_20%] transition duration-500 group-hover:scale-105"
                />
              </div>
              <div className="min-w-0 flex-1">
                <span className="text-[10px] font-extrabold uppercase tracking-[0.1em] text-brand-600 dark:text-brand-300">
                  {cat}
                </span>
                <h3 className="clamp-2 mt-0.5 text-sm font-bold leading-snug text-neutral-900 group-hover:text-brand-600 md:text-[15px] dark:text-neutral-100 dark:group-hover:text-brand-300">
                  {a.title}
                </h3>
                <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                  <span className="font-semibold text-neutral-700 dark:text-neutral-300">
                    {a.author}
                  </span>
                  <span aria-hidden> · </span>
                  <TimeAgo date={a.date} />
                </p>
              </div>
            </Link>
          );
        })}
      </div>
    </aside>
  );
}
