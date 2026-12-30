import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createOrigin } from '../scripts/reboot-phone-origin.ts';

test('スマホ配信は新版のビルドだけを提供し、更新後も同じURLを維持する', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'pennant-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const assets = join(dir, 'assets');
  await mkdir(assets);
  const asset = 'reboot-01234567.js';
  const file = join(dir, 'reboot.html');
  const page = '<script type="module" src="/assets/' + asset + '"></script>';
  await writeFile(file, page);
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
