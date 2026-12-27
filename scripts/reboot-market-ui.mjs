import { chromium } from 'playwright';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { preview } from 'vite';
const root = resolve('.tmp/reboot-qa');
await mkdir(resolve(root, 'temp'), { recursive: true });
process.env.TEMP = process.env.TMP = resolve(root, 'temp');
const server = await preview({
  configFile: 'vite.reboot.config.ts',
  preview: { host: '127.0.0.1', port: 5188, strictPort: true },
});
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());
const shot = async (key) => {
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({
    path: resolve(root, 'market-' + key + '.png'),
    animations: 'disabled',
    fullPage: key === 'terms' || key === 'scout',
  });
};
const button = (name) =>
  page.getByRole('button', { name, exact: typeof name === 'string' }).first();
const click = async (name) => {
  console.log(name);
  await button(name).click();
};
const idle = () =>
  page.locator('.r-loading,.rs-progress').waitFor({ state: 'hidden', timeout: 480000 });
const nav = async (name) => {
  await page
    .getByRole('navigation')
    .getByRole('button', { name: new RegExp(name) })
    .first()
    .click();
};
const status = () =>
  page.evaluate(() => {
    const c = window.last?.view?.career;
    return {
      id: c?.careerId,
      date: c?.season.dates[c.season.dayIndex],
      year: c?.season.year,
      phase: c?.season.phase,
      stage: c?.season.draft?.stage,
      known: c?.market.known.length,
      interrupt: c?.market.interrupt,
      proposal: c?.market.proposal,
      negotiated: Object.keys(c?.market.winter?.terms ?? {}).length,
      error: window.last?.error,
    };
  });
const reload = async () => {
  await page.reload();
  await idle();
  await click('保存したプレイを選ぶ');
  await click(/^自動保存/);
  await idle();
  await nav('ホーム');
};
try {
  await page.addInitScript(() => {
    const Original = window.Worker;
    window.Worker = class extends Original {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', (e) => {
          if (!e.data.kind) window.last = e.data;
        });
      }
    };
  });
  await page.goto('http://127.0.0.1:5188/reboot.html');
  await page.getByLabel('シード', { exact: true }).fill('70127');
  await click('新しい球団史を始める');
  await idle();
  await shot('home');
  await click('補強');
  await shot('trade');
  for (const slot of [/放出選手を選択.*1/, /獲得選手を選択.*1/]) {
    await click(slot);
    await page.getByLabel('守備位置で絞り込み').selectOption('P');
    await page.locator('.fm-list button').first().click();
    await shot('compare');
    await click('この選手を選択');
  }
  await page
    .getByText(/成立見込/)
    .first()
    .waitFor();
  await shot('terms');
  await click('海外調査');
  await click(/調査開始/);
  await idle();
  await reload();
  const stops = [];
  for (let i = 0; i < 5; i++) {
    await nav('日程');
    await click('今季終了まで');
    await click('進める');
    await idle();
    const state = await status();
    console.log(JSON.stringify(state));
    assert.equal(state.error, undefined);
    if (state.phase === 'offseason') break;
    assert.ok(state.interrupt);
    stops.push(state);
    await click('補強を開く');
    if (state.proposal) {
      await shot('incoming');
      await reload();
      assert.deepEqual((await status()).proposal, state.proposal);
      await nav('補強');
      await click('見送る');
      await idle();
      const auto = page.getByLabel('補強・FAをおまかせ');
      await auto.click();
      await idle();
      assert.ok(await auto.isChecked());
    } else {
      await click('海外調査');
      await shot('scout');
      await click(/確認して進行/);
      await idle();
    }
  }
  assert.equal((await status()).phase, 'offseason');
  await nav('ホーム');
  await click(/来季の準備へ進む/);
  for (const label of ['ドラフト会議へ', '自動指名', '入団契約を確定']) {
    await click(label);
    await click('確定する');
    await idle();
  }
  await click('FA交渉へ');
  await idle();
  await click('FA交渉を締め切る');
  await idle();
  await shot('renewal');
  await click('更改を申し込む');
  await idle();
  const before = await status();
  assert.ok(before.negotiated >= 1);
  await reload();
  await click(/来季の準備へ進む/);
  assert.equal((await status()).negotiated, before.negotiated);
  await click('おまかせ更改・翌年度へ');
  await idle();
  const final = await status();
  assert.equal(final.year, 2027);
  await click('補強');
  await click('移籍履歴');
  await shot('history');
  await click('自由契約');
  await shot('free');
  await page.setViewportSize({ width: 390, height: 844 });
  await click('トレード');
  await shot('mobile');
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(width <= 391, 'viewport overflow ' + width);
  assert.deepEqual(errors, []);
  await writeFile(
    resolve(root, 'market-ui.json'),
    JSON.stringify({ stops, final, width, errors }, null, 2),
  );
  console.log('passed');
} catch (e) {
  console.log(await status(), errors);
  await shot('failure');
  throw e;
} finally {
  await browser.close();
  await server.close();
}
