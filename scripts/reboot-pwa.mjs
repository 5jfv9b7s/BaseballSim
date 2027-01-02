// 本番用ビルドを使用。更新の破損と世代交代はループバック内だけで再現する。
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdir, readFile, mkdtemp } from 'node:fs/promises';
import { chromium, webkit, devices } from 'playwright';
import { readBuild } from './reboot-phone-origin.ts';
import { openMenu } from './reboot-navigation.mjs';
const live = process.env.REBOOT_WORKERS === '1';
const dir = resolve('.tmp/reboot-qa', live ? 'pwa-live' : 'pwa');
await mkdir(dir, { recursive: true });
const sha = (b) => createHash('sha256').update(b).digest('hex');
function host() {
  const { html, assets } = readBuild('dist-reboot');
  const second = Buffer.from(
    html.toString().replace('<html lang="ja">', '<html lang="ja" data-build="2">'),
  );
  const source = assets.get('/pennant-sw.js').body.toString();
  const state = { phase: 'first' };
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    const phase = state.phase;
    if (phase === 'down') return res.writeHead(503).end();
    if (path === '/pennant-session') return res.writeHead(phase === 'denied' ? 403 : 204).end();
    if (phase === 'denied') return res.writeHead(403).end('Access denied');
    const resource = assets.get(path);
    if (!resource && path !== '/reboot.html') return res.writeHead(404).end();
    let body = resource?.body ?? (phase === 'second' ? second : html);
    if (phase === 'broken' || phase === 'second') {
      if (path === '/pennant-sw.js')
        body = Buffer.from(
          source
            .replace(sha(html), sha(second))
            .replace(/const BUILD = "[a-f0-9]+"/, 'const BUILD = "' + sha(phase) + '"'),
        );
    }
    res.writeHead(200, {
      'Content-Type': resource?.type ?? 'text/html;charset=utf-8',
      'Cache-Control': 'private, no-store',
    });
    res.end(body);
  });
  return { server, state };
}
async function test(label, engine, opts) {
  const { server, state } = host();
  if (!live) await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const url =
    (live
      ? 'https://baseball-sim-reboot-test.shiokara-lab.workers.dev'
      : 'http://127.0.0.1:' + server.address().port) + '/reboot.html';
  const app = label.endsWith('-app');
  const folder = app ? await mkdtemp(join(tmpdir(), 'pennant-standalone-')) : '';
  const launch = () =>
    engine.launchPersistentContext(folder, {
      channel: 'chrome',
      headless: true,
      args: ['--app=' + url],
      ...opts,
      deviceScaleFactor: 1,
    });
  const browser = app ? null : await engine.launch({ headless: true });
  let ctx = app ? await launch() : await browser.newContext({ ...opts, deviceScaleFactor: 1 });
  let page;
  const errors = [];
  const open = async () => {
    if (app) {
      const deadline = Date.now() + 40000;
      while (!ctx.pages().some((p) => p.url() === url) && Date.now() < deadline)
        await new Promise((done) => setTimeout(done, 150));
      page = ctx.pages().find((p) => p.url() === url);
      assert.ok(page, 'Chromeアプリの起動失敗');
    } else page = await ctx.newPage();
    page.setDefaultTimeout(55000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => d.accept());
    if (app) {
      await page.waitForURL(url, { waitUntil: 'domcontentloaded' });
      assert.ok(await page.evaluate(() => matchMedia('(display-mode:standalone)').matches));
    } else await page.goto(url, { waitUntil: 'domcontentloaded' });
  };
  const pick = (name) =>
    page.getByRole('button', { name, exact: typeof name === 'string' }).first();
  const press = (name) => (opts.hasTouch ? pick(name).tap() : pick(name).click());
  const idle = async () => {
    await page.locator('.rs-progress,.r-loading').waitFor({ state: 'hidden', timeout: 150000 });
    if (await page.locator('.r-error').count())
      throw Error(await page.locator('.r-error').first().innerText());
  };
  async function shot(name) {
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      '横あふれ ' + name,
    );
    await page.screenshot({ path: resolve(dir, label + '-' + name + '.png'), scale: 'css' });
  }
  try {
    await open();
    if (live) {
      for (const path of [
        '/pennant-session',
        '/pennant-sw.js',
        '/pennant.webmanifest',
        '/pennant-192.png',
      ])
        assert.equal((await ctx.request.get(new URL(path, url).href)).status(), 403, path);
      const { PENNANT_PLAY_CODE } = JSON.parse(
        await readFile('.tmp/reboot-workers/secret.json', 'utf8'),
      );
      await page.locator('input[type=password]').fill(PENNANT_PLAY_CODE);
      await press('ゲームを開く');
    }
    await page.getByLabel('シード', { exact: true }).waitFor();
    await idle();
    console.log(
      label,
      ctx.browser().version(),
      'secure, SW',
      await page.evaluate(() => [isSecureContext, !!navigator.serviceWorker]),
    );
    await page.waitForFunction(() => !!navigator.serviceWorker?.controller);
    const keys = await page.evaluate(async () => {
      const names = await caches.keys();
      const cache = await caches.open(names.find((n) => n.startsWith('pennant-offline-')));
      const paths = [];
      for (const k of await cache.keys()) {
        const r = await cache.match(k);
        if (
          k.headers.has('cookie') ||
          k.headers.has('authorization') ||
          k.url.includes('?') ||
          r.headers.has('set-cookie') ||
          r.headers.has('authorization')
        )
          throw Error('認証情報混入');
        paths.push(new URL(k.url).pathname);
      }
      return paths.sort();
    });
    const { assets } = readBuild('dist-reboot');
    assert.deepEqual(
      keys,
      ['/reboot.html', ...[...assets.keys()].filter((p) => p !== '/pennant-sw.js')].sort(),
    );
    if (label === 'pc') {
      const cdp = await ctx.newCDPSession(page);
      const check = await cdp.send('Page.getAppManifest');
      assert.ok(check.data && !check.errors.some((e) => e.critical));
      const install = await cdp.send('Page.getInstallabilityErrors');
      assert.deepEqual(install.installabilityErrors, []);
      assert.equal(JSON.parse(check.data).display, 'standalone');
      console.log('manifest', JSON.parse(check.data).display, install);
    }
    console.log(label, 'cache', keys.length);
    await press('新しい球団史を始める');
    await page.locator('.rh-home').waitFor();
    await idle();
    await shot('camp');
    if (opts.hasTouch) {
      await page.setViewportSize({ width: opts.viewport.height, height: opts.viewport.width });
      await shot('landscape');
      await page.setViewportSize(opts.viewport);
    }
    if (app) await ctx.close();
    else await page.close();
    state.phase = 'down';
    if (app) ctx = await launch();
    // Windows WebKit の setOffline は Service Worker に届く前に遷移を遮断する。
    // ローカルでは配信元の全リクエストに503を返す。実配信WebKitはオンラインで確認。
    if (engine === chromium && !app) await ctx.setOffline(true);
    else console.log(label, live ? 'live online' : 'origin unavailable (503)');
    await open();
    await press(/^続きから/);
    await idle();
    for (const [name, date] of [
      [/キャンプ終了まで/, '2026-03-01'],
      [/オープン戦終了まで/, '2026-04-01'],
    ]) {
      await press(name);
      await press('進める');
      await idle();
      await page.locator('time#schedule-date[datetime="' + date + '"]').waitFor();
      if (date.endsWith('03-01')) {
        await pick(/キャンプ結果/).waitFor();
        await shot('exhibition');
      } else await pick(/オープン戦の結果/).waitFor();
      console.log(label, engine === webkit && live ? 'online' : 'offline', date);
    }
    await press(/今日の試合へ/);
    await idle();
    const when = () => page.locator('#schedule-date').getAttribute('datetime');
    const saved = await when();
    assert.equal(saved, '2026-04-02');
    await page.reload();
    await press(/^続きから/);
    await idle();
    assert.equal(await when(), saved);
    await openMenu(page, '記録');
    await press(/個人指標・WAR/);
    const frozen = await page
      .locator('.rm-scroll')
      .first()
      .evaluate((el) => {
        const cell = el.querySelector('tbody th');
        const before = cell.getBoundingClientRect().left;
        el.scrollLeft = 180;
        const delta = cell.getBoundingClientRect().left - before;
        const moved = el.scrollLeft;
        el.scrollLeft = 0;
        return { moved, delta };
      });
    if (opts.hasTouch)
      assert.ok(frozen.moved > 0 && Math.abs(frozen.delta) < 2, JSON.stringify(frozen));
    await page.locator('.rm tbody th button').first().click();
    const detail = page.locator('dialog[open]').last();
    await detail.getByRole('button', { name: '総合評価' }).click();
    await detail.locator('.rm').first().waitFor();
    await shot('analysis');
    await detail.getByRole('button', { name: '一覧へ戻る' }).click();
    await openMenu(page, 'セーブ');
    await shot('system');
    await press('データ管理');
    await page.locator('.r-storage').waitFor();
    console.log(label, 'reopen, advanced and storage OK');
    state.phase = 'first';
    if (engine === chromium && !app) await ctx.setOffline(false);
    if (!live && label === 'pc') {
      await page.waitForTimeout(800);
      const cacheId = () =>
        page.evaluate(async () =>
          (await caches.keys()).filter((k) => k.startsWith('pennant-offline-')),
        );
      const first = await cacheId();
      state.phase = 'broken';
      await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.ready;
        await reg.update();
        const w = reg.installing;
        if (w)
          await new Promise((ok) =>
            w.addEventListener('statechange', () => {
              if (w.state === 'redundant') ok();
            }),
          );
      });
      assert.deepEqual(await cacheId(), first);
      const secondTab = await ctx.newPage();
      await secondTab.goto(url);
      state.phase = 'second';
      await press('更新を確認');
      await press('更新して再起動');
      await page.getByText(/ほかのタブやアプリを閉じて/).waitFor();
      assert.equal(await page.locator('html').getAttribute('data-build'), null);
      await secondTab.close();
      await press('更新して再起動');
      await page.locator('html[data-build="2"]').waitFor();
      await press(/^続きから/);
      await idle();
      assert.equal(await when(), saved);
      assert.equal((await cacheId()).length, 1);
      assert.notDeepEqual(await cacheId(), first);
      console.log(label, 'broken, two tabs, restart, save inheritance OK');
      await page.evaluate(async () => {
        await (
          await caches.open('pennant-validation-v1')
        ).put('/last-online-at', new Response('1'));
      });
      state.phase = 'down';
      await page.reload();
      await page.getByText(/オンラインで再認証/).waitFor();
      state.phase = 'second';
      await page.reload();
      await press(/^続きから/);
      await idle();
      assert.equal(await when(), saved);
      state.phase = 'denied';
      await page.reload();
      await page.getByText('Access denied').waitFor();
      state.phase = 'down';
      await page.reload();
      await page.getByText(/オンラインで再認証/).waitFor();
      console.log(label, 'expired, revalidated, revoked OK');
    }
    assert.deepEqual(errors, []);
    console.log(label, 'PASS');
  } catch (e) {
    console.error(
      label,
      errors,
      await page
        ?.locator('body')
        .innerText({ timeout: 2000 })
        .then((s) => s.slice(0, 240))
        .catch(() => '-'),
    );
    if (page && !page.isClosed())
      await page
        .screenshot({ path: resolve(dir, label + '-error.png'), timeout: 4000 })
        .catch(() => {});
    throw e;
  } finally {
    await ctx.close();
    await browser?.close();
    server.close();
  }
}
if (process.env.APP_MODE) {
  assert.ok(!live);
  if (!process.env.PHONE)
    await test('chrome-app', chromium, { viewport: { width: 1366, height: 800 } });
  await test('phone-app', chromium, { viewport: { width: 412, height: 839 }, hasTouch: true });
} else
  for (const args of [
    ['pc', chromium, { viewport: { width: 1366, height: 800 } }],
    ['android', chromium, devices['Pixel 7']],
    ['ios', webkit, devices['iPhone 13']],
  ]) {
    if (!process.env.PWA_TARGET || process.env.PWA_TARGET.includes(args[0])) await test(...args);
  }
