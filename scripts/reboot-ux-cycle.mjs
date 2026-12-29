import { inspectBuild } from './reboot-analysis-browser.mjs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const root = resolve('.tmp/reboot-qa');
await mkdir(resolve(root, 'temp'), { recursive: true });
process.env.TEMP = process.env.TMP = resolve(root, 'temp');
const { browser, page } = await inspectBuild();
page.setDefaultTimeout(150000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());
const shot = async (key) => {
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({
    path: resolve(root, 'ux-' + key + '.png'),
    animations: 'disabled',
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
  if (!(await page.locator('.rh-home').count())) await nav('ホーム');
};
try {
  await page.addInitScript(() => {
    const Original = window.Worker;
    window.Worker = class extends Original {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', (e) => {
          if (!e.data.kind && e.data.view) window.last = e.data;
        });
      }
    };
  });
  await page.goto('http://127.0.0.1:5189/reboot.html', { waitUntil: 'domcontentloaded' });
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

  for (let year = 2026; year < 2028; year++) {
    const timed = Date.now();
    await nav('日程');
    await advance(/キャンプ終了まで/);
    await advance(/オープン戦終了まで/);
    assert.equal((await status()).date, year + '-04-01');
    if (year === 2026) {
      await nav('編成');
      await page.getByLabel('DH起用').selectOption('dual');
      await nav('補強');
      await idle();
      await page.locator('.fm-slot').first().click();
      await page.locator('.fm-list button').first().click();
      await click('この選手を選択');
      await click('海外調査');
      await click(/調査開始/);
      await idle();
      await nav('日程');
    }
    await nav('日程');
    await advance('今季終了まで');
    assert.ok((await status()).champion);
    await click(/来季の準備へ進む/);
    const confirm = async (label) => {
      await click(label);
      await click('確定する');
      await idle();
    };
    await confirm('ドラフト会議へ');
    await shot('draft');
    if (year === 2026) await confirm('入札する');
    await confirm('自動指名');
    await confirm('入団契約を確定');
    await click('FA交渉へ');
    await idle();
    await click('FA交渉を締め切る');
    await idle();
    const offer = page.locator('.fm-offer button:enabled').first();
    if (await offer.count()) {
      await offer.click();
      await idle();
      console.log('個別更改', await status());
    }
    await shot('contracts');
    await click('おまかせ更改・翌年度へ');
    await idle();
    assert.equal((await status()).date, year + 1 + '-02-01');
    await nav('システム|セーブ');
    await click('現在のプレイを手動保存');
    await idle();
    await reload();
    assert.equal((await status()).year, year + 1);
    const result = await page.evaluate(async () => ({
      archives: window.last.view.career.archives.map((s) => [
        s.year,
        s.games.length,
        !!s.summary?.appearances,
      ]),
      usage: (await navigator.storage.estimate()).usage,
    }));
    console.log('DB', year, Date.now() - timed, JSON.stringify(result));
  }
  await nav('大会・表彰');
  await click('年間表彰');
  await page.getByLabel('大会の年度').selectOption('2026');
  assert.ok(await page.locator('.an-medal').count());
  await click('大会表');
  await page.locator('.an-games button').last().click();
  await page.getByRole('heading', { name: /日本シリーズ.*試合記録/ }).waitFor();
  assert.deepEqual(errors, []);
  console.log('OK');
} catch (e) {
  await shot('cycle-error');
  console.log(errors, (await page.locator('body').innerText()).slice(-570));
  throw e;
} finally {
  await browser.close();
}
