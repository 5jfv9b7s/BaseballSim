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
const out = resolve('.tmp/reboot-qa/metrics928');
await mkdir(out, { recursive: true });
const local = live
  ? null
  : await preview({
      configFile: 'vite.reboot.config.ts',
      preview: { host: '127.0.0.1', port: 5198, strictPort: true },
    });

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
  page.setDefaultTimeout(120000);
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
    await choose('新しい球団史を始める');
    await page.locator('.rh-home').waitFor();
    await ready();

    const advance = async (name) => {
      await choose(name);
      await choose('進める');
      await ready();
    };
    await openMenu(page, '年間行事');
    await advance(/キャンプ終了まで/);
    await advance(/オープン戦終了まで/);
    await openMenu(page, '日程');
    await advance(/1週間進める/);
    await page.reload();
    await choose(/^続きから/);
    await page.locator('.rh-home').waitFor();
    await ready();
    await openMenu(page, '記録');
    await choose(/個人指標・WAR/);
    const ranking = page.locator('.rm').first();
    const entries = ranking.locator('tbody tr');
    await entries.first().waitFor();
    assert.equal(await entries.count(), 32);
    await ranking.scrollIntoViewIfNeeded();
    const capture = async (name) => {
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        '画面幅',
      );
      await page.screenshot({ path: resolve(out, label + '-' + name + '.png') });
    };
    await capture('rank');
    await ranking.getByRole('button', { name: /^WAR/ }).first().click();
    assert.equal(await ranking.locator('[aria-sort=ascending]').count(), 1);
    await entries.first().locator('th button').click();
    const detail = page.locator('dialog[open]').last();
    await detail.getByRole('button', { name: '総合評価' }).click();
    await detail.locator('.rm').evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await capture('war');
    for (const name of ['投球', '守備', '走塁', '勝負', '打球'])
      await detail.locator('.rm-groups').getByText(name, { exact: true }).click();
    await detail.getByRole('button', { name: '一覧へ戻る' }).click();
    await choose(/記録メニュー/);
    await choose(/チーム指標・戦力比較/);
    assert.equal(await entries.count(), 12);
    await ranking.scrollIntoViewIfNeeded();
    await capture('teams');
    await choose('二軍');
    await entries.first().waitFor();
    assert.equal(await entries.count(), 12);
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
