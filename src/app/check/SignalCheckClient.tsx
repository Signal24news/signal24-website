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

type GroundedSource = {
  title: string;
  url: string;
  domain: string;
};

type SignalCheckResult = {
  ok: true;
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
  sources: GroundedSource[];
  searchQueries: string[];
  grounded: boolean;
  checkedAt: string;
  model?: string;
  cached?: boolean;
};

type ContextSource = 'other' | 'whatsapp' | 'social' | 'news' | 'video';

const CONTEXT_OPTIONS: { id: ContextSource; label: string }[] = [
  { id: 'other', label: 'Any source' },
  { id: 'whatsapp', label: 'WhatsApp forward' },
  { id: 'social', label: 'X / Social post' },
  { id: 'video', label: 'TikTok / Reel' },
  { id: 'news', label: 'News headline' },
];

const SAMPLE_CLAIMS: { label: string; claim: string }[] = [
  {
    label: 'Global Markets',
    claim: 'Did the US Federal Reserve raise interest rates this week?',
  },
  {
    label: 'AI & Tech',
    claim: 'Is Nvidia banned from selling all AI chips to China?',
  },
  {
    label: 'Roman Urdu',
    claim: 'Kya Strait of Hormuz mukammal band kar diya gaya hai?',
  },
  {
    label: 'العربية',
    claim: 'هل تم الإعلان عن وقف إطلاق نار دائم في غزة هذا الأسبوع؟',
  },
];

const PROGRESS_STEPS = [
  'Analyzing claim & detecting language…',
  'Searching live global news & primary sources…',
  'Cross-checking reporting & missing context…',
  'Building your sourced Signal 24 Verdict Card…',
];

const STORAGE_LANG_KEY = 'signal24-check-lang-v1';
const STORAGE_HISTORY_KEY = 'signal24-check-history-v1';

function getVerdictTheme(verdict: VerdictCode) {
  switch (verdict) {
    case 'VERIFIED':
      return {
        canonical: 'VERIFIED',
        emoji: '✅',
        badgeBg: 'bg-emerald-600 text-white',
        border: 'border-emerald-500/40 dark:border-emerald-500/50',
        boxBg: 'bg-emerald-50/70 dark:bg-emerald-950/25',
        meterWidth: 'w-[96%]',
        meterPct: 0.96,
        meterColor: 'bg-emerald-600',
        canvasHex: '#059669',
      };
    case 'MOSTLY_TRUE':
      return {
        canonical: 'MOSTLY TRUE',
        emoji: '☑️',
        badgeBg: 'bg-brand-600 text-white',
        border: 'border-brand/40 dark:border-brand/50',
        boxBg: 'bg-brand-50/70 dark:bg-brand-900/20',
        meterWidth: 'w-[76%]',
        meterPct: 0.76,
        meterColor: 'bg-brand-600',
        canvasHex: '#1E47E8',
      };
    case 'MISLEADING':
      return {
        canonical: 'MISLEADING',
        emoji: '⚠️',
        badgeBg: 'bg-orange-600 text-white',
        border: 'border-orange-500/40 dark:border-orange-500/50',
        boxBg: 'bg-orange-50/70 dark:bg-orange-950/25',
        meterWidth: 'w-[34%]',
        meterPct: 0.34,
        meterColor: 'bg-orange-500',
        canvasHex: '#EA580C',
      };
    case 'FALSE':
      return {
        canonical: 'FALSE',
        emoji: '❌',
        badgeBg: 'bg-red-600 text-white',
        border: 'border-red-500/40 dark:border-red-500/50',
        boxBg: 'bg-red-50/70 dark:bg-red-950/25',
        meterWidth: 'w-[14%]',
        meterPct: 0.14,
        meterColor: 'bg-red-600',
        canvasHex: '#DC2626',
      };
    default:
      return {
        canonical: 'UNVERIFIED',
        emoji: '🔎',
        badgeBg: 'bg-amber-600 text-white',
        border: 'border-amber-500/40 dark:border-amber-500/50',
        boxBg: 'bg-amber-50/70 dark:bg-amber-950/25',
        meterWidth: 'w-[52%]',
        meterPct: 0.52,
        meterColor: 'bg-amber-500',
        canvasHex: '#D97706',
      };
  }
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

function downloadVerdictCardPng(result: SignalCheckResult) {
  const theme = getVerdictTheme(result.verdict);
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 675;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Background gradient
  const grad = ctx.createLinearGradient(0, 0, 1200, 675);
  grad.addColorStop(0, '#0B1226');
  grad.addColorStop(1, '#121E42');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1200, 675);

  // Top verdict accent stripe
  ctx.fillStyle = theme.canvasHex;
  ctx.fillRect(0, 0, 1200, 12);

  // Header brand badge
  ctx.fillStyle = '#4467FE';
  ctx.beginPath();
  ctx.arc(76, 68, 12, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 28px Inter, system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('SIGNAL 24', 102, 77);

  ctx.fillStyle = '#99ADF9';
  ctx.font = '700 18px Inter, system-ui, -apple-system, sans-serif';
  ctx.fillText('SIGNAL CHECK · LIVE AI FACT-CHECK', 274, 76);

  // Verdict pill on top right
  const pillText = `${theme.canonical}`;
  ctx.font = '900 24px Inter, system-ui, -apple-system, sans-serif';
  const pillW = Math.max(200, ctx.measureText(pillText).width + 56);
  const pillX = 1136 - pillW;
  ctx.fillStyle = theme.canvasHex;
  ctx.beginPath();
  ctx.roundRect(pillX, 42, pillW, 52, 12);
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.fillText(pillText, pillX + pillW / 2, 76);

  // Divider
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(64, 118, 1072, 1);

  // Claim section
  ctx.textAlign = result.isRtl ? 'right' : 'left';
  const textX = result.isRtl ? 1136 : 64;

  ctx.fillStyle = '#99ADF9';
  ctx.font = '800 16px Inter, system-ui, -apple-system, sans-serif';
  ctx.fillText('CLAIM CHECKED', textX, 162);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 32px Inter, system-ui, -apple-system, sans-serif';
  const claimLines = wrapCanvasText(ctx, `"${result.claimSummary || result.claim}"`, 1072, 3);
  let y = 208;
  for (const line of claimLines) {
    ctx.fillText(line, textX, y);
    y += 42;
  }

  // Summary box
  y = Math.max(y + 18, 330);
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.beginPath();
  ctx.roundRect(64, y, 1072, 195, 16);
  ctx.fill();

  ctx.fillStyle = theme.canvasHex;
  ctx.fillRect(64, y, 8, 195);

  const summaryX = result.isRtl ? 1104 : 96;
  ctx.fillStyle = '#C9D2EA';
  ctx.font = '700 15px Inter, system-ui, -apple-system, sans-serif';
  ctx.fillText(`FINDING · ${result.verdictLabel.toUpperCase()} (${result.detectedLanguage})`, summaryX, y + 36);

  ctx.fillStyle = '#F3F6FF';
  ctx.font = '500 23px Inter, system-ui, -apple-system, sans-serif';
  const sumLines = wrapCanvasText(ctx, result.summary, 1008, 4);
  let sy = y + 74;
  for (const line of sumLines) {
    ctx.fillText(line, summaryX, sy);
    sy += 33;
  }

  // Verdict meter bar
  const meterY = 562;
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.beginPath();
  ctx.roundRect(64, meterY, 1072, 12, 6);
  ctx.fill();

  ctx.fillStyle = theme.canvasHex;
  ctx.beginPath();
  ctx.roundRect(64, meterY, Math.round(1072 * theme.meterPct), 12, 6);
  ctx.fill();

  // Footer
  ctx.textAlign = 'left';
  ctx.fillStyle = '#C9D2EA';
  ctx.font = '700 19px Inter, system-ui, -apple-system, sans-serif';
  ctx.fillText('signal24.info/check  ·  Fast. True. First.', 64, 628);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#99ADF9';
  ctx.font = '600 17px Inter, system-ui, -apple-system, sans-serif';
  const dateLabel = new Date(result.checkedAt).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const srcNote = result.sources.length
    ? `${result.sources.length} live web sources · ${dateLabel}`
    : `Checked ${dateLabel}`;
  ctx.fillText(srcNote, 1136, 628);

  const link = document.createElement('a');
  link.download = `signal24-check-${result.verdict.toLowerCase()}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

export function SignalCheckClient() {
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
  const [progressIdx, setProgressIdx] = useState(0);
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
      // ignore storage errors
    }
  }, [initialLangParam]);

  // Load Signal 24 search index for related internal coverage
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

  // Close language dropdown on outside click / Escape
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

  // Animate progress messages while verifying
  useEffect(() => {
    if (!loading) return;
    setProgressIdx(0);
    const id = setInterval(() => {
      setProgressIdx((prev) => (prev + 1) % PROGRESS_STEPS.length);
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
        setError('Please enter a full claim, rumor, or headline (at least 8 characters).');
        return;
      }

      setLoading(true);
      setError(null);
      setCopied(false);

      try {
        const res = await fetch('/api/signal-check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            claim: cleaned,
            languageCode: lang.code,
            languageName: lang.name,
            contextSource: source,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.ok) {
          setError(data?.error || 'Could not verify this claim right now. Please try again.');
          return;
        }

        const verified = data as SignalCheckResult;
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
        setError('Network error while reaching Signal Check. Please check your connection and try again.');
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  // Auto-run when arriving from homepage banner with ?claim=...&auto=1
  useEffect(() => {
    if (autoRun && initialClaim.trim().length >= 8 && !autoRanRef.current) {
      autoRanRef.current = true;
      const lang = findLanguageByCode(initialLangParam) || GLOBAL_LANGUAGES[0];
      runCheck(initialClaim, lang, 'other');
    }
  }, [autoRun, initialClaim, initialLangParam, runCheck]);

  // Filter global languages by name, native script, code, region, OR country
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

  // Match related Signal 24 published stories using Fuse.js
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
      // Clipboard API blocked by browser permissions
    }
  }

  function buildShareText(r: SignalCheckResult) {
    const theme = getVerdictTheme(r.verdict);
    const shareUrl = `${SITE.url}/check?claim=${encodeURIComponent(r.claim.slice(0, 220))}`;
    return `${theme.emoji} Signal Check Verdict: ${r.verdictLabel.toUpperCase()} (${theme.canonical})\n\nClaim: "${r.claimSummary || r.claim}"\n\n${r.summary}\n\nVerify any claim in 80+ languages: ${shareUrl}`;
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
    <div className="mx-auto max-w-4xl px-4 py-10 md:py-14">
      {/* Hero Header */}
      <header className="text-center">
        <div className="inline-flex items-center gap-2 rounded-full border border-brand/25 bg-brand/10 px-3.5 py-1.5 text-xs font-extrabold uppercase tracking-[0.16em] text-brand-600 dark:border-brand/40 dark:bg-brand/20 dark:text-brand-200">
          <span className="h-2 w-2 rounded-full bg-brand motion-safe:animate-pulse" />
          Signal Check · Live AI Fact-Checker
        </div>
        <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-neutral-950 sm:text-4xl md:text-5xl dark:text-white">
          Verify any viral claim in seconds.
        </h1>
        <p className="mx-auto mt-3 max-w-2xl text-base leading-relaxed text-neutral-600 dark:text-neutral-300">
          Paste a breaking headline, WhatsApp forward, or social post. Powered by Google Search
          grounding, Signal Check cross-checks live global reporting and responds in{' '}
          <strong className="text-neutral-900 dark:text-white">any country&apos;s language</strong>.
        </p>
      </header>

      {/* Main Composer Card */}
      <section
        aria-label="Claim verification form"
        className="mt-8 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm sm:p-7 dark:border-neutral-800 dark:bg-neutral-900/70"
      >
        {/* Global Language & Country Selector */}
        <div className="mb-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-[0.14em] text-neutral-500 dark:text-neutral-400">
              Output Language (Global · 80+ Languages &amp; Any Country)
            </span>

            {/* Searchable All-Countries Language Picker Trigger */}
            <div className="relative" ref={pickerRef}>
              <button
                type="button"
                onClick={() => setPickerOpen((v) => !v)}
                aria-expanded={pickerOpen}
                className="inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-1.5 text-xs font-bold text-neutral-900 transition hover:border-brand hover:text-brand-600 dark:border-neutral-700 dark:bg-neutral-800 dark:text-white dark:hover:border-brand"
              >
                <span aria-hidden>{selectedLang.flag}</span>
                <span>
                  {selectedLang.name}
                  {selectedLang.nativeName && selectedLang.nativeName !== selectedLang.name
                    ? ` · ${selectedLang.nativeName}`
                    : ''}
                </span>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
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
                <div className="absolute right-0 z-50 mt-2 w-[min(92vw,420px)] overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-2xl dark:border-neutral-700 dark:bg-neutral-900">
                  <div className="border-b border-neutral-200 p-3 dark:border-neutral-800">
                    <label htmlFor="lang-country-search" className="sr-only">
                      Search language or country
                    </label>
                    <input
                      id="lang-country-search"
                      type="search"
                      autoFocus
                      value={langQuery}
                      onChange={(e) => setLangQuery(e.target.value)}
                      placeholder="Search any country or language (e.g. Pakistan, Brazil, Egypt, Japan)…"
                      className="w-full rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-2 text-sm text-neutral-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/25 dark:border-neutral-700 dark:bg-neutral-950 dark:text-white"
                    />
                  </div>

                  <div className="max-h-80 overflow-y-auto p-2">
                    {groupedLanguages.map(([region, items]) => (
                      <div key={region} className="mb-3 last:mb-0">
                        <p className="px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-neutral-400">
                          {region}
                        </p>
                        <ul className="space-y-0.5">
                          {items.map((lang) => {
                            const active = selectedLang.code === lang.code;
                            return (
                              <li key={lang.code}>
                                <button
                                  type="button"
                                  onClick={() => chooseLanguage(lang)}
                                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition ${
                                    active
                                      ? 'bg-brand/10 font-bold text-brand-700 dark:bg-brand/20 dark:text-brand-200'
                                      : 'text-neutral-800 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800'
                                  }`}
                                >
                                  <span className="flex min-w-0 items-center gap-2">
                                    <span className="shrink-0 text-base" aria-hidden>
                                      {lang.flag}
                                    </span>
                                    <span className="truncate">
                                      <span className="font-semibold">{lang.name}</span>
                                      {lang.nativeName !== lang.name && (
                                        <span className="ml-1.5 text-xs text-neutral-500 dark:text-neutral-400">
                                          ({lang.nativeName})
                                        </span>
                                      )}
                                    </span>
                                  </span>
                                  <span className="shrink-0 text-[11px] text-neutral-400">
                                    {lang.countries[0]}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ))}

                    {/* Custom language fallback so 100% of world languages/dialects work */}
                    {langQuery.trim().length >= 2 && (
                      <div className="mt-2 border-t border-neutral-200 pt-2 dark:border-neutral-800">
                        <button
                          type="button"
                          onClick={() =>
                            chooseLanguage({
                              code: `custom-${langQuery.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
                              name: langQuery.trim(),
                              nativeName: langQuery.trim(),
                              flag: '🌍',
                              region: 'Global',
                              countries: ['Custom Language'],
                            })
                          }
                          className="flex w-full items-center gap-2 rounded-lg bg-brand/10 px-3 py-2.5 text-left text-xs font-bold text-brand-700 hover:bg-brand/15 dark:bg-brand/20 dark:text-brand-200"
                        >
                          <span>🌍</span>
                          <span>
                            Use custom language / dialect: &ldquo;{langQuery.trim()}&rdquo;
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 1-Tap Popular Global Languages Strip */}
          <div className="no-scrollbar mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-1">
            {POPULAR_LANGUAGES.map((lang) => {
              const active = selectedLang.code === lang.code;
              return (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => chooseLanguage(lang)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'bg-brand text-white shadow-sm'
                      : 'border border-neutral-200 bg-neutral-50 text-neutral-700 hover:border-brand/50 hover:text-brand-600 dark:border-neutral-700 dark:bg-neutral-800/80 dark:text-neutral-200'
                  }`}
                >
                  <span aria-hidden>{lang.flag}</span>
                  <span>{lang.code === 'auto' ? 'Auto' : lang.nativeName}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-brand/50 bg-brand/5 px-3 py-1.5 text-xs font-bold text-brand-600 hover:bg-brand/10 dark:text-brand-300"
            >
              + All Countries
            </button>
          </div>
        </div>

        {/* Claim Input Form */}
        <form onSubmit={onFormSubmit}>
          <div className="relative">
            <label htmlFor="signal-check-claim" className="sr-only">
              Claim, rumor, or headline to verify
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
              placeholder="Paste any claim, WhatsApp forward, breaking rumor, or social post in any language…"
              className="w-full resize-y rounded-xl border border-neutral-300 bg-neutral-50/70 p-4 text-[15px] leading-relaxed text-neutral-950 placeholder-neutral-400 outline-none transition focus:border-brand focus:bg-white focus:ring-2 focus:ring-brand/25 dark:border-neutral-700 dark:bg-neutral-950 dark:text-white dark:focus:bg-neutral-950"
            />
          </div>

          {/* Utility Row + Context Source */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">
                Seen on:
              </span>
              {CONTEXT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setContextSource(opt.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                    contextSource === opt.id
                      ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-950'
                      : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-3 text-xs text-neutral-500">
              <button
                type="button"
                onClick={handlePaste}
                className="font-semibold text-brand-600 hover:underline dark:text-brand-300"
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
                  className="font-semibold text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
                >
                  Clear
                </button>
              )}
              <span className="tabular-nums">{claim.length}/1000</span>
            </div>
          </div>

          {/* Submit Row */}
          <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Grounded in live Google Search · Output:{' '}
              <strong className="text-neutral-800 dark:text-neutral-200">
                {selectedLang.flag} {selectedLang.name}
              </strong>
            </p>
            <button
              type="submit"
              disabled={loading || claim.trim().length < 8}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-brand px-7 py-3.5 text-sm font-extrabold text-white shadow-sm transition hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? (
                <>
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                  Verifying Live…
                </>
              ) : (
                <>
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden>
                    <path
                      d="M9 12.75 11.25 15 15 9.75m5.25 2.25a8.25 8.25 0 1 1-16.5 0 8.25 8.25 0 0 1 16.5 0Z"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  Verify Claim Now
                </>
              )}
            </button>
          </div>
        </form>

        {/* Sample Claims */}
        <div className="mt-5 border-t border-neutral-200/80 pt-4 dark:border-neutral-800">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-neutral-400">
            Try an example claim
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {SAMPLE_CLAIMS.map((sample) => (
              <button
                key={sample.label}
                type="button"
                disabled={loading}
                onClick={() => {
                  setClaim(sample.claim);
                  runCheck(sample.claim, selectedLang, contextSource);
                }}
                className="rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-1.5 text-left text-xs text-neutral-700 transition hover:border-brand hover:text-brand-600 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-300"
              >
                <span className="font-bold text-brand-600 dark:text-brand-300">
                  {sample.label}:
                </span>{' '}
                {sample.claim}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Loading Progress Card */}
      {loading && (
        <div
          role="status"
          aria-live="polite"
          className="mt-8 rounded-2xl border border-brand/30 bg-brand/5 p-6 text-center dark:border-brand/40 dark:bg-brand/10"
        >
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-brand/15">
            <span className="h-5 w-5 animate-spin rounded-full border-2 border-brand/30 border-t-brand" />
          </div>
          <p className="mt-3 text-sm font-bold text-neutral-900 dark:text-white">
            {PROGRESS_STEPS[progressIdx]}
          </p>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
            Checking wire agencies, official statements, and global coverage
          </p>
        </div>
      )}

      {/* Error Banner */}
      {error && !loading && (
        <div
          role="alert"
          className="mt-6 rounded-xl border border-red-300 bg-red-50 px-5 py-4 text-sm font-medium text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200"
        >
          {error}
        </div>
      )}

      {/* Result Verdict Card */}
      {result && verdictTheme && !loading && (
        <div ref={resultRef} className="mt-8 scroll-mt-24 space-y-6">
          <section
            aria-label="Signal Check Verdict"
            className={`overflow-hidden rounded-2xl border-2 ${verdictTheme.border} ${verdictTheme.boxBg} p-5 shadow-sm md:p-7`}
          >
            {/* Card Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200/80 pb-4 dark:border-neutral-800">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-block h-2.5 w-2.5 rounded-full bg-brand" aria-hidden />
                <span className="text-xs font-extrabold uppercase tracking-[0.16em] text-neutral-700 dark:text-neutral-200">
                  Signal 24 · Signal Check
                </span>
                {result.grounded && (
                  <span className="rounded-full bg-emerald-600/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300">
                    Live Web Grounded
                  </span>
                )}
                <span className="rounded-full bg-neutral-200/80 px-2.5 py-0.5 text-[11px] font-semibold text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300">
                  {result.detectedLanguage}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-black uppercase tracking-[0.12em] shadow-sm ${verdictTheme.badgeBg}`}
                >
                  <span aria-hidden>{verdictTheme.emoji}</span>
                  <span>{result.verdictLabel}</span>
                  {result.verdictLabel.toUpperCase() !== verdictTheme.canonical && (
                    <span className="opacity-85">· {verdictTheme.canonical}</span>
                  )}
                </span>
              </div>
            </div>

            {/* Localized Verdict Content (RTL-aware) */}
            <div dir={result.isRtl ? 'rtl' : 'ltr'} className="mt-5 space-y-5">
              <div>
                <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-neutral-500 dark:text-neutral-400">
                  Claim Reviewed
                </p>
                <p className="mt-1 text-lg font-extrabold leading-snug text-neutral-950 dark:text-white">
                  &ldquo;{result.claimSummary || result.claim}&rdquo;
                </p>
              </div>

              <div>
                <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-neutral-500 dark:text-neutral-400">
                  Assessment · Confidence: {result.confidence}
                </p>
                <p className="mt-1.5 text-[15px] leading-relaxed text-neutral-800 dark:text-neutral-100">
                  {result.summary}
                </p>
              </div>

              {result.keyFindings.length > 0 && (
                <div>
                  <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-neutral-500 dark:text-neutral-400">
                    Key Findings
                  </p>
                  <ul className="mt-2 space-y-2">
                    {result.keyFindings.map((finding, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2.5 text-sm leading-relaxed text-neutral-800 dark:text-neutral-200"
                      >
                        <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand" aria-hidden />
                        <span>{finding}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {result.whatsMissing && (
                <div className="rounded-xl border border-neutral-200/80 bg-white/80 p-4 dark:border-neutral-800 dark:bg-neutral-950/60">
                  <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-brand-600 dark:text-brand-300">
                    Context &amp; What&apos;s Missing
                  </p>
                  <p className="mt-1 text-sm leading-relaxed text-neutral-700 dark:text-neutral-300">
                    {result.whatsMissing}
                  </p>
                </div>
              )}
            </div>

            {/* Visual Verdict Meter (matches FactCheckVerdictCard) */}
            <div className="mt-6 pt-2">
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${verdictTheme.meterColor} ${verdictTheme.meterWidth}`}
                />
              </div>
              <div className="mt-1.5 flex justify-between text-[10px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                <span>False</span>
                <span>Misleading</span>
                <span>Unverified</span>
                <span>Mostly True</span>
                <span>Verified</span>
              </div>
            </div>

            {/* Verified Live Sources */}
            {result.sources.length > 0 && (
              <div className="mt-6 border-t border-neutral-200/80 pt-5 dark:border-neutral-800">
                <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-neutral-500 dark:text-neutral-400">
                  Live Sources Consulted ({result.sources.length})
                </p>
                <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                  {result.sources.map((src) => (
                    <a
                      key={src.url}
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group flex items-center justify-between gap-2 rounded-xl border border-neutral-200 bg-white px-3.5 py-2.5 text-xs transition hover:border-brand dark:border-neutral-800 dark:bg-neutral-950"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-bold text-neutral-900 group-hover:text-brand-600 dark:text-white dark:group-hover:text-brand-300">
                          {src.title}
                        </span>
                        <span className="block truncate text-[11px] text-neutral-500">
                          {src.domain}
                        </span>
                      </span>
                      <span className="shrink-0 text-neutral-400 group-hover:text-brand" aria-hidden>
                        ↗
                      </span>
                    </a>
                  ))}
                </div>
              </div>
            )}

            {/* Search Queries Checked */}
            {result.searchQueries.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center gap-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
                <span className="font-bold uppercase tracking-wider">Web queries:</span>
                {result.searchQueries.map((q) => (
                  <a
                    key={q}
                    href={`https://www.google.com/search?q=${encodeURIComponent(q)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-full bg-white/80 px-2.5 py-0.5 font-medium text-neutral-700 ring-1 ring-neutral-200 hover:ring-brand dark:bg-neutral-900 dark:text-neutral-300 dark:ring-neutral-700"
                  >
                    {q}
                  </a>
                ))}
              </div>
            )}

            {/* Viral Share & Action Bar */}
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200/80 pt-5 dark:border-neutral-800">
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(buildShareText(result))}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#25D366] px-3.5 py-2 text-xs font-extrabold text-white transition hover:brightness-95"
                >
                  Share on WhatsApp
                </a>
                <a
                  href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(
                    `${verdictTheme.emoji} Signal Check: ${result.verdictLabel.toUpperCase()} — "${(
                      result.claimSummary || result.claim
                    ).slice(0, 120)}"`,
                  )}&url=${encodeURIComponent(`${SITE.url}/check`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-neutral-900 px-3.5 py-2 text-xs font-extrabold text-white transition hover:bg-neutral-700 dark:bg-white dark:text-neutral-950"
                >
                  Share on X
                </a>
                <button
                  type="button"
                  onClick={() => downloadVerdictCardPng(result)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-xs font-extrabold text-white transition hover:bg-brand-600"
                >
                  Download Card (PNG)
                </button>
                <button
                  type="button"
                  onClick={copySummary}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3.5 py-2 text-xs font-bold text-neutral-800 transition hover:border-brand dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
                >
                  {copied ? 'Copied!' : 'Copy Verdict'}
                </button>
              </div>

              <Link
                href="/tip"
                className="text-xs font-bold text-brand-600 hover:underline dark:text-brand-300"
              >
                Ask Signal 24 editors to investigate →
              </Link>
            </div>
          </section>

          {/* Related Signal 24 Coverage */}
          {relatedStories.length > 0 && (
            <section
              aria-label="Related Signal 24 reporting"
              className="rounded-2xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900/60"
            >
              <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-brand">
                Related Signal 24 Reporting
              </p>
              <ul className="mt-3 divide-y divide-neutral-200 dark:divide-neutral-800">
                {relatedStories.map((story) => (
                  <li key={story.slug} className="py-3 first:pt-0 last:pb-0">
                    <Link
                      href={`/article/${story.slug}`}
                      className="group block"
                    >
                      <p className="text-sm font-bold text-neutral-900 group-hover:text-brand-600 dark:text-white dark:group-hover:text-brand-300">
                        {story.title}
                      </p>
                      <p className="mt-1 line-clamp-2 text-xs text-neutral-600 dark:text-neutral-400">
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

      {/* Recent Checks History (Local) */}
      {history.length > 0 && (
        <section aria-label="Recent checks" className="mt-10">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-extrabold uppercase tracking-[0.16em] text-neutral-500 dark:text-neutral-400">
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
              className="text-xs font-semibold text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
            >
              Clear history
            </button>
          </div>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
            {history.map((item, idx) => {
              const t = getVerdictTheme(item.verdict);
              return (
                <button
                  key={`${item.checkedAt}-${idx}`}
                  type="button"
                  onClick={() => {
                    setClaim(item.claim);
                    setResult(item);
                    setError(null);
                  }}
                  className="flex flex-col items-start gap-1.5 rounded-xl border border-neutral-200 bg-white p-3.5 text-left transition hover:border-brand dark:border-neutral-800 dark:bg-neutral-900/60"
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${t.badgeBg}`}
                    >
                      {t.emoji} {item.verdictLabel}
                    </span>
                    <span className="text-[11px] text-neutral-400">{item.detectedLanguage}</span>
                  </div>
                  <p className="line-clamp-2 text-xs font-semibold text-neutral-800 dark:text-neutral-200">
                    {item.claimSummary || item.claim}
                  </p>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Editorial Standards Footer */}
      <section className="mt-12 rounded-2xl border border-neutral-200 bg-neutral-50 p-6 text-sm text-neutral-600 dark:border-neutral-800 dark:bg-neutral-900/40 dark:text-neutral-300">
        <h2 className="text-base font-extrabold text-neutral-950 dark:text-white">
          How Signal Check works
        </h2>
        <p className="mt-2 leading-relaxed">
          Signal Check is an AI-assisted verification tool built by Signal 24 using Google Gemini
          with live Google Search grounding. It cross-checks claims against current international
          news wires, official statements, and published fact-checks in 80+ world languages. Because
          breaking events evolve rapidly, AI checks are a fast first filter and should be read
          alongside the linked primary sources.
        </p>
        <div className="mt-4 flex flex-wrap gap-4 text-xs font-bold">
          <Link href="/category/fact-check" className="text-brand-600 hover:underline dark:text-brand-300">
            Browse Newsroom Fact Checks →
          </Link>
          <Link href="/editorial-policy" className="text-neutral-700 hover:underline dark:text-neutral-200">
            Read Editorial Policy
          </Link>
          <Link href="/tip" className="text-neutral-700 hover:underline dark:text-neutral-200">
            Submit a Story or Rumor Tip
          </Link>
        </div>
      </section>
    </div>
  );
}
