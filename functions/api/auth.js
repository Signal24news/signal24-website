// Cloudflare Pages Function: GET /api/auth
// Decap CMS GitHub OAuth step 1: redirect popup to GitHub authorize URL with CSRF state cookie.

function randomHex(byteCount) {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function onRequestGet({ request, env }) {
  const clientId = String(env.GITHUB_CLIENT_ID ?? '').trim();
  if (!clientId) {
    return new Response('GITHUB_CLIENT_ID is not configured.', { status: 500 });
  }

  const state = randomHex(16);
  const url = new URL(request.url);
  const redirectUri = `${url.origin}/api/callback`;

  const authorize = new URL('https://github.com/login/oauth/authorize');
  authorize.searchParams.set('client_id', clientId);
  authorize.searchParams.set('redirect_uri', redirectUri);
  authorize.searchParams.set('scope', 'repo,user');
  authorize.searchParams.set('state', state);

  return new Response(null, {
    status: 302,
    headers: {
      Location: authorize.toString(),
      'Set-Cookie': `decap_oauth_state=${state}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600`,
      'Cache-Control': 'no-store',
    },
  });
}
