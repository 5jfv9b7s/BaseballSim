import { openMenu } from './reboot-navigation.mjs';
import { inspectBuild } from './reboot-analysis-browser.mjs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
const root = resolve('.tmp/reboot-qa');
await mkdir(resolve(root, 'temp'), { recursive: true });
process.env.TEMP = process.env.TMP = resolve(root, 'temp');
const { browser, page } = await inspectBuild();
page.setDefaultTimeout(60000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());
const shot = async (key) => {
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({
    path: resolve(root, 'analysis-' + key + '.png'),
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
  await nav('ホーム');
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
  await nav('補強');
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
  await nav('年間行事');
  await click('投手');
  await page.getByLabel('重点練習', { exact: true }).selectOption('physical.recovery');
  await idle();
  await click('強化');
  await idle();
  await measure('camp');
  await mobile('camp');
  await reload();
  await nav('年間行事');
  await click('投手');
  assert.equal(
    await page.getByLabel('重点練習', { exact: true }).inputValue(),
    'physical.recovery',
  );
  await advance(/キャンプ終了まで/);
  assert.equal((await status()).date, '2026-03-01');
  assert.equal(await page.getByLabel('重点練習', { exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: '覚醒履歴' }).count(), 0);
  await measure('growth');
  await advance(/オープン戦終了まで/);
  assert.equal((await status()).date, '2026-04-01');
  assert.equal(await page.locator('.cy-standings button').count(), 12);
  assert.equal(
    await page.evaluate(
      () =>
        window.last.view.career.season.transfers?.filter((m) => m.date < '2026-04-01').length ?? 0,
    ),
    0,
  );
  await measure('open');
  await nav('日程');
  await advance(/1週間進める/);
  await reload();
  await nav('選手');
  const dx = page.locator('.dx');
  const display = async (key, mobile = false) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    await (mobile && key !== 'compare-mobile' ? dx.locator('.dx-pair').first() : dx).evaluate(
      (el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }),
    );
    await page.waitForTimeout(250);
    sizes[key] = await page.evaluate(() => [
      innerWidth,
      innerHeight,
      document.documentElement.scrollWidth,
      document.documentElement.scrollHeight,
    ]);
    console.log(key, sizes[key]);
    await page.screenshot({
      path: resolve(root, 'analysis-' + key + '.png'),
      animations: 'disabled',
    });
    if (mobile) await page.setViewportSize({ width: 1440, height: 900 });
  };
  const view = async (arm) => {
    await page
      .getByRole('group', { name: '選手の区分' })
      .getByRole('button', { name: arm ? '投手' : '野手', exact: true })
      .click();
    const name = await page.evaluate((arm) => {
      const c = window.last.view.career;
      const a = c.season.games.flatMap((g) => g.result?.[arm ? 'pitching' : 'batting'] ?? []);
      const top = c.players
        .filter(
          (p) =>
            p.clubId === c.controlledClubId &&
            (arm ||
              c.season.games.some((g) =>
                g.result?.fielding?.some((x) => x.playerId === p.playerId && x.fieldingOuts),
              )),
        )
        .map((p) => [
          p,
          a
            .filter((x) => x.playerId === p.playerId)
            .reduce((s, x) => s + x[arm ? 'pitches' : 'plateAppearances'], 0),
        ])
        .sort((a, b) => b[1] - a[1])[0][0];
      return top.playerId;
    }, arm);
    const search = page.locator('.rp-filters input').first();
    await search.fill(name);
    await page.locator('.rp-directory-list .rp-plate').first().click();
    await click('詳細分析');
    await dx.getByRole('button', { name: arm ? '投手' : '打者', exact: true }).click();
    await dx.locator('.dx-heat button:not(:disabled)').first().waitFor();
    assert.equal(await dx.locator('.dx-heat button').count(), 17);
  };
  await view(false);
  await display('bat');
  await display('bat-mobile', true);
  await dx.locator('.dx-plot canvas').first().press('ArrowRight');
  assert.match(await dx.locator('.dx-plot .dx-readout').first().innerText(), /km\/h/);
  await dx.locator('.dx-heat button:not(:disabled)').first().click();
  await dx.getByLabel('集計軸').selectOption('カウント');
  assert.equal(
    await dx.getByRole('table', { name: 'カウント別成績' }).locator('tbody tr').count(),
    12,
  );
  const dl = page.waitForEvent('download');
  await click('表示をCSV保存');
  const file = await dl;
  assert.match(file.suggestedFilename(), /csv$/);
  const saved = await readFile(await file.path(), 'utf8');
  assert.match(saved, /カウント別成績/);
  assert.match(saved, /"S_MC"/);
  assert.match(saved, /分子 \/ 分母/);
  await dx.getByLabel('集計軸').selectOption('球種');
  await dx.getByRole('button', { name: '解除', exact: true }).click();
  await click('守備・走塁');
  await display('field');
  await click('選手比較');
  const others = await page.evaluate(() => {
    const c = window.last.view.career;
    const ab = new Map();
    for (const g of c.season.games)
      for (const line of g.result?.batting ?? [])
        ab.set(line.playerId, (ab.get(line.playerId) ?? 0) + line.atBats);
    return [...ab]
      .filter(
        ([id, n]) =>
          n > 0 && c.players.find((p) => p.playerId === id)?.clubId !== c.controlledClubId,
      )
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([id]) => id);
  });
  const add = page.getByLabel('比較選手追加');
  for (const id of others) await add.selectOption(id);
  assert.equal(await add.isDisabled(), true);
  const compare = dx.getByRole('table', { name: '選手比較' }).locator('tbody tr');
  assert.equal(await compare.count(), 4);
  await dx.getByLabel('分析対象大会').getByRole('button', { name: '二軍', exact: true }).click();
  assert.equal(await compare.count(), 4);
  await dx.getByLabel('分析対象大会').getByRole('button', { name: '一軍', exact: true }).click();
  assert.equal(
    await compare
      .locator('td:first-of-type')
      .evaluateAll((cells) => cells.every((c) => c.innerText !== '—')),
    true,
  );
  await display('compare');
  await display('compare-mobile', true);
  await click('球団分析');
  await display('clubs');
  await page.locator('.rp-filters input').first().fill('');
  await view(true);
  await click('変化量');
  await display('arm');
  await display('arm-mobile', true);
  await dx
    .getByLabel('分析対象大会')
    .getByRole('button', { name: 'オープン戦', exact: true })
    .click();
  await dx.locator('.dx-status button').waitFor();
  await dx.getByLabel('分析対象年度').selectOption('career');
  await dx.locator('.dx-status button').waitFor();
  await dx.getByLabel('分析対象大会').getByRole('button', { name: '一軍', exact: true }).click();
  await dx.locator('.dx-heat button:not(:disabled)').first().waitFor();
  console.log('cache', await dx.locator('.dx-status').textContent());
  assert.deepEqual(errors, []);
  await writeFile(resolve(root, 'analysis-ui.json'), JSON.stringify({ sizes, errors }, null, 2));
  for (const [key, [width, , actual]] of Object.entries(sizes))
    assert.ok(actual <= width + 1, key + ' overflow ' + actual);
  console.log('passed');
} catch (e) {
  console.log(e, await status().catch(() => null), errors);
  await page.screenshot({ path: resolve(root, 'analysis-failure.png') });
  throw e;
} finally {
  await browser.close();
}
