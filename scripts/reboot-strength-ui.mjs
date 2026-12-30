import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { inspectBuild } from './reboot-analysis-browser.mjs';
import data from '../src/data/reboot/starting-strength.json' with { type: 'json' };
import { pennantClubs } from '../src/data/reboot/clubs.ts';

const root = resolve('.tmp/reboot-qa');
await mkdir(resolve(root, 'temp'), { recursive: true });
process.env.TEMP = process.env.TMP = resolve(root, 'temp');
const { browser, page } = await inspectBuild();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const group = (name) => page.getByRole('group', { name, exact: true });
const choice = (label, name) => group(label).getByRole('button', { name, exact: true });
const figure = page.getByRole('region', { name: '初期戦力' });
const axes = ['contact', 'power', 'running', 'defense', 'relief', 'starter'];

async function screenshot(width, height, name) {
  await page.setViewportSize({ width, height });
  const fullPage = width < 1000;
  await page.screenshot({
    path: resolve(root, 'strength-' + name + '.png'),
    animations: 'disabled',
    fullPage,
  });
  const layout = await page.evaluate(() => {
    const text = Array.from(document.querySelectorAll('.r-strength svg text'), (node) =>
      node.getBoundingClientRect(),
    );
    return {
      width: document.documentElement.scrollWidth,
      bottom: document.querySelector('.ux-start-actions').getBoundingClientRect().bottom,
      overlap: text.some((a, i) =>
        text
          .slice(i + 1)
          .some(
            (b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom,
          ),
      ),
    };
  });
  console.log(name, layout);
  assert.equal(layout.width, width);
  if (name !== 'small') assert.ok(layout.bottom <= height, name + ' の開始ボタンが画面外');
  assert.equal(layout.overlap, false);
  const columns = await group('操作する球団').evaluate(
    (el) => getComputedStyle(el).gridTemplateColumns.split(' ').length,
  );
  assert.equal(columns, name === 'short' ? 4 : 6);
}
try {
  await page.goto('http://127.0.0.1:5191/reboot.html', { waitUntil: 'domcontentloaded' });
  await page.locator('.r-loading').waitFor({ state: 'hidden' });
  await figure.waitFor();
  await screenshot(1440, 900, 'pc');
  await screenshot(1280, 720, 'laptop');
  await screenshot(1024, 768, 'tablet');
  await screenshot(390, 844, 'mobile');
  await screenshot(320, 740, 'small');
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const [mode, label] of [
    ['pennant', '通常'],
    ['managed', '短縮'],
  ]) {
    await choice('日程規模', label).click();
    const teams = Object.values(data[mode]);
    assert.equal(await group('操作する球団').getByRole('button').count(), teams.length);
    for (const club of pennantClubs.filter((t) => data[mode][t.clubId])) {
      await choice('操作する球団', club.name).press('Enter');
      assert.equal(await figure.locator('h3').textContent(), club.name);
      const team = data[mode][club.clubId];
      const numbers = figure.locator('.strength-score');
      const ranks = axes.map(
        (k) =>
          (teams.filter((t) => t[k] === team[k]).length > 1 ? '同率' : '') +
          (1 + teams.filter((t) => t[k] > team[k]).length) +
          '位',
      );
      assert.deepEqual(await numbers.allTextContents(), ranks);
      await choice('戦力の表示', '能力値').click();
      assert.deepEqual(
        await numbers.allTextContents(),
        axes.map((k) => team[k].toFixed(1)),
      );
      assert.equal(await figure.locator('.strength-mean').count(), 1);
      if (club.clubId === 'hokuto') await screenshot(1440, 900, 'ability');
      await choice('戦力の表示', '順位').click();
    }
  }
  await screenshot(390, 844, 'short');
  const touch = await page.context().newCDPSession(page);
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  const button = choice('操作する球団', '青凪ハーバーズ');
  await button.scrollIntoViewIfNeeded();
  const b = await button.boundingBox();
  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: b.x + b.width / 2, y: b.y + b.height / 2 }],
  });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await figure.getByRole('heading', { name: '青凪ハーバーズ' }).waitFor();
  await page.getByRole('button', { name: '新しい球団史を始める' }).click();
  await page.locator('.rh-club h1').filter({ hasText: '青凪ハーバーズ' }).waitFor();
  assert.deepEqual(errors, []);
  console.log('OK');
} finally {
  await browser.close();
}
