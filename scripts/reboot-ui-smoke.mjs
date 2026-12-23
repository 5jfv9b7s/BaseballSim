import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const qaDir = resolve('.tmp/reboot-qa');
const qaTemp = resolve(qaDir, 'temp');
await mkdir(qaTemp, { recursive: true });
process.env.TEMP = qaTemp;
process.env.TMP = qaTemp;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const wait = async () => {
  await page.getByRole('status').waitFor({ state: 'hidden', timeout: 60000 });
};
try {
  await page.goto('http://127.0.0.1:5174/', { timeout: 60000 });
  assert.equal(new URL(page.url()).pathname, '/reboot.html');
  const start = page.getByRole('button', { name: '新しい球団史を始める', exact: true });
  await start.waitFor({ state: 'visible', timeout: 60000 });
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('button')].some(
        (b) => b.textContent === '新しい球団史を始める' && !b.disabled,
      ),
    undefined,
    { timeout: 60000 },
  );
  await start.click();
  await wait();
  await page.getByRole('heading', { name: '青凪ハーバーズ', level: 1, exact: true }).waitFor();
  await page.screenshot({ path: '.tmp/reboot-qa/home-desktop.png', fullPage: true });
  const cards = page.getByRole('region', { name: '球団情報カード', exact: true });
  assert.equal(
    await cards.getByRole('button', { name: /結果を見る|この日を含めて進める/ }).count(),
    6,
  );
  assert.equal(
    await page.getByRole('progressbar', { name: '自球団のシーズン進行' }).getAttribute('max'),
    '6',
  );
  await cards.getByRole('button', { name: '次の情報カード', exact: true }).click();
  await cards.getByRole('heading', { name: '順位', exact: true }).waitFor();
  await cards.getByRole('button', { name: '次の情報カード', exact: true }).click();
  await cards.getByText('105,000,000円', { exact: true }).waitFor();
  for (const label of ['打撃', '投手']) {
    await cards.getByRole('button', { name: label, exact: true }).click();
    await cards.getByText('まだ記録がありません', { exact: true }).waitFor();
  }
  await cards.getByRole('button', { name: '日程・結果', exact: true }).click();
  await cards
    .getByRole('button', { name: /この日を含めて進める/ })
    .nth(2)
    .click();
  const confirmation = page.getByRole('dialog', { name: '日程を進めますか？' });
  assert.match(await confirmation.innerText(), /最大3日、指定日を含めて/);
  await confirmation.getByRole('button', { name: 'キャンセル', exact: true }).click();
  assert.equal(
    await page.getByRole('progressbar', { name: '自球団のシーズン進行' }).getAttribute('value'),
    '0',
  );
  for (const [width, height] of [
    [1366, 768],
    [1280, 720],
    [1280, 640],
    [900, 600],
  ]) {
    await page.setViewportSize({ width, height });
    for (const label of ['日程・結果', '順位', '収支', '打撃', '投手']) {
      await cards
        .getByRole('group', { name: '情報カードを選択' })
        .getByRole('button', { name: label, exact: true })
        .click();
      assert.equal(
        await page.evaluate(
          () =>
            document.documentElement.scrollHeight > innerHeight + 1 ||
            document.documentElement.scrollWidth > innerWidth,
        ),
        false,
        `${width}x${height} / ${label}`,
      );
    }
  }
  await page.setViewportSize({ width: 1280, height: 640 });
  await cards
    .getByRole('group', { name: '情報カードを選択' })
    .getByRole('button', { name: '日程・結果', exact: true })
    .click();
  const pager = cards.getByRole('group', { name: '日程のページ切替' });
  await pager.getByRole('button', { name: '次の日程', exact: true }).click();
  assert.match(await pager.innerText(), /4–6 \/ 6/);
  await pager.getByRole('button', { name: '前の日程', exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: '.tmp/reboot-qa/home-desktop.png', fullPage: true });
  const nav = page.getByRole('navigation', { name: 'メインメニュー' });
  assert.equal(await nav.getByRole('button').count(), 5);
  await nav.getByRole('button', { name: '日程', exact: true }).click();
  assert.equal(await page.locator('.r-calendar > button').count(), 6);
  await page.screenshot({ path: '.tmp/reboot-qa/ui-schedule.png' });
  await nav.getByRole('button', { name: '編成', exact: true }).click();
  await page.screenshot({ path: '.tmp/reboot-qa/ui-lineup.png' });
  const formation = page.getByRole('region', { name: '球団編成', exact: true });
  const rows = formation.locator('.rf-order-row');
  const first = page.getByLabel('1番の選手', { exact: true });
  const nextId = await rows.nth(1).getAttribute('data-player-id');
  await first.selectOption(nextId);
  await wait();
  assert.equal(await first.inputValue(), nextId);
  const reserve = formation.locator('.rf-reserve').first();
  const reserveId = await reserve.getAttribute('data-player-id');
  await reserve.dragTo(rows.nth(2));
  await wait();
  assert.equal(await rows.nth(2).getAttribute('data-player-id'), reserveId);
  assert.equal(await formation.locator('.rf-reserve').count(), 3);
  const orderIds = await rows.evaluateAll((items) => items.map((v) => v.dataset.playerId));
  assert.equal(new Set(orderIds).size, 9);
  const info = formation.getByRole('region', { name: '選択選手情報', exact: true });
  await info.getByRole('button', { name: '成績', exact: true }).click();
  await rows.nth(0).getByRole('button').click();
  assert.equal(
    await info.getByRole('button', { name: '成績', exact: true }).getAttribute('aria-pressed'),
    'true',
  );
  await info.getByRole('button', { name: '年度別・通算を開く →', exact: true }).click();
  await page.getByRole('heading', { name: '年度別と通算', exact: true }).waitFor();
  await nav.getByRole('button', { name: '編成', exact: true }).click();
  await formation.getByRole('button', { name: '投手オーダー', exact: true }).click();
  assert.equal(await formation.locator('.rf-pitcher-row').count(), 3);
  await page.screenshot({ path: '.tmp/reboot-qa/ui-pitcher-lineup.png' });
  await formation.getByRole('button', { name: '野手オーダー', exact: true }).click();
  await info.getByRole('button', { name: '能力', exact: true }).click();
  await page.screenshot({ path: '.tmp/reboot-qa/ui-lineup.png' });
  await nav.getByRole('button', { name: '選手', exact: true }).click();
  await page
    .getByRole('region', { name: '選手詳細', exact: true })
    .getByRole('button', { name: '能力', exact: true })
    .click();
  assert.equal(await page.getByRole('meter').count(), 24);
  await page.screenshot({ path: '.tmp/reboot-qa/ui-players.png' });
  await page.getByLabel('所属球団', { exact: true }).selectOption('club-h');
  await page.getByLabel('選手の区分', { exact: true }).selectOption('pitchers');
  const directory = page.getByLabel('選手を選択', { exact: true });
  assert.equal(await directory.locator('.rp-plate').count(), 3);
  const detail = page.getByRole('region', { name: '選手詳細', exact: true });
  await detail.getByRole('button', { name: '状態・成長', exact: true }).click();
  await page.getByLabel('継続する練習', { exact: true }).selectOption('rest');
  await wait();
  assert.equal(await page.getByLabel('継続する練習', { exact: true }).inputValue(), 'rest');
  await directory.locator('.rp-plate').nth(1).click();
  assert.equal(
    await detail
      .getByRole('button', { name: '状態・成長', exact: true })
      .getAttribute('aria-pressed'),
    'true',
  );
  await detail.getByRole('button', { name: '成績', exact: true }).click();
  await detail.getByRole('heading', { name: '年度別と通算', exact: true }).waitFor();
  await detail.getByRole('button', { name: '能力', exact: true }).click();
  assert.equal(await detail.getByRole('meter').count(), 24);
  await detail.getByText('持ち球', { exact: true }).waitFor();
  await page.getByLabel('選手検索', { exact: true }).fill('存在しない選手検索');
  await page.getByRole('heading', { name: '選手が見つかりません', exact: true }).waitFor();
  await page.getByRole('button', { name: '検索条件をクリア', exact: true }).click();
  assert.equal(await directory.locator('.rp-plate').count(), 60);
  await nav.getByRole('button', { name: '年度記録', exact: true }).click();
  await page.getByRole('heading', { name: '年度記録', level: 1, exact: true }).waitFor();
  await page.screenshot({ path: '.tmp/reboot-qa/ui-records.png' });
  await nav.getByRole('button', { name: 'オフ', exact: true }).click();
  await page.getByRole('heading', { name: 'オフ', level: 1, exact: true }).waitFor();
  await page.screenshot({ path: '.tmp/reboot-qa/ui-offseason.png' });
  await nav.getByRole('button', { name: 'セーブ', exact: true }).click();
  await page.getByRole('button', { name: '現在のプレイを手動保存', exact: true }).click();
  await wait();
  await page.screenshot({ path: '.tmp/reboot-qa/ui-saves.png' });
  await page.reload();
  await wait();
  await nav.getByRole('button', { name: 'セーブ', exact: true }).click();
  page.on('dialog', (d) => d.accept());
  await page
    .getByRole('button', { name: /^手動保存/ })
    .first()
    .click();
  await wait();
  await nav.getByRole('button', { name: '編成', exact: true }).click();
  assert.equal(await page.getByLabel('1番の選手', { exact: true }).inputValue(), nextId);
  await nav.getByRole('button', { name: 'ホーム', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileCards = page.getByRole('region', { name: '球団情報カード', exact: true });
  await mobileCards.getByRole('button', { name: '順位', exact: true }).click();
  await page.screenshot({ path: '.tmp/reboot-qa/home-mobile.png', fullPage: true });
  await page.setViewportSize({ width: 320, height: 720 });
  for (const label of ['日程・結果', '順位', '収支', '打撃', '投手']) {
    await mobileCards.getByRole('button', { name: label, exact: true }).click();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      `320px / ${label}`,
    );
  }
  for (const label of ['日程', '編成', '選手', '年度記録', 'オフ', 'セーブ']) {
    await nav.getByRole('button', { name: label, exact: true }).click();
    await page.getByRole('heading', { name: label, level: 1, exact: true }).waitFor();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      `320px / ${label}`,
    );
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  assert.equal(overflow, false);
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      status: 'passed',
      pageErrors: errors.length,
      checked: [
        'new',
        'five home cards',
        'desktop viewport fit and card paging',
        'schedule, lineup, players, records, offseason and saves',
        'inclusive date confirmation and cancel',
        'five home menus',
        'lineup selection and bench drag, unique roster, pitcher view',
        'player filters, empty search, info tabs retained and training',
        '22 abilities',
        'manual save',
        'reload',
        '390px home and 320px all main pages overflow',
      ],
      calculatedGames: 0,
      screenshots: '.tmp/reboot-qa/home-*.png',
    }),
  );
} catch (failure) {
  await page.screenshot({ path: '.tmp/reboot-qa/failure.png', fullPage: true });
  throw failure;
} finally {
  await browser.close();
}
