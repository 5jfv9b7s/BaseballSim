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
page.setDefaultTimeout(45000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());
const shot = async (key) => {
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: resolve(root, 'cycle-' + key + '.png'), animations: 'disabled' });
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
      played: c?.season.post?.games.filter((g) => g.result).length,
      champion: c?.season.post?.champion,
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
  await page.goto('http://127.0.0.1:5188/reboot.html', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('シード', { exact: true }).fill('811');
  await click('新しい球団史を始める');
  await idle();
  await shot('home');
  await click('補強');
  await page.getByLabel('補強・FAをおまかせ').click();
  await idle();

  const advance = async (label) => {
    await click(label);
    await click('進める');
    await idle();
    console.log(await status());
    assert.equal((await status()).error, undefined);
  };
  const sizes = {};
  const measure = async (key) => {
    await shot(key);
    sizes[key] = await page.evaluate(() => [
      innerWidth,
      innerHeight,
      document.documentElement.scrollWidth,
      document.documentElement.scrollHeight,
    ]);
    console.log(key, sizes[key]);
  };
  const mobile = async (key) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await measure(key + '-mobile');
    await page.setViewportSize({ width: 1440, height: 900 });
  };
  await nav('ホーム');
  await measure('start');
  assert.equal((await status()).date, '2026-02-01');
  await click('年間行事');
  await click('投手');
  await page.getByLabel('重点練習', { exact: true }).selectOption('physical.recovery');
  await idle();
  await click('強化');
  await idle();
  await measure('camp');
  await mobile('camp');
  await nav('日程');
  await advance(/1週間進める/);
  await reload();
  await click('年間行事');
  await click('投手');
  assert.equal(
    await page.getByLabel('重点練習', { exact: true }).inputValue(),
    'physical.recovery',
  );
  await advance(/キャンプ終了まで/);
  await measure('growth');
  await click('覚醒履歴');
  await click('全球団');
  await measure('bursts');
  await click('オープン戦');
  await advance(/オープン戦初戦まで/);
  await reload();
  await click('年間行事');
  await click('オープン戦');
  await advance(/オープン戦終了まで/);
  await measure('open');
  await mobile('open');
  await page.locator('.cy-hub .an-games button').first().click();
  await page.getByRole('heading', { name: /オープン戦.*試合記録/ }).waitFor();
  await click('閉じる');
  await advance(/開幕前日まで/);
  assert.equal((await status()).date, '2026-04-01');
  await advance(/球宴第1戦まで/);
  await reload();
  await click('年間行事');
  await click('オールスター');
  await advance(/球宴終了まで/);
  assert.equal(await page.locator('.cy-mvp').count(), 2);
  await measure('stars');
  await mobile('stars');
  await nav('日程');
  await advance('公式戦終了まで');
  await nav('大会・表彰');
  await page.locator('.an-tree').waitFor();
  await advance(/次の試合まで/);
  const saved = await status();
  assert.ok(saved.played > 0);
  await reload();
  assert.deepEqual(await status(), saved);
  await click('大会・表彰');
  await shot('cs');
  await advance('日本一決定まで');
  assert.ok((await status()).champion);
  await shot('bracket');
  await page.locator('.an-games button').first().click();
  await page.getByRole('heading', { name: /日本シリーズ.*試合記録/ }).waitFor();
  await click('閉じる');
  await page.locator('.an-series tbody tr').first().waitFor();
  await click('年間表彰');
  const count = await page.locator('.an-medal').count();
  assert.ok(count > 0);
  await shot('awards');
  await click('メモリアル');
  await click('連続');
  await shot('streak');
  await click('歴代順位');
  await click('殿堂');
  await click('大会表');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('mobile');
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  await page.setViewportSize({ width: 1440, height: 900 });
  await nav('ホーム');
  await click(/来季の準備へ進む/);
  await page.locator('.cy-exit summary').first().click();
  await measure('exit');
  for (const label of ['ドラフト会議へ', '自動指名', '入団契約を確定']) {
    await click(label);
    await click('確定する');
    await idle();
  }
  await click('FA交渉へ');
  await idle();
  await click('FA交渉を締め切る');
  await idle();

  await click('おまかせ更改・翌年度へ');
  await idle();
  const final = await status();
  assert.equal(final.year, 2027);
  await click('大会・表彰');
  await click('年間表彰');
  await page.getByLabel('大会の年度').selectOption('2026');
  assert.equal(await page.locator('.an-medal').count(), count);
  await click('大会表');
  await page.locator('.an-series tbody tr').first().waitFor();
  await page.locator('.an-games button').last().click();
  await page.getByRole('heading', { name: /日本シリーズ.*試合記録/ }).waitFor();
  await click('閉じる');
  assert.equal(final.date, '2027-02-01');
  await nav('年間行事');
  await page.getByLabel('行事の年度').selectOption('2026');
  await click('オールスター');
  assert.equal(await page.locator('.cy-mvp').count(), 2);
  await page.locator('.cy-stars-games article button').first().click();
  await page.getByRole('heading', { name: /オールスター.*試合記録/ }).waitFor();
  await click('閉じる');
  assert.deepEqual(errors, []);
  await writeFile(
    resolve(root, 'cycle-ui.json'),
    JSON.stringify({ saved, final, count, width, errors, sizes }, null, 2),
  );
  assert.ok(width <= 391, 'viewport overflow ' + width);
  for (const [key, [w, h, x, y]] of Object.entries(sizes)) {
    assert.ok(x <= w + 1, key + ' overflow ' + x);
    if (key === 'start') assert.ok(y <= h + 1, 'home height ' + y);
  }
  console.log('passed');
} catch (e) {
  console.log(await status(), errors);
  await shot('failure');
  throw e;
} finally {
  await browser.close();
  await server.close();
}
