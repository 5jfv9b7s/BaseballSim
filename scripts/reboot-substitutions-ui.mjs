import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const dir = resolve('.tmp/reboot-qa');
await mkdir(resolve(dir, 'temp'), { recursive: true });
process.env.TEMP = resolve(dir, 'temp');
process.env.TMP = process.env.TEMP;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.setDefaultTimeout(60000);
page.on('pageerror', (e) => errors.push(e.message));
const wait = () =>
  page.locator('.r-loading,.rs-progress').waitFor({ state: 'hidden', timeout: 120000 });
const nav = () => page.getByRole('navigation', { name: 'メインメニュー', exact: true });
try {
  await page.addInitScript(() => {
    window.__qa = { replies: [], progress: [] };
    const Original = window.Worker;
    window.Worker = class extends Original {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', (e) => {
          if (e.data.kind === 'advance-progress') window.__qa.progress.push(e.data);
          else if (e.data.requestId) window.__qa.replies.push(e.data);
        });
      }
    };
  });
  await page.goto('http://127.0.0.1:5174/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  const start = page.getByRole('button', { name: '新しい球団史を始める', exact: true });
  await start.waitFor();
  await page.getByLabel('シード', { exact: true }).fill('20261224');
  await start.click();
  await wait();
  const button = (label) => page.getByRole('button', { name: label, exact: true });
  const section = page.getByRole('region', { name: '野手の自動采配' });
  const choice = (kind, level) =>
    section
      .getByRole('group', { name: kind, exact: true })
      .getByRole('button', { name: level, exact: true });
  await nav().getByRole('button', { name: '編成', exact: true }).click();
  await section.waitFor();
  for (const kind of ['代打', '代走', '守備固め'])
    assert.equal(await choice(kind, '普通').getAttribute('aria-pressed'), 'true');
  await choice('代打', '積極').click();
  await choice('代走', '消極').click();
  await choice('守備固め', '積極').click();
  for (const width of [1440, 900, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await section.screenshot({ path: resolve(dir, 'tactics-' + width + '.png') });
    assert.equal(await section.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await button('編成を確定').click();
  await wait();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await wait();
  await nav().getByRole('button', { name: 'セーブ', exact: true }).click();
  page.once('dialog', (d) => d.accept());
  await page
    .getByRole('button', { name: /^自動保存/ })
    .first()
    .click();
  await wait();
  await nav().getByRole('button', { name: '編成', exact: true }).click();
  assert.equal(await choice('代走', '消極').getAttribute('aria-pressed'), 'true');
  await nav().getByRole('button', { name: 'ホーム', exact: true }).click();
  let count = 0;
  for (let i = 0; i < 5; i++) {
    await page.getByRole('button', { name: /今日の試合へ/ }).click();
    await wait();
    await page.getByRole('button', { name: /前の試合/ }).click();
    const log = page.getByRole('region', { name: '野手交代の記録' });
    await log.waitFor();
    const game = await page.evaluate(() => window.__qa.replies.at(-1).game);
    const side = game.fixture.teams.home.clubId === 'club-h' ? 'home' : 'away';
    assert.deepEqual(game.fielders.tactics[side], {
      hit: 'active',
      run: 'cautious',
      defense: 'active',
    });
    count = game.fielders.changes.length;
    assert.equal(await log.locator('li').count(), count);
    assert.equal(await page.locator('.rt-box tbody tr').count(), game.result.batting.length);
    if (count) {
      for (const team of ['away', 'home']) {
        await log
          .getByRole('button', { name: game.fixture.teams[team].name.slice(0, 2), exact: true })
          .click();
        assert.equal(
          await log.locator('li').count(),
          game.fielders.changes.filter((m) => m.side === team).length,
        );
      }
      await log.getByRole('button', { name: '両チーム' }).click();
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        assert.ok(await log.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
        await log.locator('li').last().scrollIntoViewIfNeeded();
        assert.ok(await log.locator('li').last().isVisible());
        await log.locator('h3').scrollIntoViewIfNeeded();
        if (width === 1440) await page.setViewportSize({ width, height: 2000 });
        await log.screenshot({ path: resolve(dir, 'changes-' + width + '.png') });
      }
      break;
    }
    await button('閉じる').click();
  }
  assert.ok(count > 0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page
    .getByRole('dialog', { name: '試合記録' })
    .getByRole('button', { name: '閉じる' })
    .click();
  await nav()
    .getByRole('button', { name: /^(成績|年度記録)$/ })
    .click();
  const table = page.getByRole('region', { name: '全球団の個人成績表', exact: true });
  await table.getByRole('button', { name: '途中出場', exact: true }).click();
  const top = table.locator('tbody tr').first();
  const appearances = Number(await top.locator('[data-metric="substitutions"]').textContent());
  assert.ok(appearances > 0);
  await top.getByRole('button').click();
  const detail = page.getByRole('dialog', { name: '成績からの選手詳細' });
  const strip = detail.locator('.rt-usage');
  await strip.waitFor();
  assert.equal(Number(await strip.locator('dd').nth(1).textContent()), appearances);
  await detail.getByLabel('推移する指標', { exact: true }).selectOption('phAvg');
  await detail.getByLabel('成績の期間', { exact: true }).selectOption('career');
  assert.equal(Number(await strip.locator('dd').nth(1).textContent()), appearances);
  await strip.screenshot({ path: resolve(dir, 'usage-040.png') });

  assert.deepEqual(errors, []);
  console.log({ count, policySaved: true, widths: [1440, 900, 390, 320] });
} catch (error) {
  await page.screenshot({ path: resolve(dir, 'tactics-failure.png') });
  throw error;
} finally {
  await browser.close();
}
