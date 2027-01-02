import worker from '../scripts/reboot-workers.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createOrigin, installFiles } from '../scripts/reboot-phone-origin.ts';

test('スマホ配信は新版のビルドだけを提供し、更新後も同じURLを維持する', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'pennant-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const assets = join(dir, 'assets');
  await mkdir(assets);
  const asset = 'reboot-01234567.js';
  const file = join(dir, 'reboot.html');
  const page = '<script type="module" src="/assets/' + asset + '"></script>';
  await writeFile(file, page);
  for (const name of Object.keys(installFiles)) await writeFile(join(dir, name), 'pwa');
  await writeFile(join(assets, asset), 'ok');
  await writeFile(join(assets, 'reboot-01234567.js.map'), 'source');
  await writeFile(join(dir, 'index.html'), 'old');
  const { server, refresh } = createOrigin(dir);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = 'http://127.0.0.1:' + address.port;
  const visit = (path: string) => fetch(base + path);
  assert.equal(await (await visit('/reboot.html')).text(), page);
  assert.equal(await (await visit('/assets/' + asset)).text(), 'ok');
  for (const path of [
    '/assets/',
    '/index.html',
    '/package.json',
    '/src/reboot/main.tsx',
    '/@vite/client',
    '/assets/' + asset + '.map',
    '/assets/%2e%2e%2findex.html',
  ]) {
    assert.equal((await visit(path)).status, 404, path);
  }
  assert.equal((await fetch(base + '/reboot.html', { method: 'POST' })).status, 405);
  await writeFile(file, '<script type="module" src="/src/reboot/main.tsx"></script>');
  assert.throws(refresh);
  assert.equal(await (await visit('/reboot.html')).text(), page);
  await writeFile(file, page + 'new');
  refresh();
  assert.equal(await (await visit('/reboot.html')).text(), page + 'new');
});

test('固定URLの認証確認・アプリ素材・更新コードに秘密を含めない', async () => {
  const origin = 'https://test.invalid';
  const code = crypto.randomUUID();
  const env = { PENNANT_PLAY_CODE: code, ASSETS: { fetch: async () => new Response('ok') } };
  const call = (path: string, options?: RequestInit) =>
    worker.fetch(new Request(origin + path, options), env);
  const login = await call('/unlock', {
    method: 'POST',
    headers: { origin },
    body: new URLSearchParams({ code }),
  });
  assert.equal(login.status, 303);
  const cookie = login.headers.get('Set-Cookie')!;
  assert.match(cookie, /HttpOnly/);
  assert.ok(!cookie.includes(code));
  for (const key of ['pennant-session', ...Object.keys(installFiles)]) {
    const path = '/' + key;
    assert.equal((await call(path)).status, 403);
    const valid = await call(path, { headers: { Cookie: cookie.split(';')[0]! } });
    assert.equal(valid.status, key === 'pennant-session' ? 204 : 200);
    assert.equal(valid.headers.has('Set-Cookie'), false);
    assert.match(valid.headers.get('cache-control')!, /no-store/);
    assert.equal(await valid.text(), key === 'pennant-session' ? '' : 'ok');
  }
  assert.equal((await call('/pennant-sw.js.map')).status, 404);
});
