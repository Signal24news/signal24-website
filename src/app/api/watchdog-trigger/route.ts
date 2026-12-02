import { NextResponse } from 'next/server';

const REPO = process.env.GITHUB_REPO || 'Signal24news/signal24-website';
const BRANCH = process.env.GITHUB_BRANCH || 'main';
const WORKFLOW_FILE = 'breaking-watchdog.yml';

/**
 * Reliable external cron trigger for the Signal 24 Breaking News Watchdog.
 *
 * GitHub Actions throttles or drops `schedule` crons shorter than 1 hour on
 * free repositories, whereas `workflow_dispatch` runs immediately every time.
 * Point a free external scheduler (such as cron-job.org, every 20-30 minutes)
 * or Vercel Cron at:
 *   GET https://signal24.info/api/watchdog-trigger?secret=<WATCHDOG_SECRET>
 *
 * Zero Vercel build minutes are consumed; this simply triggers the GitHub
 * Actions breaking-watchdog workflow cleanly.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const suppliedSecret =
    searchParams.get('secret') ||
    request.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim() ||
    '';

  const expectedSecret = process.env.WATCHDOG_SECRET || process.env.CRON_SECRET || '';
  const ghToken = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';

  if (!expectedSecret) {
    return NextResponse.json(
      { ok: false, error: 'WATCHDOG_SECRET is not configured in Vercel environment variables.' },
      { status: 500 },
    );
  }

  if (!suppliedSecret || suppliedSecret !== expectedSecret) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  if (!ghToken) {
    return NextResponse.json(
      { ok: false, error: 'GITHUB_TOKEN is not configured in Vercel environment variables.' },
      { status: 500 },
    );
  }

  const res = await fetch(
    `https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW_FILE}/dispatches`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ghToken}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'Signal24-Watchdog-Trigger',
      },
      body: JSON.stringify({
        ref: BRANCH,
        inputs: {
          auto_publish: 'false',
        },
      }),
    },
  );

  if (!res.ok) {
    const body = await res.text();
    return NextResponse.json(
      { ok: false, status: res.status, error: body.slice(0, 400) },
      { status: 502 },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      triggered: WORKFLOW_FILE,
      ref: BRANCH,
      at: new Date().toISOString(),
    },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    },
  );
}
