import Link from 'next/link';
import { getArticlesByTopic, getTopicBySlug } from '@/lib/topics';

/**
 * Sleek "🔴 DEVELOPING FOCUS: Iran War & Hormuz Crisis" bar placed directly
 * below the top navigation bar, showing quick links to the 3 latest stories
 * and a "Full Coverage →" link to /topic/iran-war.
 */
export async function DevelopingFocusBar({ topicSlug = 'iran-war' }: { topicSlug?: string }) {
  const topic = getTopicBySlug(topicSlug);
  if (!topic) return null;

  const stories = (await getArticlesByTopic(topicSlug)).slice(0, 3);
  if (!stories.length) return null;

  return (
    <aside
      aria-label={`Developing Focus: ${topic.shortLabel}`}
      className="border-b border-neutral-200 bg-[#0E1733] text-white dark:border-neutral-800 dark:bg-[#0B1228]"
    >
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2 text-xs">
        <div className="flex min-w-0 flex-1 items-center gap-3 overflow-x-auto no-scrollbar">
          <Link
            href={`/topic/${topic.slug}`}
            className="inline-flex shrink-0 items-center gap-1.5 rounded bg-red-600/20 px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-[0.1em] text-red-300 ring-1 ring-inset ring-red-500/40 transition hover:bg-red-600/30 hover:text-white"
          >
            <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" aria-hidden />
            <span>Developing Focus: {topic.shortLabel}</span>
          </Link>

          <ul className="flex items-center gap-3 whitespace-nowrap text-[12.5px] text-neutral-200">
            {stories.map((a, idx) => (
              <li key={a.slug} className="flex items-center gap-3">
                {idx > 0 && (
                  <span className="text-white/30" aria-hidden>
                    ·
                  </span>
                )}
                <Link
                  href={`/article/${a.slug}`}
                  className="max-w-[260px] truncate font-medium text-white/90 transition hover:text-brand-300 hover:underline sm:max-w-[320px]"
                  title={a.title}
                >
                  {a.title}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <Link
          href={`/topic/${topic.slug}`}
          className="shrink-0 whitespace-nowrap font-extrabold text-brand-300 transition hover:text-white hover:underline"
        >
          Full Coverage →
        </Link>
      </div>
    </aside>
  );
}
