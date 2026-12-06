// Cloudflare Pages Function: GET /api/callback
// Decap CMS GitHub OAuth step 2: exchange code for token and hand it back via postMessage.

function getCookie(cookieHeader, name) {
  if (!cookieHeader) return undefined;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return rest.join('=');
  }
  return undefined;
}

function errorPage(message) {
  const safe = String(message).replace(/</g, '&lt;');
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>Sign-in error</title></head>
<body style="font-family: system-ui; padding: 24px; color: #0F0F0F;">
<h1 style="color:#E53935">Sign-in failed</h1>
<p>${safe}</p>
<p><a href="/admin">Back to /admin</a></p>
<script>
(function() {
  if (window.opener) {
    window.opener.postMessage('authorization:github:error:' + JSON.stringify({ message: ${JSON.stringify(message)} }), '*');
  }
})();
</script>
</body></html>`;
  return new Response(html, {
    status: 400,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');

  const clientId = String(env.GITHUB_CLIENT_ID ?? '').trim();
  const clientSecret = String(env.GITHUB_CLIENT_SECRET ?? '').trim();

  if (!clientId || !clientSecret) {
    return errorPage('GitHub OAuth env vars (GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET) are not configured on the server.');
  }
  if (!code) return errorPage('Missing "code" query parameter from GitHub.');

  const stateCookie = getCookie(request.headers.get('Cookie'), 'decap_oauth_state');
  if (!stateCookie || !state || stateCookie !== state) {
    return errorPage('OAuth state mismatch - possible CSRF, please try logging in again.');
  }

  let token;
  try {
    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'signal24-cms-oauth',
      },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
      }),
    });

    if (!tokenRes.ok) {
      const text = await tokenRes.text();
      return errorPage(`GitHub returned ${tokenRes.status}: ${text.slice(0, 300)}`);
    }
    const data = await tokenRes.json();
    if (!data.access_token) {
      return errorPage(`GitHub did not return a token: ${data.error_description ?? data.error ?? 'unknown error'}`);
    }
    token = data.access_token;
  } catch (err) {
    return errorPage(`Failed to reach GitHub: ${err?.message || err}`);
  }

  const payload = JSON.stringify({ token, provider: 'github' });
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>Signing in...</title></head>
<body style="font-family: system-ui; padding: 24px; color: #0F0F0F;">
<p>Authentication successful. Finishing sign-in...</p>
<script>
(function() {
  if (!window.opener) {
    document.body.innerHTML += '<p>No opener window. Please retry from /admin.</p>';
    return;
  }
  function receive(ev) {
    if (!ev || ev.source !== window.opener) return;
    window.opener.postMessage(
      'authorization:github:success:' + ${JSON.stringify(payload)},
      ev.origin || '*'
    );
    setTimeout(function () { window.close(); }, 800);
  }
  window.addEventListener('message', receive, false);
  window.opener.postMessage('authorizing:github', '*');
})();
</script>
</body></html>`;

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Set-Cookie': 'decap_oauth_state=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0',
      'Cache-Control': 'no-store',
    },
  });
}
