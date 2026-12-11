// Cloudflare Pages Function: POST /api/signal-check
// Live AI Fact-Checker ("Signal Check") powered by Google AI Studio / Gemini API
// with live Google Search Grounding, global multilingual output, edge caching,
// and per-IP rate limiting. GEMINI_API_KEY stays strictly server-side.

const ALLOWED_VERDICTS = new Set([
  'VERIFIED',
  'MOSTLY_TRUE',
  'MISLEADING',
  'UNVERIFIED',
  'FALSE',
]);

const ALLOWED_CONFIDENCE = new Set(['HIGH', 'MEDIUM', 'LOW']);

const RTL_BASES = new Set(['ar', 'ur', 'fa', 'he', 'ps', 'sd', 'ku', 'dv', 'yi', 'ug']);

// Lightweight per-isolate sliding-window rate limiter (15 checks / 10 min per IP)
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_REQUESTS = 15;
const ipHits = new Map();

function checkRateLimit(ip) {
  const now = Date.now();
  if (ipHits.size > 2000) {
    for (const [k, list] of ipHits.entries()) {
      const fresh = list.filter((ts) => now - ts < RATE_WINDOW_MS);
      if (fresh.length === 0) ipHits.delete(k);
      else ipHits.set(k, fresh);
    }
  }
  const history = (ipHits.get(ip) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (history.length >= RATE_MAX_REQUESTS) {
    const oldest = history[0];
    const retryAfterSec = Math.max(15, Math.ceil((RATE_WINDOW_MS - (now - oldest)) / 1000));
    return { allowed: false, retryAfterSec };
  }
  history.push(now);
  ipHits.set(ip, history);
  return { allowed: true, remaining: RATE_MAX_REQUESTS - history.length };
}

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const allowed =
    origin === 'https://signal24.info' ||
    origin === 'https://www.signal24.info' ||
    /^https:\/\/[a-z0-9-]+\.signal24-website\.pages\.dev$/i.test(origin) ||
    /^http:\/\/localhost:\d+$/.test(origin);
  return {
    'Access-Control-Allow-Origin': allowed ? origin : 'https://signal24.info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };
}

function jsonResponse(request, data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(request),
      ...extraHeaders,
    },
  });
}

function isRtlCode(code = '') {
  const lower = String(code).trim().toLowerCase();
  if (!lower || lower === 'ur-latn') return false;
  return RTL_BASES.has(lower.split('-')[0]);
}

function cleanText(str, maxLen = 600) {
  return String(str ?? '')
    .replace(/\s*\[\d+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function extractJsonObject(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // continue
  }
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      // continue
    }
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      // continue
    }
  }
  return null;
}

function extractDomain(urlStr) {
  try {
    const u = new URL(urlStr);
    return u.hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

function extractGroundingSources(candidate) {
  const meta = candidate?.groundingMetadata;
  const chunks = Array.isArray(meta?.groundingChunks) ? meta.groundingChunks : [];
  const seen = new Set();
  const sources = [];

  for (const chunk of chunks) {
    const uri = chunk?.web?.uri;
    const rawTitle = chunk?.web?.title;
    if (!uri || typeof uri !== 'string' || !/^https?:\/\//i.test(uri)) continue;
    const key = uri.trim();
    if (seen.has(key)) continue;
    seen.add(key);

    const domain = extractDomain(key);
    const title = cleanText(rawTitle || domain || 'Web source', 120);
    sources.push({
      title,
      url: key,
      domain: domain || title,
    });
    if (sources.length >= 6) break;
  }

  const queries = Array.isArray(meta?.webSearchQueries)
    ? meta.webSearchQueries
        .map((q) => cleanText(q, 120))
        .filter(Boolean)
        .slice(0, 4)
    : [];

  return { sources, queries };
}

async function buildCacheKey(claim, languageCode, languageName) {
  const normClaim = claim.toLowerCase().replace(/\s+/g, ' ').trim();
  const normLang = `${languageCode}:${languageName}`.toLowerCase().trim();
  const raw = new TextEncoder().encode(`v2|${normLang}|${normClaim}`);
  const digest = await crypto.subtle.digest('SHA-256', raw);
  const hash = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return new Request(`https://signal24.info/__cache/signal-check/${hash}`, { method: 'GET' });
}

function buildFactCheckPrompt({ claim, languageCode, languageName, contextSource, todayIso }) {
  const isAuto = !languageCode || languageCode === 'auto';
  let languageDirective;
  if (isAuto) {
    languageDirective = `AUTO-DETECT the exact language and writing script of the user's claim (for example: English, Urdu Nastaliq script, Roman Urdu in Latin letters, Arabic, Hindi, Spanish, French, Swahili, Chinese, Japanese, Turkish, etc.) and write ALL user-facing text fields strictly in that exact same language and script.`;
  } else if (languageCode === 'ur') {
    languageDirective = `Write ALL user-facing text fields strictly in standard Urdu Nastaliq script (اردو), NEVER in Roman Urdu or Latin letters, even if the user typed the claim in Roman Urdu or English. Set "isRtl": true.`;
  } else if (languageCode === 'ur-Latn') {
    languageDirective = `Write ALL user-facing text fields strictly in natural Pakistani Roman Urdu using Latin letters (A-Z), NOT Urdu Nastaliq script. Set "isRtl": false.`;
  } else {
    languageDirective = `Write ALL user-facing text fields strictly in ${languageName} (language code: ${languageCode}) using its standard native script, even if the user typed the claim in English or another language.`;
  }

  const sourceHint =
    contextSource && contextSource !== 'other'
      ? `Where the reader saw this claim: ${contextSource}.`
      : '';

  return `You are Signal Check, the real-time fact-checking agent for Signal 24 (signal24.info), an independent global digital newsroom ("Fast. True. First.").
Today's UTC date is ${todayIso}.

TASK:
Verify the following user-submitted claim using live Google Search results whenever the search tool is available, and return a fair, neutral, non-partisan, evidence-based journalistic assessment.

USER CLAIM:
"""
${claim}
"""
${sourceHint}

VERIFICATION STANDARDS (STRICT):
1. ALWAYS use Google Search when available to check the latest credible international and regional news agencies (Reuters, AP, BBC, AFP, Al Jazeera, Bloomberg, official government/UN/central-bank/sports-body statements, and reputable fact-checkers).
2. Choose ONE canonical "verdict" enum value:
   - "VERIFIED": Strongly confirmed by multiple credible primary or tier-1 news sources.
   - "MOSTLY_TRUE": Core claim is accurate, but minor detail or nuance needs clarification.
   - "MISLEADING": Contains a kernel of truth, outdated footage/context, exaggeration, or omits crucial facts that change the meaning.
   - "FALSE": Directly contradicted by credible evidence, official records, or debunked by reputable reporting.
   - "UNVERIFIED": Developing story, no credible corroboration found yet, or claim is too vague/unprovable right now. NEVER guess "VERIFIED" or "FALSE" without clear evidence.
3. Choose ONE "confidence" enum value: "HIGH", "MEDIUM", or "LOW".
4. NEVER fabricate statistics, quotes, dates, or URLs. Separate confirmed facts from allegations.
5. Keep tone crisp, neutral, and journalistic (no lecturing, no partisan adjectives, no em dashes).
6. LANGUAGE RULE: ${languageDirective}
7. Set "isRtl" to true ONLY if the output text is written in a right-to-left script (such as Arabic, Urdu Nastaliq, Persian, Hebrew, Pashto, Sindhi, Kurdish, Dhivehi). Set "isRtl" to false for Latin/Cyrillic/CJK/Indic/Roman Urdu scripts.

OUTPUT FORMAT:
Return ONLY a single valid JSON object (no markdown fences, no commentary before or after the JSON) with this exact schema:
{
  "verdict": "VERIFIED | MOSTLY_TRUE | MISLEADING | UNVERIFIED | FALSE",
  "verdictLabel": "Localized short verdict label in the output language (e.g. Verified, Misleading, False, غلط, مضلل, Falso, Faux)",
  "confidence": "HIGH | MEDIUM | LOW",
  "detectedLanguage": "Name of the output language used (e.g. English, Urdu, Roman Urdu, Arabic, Spanish)",
  "isRtl": false,
  "claimSummary": "Clean 1-sentence restatement of the claim in the output language (max 180 chars)",
  "summary": "2 to 3 crisp sentences delivering the clear fact-check conclusion in the output language",
  "keyFindings": [
    "Concise verified fact or finding #1 in the output language",
    "Concise verified fact or finding #2 in the output language",
    "Concise verified fact or finding #3 in the output language"
  ],
  "whatsMissing": "1 to 2 sentences explaining crucial missing context, nuance, or what to watch next in the output language"
}`;
}

async function callSingleGeminiModel({ apiKey, model, prompt, useSearch }) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 16000);
  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const body = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.15,
        maxOutputTokens: 2500,
        ...(useSearch ? {} : { responseMimeType: 'application/json' }),
      },
      ...(useSearch ? { tools: [{ google_search: {} }] } : {}),
    };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      signal: controller.signal,
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { ok: false, code: `HTTP_${res.status}`, detail: `${model} (${useSearch ? 'search' : 'plain'}) HTTP ${res.status}: ${errText.slice(0, 180)}` };
    }

    const payload = await res.json();
    const candidate = payload?.candidates?.[0];
    const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
    const rawText = parts
      .map((p) => (typeof p?.text === 'string' ? p.text : ''))
      .join('\n')
      .trim();

    const parsed = extractJsonObject(rawText);
    if (!parsed || !parsed.summary) {
      return { ok: false, code: 'PARSE_FAILED', detail: `${model} returned unparseable JSON` };
    }

    const { sources, queries } = extractGroundingSources(candidate);
    return { ok: true, parsed, sources, queries, model };
  } catch (err) {
    return { ok: false, code: 'FETCH_ERROR', detail: `${model} error: ${err?.message || String(err)}` };
  } finally {
    clearTimeout(timeout);
  }
}

async function queryGemini({ apiKey, envModel, prompt }) {
  // Prioritize fast, high-RPM Flash-Lite first so free-tier quotas stay healthy
  const primaryModels = [
    ...new Set(
      [
        envModel,
        'gemini-3.5-flash-lite',
        'gemini-3.6-flash',
        'gemini-flash-latest',
      ].filter(Boolean),
    ),
  ];

  const failures = [];

  // Pass 1: Live Google Search Grounding (try top 2 models to conserve RPM)
  for (const model of primaryModels.slice(0, 2)) {
    const attempt = await callSingleGeminiModel({ apiKey, model, prompt, useSearch: true });
    if (attempt.ok) return attempt;
    failures.push(`${attempt.code}:${model}`);
    if (attempt.code === 'HTTP_401' || attempt.code === 'HTTP_403') {
      const err = new Error(attempt.detail);
      err.code = attempt.code;
      throw err;
    }
  }

  // Pass 2: Lightweight plain fallback on Flash-Lite (e.g., if Search Grounding quota is temporarily limited)
  const fallbackModel = envModel || 'gemini-3.5-flash-lite';
  const plain = await callSingleGeminiModel({ apiKey, model: fallbackModel, prompt, useSearch: false });
  if (plain.ok) return plain;
  failures.push(`${plain.code}:${fallbackModel}:plain`);

  const err = new Error(`All Gemini attempts failed: ${failures.join(', ')}`);
  err.code = failures[0] || 'UPSTREAM_FAILED';
  throw err;
}

export async function onRequestOptions(context) {
  return new Response(null, {
    status: 204,
    headers: {
      ...corsHeaders(context.request),
      'Access-Control-Max-Age': '86400',
    },
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const startedAt = Date.now();

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(request, { error: 'Invalid JSON request body.' }, 400);
  }

  const claim = String(body?.claim ?? '').replace(/\s+/g, ' ').trim();
  const languageCode = String(body?.languageCode ?? 'auto').trim().slice(0, 32) || 'auto';
  const languageName = String(body?.languageName ?? 'Auto-Detect').trim().slice(0, 64) || 'Auto-Detect';
  const contextSource = String(body?.contextSource ?? 'other').trim().slice(0, 32);

  if (claim.length < 8) {
    return jsonResponse(
      request,
      { error: 'Please enter a full claim or headline (at least 8 characters) to verify.' },
      400,
    );
  }
  if (claim.length > 1000) {
    return jsonResponse(
      request,
      { error: 'Claim is too long. Please keep it under 1,000 characters.' },
      400,
    );
  }

  // Check Cloudflare Edge Cache first (viral deduplication: saves quota on trending rumors)
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  let cacheKey = null;
  if (cache) {
    try {
      cacheKey = await buildCacheKey(claim, languageCode, languageName);
      const cached = await cache.match(cacheKey);
      if (cached) {
        const cachedData = await cached.json();
        console.log(
          JSON.stringify({
            event: 'signal_check',
            status: 'cache_hit',
            lang: languageCode,
            verdict: cachedData?.verdict,
            latencyMs: Date.now() - startedAt,
          }),
        );
        return jsonResponse(request, { ...cachedData, cached: true }, 200);
      }
    } catch {
      // Cache unavailable; continue without cache
    }
  }

  // Apply per-IP rate limiting for uncached live Gemini calls
  const clientIp =
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'unknown';
  const limit = checkRateLimit(clientIp);
  if (!limit.allowed) {
    return jsonResponse(
      request,
      {
        error: `Too many verification requests. Please wait ${limit.retryAfterSec} seconds before checking another claim.`,
      },
      429,
      { 'Retry-After': String(limit.retryAfterSec) },
    );
  }

  const apiKey = String(env?.GEMINI_API_KEY ?? '').trim();
  if (!apiKey) {
    console.error(JSON.stringify({ event: 'signal_check', status: 'missing_api_key' }));
    return jsonResponse(
      request,
      {
        error:
          'Signal Check AI is not yet configured on this server. Add GEMINI_API_KEY in Cloudflare Pages environment variables.',
        code: 'MISSING_API_KEY',
      },
      503,
    );
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const prompt = buildFactCheckPrompt({
    claim,
    languageCode,
    languageName,
    contextSource,
    todayIso,
  });

  try {
    const { parsed, sources, queries, model } = await queryGemini({
      apiKey,
      envModel: String(env?.GEMINI_MODEL ?? '').trim(),
      prompt,
    });

    const rawVerdict = String(parsed.verdict ?? 'UNVERIFIED').toUpperCase().replace(/\s+/g, '_');
    const verdict = ALLOWED_VERDICTS.has(rawVerdict) ? rawVerdict : 'UNVERIFIED';

    const rawConf = String(parsed.confidence ?? 'MEDIUM').toUpperCase();
    const confidence = ALLOWED_CONFIDENCE.has(rawConf) ? rawConf : 'MEDIUM';

    const keyFindings = Array.isArray(parsed.keyFindings)
      ? parsed.keyFindings.map((item) => cleanText(item, 280)).filter(Boolean).slice(0, 5)
      : [];

    const rtl =
      typeof parsed.isRtl === 'boolean'
        ? parsed.isRtl
        : isRtlCode(languageCode);

    const result = {
      ok: true,
      claim,
      claimSummary: cleanText(parsed.claimSummary || claim, 220),
      verdict,
      verdictLabel: cleanText(parsed.verdictLabel || verdict.replace('_', ' '), 60),
      confidence,
      detectedLanguage: cleanText(
        parsed.detectedLanguage || (languageCode === 'auto' ? 'Auto' : languageName),
        60,
      ),
      languageCode,
      isRtl: rtl,
      summary: cleanText(parsed.summary, 900),
      keyFindings,
      whatsMissing: cleanText(parsed.whatsMissing || '', 500),
      sources,
      searchQueries: queries,
      grounded: sources.length > 0 || queries.length > 0,
      checkedAt: new Date().toISOString(),
      model,
      cached: false,
    };

    // Safely store in Cloudflare Edge Cache for 10 minutes (never fail response if caching fails)
    if (cache && cacheKey) {
      try {
        const toCache = new Response(JSON.stringify(result), {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'public, max-age=600',
          },
        });
        if (typeof context.waitUntil === 'function') {
          context.waitUntil(cache.put(cacheKey, toCache).catch(() => {}));
        } else {
          await cache.put(cacheKey, toCache).catch(() => {});
        }
      } catch {
        // Ignore cache write errors
      }
    }

    console.log(
      JSON.stringify({
        event: 'signal_check',
        status: 'ok',
        model,
        lang: languageCode,
        verdict,
        grounded: result.grounded,
        sourceCount: sources.length,
        latencyMs: Date.now() - startedAt,
      }),
    );

    return jsonResponse(request, result, 200);
  } catch (err) {
    const code = err?.code || 'UPSTREAM_ERROR';
    console.error(
      JSON.stringify({
        event: 'signal_check',
        status: 'error',
        code,
        lang: languageCode,
        message: err?.message || String(err),
        latencyMs: Date.now() - startedAt,
      }),
    );
    return jsonResponse(
      request,
      {
        error:
          'Signal Check could not complete live verification right now. Please try again in a moment.',
        code,
      },
      503,
    );
  }
}
