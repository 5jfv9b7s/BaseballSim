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
const out = resolve('.tmp/reboot-qa/traits927');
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
    await choose('新しい球団史を始める');
    await page.locator('.rh-home').waitFor();
    await ready();
    await openMenu(page, '選手');
    await page.locator('.rp-directory-list .rp-plate').first().click();
    await choose('能力');
    const panel = page.locator('.ri-traits').first();
    await panel.scrollIntoViewIfNeeded();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: resolve(out, label + '-individual.png') });
    await choose('状態・成長');
    const focus = page.locator('.ri-focus').first();
    await focus.getByRole('button', { name: /^遊/ }).click();
    await ready();
    await focus
      .getByText(/転向中/)
      .first()
      .waitFor();
    await page.reload();
    await choose(/^続きから/);
    await page.locator('.rh-home').waitFor();
    await ready();
    await openMenu(page, '選手');
    await page.locator('.rp-directory-list .rp-plate').first().click();
    await choose('状態・成長');
    await focus
      .getByText(/転向中/)
      .first()
      .waitFor();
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
