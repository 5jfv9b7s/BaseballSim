import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const dir = resolve('.tmp/reboot-qa');
await mkdir(resolve(dir, 'temp'), { recursive: true });
process.env.TEMP = resolve(dir, 'temp');
process.env.TMP = process.env.TEMP;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }),
  errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const wait = () =>
  page.locator('.r-loading, .rs-progress').waitFor({ state: 'hidden', timeout: 60000 });
try {
  await page.goto('http://127.0.0.1:5174/', { timeout: 60000 });
  assert.equal(new URL(page.url()).pathname, '/reboot.html');
  const start = page.getByRole('button', { name: '新しい球団史を始める', exact: true });
  await start.waitFor();
  await page.waitForFunction(() =>
    [...document.querySelectorAll('button')].some(
      (b) => b.textContent === '新しい球団史を始める' && !b.disabled,
    ),
  );
  await page.getByLabel('日程規模').selectOption('managed');
  await start.click();
  await wait();
  const nav = page.getByRole('navigation', { name: 'メインメニュー', exact: true });
  const cards = page.getByRole('region', { name: '球団情報カード', exact: true });
  await cards.getByRole('button', { name: '収支', exact: true }).click();
  await cards.getByText('88,000,000円', { exact: true }).waitFor();
  for (const [width, height] of [
    [1440, 900],
    [1366, 768],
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
            document.documentElement.scrollWidth > innerWidth ||
            document.documentElement.scrollHeight > innerHeight + 1,
        ),
        false,
        `${width}x${height} ${label}`,
      );
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await nav.getByRole('button', { name: '編成', exact: true }).click();
  const form = page.getByRole('region', { name: '球団編成', exact: true }),
    rows = form.locator('.rf-order-row');
  const wanted = await rows.nth(1).getAttribute('data-player-id');
  await form.getByLabel('1番の選手', { exact: true }).selectOption(wanted);
  assert.equal(await rows.nth(0).getAttribute('data-player-id'), wanted);
  const bench = form
    .getByRole('region', { name: '一軍控え', exact: true })
    .locator('.ru-player')
    .first();
  const benchId = await bench.getAttribute('data-player-id');
  await bench.dragTo(rows.nth(2));
  assert.equal(await rows.nth(2).getAttribute('data-player-id'), benchId);
  assert.match(await form.innerText(), /変更中/);
  await nav.getByRole('button', { name: '選手', exact: true }).click();
  await wait();
  const detail = page.getByRole('region', { name: '選手詳細', exact: true });
  assert.equal(await detail.locator('.r-abilities').getByRole('meter').count(), 22);
  await detail.getByRole('meter', { name: '調子', exact: true }).waitFor();
  await detail.getByRole('group', { name: '守備位置を選択', exact: true }).waitFor();
  await page.getByLabel('所属球団', { exact: true }).selectOption('club-h');
  await page.getByLabel('選手の区分', { exact: true }).selectOption('pitchers');
  const directory = page.getByLabel('選手を選択', { exact: true });
  assert.equal(await directory.locator('.rp-plate').count(), 8);
  await detail.getByRole('button', { name: '状態・成長', exact: true }).click();
  await page.getByLabel('継続する練習', { exact: true }).selectOption('rest');
  await wait();
  await directory.locator('.rp-plate').nth(1).click();
  assert.equal(
    await detail
      .getByRole('button', { name: '状態・成長', exact: true })
      .getAttribute('aria-pressed'),
    'true',
  );
  await detail.getByRole('button', { name: '能力', exact: true }).click();
  await detail.getByText('持ち球', { exact: true }).waitFor();
  await page.getByLabel('選手検索', { exact: true }).fill('存在しない選手');
  await page.getByRole('button', { name: '検索条件をクリア', exact: true }).click();
  assert.equal(await directory.locator('.rp-plate').count(), 128);
  await nav.getByRole('button', { name: 'セーブ', exact: true }).click();
  await page.getByRole('button', { name: '現在のプレイを手動保存', exact: true }).click();
  await wait();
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
  assert.equal(await page.locator('.rf-order-row').first().getAttribute('data-player-id'), wanted);
  // 不正な暫定登録では退出を止め、変更を戻して復帰できる。
  await form.getByRole('button', { name: '二軍へ移す', exact: true }).click();
  await nav.getByRole('button', { name: '日程', exact: true }).click();
  await page.getByRole('heading', { name: '編成', level: 1, exact: true }).waitFor();
  await form.getByRole('button', { name: '変更を戻す', exact: true }).click();
  await nav.getByRole('button', { name: 'ホーム', exact: true }).click();
  await cards.getByRole('button', { name: '日程・結果', exact: true }).click();
  await cards
    .getByRole('button', { name: /この日を含めて進める/ })
    .nth(2)
    .click();
  const confirm = page.getByRole('dialog', { name: '日程を進めますか？' });
  assert.match(await confirm.innerText(), /最大3日/);
  await confirm.getByRole('button', { name: 'キャンセル', exact: true }).click();
  await page.setViewportSize({ width: 320, height: 720 });
  for (const label of ['日程', '編成', '選手', '年度記録', 'セーブ']) {
    await nav.getByRole('button', { name: label, exact: true }).click();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      `320px ${label}`,
    );
  }
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      status: 'passed',
      pageErrors: 0,
      calculatedGames: 0,
      checked: [
        'home viewport/cards',
        'draft lineup select and bench drag',
        'commit on leave',
        '22 abilities/condition/position skills',
        'club/role/search',
        'training and tab retention',
        'manual save/reload',
        'invalid draft blocks navigation/reset',
        'inclusive date cancel',
        '320px main pages',
      ],
    }),
  );
} catch (e) {
  await page.screenshot({ path: resolve(dir, 'ui-failure.png'), fullPage: true });
  throw e;
} finally {
  await browser.close();
}
