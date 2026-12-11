// Cloudflare Pages Function: POST /api/signal-check
// Signal Check — Signal 24 Global Verification Desk backend.
// Fetches live wire dispatches (free, sub-second) + runs a single fast Gemini
// structured JSON assessment with multi-language & RTL support, edge caching,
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

// Per-isolate sliding-window rate limiter (20 checks / 10 min per IP)
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_REQUESTS = 20;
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

function decodeXmlEntities(str = '') {
  return String(str)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .trim();
}

function extractDomain(urlStr) {
  try {
    const u = new URL(urlStr);
    return u.hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

function buildSearchQuery(claim) {
  // Strip filler punctuation and common Roman Urdu/English question words to get crisp wire search terms
  const stopwords = new Set([
    'kya', 'hai', 'hain', 'ho', 'gaya', 'gayi', 'kar', 'diya', 'diye', 'ke', 'ki', 'ka', 'ko',
    'ne', 'se', 'par', 'mein', 'me', 'ye', 'yeh', 'woh', 'wo', 'aur', 'ya', 'toh', 'bhi',
    'did', 'does', 'has', 'have', 'had', 'was', 'were', 'are', 'is', 'the', 'this', 'that',
    'been', 'being', 'from', 'with', 'about', 'into', 'today', 'really', 'true', 'false',
    'fake', 'viral', 'rumor', 'news', 'claim', 'please', 'check', 'verify', 'mukammal', 'bilkul',
  ]);
  const words = claim
    .replace(/[?"'“”‘’()[\]{},.!;:—–-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !stopwords.has(w.toLowerCase()));
  const selected = words.length >= 2 ? words.slice(0, 9) : claim.split(/\s+/).slice(0, 8);
  return selected.join(' ').trim();
}

async function fetchLiveWireDispatches(claim) {
  const query = buildSearchQuery(claim);
  if (!query || query.length < 3) return [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1800);
  try {
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Signal24-VerificationDesk/1.0 (+https://signal24.info)',
        Accept: 'application/rss+xml, application/xml, text/xml',
      },
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const items = [];
    const itemRe = /<item>([\s\S]*?)<\/item>/gi;
    let m;
    while ((m = itemRe.exec(xml)) !== null && items.length < 6) {
      const block = m[1];
      const rawTitle = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '';
      const rawLink = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || '';
      const rawDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || '';
      const sourceMatch = block.match(/<source(?:\s+url="([^"]*)")?[^>]*>([\s\S]*?)<\/source>/i);

      const publisher = cleanText(decodeXmlEntities(sourceMatch?.[2] || ''), 60);
      const sourceUrl = decodeXmlEntities(sourceMatch?.[1] || '');
      const articleLink = decodeXmlEntities(rawLink);
      let title = cleanText(decodeXmlEntities(rawTitle), 180);
      if (publisher && title.endsWith(` - ${publisher}`)) {
        title = title.slice(0, -(publisher.length + 3)).trim();
      }
      if (!title || !articleLink) continue;

      const domain = extractDomain(sourceUrl) || publisher || 'news.google.com';
      const parsedDate = rawDate ? new Date(rawDate) : null;
      const pubDate =
        parsedDate && !Number.isNaN(parsedDate.getTime())
          ? parsedDate.toISOString().slice(0, 10)
          : '';
      items.push({
        title,
        publisher: publisher || domain,
        domain,
        url: articleLink,
        pubDate,
      });
    }
    return items;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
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

async function buildCacheKey(claim, languageCode, languageName) {
  const normClaim = claim.toLowerCase().replace(/\s+/g, ' ').trim();
  const normLang = `${languageCode}:${languageName}`.toLowerCase().trim();
  const raw = new TextEncoder().encode(`v4|${normLang}|${normClaim}`);
  const digest = await crypto.subtle.digest('SHA-256', raw);
  const hash = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return new Request(`https://signal24.info/__cache/signal-check/${hash}`, { method: 'GET' });
}

function buildFactCheckPrompt({
  claim,
  languageCode,
  languageName,
  contextSource,
  todayIso,
  dispatches,
}) {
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
      ? `Channel where reader saw this claim: ${contextSource}.`
      : '';

  const dispatchBlock = dispatches.length
    ? `\nLIVE WIRE DISPATCHES RETRIEVED ON ${todayIso}:\n${dispatches
        .map((d, i) => `[${i + 1}] ${d.publisher} (${d.pubDate || todayIso}): "${d.title}"`)
        .join('\n')}\n`
    : '\nLIVE WIRE DISPATCHES: None directly matched the query terms.\n';

  return `You are a senior fact-checking editor at Signal 24 (signal24.info), an independent global newsroom ("Fast. True. First.").
Today's UTC date is ${todayIso}.

TASK:
Assess the following claim with Reuters/AP-style editorial rigor, using the live wire dispatches below alongside verified public facts.

USER CLAIM:
"""
${claim}
"""
${sourceHint}
${dispatchBlock}

VERIFICATION STANDARDS (STRICT):
1. Prioritize the LIVE WIRE DISPATCHES above when they directly address the claim (note their dates and publishers).
2. Choose ONE canonical "verdict" enum value:
   - "VERIFIED": Strongly confirmed by primary records or multiple credible wire reports.
   - "MOSTLY_TRUE": Accurate in substance, but minor detail or caveat needs clarification.
   - "MISLEADING": Contains a partial truth, outdated context, exaggeration, or omits key facts that distort the claim.
   - "FALSE": Directly contradicted by official records, established facts, or credible reporting.
   - "UNVERIFIED": Developing event, no credible corroboration found yet, or claim cannot be confirmed with available public records. NEVER guess "VERIFIED" or "FALSE" on an unconfirmed breaking rumor.
3. Choose ONE "confidence" enum value: "HIGH", "MEDIUM", or "LOW".
4. NEVER fabricate statistics, quotes, dates, or sources. Keep tone crisp, neutral, and journalistic (no lecturing, no em dashes, never mention AI or language models).
5. In "usedSourceIndexes", include ONLY the 1-based integers (e.g. [1, 3]) of LIVE WIRE DISPATCHES above that directly relate to and inform your assessment. Return [] if none of the dispatches are relevant.
6. LANGUAGE RULE: ${languageDirective}
7. Set "isRtl" to true ONLY if the output text is written in a right-to-left script (Arabic, Urdu Nastaliq, Persian, Hebrew, Pashto, Sindhi, Kurdish, Dhivehi). Set "isRtl" to false for Latin/Cyrillic/CJK/Indic/Roman Urdu scripts.

Return ONLY a valid JSON object matching this exact schema:
{
  "verdict": "VERIFIED | MOSTLY_TRUE | MISLEADING | UNVERIFIED | FALSE",
  "verdictLabel": "Localized short verdict label in the output language (e.g. Verified, Misleading, False, غلط, مضلل, Falso, Faux)",
  "confidence": "HIGH | MEDIUM | LOW",
  "detectedLanguage": "Name of the output language used (e.g. English, Urdu, Roman Urdu, Arabic, Spanish)",
  "isRtl": false,
  "claimSummary": "Clean 1-sentence restatement of the claim in the output language (max 180 chars)",
  "summary": "2 to 3 crisp journalistic sentences delivering the clear verification conclusion in the output language",
  "keyFindings": [
    "Concise verified fact or finding #1 in the output language",
    "Concise verified fact or finding #2 in the output language",
    "Concise verified fact or finding #3 in the output language"
  ],
  "whatsMissing": "1 to 2 sentences explaining missing context, caveats, or what remains unclear in the output language",
  "usedSourceIndexes": [1, 2]
}`;
}

async function callSingleGeminiModel({ apiKey, model, prompt }) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 11000);
  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const isGemini3 = /^gemini-3\./i.test(model);
    const generationConfig = {
      temperature: 0.15,
      maxOutputTokens: 2048,
      responseMimeType: 'application/json',
      ...(isGemini3 ? { thinkingConfig: { thinkingLevel: 'minimal' } } : {}),
    };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig,
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        code: `HTTP_${res.status}`,
        detail: `${model} HTTP ${res.status}: ${errText.slice(0, 180)}`,
      };
    }

    const payload = await res.json();
    const candidate = payload?.candidates?.[0];
    const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
    // Ignore internal thought parts so they never corrupt JSON extraction
    const answerParts = parts.filter((p) => !p?.thought && typeof p?.text === 'string');
    const rawText = (answerParts.length ? answerParts : parts)
      .map((p) => (typeof p?.text === 'string' ? p.text : ''))
      .join('\n')
      .trim();

    const parsed = extractJsonObject(rawText);
    if (!parsed || !parsed.summary) {
      return { ok: false, code: 'PARSE_FAILED', detail: `${model} returned unparseable JSON` };
    }

    return { ok: true, parsed, model };
  } catch (err) {
    return {
      ok: false,
      code: 'FETCH_ERROR',
      detail: `${model} error: ${err?.message || String(err)}`,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function queryGemini({ apiKey, envModel, prompt }) {
  // Fast high-RPM model first + clean backups
  const models = [
    ...new Set(
      [envModel, 'gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-flash-latest'].filter(Boolean),
    ),
  ].slice(0, 3);

  const failures = [];
  for (const model of models) {
    const attempt = await callSingleGeminiModel({ apiKey, model, prompt });
    if (attempt.ok) return attempt;
    failures.push(`${attempt.code}:${model}`);
    if (attempt.code === 'HTTP_401' || attempt.code === 'HTTP_403') {
      const err = new Error(attempt.detail);
      err.code = attempt.code;
      throw err;
    }
  }

  const err = new Error(`Verification backend failed: ${failures.join(', ')}`);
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
    return jsonResponse(request, { error: 'Invalid request format.' }, 400);
  }

  const claim = String(body?.claim ?? '').replace(/\s+/g, ' ').trim();
  const languageCode = String(body?.languageCode ?? 'auto').trim().slice(0, 32) || 'auto';
  const languageName = String(body?.languageName ?? 'Auto-Detect').trim().slice(0, 64) || 'Auto-Detect';
  const contextSource = String(body?.contextSource ?? 'other').trim().slice(0, 32);

  if (claim.length < 8) {
    return jsonResponse(
      request,
      { error: 'Please enter a complete claim, quote, or headline (at least 8 characters).' },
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

  // Check Cloudflare Edge Cache first (instant response on trending claims)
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
      // Cache unavailable; proceed directly
    }
  }

  // Apply per-IP rate limiting for uncached calls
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
      { error: 'Signal Check is temporarily unavailable. Please try again shortly.' },
      503,
    );
  }

  const todayIso = new Date().toISOString().slice(0, 10);

  try {
    // 1. Fetch live wire dispatches (free, ~300ms, never throws)
    const dispatches = await fetchLiveWireDispatches(claim);

    // 2. Run single fast structured JSON assessment
    const prompt = buildFactCheckPrompt({
      claim,
      languageCode,
      languageName,
      contextSource,
      todayIso,
      dispatches,
    });

    const { parsed, model } = await queryGemini({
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
      typeof parsed.isRtl === 'boolean' ? parsed.isRtl : isRtlCode(languageCode);

    // Map only the live wire dispatches that Gemini confirmed were directly relevant
    const usedIndices = Array.isArray(parsed.usedSourceIndexes)
      ? [...new Set(parsed.usedSourceIndexes.map((n) => Number(n)).filter((n) => Number.isInteger(n)))]
      : [];
    const sources = usedIndices
      .map((idx) => dispatches[idx - 1])
      .filter(Boolean)
      .slice(0, 5)
      .map((d) => ({
        title: d.title,
        url: d.url,
        domain: d.publisher,
      }));

    const refStamp = new Date().toISOString().replace(/[-:T]/g, '').slice(2, 12);
    const result = {
      ok: true,
      refId: `S24-${refStamp}`,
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
      grounded: sources.length > 0,
      checkedAt: new Date().toISOString(),
      cached: false,
    };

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
        // ignore cache errors
      }
    }

    console.log(
      JSON.stringify({
        event: 'signal_check',
        status: 'ok',
        model,
        lang: languageCode,
        verdict,
        wireCandidates: dispatches.length,
        sourceCount: sources.length,
        latencyMs: Date.now() - startedAt,
      }),
    );

    return jsonResponse(request, result, 200);
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'signal_check',
        status: 'error',
        code: err?.code || 'UPSTREAM_ERROR',
        lang: languageCode,
        message: err?.message || String(err),
        latencyMs: Date.now() - startedAt,
      }),
    );
    return jsonResponse(
      request,
      { error: 'Unable to complete verification at this moment. Please try again shortly.' },
      503,
    );
  }
}
