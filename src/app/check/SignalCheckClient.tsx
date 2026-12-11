'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import Fuse from 'fuse.js';
import {
  GLOBAL_LANGUAGES,
  POPULAR_LANGUAGES,
  findLanguageByCode,
  isRtlLanguage,
  type LanguageOption,
  type LanguageRegion,
} from '@/lib/languages';
import { SITE } from '@/lib/constants';
import type { Article } from '@/lib/types';

type VerdictCode = 'VERIFIED' | 'MOSTLY_TRUE' | 'MISLEADING' | 'UNVERIFIED' | 'FALSE';

type CitedSource = {
  title: string;
  url: string;
  domain: string;
};

type SignalCheckResult = {
  ok: true;
  refId?: string;
  claim: string;
  claimSummary: string;
  verdict: VerdictCode;
  verdictLabel: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  detectedLanguage: string;
  languageCode: string;
  isRtl: boolean;
  summary: string;
  keyFindings: string[];
  whatsMissing: string;
  sources: CitedSource[];
  grounded: boolean;
  checkedAt: string;
  cached?: boolean;
};

export type DeskStorySummary = {
  slug: string;
  title: string;
  category: string;
  author: string;
  date: string;
  claimVerdict?: string;
};

type ContextSource = 'other' | 'whatsapp' | 'social' | 'news' | 'video';

const CONTEXT_OPTIONS: { id: ContextSource; label: string }[] = [
  { id: 'other', label: 'Any channel' },
  { id: 'whatsapp', label: 'Messaging / Forward' },
  { id: 'social', label: 'Social post' },
  { id: 'video', label: 'Video / Clip' },
  { id: 'news', label: 'Headline / Quote' },
];

const QUICK_EXAMPLES: { desk: string; claim: string }[] = [
  {
    desk: 'Markets',
    claim: 'Did the US Federal Reserve raise interest rates this week?',
  },
  {
    desk: 'Tech',
    claim: 'Is Nvidia banned from selling all chips to China?',
  },
  {
    desk: 'Middle East',
    claim: 'Kya Strait of Hormuz mukammal band kar diya gaya hai?',
  },
];

const RATING_SCALE: { code: VerdictCode; label: string; color: string; desc: string }[] = [
  {
    code: 'VERIFIED',
    label: 'Verified',
    color: 'bg-emerald-700',
    desc: 'Confirmed by primary records or multiple tier-one wire reports.',
  },
  {
    code: 'MOSTLY_TRUE',
    label: 'Mostly True',
    color: 'bg-brand-600',
    desc: 'Accurate in substance, with minor caveats or missing detail.',
  },
  {
    code: 'UNVERIFIED',
    label: 'Unverified',
    color: 'bg-amber-600',
    desc: 'Developing or uncorroborated; insufficient public evidence to confirm.',
  },
  {
    code: 'MISLEADING',
    label: 'Misleading',
    color: 'bg-orange-700',
    desc: 'Uses selective facts, outdated context, or exaggeration that distorts reality.',
  },
  {
    code: 'FALSE',
    label: 'False',
    color: 'bg-red-700',
    desc: 'Directly contradicted by official records or verified reporting.',
  },
];

const DISPATCH_STAGES = [
  '01 · Logging submitted claim and detecting language',
  '02 · Cross-referencing international wire reporting and official records',
  '03 · Reviewing missing context and drafting verification brief',
];

const STORAGE_LANG_KEY = 'signal24-check-lang-v1';
const STORAGE_HISTORY_KEY = 'signal24-check-history-v1';

function getVerdictTheme(verdict: VerdictCode) {
  switch (verdict) {
    case 'VERIFIED':
      return {
        canonical: 'VERIFIED',
        slotIndex: 4,
        stampBg: 'bg-emerald-700 text-white',
        leftRule: 'border-l-emerald-700',
        activeSegment: 'bg-emerald-700',
        canvasHex: '#047857',
      };
    case 'MOSTLY_TRUE':
      return {
        canonical: 'MOSTLY TRUE',
        slotIndex: 3,
        stampBg: 'bg-brand-600 text-white',
        leftRule: 'border-l-brand-600',
        activeSegment: 'bg-brand-600',
        canvasHex: '#1E47E8',
      };
    case 'UNVERIFIED':
      return {
        canonical: 'UNVERIFIED',
        slotIndex: 2,
        stampBg: 'bg-amber-600 text-white',
        leftRule: 'border-l-amber-600',
        activeSegment: 'bg-amber-600',
        canvasHex: '#B45309',
      };
    case 'MISLEADING':
      return {
        canonical: 'MISLEADING',
        slotIndex: 1,
        stampBg: 'bg-orange-700 text-white',
        leftRule: 'border-l-orange-700',
        activeSegment: 'bg-orange-700',
        canvasHex: '#C2410C',
      };
    default:
      return {
        canonical: 'FALSE',
        slotIndex: 0,
        stampBg: 'bg-red-700 text-white',
        leftRule: 'border-l-red-700',
        activeSegment: 'bg-red-700',
        canvasHex: '#B91C1C',
      };
  }
}

function formatDateShort(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function formatUtcTimestamp(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })} · ${d.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  })} UTC`;
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
      if (lines.length >= maxLines) break;
    } else {
      line = test;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines && words.length > lines.join(' ').split(/\s+/).length) {
    lines[maxLines - 1] = `${lines[maxLines - 1].replace(/[.,;:!?]?$/, '')}…`;
  }
  return lines;
}

function downloadBriefPng(result: SignalCheckResult) {
  const theme = getVerdictTheme(result.verdict);
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 675;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Clean broadsheet dark-navy masthead + crisp off-white editorial sheet
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, 1200, 675);

  // Top navy masthead bar
  ctx.fillStyle = '#0E1733';
  ctx.fillRect(0, 0, 1200, 96);

  // Left verdict color edge
  ctx.fillStyle = theme.canvasHex;
  ctx.fillRect(0, 96, 14, 579);

  // Brand typography
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 28px Inter, system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('SIGNAL 24', 56, 58);

  ctx.fillStyle = '#99ADF9';
  ctx.font = '700 15px Inter, system-ui, -apple-system, sans-serif';
  ctx.fillText('SIGNAL CHECK  ·  VERIFICATION BRIEF', 228, 56);

  // Rating stamp on masthead right
  const stampText = theme.canonical;
  ctx.font = '900 20px Inter, system-ui, -apple-system, sans-serif';
  const stampW = Math.max(176, ctx.measureText(stampText).width + 48);
  const stampX = 1144 - stampW;
  ctx.fillStyle = theme.canvasHex;
  ctx.fillRect(stampX, 24, stampW, 48);

  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.fillText(stampText, stampX + stampW / 2, 55);

  // Claim section
  ctx.textAlign = result.isRtl ? 'right' : 'left';
  const textX = result.isRtl ? 1140 : 64;

  ctx.fillStyle = '#6B7280';
  ctx.font = '800 14px Inter, system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `CLAIM EXAMINED  ·  ${result.detectedLanguage.toUpperCase()}`,
    textX,
    148,
  );

  ctx.fillStyle = '#0F0F0F';
  ctx.font = '800 31px Inter, system-ui, -apple-system, sans-serif';
  const claimLines = wrapCanvasText(ctx, `"${result.claimSummary || result.claim}"`, 1068, 3);
  let y = 194;
  for (const line of claimLines) {
    ctx.fillText(line, textX, y);
    y += 41;
  }

  // Hairline rule
  y = Math.max(y + 14, 316);
  ctx.fillStyle = '#E5E7EB';
  ctx.fillRect(64, y, 1076, 1);

  // Assessment summary
  ctx.fillStyle = theme.canvasHex;
  ctx.font = '800 14px Inter, system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `ASSESSMENT  ·  ${result.verdictLabel.toUpperCase()}`,
    textX,
    y + 34,
  );

  ctx.fillStyle = '#1F2937';
  ctx.font = '500 23px Inter, system-ui, -apple-system, sans-serif';
  const sumLines = wrapCanvasText(ctx, result.summary, 1068, 5);
  let sy = y + 72;
  for (const line of sumLines) {
    ctx.fillText(line, textX, sy);
    sy += 34;
  }

  // 5-segment broadsheet verdict bar
  const segY = 566;
  const segGap = 8;
  const segW = Math.floor((1076 - segGap * 4) / 5);
  for (let i = 0; i < 5; i++) {
    ctx.fillStyle = i === theme.slotIndex ? theme.canvasHex : '#E5E7EB';
    ctx.fillRect(64 + i * (segW + segGap), segY, segW, 10);
  }

  // Footer
  ctx.fillStyle = '#E5E7EB';
  ctx.fillRect(64, 600, 1076, 1);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#0E1733';
  ctx.font = '800 17px Inter, system-ui, -apple-system, sans-serif';
  ctx.fillText('signal24.info/check  ·  Fast. True. First.', 64, 638);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#6B7280';
  ctx.font = '600 15px Inter, system-ui, -apple-system, sans-serif';
  const refLabel = result.refId ? `${result.refId}  ·  ` : '';
  ctx.fillText(`${refLabel}${formatUtcTimestamp(result.checkedAt)}`, 1140, 638);

  const link = document.createElement('a');
  link.download = `signal24-verification-${result.verdict.toLowerCase()}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

export function SignalCheckClient({ deskStories }: { deskStories: DeskStorySummary[] }) {
  const searchParams = useSearchParams();
  const initialClaim = (searchParams.get('claim') ?? '').slice(0, 1000);
  const initialLangParam = (searchParams.get('lang') ?? '').trim();
  const autoRun = searchParams.get('auto') === '1';

  const [claim, setClaim] = useState(initialClaim);
  const [contextSource, setContextSource] = useState<ContextSource>('other');
  const [selectedLang, setSelectedLang] = useState<LanguageOption>(
    () => findLanguageByCode(initialLangParam) || GLOBAL_LANGUAGES[0],
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [langQuery, setLangQuery] = useState('');

  const [loading, setLoading] = useState(false);
  const [stageIdx, setStageIdx] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SignalCheckResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [history, setHistory] = useState<SignalCheckResult[]>([]);
  const [articles, setArticles] = useState<Article[]>([]);

  const pickerRef = useRef<HTMLDivElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const autoRanRef = useRef(false);

  // Restore saved language & history
  useEffect(() => {
    try {
      if (!initialLangParam) {
        const savedLangRaw = localStorage.getItem(STORAGE_LANG_KEY);
        if (savedLangRaw) {
          const parsed = JSON.parse(savedLangRaw) as LanguageOption;
          if (parsed?.code && parsed?.name) setSelectedLang(parsed);
        }
      }
      const savedHistoryRaw = localStorage.getItem(STORAGE_HISTORY_KEY);
      if (savedHistoryRaw) {
        const parsed = JSON.parse(savedHistoryRaw);
        if (Array.isArray(parsed)) setHistory(parsed.slice(0, 5));
      }
    } catch {
      // ignore
    }
  }, [initialLangParam]);

  // Load Signal 24 search index for related internal reporting
  useEffect(() => {
    let active = true;
    fetch('/search-index.json')
      .then((res) => (res.ok ? res.json() : []))
      .then((data: Article[]) => {
        if (active && Array.isArray(data)) setArticles(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Close language picker on outside click / Escape
  useEffect(() => {
    if (!pickerOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setPickerOpen(false);
    }
    function onClick(e: MouseEvent) {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    }
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClick);
    };
  }, [pickerOpen]);

  useEffect(() => {
    if (!loading) return;
    setStageIdx(0);
    const id = setInterval(() => {
      setStageIdx((prev) => (prev + 1) % DISPATCH_STAGES.length);
    }, 1800);
    return () => clearInterval(id);
  }, [loading]);

  const chooseLanguage = useCallback((lang: LanguageOption) => {
    setSelectedLang(lang);
    setPickerOpen(false);
    setLangQuery('');
    try {
      localStorage.setItem(STORAGE_LANG_KEY, JSON.stringify(lang));
    } catch {
      // ignore
    }
  }, []);

  const runCheck = useCallback(
    async (claimText: string, lang: LanguageOption, source: ContextSource) => {
      const cleaned = claimText.replace(/\s+/g, ' ').trim();
      if (cleaned.length < 8) {
        setError('Please enter a complete claim, quote, or headline (at least 8 characters).');
        return;
      }

      setLoading(true);
      setError(null);
      setCopied(false);

      try {
        const payload = JSON.stringify({
          claim: cleaned,
          languageCode: lang.code,
          languageName: lang.name,
          contextSource: source,
        });

        let res: Response | null = null;
        let data: Record<string, unknown> = {};

        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            res = await fetch('/api/signal-check', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: payload,
            });
            data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
            if (res.ok && data?.ok) break;
            if (res.status >= 500 && attempt === 0) {
              await new Promise((r) => setTimeout(r, 900));
              continue;
            }
            break;
          } catch (netErr) {
            if (attempt === 0) {
              await new Promise((r) => setTimeout(r, 900));
              continue;
            }
            throw netErr;
          }
        }

        if (!res || !res.ok || !data?.ok) {
          setError(
            (typeof data?.error === 'string' && data.error) ||
              'Unable to verify this claim right now. Please try again.',
          );
          return;
        }

        const verified = data as unknown as SignalCheckResult;
        setResult(verified);

        setHistory((prev) => {
          const next = [
            verified,
            ...prev.filter(
              (item) =>
                !(
                  item.claim.toLowerCase() === verified.claim.toLowerCase() &&
                  item.languageCode === verified.languageCode
                ),
            ),
          ].slice(0, 5);
          try {
            localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });

        setTimeout(() => {
          resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 80);
      } catch {
        setError('Connection error while reaching the verification desk. Please try again.');
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (autoRun && initialClaim.trim().length >= 8 && !autoRanRef.current) {
      autoRanRef.current = true;
      const lang = findLanguageByCode(initialLangParam) || GLOBAL_LANGUAGES[0];
      runCheck(initialClaim, lang, 'other');
    }
  }, [autoRun, initialClaim, initialLangParam, runCheck]);

  const filteredLanguages = useMemo(() => {
    const q = langQuery.trim().toLowerCase();
    if (!q) return GLOBAL_LANGUAGES;
    return GLOBAL_LANGUAGES.filter((l) => {
      if (l.name.toLowerCase().includes(q)) return true;
      if (l.nativeName.toLowerCase().includes(q)) return true;
      if (l.code.toLowerCase().includes(q)) return true;
      if (l.region.toLowerCase().includes(q)) return true;
      return l.countries.some((c) => c.toLowerCase().includes(q));
    });
  }, [langQuery]);

  const groupedLanguages = useMemo(() => {
    const map = new Map<LanguageRegion, LanguageOption[]>();
    for (const item of filteredLanguages) {
      const list = map.get(item.region) ?? [];
      list.push(item);
      map.set(item.region, list);
    }
    return Array.from(map.entries());
  }, [filteredLanguages]);

  const relatedStories = useMemo(() => {
    if (!result || !articles.length) return [];
    const fuse = new Fuse(articles, {
      keys: [
        { name: 'title', weight: 0.5 },
        { name: 'excerpt', weight: 0.25 },
        { name: 'tags', weight: 0.15 },
        { name: 'body', weight: 0.1 },
      ],
      threshold: 0.48,
      ignoreLocation: true,
    });
    return fuse
      .search(`${result.claim} ${result.claimSummary}`)
      .slice(0, 3)
      .map((r) => r.item);
  }, [result, articles]);

  function onFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    runCheck(claim, selectedLang, contextSource);
  }

  async function handlePaste() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setClaim(text.slice(0, 1000));
    } catch {
      // Clipboard blocked
    }
  }

  function buildShareText(r: SignalCheckResult) {
    const theme = getVerdictTheme(r.verdict);
    const shareUrl = `${SITE.url}/check?claim=${encodeURIComponent(r.claim.slice(0, 220))}`;
    return `SIGNAL 24 VERIFICATION BRIEF — ${theme.canonical}\n\nClaim: "${r.claimSummary || r.claim}"\n\n${r.summary}\n\nFull verification desk: ${shareUrl}`;
  }

  async function copySummary() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(buildShareText(result));
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      // ignore
    }
  }

  const verdictTheme = result ? getVerdictTheme(result.verdict) : null;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 md:py-10">
      {/* Broadsheet Editorial Masthead */}
      <header className="border-t-[3px] border-neutral-950 pt-5 pb-6 dark:border-white">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-extrabold uppercase tracking-[0.16em]">
          <span className="text-brand-600 dark:text-brand-300">
            Signal 24 · Verification Desk
          </span>
          <span className="text-neutral-500 dark:text-neutral-400">
            Global Edition · 80+ Languages · Independent Fact-Checking
          </span>
        </div>

        <div className="mt-3 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <h1 className="text-3xl font-extrabold tracking-tight text-neutral-950 md:text-[2.5rem] md:leading-[1.08] dark:text-white">
              Signal Check
            </h1>
            <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-neutral-600 dark:text-neutral-300">
              Submit a circulating headline, quote, or forwarded message for rapid verification
              against international reporting and public records, in any country&apos;s language.
            </p>
          </div>
          <Link
            href="/category/fact-check"
            className="shrink-0 text-xs font-extrabold uppercase tracking-[0.12em] text-brand-600 hover:underline dark:text-brand-300"
          >
            Published Fact Checks →
          </Link>
        </div>
      </header>

      {/* Main 12-Column Broadsheet Layout */}
      <div className="grid gap-10 border-t border-neutral-200 pt-7 lg:grid-cols-12 dark:border-neutral-800">
        {/* Left 8 Columns: Verification Desk Workspace & Brief */}
        <div className="lg:col-span-8">
          {/* Submission Desk Panel */}
          <section
            aria-label="Submit claim for verification"
            className="border border-neutral-200 border-t-2 border-t-[#0E1733] bg-white dark:border-neutral-800 dark:border-t-brand-500 dark:bg-[#141414]"
          >
            {/* Language Edition Top Strip */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 bg-[#F7F8FA] px-4 py-3 sm:px-6 dark:border-neutral-800 dark:bg-[#191919]">
              <span className="text-[11px] font-extrabold uppercase tracking-[0.15em] text-neutral-700 dark:text-neutral-300">
                Verification Request
              </span>

              {/* Searchable Global Country & Language Picker */}
              <div className="relative" ref={pickerRef}>
                <button
                  type="button"
                  onClick={() => setPickerOpen((v) => !v)}
                  aria-expanded={pickerOpen}
                  className="inline-flex items-center gap-2 rounded-sm border border-neutral-300 bg-white px-3 py-1.5 text-xs font-bold text-neutral-900 transition hover:border-brand-600 dark:border-neutral-700 dark:bg-[#0F0F0F] dark:text-neutral-100"
                >
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-neutral-400">
                    Language
                  </span>
                  <span className="text-neutral-950 dark:text-white">
                    {selectedLang.code === 'auto'
                      ? 'Auto-Detect (Any)'
                      : `${selectedLang.name}${
                          selectedLang.nativeName !== selectedLang.name
                            ? ` · ${selectedLang.nativeName}`
                            : ''
                        }`}
                  </span>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                    <path
                      d="m6 9 6 6 6-6"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>

                {pickerOpen && (
                  <div className="absolute right-0 z-50 mt-1.5 w-[min(92vw,420px)] border border-neutral-300 bg-white shadow-xl dark:border-neutral-700 dark:bg-[#141414]">
                    <div className="border-b border-neutral-200 p-2.5 dark:border-neutral-800">
                      <label htmlFor="lang-country-search" className="sr-only">
                        Search country or language
                      </label>
                      <input
                        id="lang-country-search"
                        type="search"
                        autoFocus
                        value={langQuery}
                        onChange={(e) => setLangQuery(e.target.value)}
                        placeholder="Search country or language (e.g. Pakistan, Brazil, Egypt, Japan)…"
                        className="w-full rounded-sm border border-neutral-300 bg-neutral-50 px-3 py-2 text-sm text-neutral-950 outline-none focus:border-brand-600 dark:border-neutral-700 dark:bg-[#0F0F0F] dark:text-white"
                      />
                    </div>

                    <div className="max-h-80 overflow-y-auto p-2">
                      {groupedLanguages.map(([region, items]) => (
                        <div key={region} className="mb-3 last:mb-0">
                          <p className="border-b border-neutral-100 px-2 py-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-neutral-400 dark:border-neutral-800">
                            {region}
                          </p>
                          <ul className="mt-1 space-y-0.5">
                            {items.map((lang) => {
                              const active = selectedLang.code === lang.code;
                              return (
                                <li key={lang.code}>
                                  <button
                                    type="button"
                                    onClick={() => chooseLanguage(lang)}
                                    className={`flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left text-xs transition ${
                                      active
                                        ? 'bg-[#0E1733] font-bold text-white dark:bg-brand-600'
                                        : 'text-neutral-800 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800'
                                    }`}
                                  >
                                    <span className="min-w-0 truncate">
                                      <span className="font-semibold">{lang.name}</span>
                                      {lang.nativeName !== lang.name && (
                                        <span
                                          className={`ml-1.5 ${
                                            active ? 'text-brand-200' : 'text-neutral-500'
                                          }`}
                                        >
                                          {lang.nativeName}
                                        </span>
                                      )}
                                    </span>
                                    <span
                                      className={`shrink-0 text-[11px] ${
                                        active ? 'text-brand-200' : 'text-neutral-400'
                                      }`}
                                    >
                                      {lang.countries[0]}
                                    </span>
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      ))}

                      {langQuery.trim().length >= 2 && (
                        <div className="mt-2 border-t border-neutral-200 pt-2 dark:border-neutral-800">
                          <button
                            type="button"
                            onClick={() =>
                              chooseLanguage({
                                code: `custom-${langQuery
                                  .trim()
                                  .toLowerCase()
                                  .replace(/[^a-z0-9]+/g, '-')}`,
                                name: langQuery.trim(),
                                nativeName: langQuery.trim(),
                                flag: '',
                                region: 'Global',
                                countries: ['Custom'],
                              })
                            }
                            className="w-full bg-brand/10 px-3 py-2 text-left text-xs font-bold text-brand-700 hover:bg-brand/15 dark:bg-brand/20 dark:text-brand-200"
                          >
                            Use custom language / dialect: &ldquo;{langQuery.trim()}&rdquo;
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Newspaper Edition Language Strip */}
            <div className="no-scrollbar flex items-center gap-4 overflow-x-auto border-b border-neutral-200 px-4 py-2 text-xs sm:px-6 dark:border-neutral-800">
              {POPULAR_LANGUAGES.slice(0, 10).map((lang) => {
                const active = selectedLang.code === lang.code;
                return (
                  <button
                    key={lang.code}
                    type="button"
                    onClick={() => chooseLanguage(lang)}
                    className={`shrink-0 border-b-2 py-1 font-semibold transition ${
                      active
                        ? 'border-brand-600 text-brand-700 dark:border-brand-400 dark:text-brand-300'
                        : 'border-transparent text-neutral-500 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white'
                    }`}
                  >
                    {lang.code === 'auto' ? 'Auto' : lang.nativeName}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="shrink-0 py-1 font-bold text-brand-600 hover:underline dark:text-brand-300"
              >
                All countries ({GLOBAL_LANGUAGES.length - 1}+)
              </button>
            </div>

            {/* Form Body */}
            <form onSubmit={onFormSubmit} className="p-4 sm:p-6">
              <label htmlFor="signal-check-claim" className="sr-only">
                Claim, quote, or headline to verify
              </label>
              <textarea
                id="signal-check-claim"
                rows={4}
                maxLength={1000}
                value={claim}
                onChange={(e) => setClaim(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !loading) {
                    e.preventDefault();
                    runCheck(claim, selectedLang, contextSource);
                  }
                }}
                dir={isRtlLanguage(selectedLang.code) ? 'rtl' : 'auto'}
                placeholder="Paste a claim, quote, breaking rumor, or forwarded message to verify…"
                className="w-full resize-y rounded-sm border border-neutral-300 bg-[#FAFAFB] p-3.5 text-[15px] leading-relaxed text-neutral-950 placeholder-neutral-400 outline-none transition focus:border-brand-600 focus:bg-white dark:border-neutral-700 dark:bg-[#0F0F0F] dark:text-white dark:focus:border-brand-400"
              />

              {/* Controls Row */}
              <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <label htmlFor="context-source-select" className="font-bold text-neutral-500">
                    Source:
                  </label>
                  <select
                    id="context-source-select"
                    value={contextSource}
                    onChange={(e) => setContextSource(e.target.value as ContextSource)}
                    className="rounded-sm border border-neutral-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-neutral-800 outline-none focus:border-brand-600 dark:border-neutral-700 dark:bg-[#0F0F0F] dark:text-neutral-200"
                  >
                    {CONTEXT_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  <span className="text-neutral-300 dark:text-neutral-700" aria-hidden>
                    |
                  </span>

                  <button
                    type="button"
                    onClick={handlePaste}
                    className="font-bold text-neutral-600 hover:text-brand-600 dark:text-neutral-300 dark:hover:text-brand-300"
                  >
                    Paste
                  </button>
                  {claim && (
                    <button
                      type="button"
                      onClick={() => {
                        setClaim('');
                        setError(null);
                      }}
                      className="font-semibold text-neutral-400 hover:text-neutral-800 dark:hover:text-white"
                    >
                      Clear
                    </button>
                  )}
                  <span className="tabular-nums text-neutral-400">{claim.length}/1000</span>
                </div>

                <button
                  type="submit"
                  disabled={loading || claim.trim().length < 8}
                  className="inline-flex items-center justify-center rounded-sm bg-[#0E1733] px-6 py-2.5 text-xs font-extrabold uppercase tracking-[0.13em] text-white transition hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-brand-600 dark:hover:bg-brand-500"
                >
                  {loading ? 'Verifying…' : 'Verify Claim'}
                </button>
              </div>

              {/* Quiet Editorial Wire Samples */}
              <div className="mt-5 border-t border-neutral-100 pt-3.5 dark:border-neutral-800">
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-neutral-400">
                  Sample desk checks
                </p>
                <ul className="mt-2 space-y-1.5">
                  {QUICK_EXAMPLES.map((ex) => (
                    <li key={ex.desk} className="text-xs">
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => {
                          setClaim(ex.claim);
                          runCheck(ex.claim, selectedLang, contextSource);
                        }}
                        className="text-left text-neutral-600 transition hover:text-brand-600 dark:text-neutral-300 dark:hover:text-brand-300"
                      >
                        <span className="mr-2 font-extrabold uppercase tracking-wider text-neutral-400">
                          {ex.desk}
                        </span>
                        <span className="underline decoration-neutral-300 underline-offset-2 hover:decoration-brand-600 dark:decoration-neutral-700">
                          {ex.claim}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </form>
          </section>

          {/* Editorial Dispatch Loading State */}
          {loading && (
            <div
              role="status"
              aria-live="polite"
              className="mt-6 border border-neutral-200 bg-[#F7F8FA] p-6 dark:border-neutral-800 dark:bg-[#141414]"
            >
              <div className="h-0.5 w-full overflow-hidden bg-neutral-200 dark:bg-neutral-800">
                <div className="h-full w-1/2 animate-pulse bg-brand-600" />
              </div>
              <p className="mt-4 text-xs font-extrabold uppercase tracking-[0.14em] text-brand-600 dark:text-brand-300">
                Verification in progress
              </p>
              <p className="mt-1 text-sm font-semibold text-neutral-900 dark:text-white">
                {DISPATCH_STAGES[stageIdx]}
              </p>
            </div>
          )}

          {/* Error Notice */}
          {error && !loading && (
            <div
              role="alert"
              className="mt-6 border border-red-300 border-l-4 border-l-red-700 bg-red-50/70 px-5 py-4 text-sm font-medium text-red-900 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200"
            >
              {error}
            </div>
          )}

          {/* Broadsheet Verification Dossier */}
          {result && verdictTheme && !loading && (
            <div ref={resultRef} className="mt-8 scroll-mt-24 space-y-6">
              <article
                aria-label="Signal 24 Verification Brief"
                className={`border border-neutral-300 border-l-4 ${verdictTheme.leftRule} bg-white dark:border-neutral-700 dark:bg-[#141414]`}
              >
                {/* Dossier Masthead */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 bg-[#F7F8FA] px-5 py-4 sm:px-6 dark:border-neutral-800 dark:bg-[#191919]">
                  <div>
                    <p className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-neutral-900 dark:text-white">
                      Signal 24 Verification Brief
                    </p>
                    <p className="mt-0.5 text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                      {result.refId ? `${result.refId} · ` : ''}
                      {formatUtcTimestamp(result.checkedAt)} · {result.detectedLanguage}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-black uppercase tracking-[0.14em] ${verdictTheme.stampBg}`}
                    >
                      <span>{result.verdictLabel}</span>
                      {result.verdictLabel.toUpperCase() !== verdictTheme.canonical && (
                        <span className="border-l border-white/30 pl-2 opacity-90">
                          {verdictTheme.canonical}
                        </span>
                      )}
                    </span>
                  </div>
                </div>

                {/* 5-Segment Rating Bar */}
                <div className="border-b border-neutral-200 px-5 py-3.5 sm:px-6 dark:border-neutral-800">
                  <div className="grid grid-cols-5 gap-1.5">
                    {['False', 'Misleading', 'Unverified', 'Mostly True', 'Verified'].map(
                      (label, idx) => {
                        const active = idx === verdictTheme.slotIndex;
                        return (
                          <div key={label}>
                            <div
                              className={`h-1.5 w-full ${
                                active
                                  ? verdictTheme.activeSegment
                                  : 'bg-neutral-200 dark:bg-neutral-800'
                              }`}
                            />
                            <p
                              className={`mt-1.5 text-[10px] uppercase tracking-wider ${
                                active
                                  ? 'font-extrabold text-neutral-950 dark:text-white'
                                  : 'font-semibold text-neutral-400'
                              }`}
                            >
                              {label}
                            </p>
                          </div>
                        );
                      },
                    )}
                  </div>
                </div>

                {/* Editorial Dossier Content (RTL-aware) */}
                <div dir={result.isRtl ? 'rtl' : 'ltr'} className="space-y-6 p-5 sm:p-6">
                  <div>
                    <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-neutral-500">
                      Claim Examined
                    </p>
                    <blockquote className="mt-2 border-l-2 border-neutral-300 pl-4 text-lg font-extrabold leading-snug text-neutral-950 dark:border-neutral-700 dark:text-white">
                      &ldquo;{result.claimSummary || result.claim}&rdquo;
                    </blockquote>
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-neutral-500">
                        Assessment
                      </p>
                      <span className="text-[11px] font-bold uppercase tracking-wider text-neutral-500">
                        Confidence: {result.confidence}
                      </span>
                    </div>
                    <p className="mt-2 text-[16px] leading-[1.75] text-neutral-800 dark:text-neutral-100">
                      {result.summary}
                    </p>
                  </div>

                  {result.keyFindings.length > 0 && (
                    <div className="border-t border-neutral-200 pt-5 dark:border-neutral-800">
                      <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-neutral-500">
                        Key Findings
                      </p>
                      <ol className="mt-3 space-y-3">
                        {result.keyFindings.map((finding, idx) => (
                          <li
                            key={idx}
                            className="grid grid-cols-[28px_1fr] gap-2 text-[15px] leading-relaxed text-neutral-800 dark:text-neutral-200"
                          >
                            <span className="font-mono text-xs font-extrabold text-brand-600 dark:text-brand-300">
                              0{idx + 1}
                            </span>
                            <span>{finding}</span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}

                  {result.whatsMissing && (
                    <div className="border border-neutral-200 bg-[#F7F8FA] p-4 dark:border-neutral-800 dark:bg-[#191919]">
                      <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-neutral-700 dark:text-neutral-300">
                        Context &amp; Caveats
                      </p>
                      <p className="mt-1.5 text-sm leading-relaxed text-neutral-700 dark:text-neutral-300">
                        {result.whatsMissing}
                      </p>
                    </div>
                  )}
                </div>

                {/* Cited Sources */}
                {result.sources.length > 0 && (
                  <div className="border-t border-neutral-200 px-5 py-4 sm:px-6 dark:border-neutral-800">
                    <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-neutral-500">
                      Sources Cited ({result.sources.length})
                    </p>
                    <ol className="mt-2.5 divide-y divide-neutral-100 dark:divide-neutral-800">
                      {result.sources.map((src, idx) => (
                        <li key={src.url} className="py-2 first:pt-0 last:pb-0">
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="group flex items-baseline justify-between gap-3 text-xs"
                          >
                            <span className="min-w-0 truncate">
                              <span className="mr-2 font-mono font-bold text-neutral-400">
                                [{idx + 1}]
                              </span>
                              <span className="font-bold text-neutral-900 group-hover:text-brand-600 group-hover:underline dark:text-neutral-100 dark:group-hover:text-brand-300">
                                {src.title}
                              </span>
                              <span className="ml-2 text-neutral-400">{src.domain}</span>
                            </span>
                            <span className="shrink-0 text-neutral-400 group-hover:text-brand-600">
                              ↗
                            </span>
                          </a>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                {/* Editorial Action Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 bg-[#F7F8FA] px-5 py-3.5 sm:px-6 dark:border-neutral-800 dark:bg-[#191919]">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => downloadBriefPng(result)}
                      className="rounded-sm bg-[#0E1733] px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-brand-600 dark:bg-brand-600 dark:hover:bg-brand-500"
                    >
                      Download Brief (PNG)
                    </button>
                    <button
                      type="button"
                      onClick={copySummary}
                      className="rounded-sm border border-neutral-300 bg-white px-3 py-1.5 text-xs font-bold text-neutral-800 transition hover:border-neutral-900 dark:border-neutral-700 dark:bg-[#0F0F0F] dark:text-neutral-200"
                    >
                      {copied ? 'Copied' : 'Copy Text'}
                    </button>
                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(buildShareText(result))}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-sm border border-neutral-300 bg-white px-3 py-1.5 text-xs font-bold text-neutral-800 transition hover:border-neutral-900 dark:border-neutral-700 dark:bg-[#0F0F0F] dark:text-neutral-200"
                    >
                      WhatsApp
                    </a>
                    <a
                      href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(
                        `Signal 24 Verification Brief (${verdictTheme.canonical}): "${(
                          result.claimSummary || result.claim
                        ).slice(0, 120)}"`,
                      )}&url=${encodeURIComponent(`${SITE.url}/check`)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-sm border border-neutral-300 bg-white px-3 py-1.5 text-xs font-bold text-neutral-800 transition hover:border-neutral-900 dark:border-neutral-700 dark:bg-[#0F0F0F] dark:text-neutral-200"
                    >
                      Post on X
                    </a>
                  </div>

                  <Link
                    href="/tip"
                    className="text-xs font-bold text-brand-600 hover:underline dark:text-brand-300"
                  >
                    Escalate to Newsroom Desk →
                  </Link>
                </div>
              </article>

              {/* Related Signal 24 Coverage */}
              {relatedStories.length > 0 && (
                <section
                  aria-label="Related Signal 24 reporting"
                  className="border-t-2 border-neutral-950 pt-4 dark:border-white"
                >
                  <p className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-brand-600 dark:text-brand-300">
                    Related Signal 24 Coverage
                  </p>
                  <ul className="mt-3 divide-y divide-neutral-200 dark:divide-neutral-800">
                    {relatedStories.map((story) => (
                      <li key={story.slug} className="py-3 first:pt-0">
                        <Link href={`/article/${story.slug}`} className="group block">
                          <p className="text-[15px] font-bold leading-snug text-neutral-950 group-hover:text-brand-600 dark:text-white dark:group-hover:text-brand-300">
                            {story.title}
                          </p>
                          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-neutral-600 dark:text-neutral-400">
                            {story.excerpt}
                          </p>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}
        </div>

        {/* Right 4 Columns: Newsroom Verification Rail */}
        <aside className="space-y-8 lg:col-span-4 lg:border-l lg:border-neutral-200 lg:pl-8 dark:lg:border-neutral-800">
          {/* Verification Rating Scale */}
          <section aria-label="Verification rating scale">
            <h2 className="border-b-2 border-neutral-950 pb-2 text-[11px] font-extrabold uppercase tracking-[0.16em] text-neutral-950 dark:border-white dark:text-white">
              Rating Scale
            </h2>
            <dl className="mt-3 divide-y divide-neutral-200 dark:divide-neutral-800">
              {RATING_SCALE.map((item) => (
                <div key={item.code} className="py-2.5 first:pt-0">
                  <dt className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-neutral-900 dark:text-white">
                    <span className={`inline-block h-2.5 w-2.5 ${item.color}`} aria-hidden />
                    {item.label}
                  </dt>
                  <dd className="mt-1 text-xs leading-relaxed text-neutral-600 dark:text-neutral-400">
                    {item.desc}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          {/* Real Published Stories from Signal 24 Fact Check / Explainers Desk */}
          {deskStories.length > 0 && (
            <section aria-label="Latest from the Signal 24 Fact Check desk">
              <div className="flex items-center justify-between border-b-2 border-neutral-950 pb-2 dark:border-white">
                <h2 className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-neutral-950 dark:text-white">
                  From the Fact Check Desk
                </h2>
                <Link
                  href="/category/fact-check"
                  className="text-[11px] font-bold text-brand-600 hover:underline dark:text-brand-300"
                >
                  All →
                </Link>
              </div>
              <ul className="mt-3 divide-y divide-neutral-200 dark:divide-neutral-800">
                {deskStories.map((story) => (
                  <li key={story.slug} className="py-3 first:pt-0">
                    <Link href={`/article/${story.slug}`} className="group block">
                      <div className="flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-wider">
                        <span className="text-brand-600 dark:text-brand-300">
                          {story.category === 'fact-check' ? 'Fact Check' : 'Explainer'}
                        </span>
                        {story.claimVerdict && (
                          <span className="bg-neutral-900 px-1.5 py-0.5 text-white dark:bg-neutral-700">
                            {story.claimVerdict}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-sm font-bold leading-snug text-neutral-950 group-hover:text-brand-600 dark:text-white dark:group-hover:text-brand-300">
                        {story.title}
                      </p>
                      <p className="mt-1 text-[11px] text-neutral-500">
                        {story.author} · {formatDateShort(story.date)}
                      </p>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Local Recent Verifications */}
          {history.length > 0 && (
            <section aria-label="Recent verifications">
              <div className="flex items-center justify-between border-b-2 border-neutral-950 pb-2 dark:border-white">
                <h2 className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-neutral-950 dark:text-white">
                  Your Recent Checks
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setHistory([]);
                    try {
                      localStorage.removeItem(STORAGE_HISTORY_KEY);
                    } catch {
                      // ignore
                    }
                  }}
                  className="text-[11px] font-semibold text-neutral-400 hover:text-neutral-800 dark:hover:text-white"
                >
                  Clear
                </button>
              </div>
              <ul className="mt-3 divide-y divide-neutral-200 dark:divide-neutral-800">
                {history.map((item, idx) => {
                  const t = getVerdictTheme(item.verdict);
                  return (
                    <li key={`${item.checkedAt}-${idx}`} className="py-2.5 first:pt-0">
                      <button
                        type="button"
                        onClick={() => {
                          setClaim(item.claim);
                          setResult(item);
                          setError(null);
                        }}
                        className="group block w-full text-left"
                      >
                        <div className="flex items-center justify-between gap-2 text-[10px] font-extrabold uppercase tracking-wider">
                          <span className={`px-1.5 py-0.5 ${t.stampBg}`}>{t.canonical}</span>
                          <span className="text-neutral-400">{item.detectedLanguage}</span>
                        </div>
                        <p className="mt-1.5 line-clamp-2 text-xs font-semibold leading-snug text-neutral-800 group-hover:text-brand-600 dark:text-neutral-200 dark:group-hover:text-brand-300">
                          {item.claimSummary || item.claim}
                        </p>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {/* Newsroom Tip Line */}
          <section className="border border-neutral-200 bg-[#F7F8FA] p-4 dark:border-neutral-800 dark:bg-[#141414]">
            <p className="text-[11px] font-extrabold uppercase tracking-[0.15em] text-neutral-900 dark:text-white">
              Submit to Newsroom Editors
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-neutral-600 dark:text-neutral-400">
              Have a viral video, leaked document, or claim that requires full newsroom
              investigation? Send it directly to Signal 24&apos;s editors.
            </p>
            <div className="mt-3 flex items-center gap-4 text-xs font-bold">
              <Link href="/tip" className="text-brand-600 hover:underline dark:text-brand-300">
                Send a tip →
              </Link>
              <Link
                href="/editorial-policy"
                className="text-neutral-600 hover:underline dark:text-neutral-300"
              >
                Editorial Policy
              </Link>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
