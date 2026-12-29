import { inspectBuild } from './reboot-analysis-browser.mjs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
const root = resolve('.tmp/reboot-qa');
process.env.TEMP = process.env.TMP = resolve(root, 'temp');
const { browser, page } = await inspectBuild();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());
const shot = async (name) =>
  page.screenshot({ path: resolve(root, 'ux-' + name + '.png'), animations: 'disabled' });
page.setDefaultTimeout(90000);
const btn = (name) => page.getByRole('button', { name, exact: typeof name === 'string' }).first();
const idle = () => page.locator('.r-loading,.rs-progress').waitFor({ state: 'hidden' });
const nav = (name) =>
  page
    .getByRole('navigation')
    .getByRole('button', { name: new RegExp(name) })
    .first()
    .click();
const bounds = async (key) => {
  const [width, height, x, y] = await page.evaluate(() => [
    innerWidth,
    innerHeight,
    document.documentElement.scrollWidth,
    document.documentElement.scrollHeight,
  ]);
  console.log(key, width, height, x, y);
  assert.equal(width, x, key);
};
const mobile = async (enabled) => {
  await page.setViewportSize(enabled ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled });
  return async (locator) => {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    assert.ok(box);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
    });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
};
try {
  await page.goto('http://127.0.0.1:5191/reboot.html', { waitUntil: 'domcontentloaded' });
  await idle();
  await shot('start');
  await page.getByLabel('シード', { exact: true }).fill('920');
  await btn('新しい球団史を始める').press('Enter');
  await idle();
  await bounds('home');
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight), 900);
  await shot('home-final');
  await page.setViewportSize({ width: 1280, height: 720 });
  await bounds('home-small');
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight), 720);
  await page.setViewportSize({ width: 1440, height: 900 });
  await nav('日程');
  for (const label of [/キャンプ終了まで/, /オープン戦終了まで/]) {
    await btn(label).click();
    await btn('進める').click();
    await idle();
  }
  await nav('ホーム');
  await shot('opening');
  await nav('編成');
  const first = page.locator('.rf-order-row').first(),
    second = page.locator('.rf-order-row').nth(1);
  const original = await first.getAttribute('data-player-id');
  await first.locator('.ru-player').dragTo(second.locator('.ru-player'));
  assert.equal(await second.getAttribute('data-player-id'), original);
  await btn('変更を戻す').click();
  const pos = (i) => btn(i + '番の守備位置を交換');
  const label = await pos(1).textContent();
  await pos(1).dragTo(pos(2));
  assert.equal(await pos(2).textContent(), label);
  await btn('変更を戻す').click();
  await page.getByLabel('選手区分').selectOption({ label: '投手' });
  const pitcher = page.locator('[aria-label="一軍控え"] .ru-player').first();
  await pitcher.locator('button').press('Enter');
  await btn('1番に選択選手を配置').press('Enter');

  assert.notEqual(await first.getAttribute('data-player-id'), original);
  await btn('変更を戻す').click();
  await page.getByLabel('DH起用').selectOption('dual');
  await page.evaluate(() => scrollTo(0, 0));
  await bounds('formation');
  await shot('formation');
  const tap = await mobile(true);
  await tap(pos(1));
  await tap(pos(2));
  await page.waitForTimeout(150);
  assert.equal(await pos(2).textContent(), label);
  await bounds('formation-touch');
  await shot('touch');
  await mobile(false);
  await nav('選手');
  await idle();
  await page.getByLabel('選手の区分').selectOption('pitchers');
  const pitches = page.locator('.ux-pitch');
  await pitches.locator('button').nth(1).press('Enter');
  assert.equal(await pitches.locator('button').nth(1).getAttribute('aria-pressed'), 'true');
  await pitches.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot('pitchmap');
  await page.setViewportSize({ width: 390, height: 844 });
  await pitches.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await bounds('pitchmap-touch');
  await shot('pitchmap-mobile');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByLabel('選手の区分').selectOption('all');
  await page.getByLabel('並べ替え', { exact: true }).selectOption('年齢順');
  await page.locator('.rp-plate').nth(16).click();
  const top = await page.locator('.rp-list-scroll').evaluate((el) => el.scrollTop);
  await btn('比較する').click();
  await page.getByLabel('比較選手追加').waitFor();
  await btn(/一覧に戻る/).click();
  assert.equal(await page.locator('.rp-list-scroll').evaluate((el) => el.scrollTop), top);
  assert.equal(await page.getByLabel('並べ替え', { exact: true }).inputValue(), '年齢順');
  await nav('編成');
  assert.equal(await page.getByLabel('DH起用').inputValue(), 'dual');
  await nav('補強');
  await page.locator('.fm-slot').first().click();
  await btn('比較に固定').click();
  await page.locator('.fm-list .fm-scroll button').nth(2).click();
  await page.locator('.ux-comparison table').waitFor();
  await page.locator('.ux-comparison').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot('market');
  await bounds('market');
  await nav('セーブ');
  await btn('現在のプレイを手動保存').click();
  await idle();
  await shot('save');
  const download = page.waitForEvent('download');
  await btn('エクスポート').click();
  const path = await (await download).path();
  await idle();
  await page.locator('input[type=file]').setInputFiles(path);
  await idle();
  await page.locator('.r-save-slot').nth(5).waitFor();
  await bounds('system');
  await mobile(true);
  await bounds('system-touch');
  assert.deepEqual(errors, []);
  console.log('OK');
} catch (e) {
  console.log(errors);
  await shot('error');
  throw e;
} finally {
  await browser.close();
}
