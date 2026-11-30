/**
 * Visual Fact-Check Verdict Card (`src/components/FactCheckVerdictCard.tsx`)
 *
 * Displayed at the top of all `fact-check` stories on Signal 24 (`storyType === 'fact-check'`
 * or `category === 'fact-check'`), pairing visually with the `ClaimReview` JSON-LD
 * schema for Google Fact Check Explorer, Google News, and Google Discover.
 */

type Props = {
  claimReviewed?: string;
  claimAuthor?: string;
  claimVerdict?: string;
  summary?: string;
};

function getVerdictTheme(verdict = 'False') {
  const v = verdict.toLowerCase();
  if (v.includes('false') || v.includes('fake')) {
    return {
      label: verdict.toUpperCase(),
      badgeBg: 'bg-red-600 text-white',
      border: 'border-red-500/40 dark:border-red-500/50',
      boxBg: 'bg-red-50/70 dark:bg-red-950/25',
      meterWidth: 'w-[15%]',
      meterColor: 'bg-red-600',
    };
  }
  if (v.includes('misleading') || v.includes('mostly false')) {
    return {
      label: verdict.toUpperCase(),
      badgeBg: 'bg-orange-600 text-white',
      border: 'border-orange-500/40 dark:border-orange-500/50',
      boxBg: 'bg-orange-50/70 dark:bg-orange-950/25',
      meterWidth: 'w-[35%]',
      meterColor: 'bg-orange-500',
    };
  }
  if (v.includes('unproven') || v.includes('unverified') || v.includes('mixed')) {
    return {
      label: verdict.toUpperCase(),
      badgeBg: 'bg-amber-600 text-white',
      border: 'border-amber-500/40 dark:border-amber-500/50',
      boxBg: 'bg-amber-50/70 dark:bg-amber-950/25',
      meterWidth: 'w-[50%]',
      meterColor: 'bg-amber-500',
    };
  }
  return {
    label: verdict.toUpperCase(),
    badgeBg: 'bg-emerald-600 text-white',
    border: 'border-emerald-500/40 dark:border-emerald-500/50',
    boxBg: 'bg-emerald-50/70 dark:bg-emerald-950/25',
    meterWidth: 'w-[95%]',
    meterColor: 'bg-emerald-600',
  };
}

export function FactCheckVerdictCard({
  claimReviewed,
  claimAuthor,
  claimVerdict = 'False',
  summary,
}: Props) {
  if (!claimReviewed) return null;
  const theme = getVerdictTheme(claimVerdict);

  return (
    <section
      aria-label="Signal 24 Fact-Check Verdict"
      className={`my-6 overflow-hidden rounded-2xl border-2 ${theme.border} ${theme.boxBg} p-5 md:p-6`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200/80 pb-3.5 dark:border-neutral-800">
        <div className="flex items-center gap-2">
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-brand" aria-hidden />
          <span className="text-xs font-extrabold uppercase tracking-[0.16em] text-neutral-700 dark:text-neutral-200">
            Signal 24 Fact Check · ClaimReview
          </span>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-black uppercase tracking-[0.12em] shadow-sm ${theme.badgeBg}`}
        >
          Verdict: {theme.label}
        </span>
      </div>

      <dl className="mt-4 space-y-3 text-sm">
        <div>
          <dt className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-neutral-500 dark:text-neutral-400">
            The Claim Reviewed
          </dt>
          <dd className="mt-1 text-base font-bold leading-snug text-neutral-950 dark:text-white">
            &ldquo;{claimReviewed}&rdquo;
          </dd>
        </div>

        {claimAuthor && (
          <div>
            <dt className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-neutral-500 dark:text-neutral-400">
              Source of Claim
            </dt>
            <dd className="mt-0.5 font-semibold text-neutral-800 dark:text-neutral-200">
              {claimAuthor}
            </dd>
          </div>
        )}

        {summary && (
          <div>
            <dt className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-neutral-500 dark:text-neutral-400">
              Our Finding
            </dt>
            <dd className="mt-0.5 leading-relaxed text-neutral-800 dark:text-neutral-200">
              {summary}
            </dd>
          </div>
        )}
      </dl>

      {/* Visual Verdict Meter */}
      <div className="mt-4 pt-2">
        <div className="h-2 w-full overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
          <div className={`h-full rounded-full ${theme.meterColor} ${theme.meterWidth}`} />
        </div>
        <div className="mt-1.5 flex justify-between text-[10px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
          <span>False</span>
          <span>Misleading</span>
          <span>Unproven</span>
          <span>Mostly True</span>
          <span>True</span>
        </div>
      </div>
    </section>
  );
}
