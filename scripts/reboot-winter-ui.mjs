import { openMenu } from './reboot-navigation.mjs';
import { inspectBuild } from './reboot-analysis-browser.mjs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const root = resolve('.tmp/reboot-qa', process.env.RUN ?? 'field');
await mkdir(resolve(root, 'temp'), { recursive: true });
process.env.TEMP = process.env.TMP = resolve(root, 'temp');
const { browser, page } = await inspectBuild();
page.setDefaultTimeout(120000);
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
  page.locator('.r-loading,.rs-progress').waitFor({ state: 'hidden', timeout: 950000 });
const nav = (name) => openMenu(page, name);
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
  page.on('crash', () => console.log('CRASH'));
  page.on('console', (m) => {
    if (['error', 'info'].includes(m.type())) console.log(m.text().slice(0, 400));
  });
  await page.addInitScript(() => {
    const Original = window.Worker;
    window.Worker = class extends Original {
      constructor(...args) {
        super(...args);
        this.addEventListener('error', (e) => console.info('Worker', e.message));
        this.addEventListener('message', (e) => {
          const p = e.data.progress;
          if (p && (p.completedDays % 15 === 0 || p.stage === 'saving'))
            console.info(
              p.date,
              p.stage,
              Math.round(performance.memory.usedJSHeapSize / 1048576) + 'MiB',
              p.completedDays,
            );
          if (e.data.error) console.info(e.data.error);
          if (!e.data.kind && e.data.view) window.last = e.data;
        });
      }
    };
  });
  await page.goto('http://127.0.0.1:5189/reboot.html', { waitUntil: 'domcontentloaded' });

  await idle();
  await click('保存したプレイを選ぶ');
  await click('データ管理');
  await page
    .locator('input[type=file]')
    .setInputFiles(resolve('.tmp/reboot-qa/after2/winter.pennant'));
  await idle();
  await click('ロード');
  await click(/^手動 01 /);
  await idle();
  await nav('ホーム');
  await click(/来季の準備へ進む/);
  const confirm = async (label) => {
    await click(label);
    await click('確定する');
    await idle();
  };
  await page.locator('.rw-desk').waitFor();
  console.log('loaded');
  const change = page.locator('.rw-scroller input').first();
  const was = await change.isChecked();
  await change.click();
  await change.click();
  assert.equal(was, await change.isChecked());
  await page.locator('.rw-scroller th button').nth(2).click();
  await shot('release');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.rw-scroller td button[aria-pressed]').first().click();
  await shot('mobile-detail');
  await click('‹ 選手一覧');
  await page.setViewportSize({ width: 1440, height: 900 });
  await confirm('ドラフト会議へ');
  await shot('draft');
  await page.locator('select[aria-label="候補の並べ替え"]').selectOption('popular');
  await page.locator('.rd-prospect[data-id]').first().click();
  await confirm('入札する');
  await page.locator('.rw-stage').waitFor();
  await shot('ballot');
  await reload();
  await click(/来季の準備へ進む/);
  await page.locator('.rw-stage').waitFor();
  await click('自球団までスキップ');
  await idle();
  if (await page.locator('.rw-tickets button').count()) {
    await shot('lot');
    await page.locator('.rw-tickets button').first().click();
    await idle();
    await click('演出省略');
    await idle();
  }
  await confirm('自動指名');
  await shot('rights');
  await confirm('入団契約を確定');
  await click('FA交渉へ');
  await idle();
  await click('FA交渉を締め切る');
  await idle();
  await page.locator('.rw-scroller th button').nth(3).click();
  await shot('contracts');
  const offer = page.locator('.fm-offer button.fm-action:enabled').first();
  if (await offer.count()) {
    await offer.click();
    await idle();
  }
  await click('おまかせ更改・翌年度へ');
  await idle();
  assert.equal((await status()).date, '2027-02-01');
  assert.deepEqual(errors, []);
  console.log('OK');
} catch (e) {
  console.log(e);
  await shot('cycle-error').catch(() => {});
  console.log(errors, (await page.locator('body').innerText()).slice(-570));
  throw e;
} finally {
  await browser.close();
}
