import { chromium, webkit, devices } from 'playwright';
import { preview } from 'vite';
import { resolve } from 'node:path';
import { mkdir, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { openMenu } from './reboot-navigation.mjs';
const live = process.env.REBOOT_WORKERS === '1';
const base = live
  ? 'https://baseball-sim-reboot-test.shiokara-lab.workers.dev'
  : 'http://127.0.0.1:5198';
const out = resolve('.tmp/reboot-qa/slots926');
await mkdir(out, { recursive: true });
const local = live
  ? null
  : await preview({
      configFile: 'vite.reboot.config.ts',
      preview: { host: '127.0.0.1', port: 5198, strictPort: true },
    });
const backup = resolve(out, 'desktop.pennant');
async function test(engine, label, options) {
  const browser = await engine.launch({ headless: true });
  const page = await browser.newPage(options);
  const errors = [];
  const pick = (name) =>
    page.getByRole('button', { name, exact: typeof name === 'string' }).first();
  const choose = async (name) => (options.hasTouch ? pick(name).tap() : pick(name).click());
  const ready = async () => {
    await page.locator('.r-loading,.rs-progress').waitFor({ state: 'hidden' });
    const error = page.locator('.r-error').first();
    if (await error.isVisible()) throw Error(await error.innerText());
  };
  const shot = async (name) => {
    await page.evaluate(() => window.scrollTo(0, 0));
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      '画面幅',
    );
    await page.screenshot({ path: resolve(out, label + '-' + name + '.png') });
  };
  page.on('dialog', (d) => d.accept());
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.log(msg.text().slice(0, 320));
  });
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(45000);
  try {
    await page.goto(base + '/reboot.html');
    if (live) {
      const { PENNANT_PLAY_CODE } = JSON.parse(
        await readFile('.tmp/reboot-workers/secret.json', 'utf8'),
      );
      await page.locator('input[type=password]').fill(PENNANT_PLAY_CODE);
      await choose('ゲームを開く');
    }
    await page.getByLabel('シード', { exact: true }).waitFor();
    await ready();
    if (label === 'pc') {
      await choose('新しい球団史を始める');
      await page.locator('.rh-home').waitFor();
      await ready();
      await openMenu(page, 'セーブ');
      await choose(/^手動 02 空き/);
      await ready();
      await pick(/^手動 02 2026/).waitFor();
      await shot('save');
      await choose('データ管理');
      const download = page.waitForEvent('download');
      await choose('エクスポート');
      await (await download).saveAs(backup);
      await ready();
      await shot('manage');
      await choose('別の球団史を新しく作る');
      await page.locator('.rh-home').waitFor();
      await openMenu(page, 'セーブ');
      await choose('ロード');
      await pick(/^手動 01 空き/).waitFor();
      await choose(/^手動 02 2026/);
      await choose(/に保存して切り替え/);
      await page.locator('.rh-home').waitFor();
      await openMenu(page, 'セーブ');
      await pick(/^手動 01 2026/).waitFor();
      await choose('データ管理');
      await choose(/^復旧用 /);
      await choose('直前の自動保存を復旧');
      await page.locator('.rh-home').waitFor();
    } else {
      await choose('保存したプレイを選ぶ');
      await choose('データ管理');
      await page
        .locator('input[type=file]')
        .setInputFiles({
          name: 'desktop.pennant',
          mimeType: 'application/octet-stream',
          buffer: await readFile(backup),
        });
      await pick(/^手動 01 2026/).waitFor();
      await ready();
      await choose('ロード');
      await shot('load');
      await choose(/^手動 01 2026/);
      await page.locator('.rh-home').waitFor();
      await openMenu(page, 'セーブ');
      await choose(/^手動 03 空き/);
      await ready();
      await pick(/^手動 03 2026/).waitFor();
      await shot('save');
      await page.setViewportSize({ width: 844, height: 390 });
      await choose('データ管理');
      await shot('landscape');
      await choose(/^手動 03 /);
      await choose('削除');
      await ready();
      await choose('ロード');
      await pick(/^手動 03 空き/).waitFor();
    }
    await page.reload();
    await choose(/^続きから/);
    await page.locator('.rh-home').waitFor();
    await ready();
    assert.deepEqual(errors, []);
    console.log(label, browser.version(), 'OK');
  } catch (e) {
    console.log((await page.locator('body').innerText()).slice(0, 450), errors);
    await page.screenshot({ path: resolve(out, label + '-error.png') });
    throw e;
  } finally {
    await browser.close();
  }
}
try {
  if (!process.env.IOS_ONLY) await test(chromium, 'pc', { viewport: { width: 1366, height: 880 } });
  if (!process.env.IOS_ONLY) await test(chromium, 'android', devices['Pixel 7']);
  await test(webkit, 'ios', devices['iPhone 13']);
} finally {
  await local?.close();
}
