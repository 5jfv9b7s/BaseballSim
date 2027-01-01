// Chromium / WebKit の独立した一時プロファイルで、端末間の往復とタッチ操作を確認する。
import { chromium, webkit, devices } from 'playwright';
import { resolve, sep } from 'node:path';
import { preview } from 'vite';
import { mkdir, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { openMenu } from './reboot-navigation.mjs';

const root = resolve('.tmp/reboot-qa/field');
await mkdir(root, { recursive: true });
const dir = resolve('dist-reboot');
// 実機テスト用の配信を使う場合も、自動検証は別プロファイルのローカル接続で行う。
const port = process.env.REBOOT_PHONE_PORT;
if (port && !/^\d{1,5}$/.test(port)) throw Error('Invalid local port');
const workers = process.env.REBOOT_WORKERS === '1';
const url = workers
  ? 'https://baseball-sim-reboot-test.shiokara-lab.workers.dev/reboot.html'
  : 'http://127.0.0.1:' + (port || 5196) + '/reboot.html';
const desktopFile = resolve(process.env.BACKUP_FILE ?? '.tmp/reboot-qa/mobile/desktop.pennant');
const results = [];
const pick = (page, label) =>
  page.getByRole('button', { name: label, exact: typeof label === 'string' }).first();
const idle = async (page) => {
  await page.locator('.r-loading,.rs-progress').waitFor({ state: 'hidden', timeout: 360000 });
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
async function inspect(type, label, device, run) {
  const profile = await type.launchPersistentContext('', { ...device, headless: true });
  const browser = profile.browser();
  const page = profile.pages()[0] ?? (await profile.newPage());
  if (!workers && !port && type === chromium)
    await page.context().route('http://127.0.0.1:5196/**', (route) => {
      const target = new URL(route.request().url());
      const path = resolve(dir, '.' + target.pathname);
      if (target.hostname !== '127.0.0.1' || !path.startsWith(dir + sep)) return route.abort();
      return route.fulfill({ path });
    });
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'info') console.log(m.text().slice(0, 85));
  });
  await page.addInitScript(() => {
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', (e) => {
          if (e.data.kind === 'transfer-progress' || !e.data.kind)
            console.info(e.data.kind ?? 'end', e.data.done, e.data.total);
        });
      }
    };
  });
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
  page.setDefaultTimeout(60000);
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
  const tap = (name) => pick(page, name).tap();
  if (process.env.USE_BACKUP) await read(page, desktopFile);
  else {
    await tap('新しい球団史を始める');
    await idle(page);
  }
  const training = async () => {
    await openMenu(page, 'チーム');
    await tap('育成・練習');
    await page.locator('.rt-list').waitFor();
  };
  await training();
  const checks = page.locator('.rt-list input');
  await checks.first().tap();
  await checks.nth(1).tap();
  await tap('休養');
  await idle(page);
  await tap('投手');
  await tap('二軍');
  await tap('全選択');
  await tap('おまかせ');
  await idle(page);
  assert.ok((await page.locator('.rt-list tbody').innerText()).includes('自動・'));
  await shot('practice');
  await page.reload();
  await idle(page);
  await read(page);
  await training();
  for (const i of [0, 1])
    assert.equal(
      await page.locator('.rt-list tbody tr').nth(i).locator('td').first().innerText(),
      '休養',
    );
  await openMenu(page, '日程');
  await page.evaluate(() => {
    const old = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function () {
      if (this.matches('.rs-progress')) throw Error('QA 描画例外');
      return old.call(this);
    };
  });
  await tap(process.env.USE_BACKUP ? '今季終了まで' : /キャンプ終了まで/);
  await tap('進める');
  await page.locator('.rt-recover').waitFor();
  await shot('recovery');
  await tap('ホームを開く');
  await page.locator('.rh-home').waitFor();
  console.log(label, 'training / restore / error fallback OK');
}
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
