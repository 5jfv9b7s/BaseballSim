// BUILD と FILES は新版ビルド時に挿入する。認証ページ、Cookie、セーブは一切保存しない。
const prefix = 'pennant-offline-v1-';
const generation = prefix + BUILD;
const statusCache = 'pennant-validation-v1';
const stamp = '/last-online-at';
const maxAge = 7 * 24 * 3600 * 1000;
const session = '/pennant-session';
const entry = '/reboot.html';
const onlineOnly = { credentials: 'same-origin', cache: 'no-store', redirect: 'error' };

async function validate() {
  const cache = await caches.open(statusCache);
  const signal = new AbortController();
  const timer = setTimeout(() => signal.abort(), 4500);
  try {
    const result = await fetch(session, { ...onlineOnly, signal: signal.signal });
    if (result.status === 204) {
      await cache.put(stamp, new Response(String(Date.now())));
      return 'online';
    }
    if (result.status === 403 || result.status === 401) {
      await cache.delete(stamp);
      return 'denied';
    }
  } catch {
    // 到達不能な場合のみ、期限内の端末で直近の完全な版を使う。
  } finally {
    clearTimeout(timer);
  }
  return (await permitted()) ? 'offline' : 'expired';
}

async function permitted() {
  const saved = await (await caches.open(statusCache)).match(stamp);
  if (!saved) return false;
  const age = Date.now() - Number(await saved.text());
  return age >= 0 && age < maxAge;
}

async function checked(path) {
  const response = await fetch(path, onlineOnly);
  if (response.status !== 200) throw Error('素材取得に失敗');
  const body = await response.arrayBuffer();
  const bytes = await crypto.subtle.digest('SHA-256', body);
  const hash = Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('');
  if (hash !== FILES.get(path)) throw Error('更新中のため保留');
  // キャッシュキーもヘッダーも新規に作る。サーバーの認証応答は保存しない。
  return new Response(body, {
    headers: {
      'Content-Type': response.headers.get('Content-Type') || 'application/octet-stream',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'same-origin',
    },
  });
}

self.addEventListener('install', (event) =>
  event.waitUntil(
    (async () => {
      if ((await validate()) !== 'online') throw Error('認証が必要です');
      const cache = await caches.open(generation);
      const paths = [...FILES.keys()];
      try {
        // 全件の検証が済むまで新しい版は待機させる。強制切替はしない。
        for (let i = 0; i < paths.length; i += 3) {
          await Promise.all(
            paths.slice(i, i + 3).map(async (path) => cache.put(path, await checked(path))),
          );
        }
      } catch (error) {
        await caches.delete(generation);
        throw error;
      }
    })(),
  ),
);

self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith(prefix) && key !== generation) await caches.delete(key);
      await self.clients.claim();
    })(),
  ),
);

async function status() {
  const cache = await caches.open(generation);
  const keys = new Set((await cache.keys()).map((k) => new URL(k.url).pathname));
  return [...FILES.keys()].every((path) => keys.has(path));
}

self.addEventListener('message', (event) => {
  const reply = (value) => event.ports[0]?.postMessage(value);
  event.waitUntil(
    (async () => {
      if (event.data === 'verify') {
        reply(await validate());
      } else if (event.data === 'status') {
        reply({ ready: (await status()) && (await permitted()) });
      } else if (event.data === 'restart') {
        const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        if (tabs.some((c) => c.id !== event.source?.id)) return reply('tabs');
        if (!(await permitted()) || !(await status())) return reply('missing');
        reply('ok');
        await self.skipWaiting();
      } else if (event.data === 'repair') {
        if ((await validate()) !== 'online') return reply('missing');
        const cache = await caches.open(generation);
        for (const path of FILES.keys())
          if (!(await cache.match(path))) await cache.put(path, await checked(path));
        reply('ok');
      }
    })().catch(() => reply('missing')),
  );
});

function unavailable(message) {
  return new Response(
    '<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ペナントレース</title><body style="background:#0a2033;color:white;padding:10%;font:16px system-ui"><h1>ペナントレース</h1><p>' +
      message +
      '</p><a style="color:#ffda86" href="/reboot.html">通信を確認して再起動</a></body></html>',
    {
      status: 503,
      headers: { 'Content-Type': 'text/html;charset=utf-8', 'Cache-Control': 'no-store' },
    },
  );
}

async function serve(request, path, navigation) {
  if (navigation) {
    const mode = await validate();
    if (mode === 'denied') return fetch(request, { cache: 'no-store' });
    if (mode === 'expired')
      return unavailable('オンラインで再認証してください。セーブは端末内に残ります。');
    if (!(await status())) {
      if (mode === 'offline') return unavailable('オフライン用のデータが不足しています。');
      // ブラウザーがキャッシュを消去した場合、ネットワーク版を一式読み直す。
      await self.registration.unregister();
      return Response.redirect(new URL(entry, self.location.origin));
    }
  } else if (!(await permitted())) return fetch(request);
  const hit = await (await caches.open(generation)).match(path);
  return hit || checked(path);
}
self.addEventListener('fetch', (event) => {
  const req = event.request,
    url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.search) return;
  const navigation = req.mode === 'navigate' && (url.pathname === '/' || url.pathname === entry);
  if (!navigation && !FILES.has(url.pathname)) return;
  event.respondWith(
    serve(req, navigation ? entry : url.pathname, navigation).catch(() =>
      navigation
        ? unavailable('接続できません。保存データは削除せずに再度開いてください。')
        : Response.error(),
    ),
  );
});
