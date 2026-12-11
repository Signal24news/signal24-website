import { Suspense } from 'react';
import type { Metadata } from 'next';
import { SignalCheckClient } from './SignalCheckClient';
import { SITE } from '@/lib/constants';

export const metadata: Metadata = {
  title: 'Signal Check — Live AI Fact-Checker in 80+ Languages',
  description:
    'Verify any viral claim, WhatsApp forward, or breaking news rumor in seconds. Signal Check uses live Google Search grounding to deliver sourced verdicts in every major world language.',
  alternates: { canonical: '/check' },
  openGraph: {
    title: 'Signal Check — Live AI Fact-Checker | Signal 24',
    description:
      'Verify breaking rumors, headlines, and viral forwards in 80+ global languages with live web sources.',
    url: `${SITE.url}/check`,
    siteName: SITE.name,
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Signal Check — Live AI Fact-Checker | Signal 24',
    description:
      'Verify any viral claim or breaking rumor in seconds across 80+ global languages.',
  },
};

const jsonLd = {
  '@context': 'https://schema.org',
  '@type': 'WebApplication',
  name: 'Signal Check by Signal 24',
  url: `${SITE.url}/check`,
  applicationCategory: 'NewsApplication',
  operatingSystem: 'Any',
  inLanguage: 'mul',
  isAccessibleForFree: true,
  description:
    'Live AI fact-checking tool grounded in Google Search that verifies breaking claims and viral forwards across 80+ world languages.',
  publisher: {
    '@type': 'NewsMediaOrganization',
    name: SITE.name,
    url: SITE.url,
  },
};

export default function SignalCheckPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <Suspense
        fallback={
          <div className="mx-auto max-w-4xl px-4 py-14 text-center">
            <p className="text-xs font-extrabold uppercase tracking-[0.18em] text-brand">
              Signal Check · Live AI Fact-Checker
            </p>
            <h1 className="mt-3 text-3xl font-extrabold tracking-tight md:text-4xl">
              Verify any viral claim in seconds.
            </h1>
          </div>
        }
      >
        <SignalCheckClient />
      </Suspense>
    </>
  );
}
