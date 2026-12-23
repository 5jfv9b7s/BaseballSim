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
  const nav = page.getByRole('navigation', { name: 'メインメニュー' });
  assert.equal(await nav.getByRole('button').count(), 5);
  await nav.getByRole('button', { name: '編成', exact: true }).click();
  const first = page.getByLabel('1番の選手', { exact: true });
  const nextId = await page.getByLabel('2番の選手', { exact: true }).inputValue();
  await first.selectOption(nextId);
  await wait();
  assert.equal(await first.inputValue(), nextId);
  await nav.getByRole('button', { name: '選手', exact: true }).click();
  assert.equal((await page.getByRole('meter').count()) >= 22, true);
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
        'inclusive date confirmation and cancel',
        'five home menus',
        'lineup',
        '22 abilities',
        'manual save',
        'reload',
        '390px and 320px overflow',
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
