import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
const dir = resolve('.tmp/reboot-qa');
await mkdir(resolve(dir, 'temp'), { recursive: true });
process.env.TEMP = resolve(dir, 'temp');
process.env.TMP = process.env.TEMP;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
try {
  await page.addInitScript(() => {
    window.Worker = class {
      constructor() {
        window.__recordsFixtureWorker = this;
        this.requests = [];
      }
      async postMessage(request) {
        this.requests.push(request.kind);
        if (request.kind !== 'query') throw new Error('閲覧で変更指示を実行しない');
        const { recordsDisplayFixture } = await import('/tests/fixtures/reboot-records.ts');
        this.career = recordsDisplayFixture();
        this.onmessage({
          data: {
            requestId: request.requestId,
            revision: 1,
            ok: true,
            view: {
              version: 'reboot-prototype-0.2.0',
              career: this.career,
              unsaved: false,
              storageRevision: 0,
            },
            plays: [],
          },
        });
      }
      terminate() {}
    };
  });
  await page.goto('http://127.0.0.1:5174/reboot.html', {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });
  await page
    .getByRole('navigation', { name: 'メインメニュー', exact: true })
    .getByRole('button', { name: '成績', exact: true })
    .click();
  const screen = page.getByRole('region', { name: '全球団の成績閲覧', exact: true });
  await screen.waitFor();
  await screen.getByLabel('表示年度', { exact: true }).selectOption('2026');
  const pagedTable = screen.getByRole('region', { name: '全球団の個人成績表', exact: true });
  assert.equal(await pagedTable.locator('tbody tr').count(), 40);
  await screen.getByRole('button', { name: '次の40人', exact: true }).click();
  const pageTwoId = await pagedTable.locator('tbody tr').first().getAttribute('data-player-id');
  await pagedTable.locator('tbody tr').first().getByRole('button').click();
  await page
    .getByRole('dialog', { name: '成績からの選手詳細', exact: true })
    .getByRole('button', { name: '一覧へ戻る', exact: true })
    .click();
  assert.equal(
    await pagedTable.locator('tbody tr').first().getAttribute('data-player-id'),
    pageTwoId,
  );
  await screen.getByLabel('成績の球団', { exact: true }).selectOption('club-h');
  await screen.getByLabel('現役・引退', { exact: true }).selectOption('active');
  await screen.getByRole('checkbox', { name: '記録のある選手のみ', exact: true }).check();
  const table = screen.getByRole('region', { name: '全球団の個人成績表', exact: true });
  await table.getByRole('button', { name: '安打', exact: true }).click();
  const values = await table.locator('tbody td[data-metric="hits"]').allTextContents();
  assert.deepEqual(
    values.map(Number),
    values.map(Number).sort((a, b) => b - a),
  );
  await table.evaluate((e) => {
    e.scrollLeft = 300;
  });
  const beforeScroll = await table.evaluate((e) => e.scrollLeft);
  const row = table.locator('tbody tr').first();
  const playerId = await row.getAttribute('data-player-id');
  await row.getByRole('button').click();
  const dialog = page.getByRole('dialog', { name: '成績からの選手詳細', exact: true });
  const detail = dialog.getByRole('region', { name: '選手詳細', exact: true });
  await dialog.waitFor();
  await detail.getByLabel('成績の期間', { exact: true }).selectOption('career');
  assert.ok(await detail.getByRole('button', { name: '2026年度', exact: true }).count());
  assert.ok(await detail.getByRole('button', { name: '2027年度', exact: true }).count());
  await page.screenshot({ path: resolve(dir, 'records-player-career.png') });
  await detail.getByRole('button', { name: '能力', exact: true }).click();
  const positions = detail.getByRole('group', { name: '守備位置を選択', exact: true });
  assert.equal(await positions.getByRole('button').count(), 9);
  await positions.getByRole('button', { name: '二 (2B) の適性と習熟度', exact: true }).click();
  assert.equal(
    await positions
      .getByRole('button', { name: '二 (2B) の適性と習熟度', exact: true })
      .evaluate((el) => getComputedStyle(el).color === getComputedStyle(el).backgroundColor),
    false,
  );
  const expected = await page.evaluate(
    (id) =>
      window.__recordsFixtureWorker.career.players.find((p) => p.playerId === id).development
        .positionSkills['2B'],
    playerId,
  );
  assert.equal(
    Number(
      await detail.getByRole('meter', { name: '2Bの守備適性', exact: true }).getAttribute('value'),
    ),
    expected.aptitudeMilli,
  );
  assert.equal(
    Number(
      await detail
        .getByRole('meter', { name: '2Bの守備習熟度', exact: true })
        .getAttribute('value'),
    ),
    expected.familiarity.valueMilli,
  );
  assert.equal(await detail.locator('.r-abilities').getByRole('meter').count(), 22);
  await page.screenshot({ path: resolve(dir, 'records-defense.png') });
  await detail.getByRole('button', { name: '状態・成長', exact: true }).click();
  await detail.getByLabel('推移する能力', { exact: true }).selectOption('fielding.range');
  await detail.getByRole('img', { name: /守備範囲の推移/ }).waitFor();
  await page.screenshot({ path: resolve(dir, 'records-ability-history.png') });
  await dialog.getByRole('button', { name: '一覧へ戻る', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await screen.getByLabel('成績の球団', { exact: true }).inputValue(), 'club-h');
  assert.equal(await screen.getByLabel('表示年度', { exact: true }).inputValue(), '2026');
  assert.equal(await table.evaluate((e) => e.scrollLeft), beforeScroll);
  await screen.getByLabel('現役・引退', { exact: true }).selectOption('retired');
  await screen.getByRole('checkbox', { name: '記録のある選手のみ', exact: true }).uncheck();
  await table.locator('tbody tr').first().getByRole('button').click();
  await detail.getByText(/能力・状態は引退時の保持値/).waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await screen.getByLabel('現役・引退', { exact: true }).selectOption('all');
  await screen.getByLabel('表示年度', { exact: true }).selectOption('career');
  await screen.getByLabel('成績の球団', { exact: true }).selectOption('all');
  await screen
    .getByRole('group', { name: '成績画面の表示', exact: true })
    .getByRole('button', { name: '投手', exact: true })
    .click();
  await screen.getByRole('checkbox', { name: '記録のある選手のみ', exact: true }).check();
  await table.locator('tbody tr').first().getByRole('button').click();
  await detail.getByLabel('推移する指標', { exact: true }).selectOption('whip');
  await detail.getByRole('img', { name: /WHIP推移/ }).waitFor();
  await page.screenshot({ path: resolve(dir, 'records-pitching.png') });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await screen
    .getByRole('group', { name: '成績画面の表示', exact: true })
    .getByRole('button', { name: '守備', exact: true })
    .click();
  assert.ok(
    Number(
      await table
        .locator('tbody tr')
        .first()
        .locator('td[data-metric="fieldingGames"]')
        .textContent(),
    ) > 0,
  );
  await table.locator('tbody tr').first().getByRole('button').click();
  await detail.getByRole('heading', { name: '通算の位置別守備記録', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  for (const [width, height] of [
    [1280, 768],
    [390, 844],
    [320, 720],
  ]) {
    await page.setViewportSize({ width, height });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      `${width} list`,
    );
    await table.locator('tbody tr').first().getByRole('button').click();
    assert.equal(
      await dialog.evaluate((e) => e.scrollWidth > e.clientWidth + 1),
      false,
      `${width} detail`,
    );
    await detail.getByRole('button', { name: '能力', exact: true }).click();
    assert.equal(
      await dialog.evaluate((e) => e.scrollWidth > e.clientWidth + 1),
      false,
      `${width} defense`,
    );
    await page.screenshot({ path: resolve(dir, `records-display-${width}.png`) });
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
  }
  assert.deepEqual(await page.evaluate(() => window.__recordsFixtureWorker.requests), ['query']);
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      status: 'passed',
      calculatedGames: 0,
      fixture: 'display-only',
      checks: [
        'global table/filter/sort',
        'annual/career',
        'retired histories',
        '9 positions and 22 abilities',
        'recorded ability/performance graphs',
        'list filter/scroll retention',
        '1280/390/320 width',
        'no mutation commands',
      ],
      pageErrors: errors.length,
    }),
  );
} catch (error) {
  await page.screenshot({ path: resolve(dir, 'records-ui-failure.png') }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
