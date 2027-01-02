type Env = {
  ASSETS: { fetch: (request: Request) => Promise<Response> };
  PENNANT_PLAY_CODE?: string;
};

const cookie = '__Host-pennant-test';
const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
};
const page = (error = false) =>
  new Response(
    `<!doctype html>
<html lang="ja">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ペナントレース | テスト版</title>
<style>
  body { margin:0; min-height:100dvh; display:grid; place-items:center; background:#0a2033; color:#fff; font:16px system-ui }
  form { width:min(86vw,380px); border-top:3px solid #56d7d7; padding:18px 0 }
  h1 { font-size:24px; margin:0 0 24px }
  input, button { width:100%; font:inherit; padding:12px; box-sizing:border-box; margin-top:10px; border:0 }
  button { background:#ffd478; color:#0a2033; font-weight:bold; cursor:pointer }
  p { color:#ffd478 }
</style>
<form method="post" action="/unlock">
  <h1>ペナントレース　テスト版</h1>
  <label>アクセスコード<input name="code" type="password" autocomplete="current-password" required maxlength="64"></label>
  ${error ? '<p role="alert">アクセスコードを確認してください。</p>' : ''}
  <button>ゲームを開く</button>
</form>
</html>`,
    {
      status: error ? 403 : 200,
      headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
    },
  );

// 入力したコードをURL・Cookieに残さず、同じブラウザーからの再訪だけを許可する。
async function session(code: string) {
  const bytes = new TextEncoder().encode('pennant-worker-session:' + code);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

export default {
  async fetch(request: Request, env: Env) {
    const code = env.PENNANT_PLAY_CODE;
    if (!code) return new Response('Unavailable', { status: 503, headers });
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === '/unlock' && request.method === 'POST') {
      if (
        request.headers.get('Origin') !== url.origin ||
        !request.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded') ||
        Number(request.headers.get('Content-Length')) > 512
      )
        return page(true);
      const input = new URLSearchParams(await request.text()).get('code')?.trim();
      if (!input || (await session(input)) !== (await session(code))) return page(true);
      return new Response(null, {
        status: 303,
        headers: {
          ...headers,
          Location: '/reboot.html',
          'Set-Cookie':
            cookie +
            '=' +
            (await session(code)) +
            '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=2592000',
        },
      });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD')
      return new Response(null, { status: 405, headers });
    const entry = path === '/' || path === '/reboot.html';
    const check = path === '/pennant-session';
    const install = /^\/pennant(?:-sw\.js|\.webmanifest|-(?:180|192|512)\.png)$/.test(path);
    if (!entry && !check && !install && !/^\/assets\/[\w-]+-[\w-]{8}\.(js|css|mp3|svg)$/.test(path))
      return new Response(null, { status: 404, headers });
    const auth = request.headers.get('Cookie')?.split(/; */) ?? [];
    if (!auth.includes(cookie + '=' + (await session(code))))
      return entry ? page() : new Response(null, { status: 403, headers });
    // 有効なCookieの確認だけを行い、レスポンスに認証情報を含めない。
    if (check) return new Response(null, { status: 204, headers });
    if (path === '/')
      return new Response(null, { status: 302, headers: { ...headers, Location: '/reboot.html' } });

    const asset = await env.ASSETS.fetch(request);
    const response = new Response(asset.body, asset);
    for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
    return response;
  },
};
