// Chromium / WebKit の独立した一時プロファイルで、端末間の往復とタッチ操作を確認する。
import { chromium, webkit, devices } from 'playwright';
import { resolve, sep } from 'node:path';
import { preview } from 'vite';
import { mkdir, stat, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { openMenu } from './reboot-navigation.mjs';

const root = resolve('.tmp/reboot-qa/mobile');
await mkdir(root, { recursive: true });
const dir = resolve('dist-reboot');
// 実機テスト用の配信を使う場合も、自動検証は別プロファイルのローカル接続で行う。
const port = process.env.REBOOT_PHONE_PORT;
if (port && !/^\d{1,5}$/.test(port)) throw Error('Invalid local port');
const workers = process.env.REBOOT_WORKERS === '1';
const url = workers
  ? 'https://baseball-sim-reboot-test.shiokara-lab.workers.dev/reboot.html'
  : 'http://127.0.0.1:' + (port || 5196) + '/reboot.html';
const desktopFile = resolve(root, 'desktop.pennant');
const results = [];
const pick = (page, label) =>
  page.getByRole('button', { name: label, exact: typeof label === 'string' }).first();
const idle = async (page) => {
  await page.locator('.r-loading,.rs-progress').waitFor({ state: 'hidden', timeout: 120000 });
  const error = page.locator('.r-error').first();
  if (await error.isVisible()) throw Error(await error.innerText());
};
async function read(page, file) {
  await pick(page, '保存したプレイを選ぶ').click();
  if (file) {
    await pick(page, 'データ管理').click();
    const payload =
      page.context().browser()?.browserType().name() === 'webkit'
        ? {
            name: 'transfer.pennant',
            mimeType: 'application/octet-stream',
            buffer: await readFile(file),
          }
        : file;
    await page.locator('input[type=file]').setInputFiles(payload);
    await idle(page);
  }
  await pick(page, 'ロード').click();
  await pick(page, file ? /^手動 \d+ 2026/ : /^自動保存 2026/).click();
  await idle(page);
}
async function backup(page, name) {
  await openMenu(page, 'セーブ');
  await pick(page, 'データ管理').click();
  const start = Date.now();
  const download = page.waitForEvent('download', { timeout: 90000 });
  void download.catch(() => {});
  await pick(page, 'エクスポート').click();
  await idle(page);
  await (await download).saveAs(name);
  await page.locator('.file-ready a').waitFor();
  const bytes = (await stat(name)).size;
  const expected = await page
    .locator('.file-ready a')
    .evaluate(async (a) => (await (await fetch(a.href)).blob()).size);
  assert.equal(bytes, expected, '保存したファイルと出力元の長さ');
  console.log('export', Date.now() - start, bytes);
}
async function inspect(type, label, device, run) {
  const profile = await type.launchPersistentContext('', { ...device, headless: true });
  const browser = profile.browser();
  const page = profile.pages()[0] ?? (await profile.newPage());
  if (!workers && !port && type === chromium)
    await page.context().route('http://127.0.0.1:5196/**', (route) => {
      const target = new URL(route.request().url());
      if (target.pathname === '/pennant-session') return route.fulfill({ status: 404 });
      const path = resolve(dir, '.' + target.pathname);
      if (target.hostname !== '127.0.0.1' || !path.startsWith(dir + sep)) return route.abort();
      return route.fulfill({ path });
    });
  const errors = [];
  page.on('requestfailed', (r) =>
    console.log('request failed', r.url().slice(0, 90), r.failure()?.errorText),
  );
  page.on('worker', (w) => console.log('worker', w.url().slice(0, 90)));
  const shot = async (name) => {
    const path = resolve(root, label + '-' + name + '.png');
    await page.screenshot({ path, scale: 'css', animations: 'disabled', timeout: 10000 });
  };
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  page.setDefaultTimeout(90000);
  await page.addInitScript(() => {
    window.starts = { bgm: 0, se: 0 };
    if (!window.AudioContext) return;
    for (const [node, key] of [
      [AudioBufferSourceNode, 'bgm'],
      [OscillatorNode, 'se'],
    ]) {
      const play = node.prototype.start;
      node.prototype.start = function (...args) {
        window.audio = this.context;
        window.starts[key]++;
        return play.apply(this, args);
      };
    }
  });
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    assert.ok(await page.evaluate(() => isSecureContext && !!crypto.subtle));
    if (workers) {
      const { PENNANT_PLAY_CODE } = JSON.parse(
        await readFile('.tmp/reboot-workers/secret.json', 'utf8'),
      );
      await page.locator('input[type=password]').fill(PENNANT_PLAY_CODE);
      await pick(page, 'ゲームを開く').click();
    }
    await page.getByLabel('シード', { exact: true }).waitFor();
    await idle(page);
    console.log(label, browser?.version());
    await run(page, shot);
    assert.deepEqual(errors, []);
    results.push(label);
  } catch (e) {
    console.error(
      label,
      errors,
      e,
      (
        await page
          .locator('body')
          .innerText({ timeout: 2000 })
          .catch(() => '-')
      ).slice(0, 300),
    );
    await shot('error').catch(() => {});
    throw e;
  } finally {
    await profile.close();
  }
}
async function phone(page, shot, label) {
  const tap = async (name) => pick(page, name).tap();
  const menu = page.getByRole('navigation', { name: 'メインメニュー' });
  const portrait = page.viewportSize();
  const landscape = { width: portrait.height, height: portrait.width };
  const fit = async (name) => {
    await page.waitForTimeout(140);
    const box = await menu.boundingBox();
    const dimensions = await page.evaluate(() => [
      innerWidth,
      innerHeight,
      document.documentElement.scrollWidth,
    ]);
    assert.ok(
      box && Math.abs(box.y + box.height - dimensions[1]) < 2,
      name + JSON.stringify({ box, dimensions }),
    );
    assert.equal(dimensions[2], dimensions[0], name);
    assert.equal(await menu.getByRole('button').count(), 5);
    await shot(name);
  };
  await shot('start');
  const started = Date.now();
  await read(page, desktopFile);
  await page.locator('.rh-home').waitFor();
  console.log('import and load', Date.now() - started);
  await fit('home');
  await page.setViewportSize(landscape);
  await fit('home-landscape');
  await page.setViewportSize(portrait);
  await menu.getByRole('button', { name: '編成' }).tap();
  await tap('野手オーダー');
  const resetOrder = async () => {
    const button = pick(page, '変更を戻す');
    assert.ok(await button.isEnabled());
    await button.evaluate((b) => b.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await button.tap();
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('button')].some(
          (b) => b.textContent.trim() === '変更を戻す' && b.disabled,
        ),
      undefined,
      { timeout: 3500 },
    );
  };
  const column = (n) => page.locator('.po-board section').nth(n).locator('.po-player');
  await fit('batters');
  const cdp = label === 'android' ? await page.context().newCDPSession(page) : null;
  async function drag(from, to, image) {
    const grip = from.locator('.po-grip');
    await page.locator('.po-board').evaluate((el) => el.scrollIntoView({ block: 'start' }));
    const center = async (locator) => {
      const box = await locator.boundingBox();
      assert.ok(box);
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const a = await center(grip);
    const mouse = page.mouse;
    async function point(type, pos) {
      if (cdp) await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pos ? [pos] : [] });
      else if (type === 'touchEnd') await mouse.up();
      else {
        await mouse.move(pos.x, pos.y);
        if (type === 'touchStart') await mouse.down();
      }
    }
    await point('touchStart', a);
    await point('touchMove', { x: a.x + 15, y: a.y + 4 });
    await page.locator('.po-floating').waitFor({ timeout: 3500 });
    await point('touchMove', await center(to));
    await page.locator('.po-board [data-over=true]').waitFor({ timeout: 3000 });
    if (image) {
      await page.waitForTimeout(400);
      assert.equal(await to.getAttribute('data-over'), 'true');
      await shot(image);
    }
    await point('touchEnd');
    await page.locator('.po-floating').waitFor({ state: 'hidden' });
    await page.waitForTimeout(380);
  }
  const key = (n, i = 0) => column(n).nth(i).getAttribute('data-player-id');
  async function exchangeDrag(n, m, j = 0) {
    const a = await key(n),
      b = await key(m, j);
    await drag(column(n).first(), column(m).nth(j));
    if (m === 0) assert.equal(await key(m, j), a);
    if (n === 0) assert.equal(await key(n), b);
    if (n !== m) {
      for (const [idx, id] of [
        [n, b],
        [m, a],
      ])
        assert.equal(
          await page
            .locator('.po-board section')
            .nth(idx)
            .locator('[data-player-id="' + id + '"]')
            .count(),
          1,
        );
    }
    await resetOrder();
    assert.equal(await key(n), a);
  }
  await exchangeDrag(0, 0, 1);
  await exchangeDrag(0, 1);
  await exchangeDrag(1, 2);
  const raisedByDrag = await key(2);
  await drag(column(2).first(), page.locator('.po-drop[data-to-first=true]'), 'single-drag');
  assert.equal(
    await page
      .locator('.po-board section')
      .nth(1)
      .locator('[data-player-id="' + raisedByDrag + '"]')
      .count(),
    1,
  );
  await resetOrder();
  assert.equal(await key(2), raisedByDrag);
  await tap('守備位置');
  const mark = (n) => column(0).nth(n).locator('.rp-position').innerText();
  const expected = [await mark(1), await mark(0)];
  await drag(column(0).first(), column(0).nth(1));
  assert.deepEqual([await mark(0), await mark(1)], expected);
  await resetOrder();
  await tap('投手オーダー');
  await exchangeDrag(0, 0, 1);
  await exchangeDrag(0, 1);
  await tap('野手オーダー');
  console.log('drag OK', label);

  await page.setViewportSize({ width: 360, height: 740 });
  await fit('small');
  await page.setViewportSize(landscape);
  await fit('order-landscape');
  await page.setViewportSize(portrait);
  await column(0).first().tap();
  await tap('守備位置');
  const position = (n) => column(0).nth(n).locator('.rp-position').innerText();
  const before = [await position(0), await position(1)];
  await column(0).nth(0).tap();
  await column(0).nth(1).tap();
  assert.deepEqual([await position(0), await position(1)], before.reverse());
  assert.equal(await page.locator('.po-summary .rp-position').innerText(), await position(0));
  await resetOrder();
  const lineup = column(0).first(),
    alternate = column(1).first();
  const incoming = await alternate.getAttribute('data-player-id');
  await lineup.tap();
  await tap('交換');
  await alternate.tap();
  assert.equal(await lineup.getAttribute('data-player-id'), incoming);
  await resetOrder();
  await tap('投手オーダー');
  await fit('pitchers');
  await column(0).first().tap();
  await tap('交換');
  const subArm = await column(1).first().getAttribute('data-player-id');
  await column(1).first().tap();
  assert.equal(await column(0).first().getAttribute('data-player-id'), subArm);
  await resetOrder();
  await tap('野手オーダー');
  await tap('詳細表示');
  const first = page.locator('.rf-order-row').first();
  await first.scrollIntoViewIfNeeded();
  await fit('order-details');
  const id = async (l) => l.getAttribute('data-player-id');
  const original = await id(first);
  const pane = async (name) => page.locator('.ux-jump').getByRole('button', { name }).tap();
  await first.locator('.rp-plate').tap();
  await tap('交換');
  await pane('控え');
  const bench = page.locator('[aria-label=一軍控え] .ru-player').first();
  const sub = await id(bench);
  await bench.locator('button').tap();
  await pane('打順');
  assert.equal(await id(first), sub);
  await resetOrder();
  assert.equal(await id(first), original);
  await tap('投手オーダー');
  const starter = page.locator('.ru-rotation .ru-player').first();
  const arm = await id(starter);
  await starter.locator('button').tap();
  await tap('交換');
  await pane('救援');
  const relief = page.locator('.ru-role .ru-player[data-target=true]').first();
  const replacement = await id(relief);
  await relief.locator('button').tap();
  await pane('先発');
  assert.notEqual(arm, replacement);
  assert.equal(await id(starter), replacement);
  await resetOrder();
  await tap('野手オーダー');
  await pane('二軍');
  const farm = page.locator('.rf-farm .ru-player').first();
  const raised = await id(farm);
  await farm.locator('button').tap();
  await page.locator('.ux-move>button').tap();
  const moved = page.locator('[aria-label=一軍控え] [data-player-id="' + raised + '"]');
  await moved.waitFor();
  await page.setViewportSize(landscape);
  await moved.scrollIntoViewIfNeeded();
  await fit('formation-landscape');
  await page.setViewportSize(portrait);
  await pane('控え');
  await moved.waitFor();
  await fit('formation');
  // OSによるタブの破棄後を再現。人数超過の下書きを確定せず復元する。
  await page.reload();
  await idle(page);
  await read(page);
  await page.getByText(/前回の編成を下書き/).waitFor();
  await tap('詳細表示');
  await pane('控え');
  await moved.waitFor();
  await resetOrder();
  await pane('二軍');
  assert.equal(await id(farm), raised);
  await openMenu(page, '補強');
  const cash = page.locator('.fm-bar input[inputmode=decimal]').first();
  await cash.fill('4321');
  await page.reload();
  await idle(page);
  await read(page);
  await page.locator('.rh-home').waitFor();
  await openMenu(page, '補強');
  assert.equal(await cash.inputValue(), '4321');
  await fit('trade');
  await openMenu(page, '選手');
  await fit('players');
  await page.locator('.rp-directory-list .rp-plate').first().tap();
  await fit('details');
  await openMenu(page, '記録');
  await tap('チーム成績');
  await checkTable(page.locator('.rc-club-stats').first(), false);
  await fit('teams');
  await openMenu(page, 'ホーム');
  await openMenu(page, '記録');
  await tap('打撃');
  await checkTable(page.locator('.ra-record-table').first(), true);
  await fit('stats');
  await openMenu(page, 'セーブ');
  await page.locator('[data-panel=audio] summary').tap();
  await tap('ミュート');
  await page.waitForTimeout(500);
  const sound = () => page.evaluate(() => ({ ...window.starts, state: window.audio?.state }));
  const quiet = await sound();
  await page.locator('[data-panel=audio] summary').tap();
  await page.locator('[data-panel=audio] summary').tap();
  assert.deepEqual(await sound(), quiet);
  await tap('消音を解除');
  if (await page.evaluate(() => !!window.AudioContext))
    await page.waitForFunction(
      (before) => window.starts.bgm > before && window.audio?.state === 'running',
      quiet.bgm,
    );
  console.log('sound', await sound());
  const lifecycle = async (name) => page.evaluate((n) => window.dispatchEvent(new Event(n)), name);
  await lifecycle('pagehide');
  await page.waitForTimeout(180);
  const paused = await sound();
  const audio = await page.evaluate(() => !!window.AudioContext);
  if (audio) assert.equal(paused.state, 'suspended');
  await lifecycle('pageshow');
  await page.waitForTimeout(300);
  const resumed = await sound();
  if (audio) {
    assert.equal(resumed.state, 'running');
    assert.ok(resumed.se > 0);
    assert.ok(resumed.bgm > 0);
    assert.equal(resumed.bgm, paused.bgm);
  } else console.log('Web Audio unavailable, tested silent fallback');
  await openMenu(page, '日程');
  await fit('schedule');
  await tap('1週間進める');
  await tap('進める');
  await page.locator('.rs-progress').waitFor();
  await lifecycle('pagehide');
  await idle(page);
  await lifecycle('pageshow');
  const when = await page.locator('.r-top > div:last-child').innerText();
  console.log('pause', when);
  assert.doesNotMatch(when, /2026-04-0[19]/);
  const path = resolve(root, label + '.pennant');
  await backup(page, path);
  await fit('system');
  await inspect(chromium, label + '-pc', { viewport: { width: 1366, height: 768 } }, async (pc) => {
    await read(pc, path);
    await pc.locator('.rh-home').waitFor();
    await openMenu(pc, '日程');
    assert.equal(await pc.locator('.r-top > div:last-child').innerText(), when);
  });
}
async function checkTable(table, vertical) {
  await table.scrollIntoViewIfNeeded();
  const diff = await table.evaluate(async (el) => {
    const cell = el.querySelector('tbody th');
    const head = el.querySelector('thead th:nth-child(2)');
    const x = cell.getBoundingClientRect().x,
      y = head.getBoundingClientRect().y;
    el.scrollLeft = 240;
    el.scrollTop = 160;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return [
      el.scrollLeft,
      el.scrollTop,
      Math.abs(x - cell.getBoundingClientRect().x),
      Math.abs(y - head.getBoundingClientRect().y),
    ];
  });
  assert.ok(
    diff[0] > 0 && (!vertical || diff[1] > 0) && diff[2] < 2 && diff[3] < 2,
    JSON.stringify(diff),
  );
}
if (!process.env.REUSE_MOBILE_SAVE)
  await inspect(chromium, 'desktop', { viewport: { width: 1440, height: 900 } }, async (page) => {
    await pick(page, '新しい球団史を始める').click();
    await idle(page);
    await openMenu(page, '日程');
    for (const target of [/キャンプ終了まで/, /オープン戦終了まで/]) {
      await pick(page, target).click();
      await pick(page, '進める').click();
      await idle(page);
    }
    await openMenu(page, 'ホーム');
    await page.locator('.rh-play').click();
    await idle(page);
    await backup(page, desktopFile);
  });
for (const [type, label, device] of [
  [chromium, 'android', 'Pixel 7'],
  [webkit, 'ios', 'iPhone 13'],
]) {
  if (process.env.PHONE && process.env.PHONE !== label) continue;
  const { defaultBrowserType, ...profile } = devices[device];
  const server =
    !workers && !port && type === webkit
      ? await preview({
          configFile: 'vite.reboot.config.ts',
          preview: { host: '127.0.0.1', port: 5196, strictPort: true },
        })
      : null;
  try {
    await inspect(type, label, profile, (page, shot) => phone(page, shot, label));
  } finally {
    await server?.close();
  }
}
console.log('OK', results);
