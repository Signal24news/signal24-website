import { Suspense } from 'react';
import type { Metadata } from 'next';
import { SignalCheckClient, type DeskStorySummary } from './SignalCheckClient';
import { getAllArticles } from '@/lib/articles';
import { SITE } from '@/lib/constants';

export const metadata: Metadata = {
  title: 'Signal Check — Global Verification Desk',
  description:
    'Verify circulating headlines, quotes, and viral forwards in 80+ global languages with Signal 24’s independent verification desk.',
  alternates: { canonical: '/check' },
  openGraph: {
    title: 'Signal Check — Global Verification Desk | Signal 24',
    description:
      'Independent claim verification across 80+ global languages from Signal 24.',
    url: `${SITE.url}/check`,
    siteName: SITE.name,
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Signal Check — Global Verification Desk | Signal 24',
    description:
      'Verify circulating claims, quotes, and breaking rumors in 80+ languages on Signal 24.',
  },
};

const jsonLd = {
  '@context': 'https://schema.org',
  '@type': 'WebPage',
  name: 'Signal Check — Signal 24 Verification Desk',
  url: `${SITE.url}/check`,
  inLanguage: 'mul',
  description:
    'Global verification desk by Signal 24 for checking circulating claims, quotes, and breaking headlines across 80+ world languages.',
  publisher: {
    '@type': 'NewsMediaOrganization',
    name: SITE.name,
    url: SITE.url,
  },
};

export default async function SignalCheckPage() {
  const all = await getAllArticles();
  const deskStories: DeskStorySummary[] = all
    .filter((a) => a.category === 'fact-check' || a.category === 'explainers')
    .slice(0, 5)
    .map((a) => ({
      slug: a.slug,
      title: a.title,
      category: a.category,
      author: a.author,
      date: a.date,
      claimVerdict: a.claimVerdict,
    }));

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <Suspense
        fallback={
          <div className="mx-auto max-w-7xl px-4 py-10">
            <div className="border-t-[3px] border-neutral-950 pt-5 dark:border-white">
              <p className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-brand-600 dark:text-brand-300">
                Signal 24 · Verification Desk
              </p>
              <h1 className="mt-3 text-3xl font-extrabold tracking-tight md:text-[2.5rem]">
                Signal Check
              </h1>
            </div>
          </div>
        }
      >
        <SignalCheckClient deskStories={deskStories} />
      </Suspense>
    </>
  );
}
