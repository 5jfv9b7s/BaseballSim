import { openMenu } from './reboot-navigation.mjs';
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
page.setDefaultTimeout(60000);
const btn = (name) => page.getByRole('button', { name, exact: typeof name === 'string' }).first();
const idle = () => page.locator('.r-loading,.rs-progress').waitFor({ state: 'hidden' });
const nav = (name) => openMenu(page, name);
const choice = (label, name) =>
  page.getByRole('group', { name: label, exact: true }).getByRole('button', { name, exact: true });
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
  await page.addInitScript(() => {
    window.formationWrites = 0;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args) {
      if (message.kind === 'formation') window.formationWrites++;
      return post.call(this, message, ...args);
    };
    window.musicStarts = [];
    window.effectStarts = 0;
    for (const kind of [AudioBufferSourceNode, OscillatorNode]) {
      const original = kind.prototype.start;
      kind.prototype.start = function (...args) {
        if (kind === AudioBufferSourceNode)
          window.musicStarts.push(Math.round(this.buffer.duration));
        else window.effectStarts++;
        return original.apply(this, args);
      };
    }
  });
  await page.goto('http://127.0.0.1:5191/reboot.html', { waitUntil: 'domcontentloaded' });
  await idle();
  page.setDefaultTimeout(32000);
  await shot('start');
  assert.deepEqual(await page.evaluate(() => window.musicStarts), []);
  await page.getByLabel('シード', { exact: true }).fill('920');
  await page.getByLabel('シード', { exact: true }).press('End');
  await page.waitForFunction(() => window.musicStarts.includes(34));
  await btn('新しい球団史を始める').press('Enter');
  await idle();
  await page.waitForFunction(() => window.musicStarts.includes(58));
  await bounds('home');
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight), 900);
  await shot('home-final');
  await page.setViewportSize({ width: 1280, height: 720 });
  await bounds('home-small');
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight), 720);
  await page.setViewportSize({ width: 1440, height: 900 });
  await nav('日程');
  const league = (side) => choice('順位を表示するリーグ', side + 'リーグ');
  const checkLeague = async (side) => {
    assert.equal(await league(side).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('.rs-board-heading select').count(), 0);
    const table = page.locator('.rs-standings tbody');
    assert.equal(await table.locator('tr').count(), 6);
    const club = side === '東' ? '青凪' : '北斗';
    assert.ok((await table.innerText()).includes(club));
    assert.ok((await page.locator('.rs-legend').innerText()).includes(club));
  };
  await checkLeague('東');
  await league('西').press('Enter');
  await checkLeague('西');
  await choice('日程の切替', '二軍').click();
  await checkLeague('西');
  await choice('日程の切替', '一軍').click();
  await shot('schedule');
  await btn(/キャンプ終了まで/).click();
  await btn('進める').click();
  await idle();
  await btn(/オープン戦終了まで/).click();
  await btn('進める').click();
  const during = page.locator('.rs-progress').getByRole('group', { name: '順位を表示するリーグ' });
  assert.equal(
    await during.getByRole('button', { name: '西リーグ' }).getAttribute('aria-pressed'),
    'true',
  );
  await during.getByRole('button', { name: '東リーグ' }).click();
  await idle();
  // 進行中に変更したリーグは年間行事から日程へ戻ったあとも維持する。
  await nav('日程');
  await checkLeague('東');
  await league('西').click();
  const stops = page.locator('.cy-stops button');
  assert.equal(await stops.count(), 5);
  await stops.filter({ hasText: '交流戦前' }).press('Enter');
  assert.match(await page.getByRole('dialog').innerText(), /06\/09まで.*最大70日/);
  await btn('キャンセル').click();
  const tapStop = await mobile(true);
  await bounds('interleague-mobile');
  await tapStop(stops.filter({ hasText: '交流戦後' }));
  assert.match(await page.getByRole('dialog').innerText(), /06\/29まで.*最大90日/);
  await tapStop(btn('キャンセル'));
  await mobile(false);
  await nav('ホーム');
  await shot('opening');
  await page.locator('.rh-play').click();
  await idle();
  for (const card of ['打撃', '投手']) {
    await choice('情報カードを選択', card).click();
    const labels = new Set();
    for (let i = 0; i < 8; i++) {
      labels.add((await page.locator('.leader-pick b').innerText()).split(/\s/)[0]);
      await btn('次の部門').click();
    }
    assert.equal(labels.size, 8);
  }
  await shot('leaders');
  assert.ok(
    (await page.locator('.an-ticker b').textContent()).includes(
      await page.locator('.ux-rank').textContent(),
    ),
  );
  const other = page.locator('.rh-table tr[data-own="false"] button').first();
  const rival = (await other.textContent()).trim();
  await other.click();
  assert.equal((await page.locator('.rp-profile-header h2').textContent()).trim(), rival);
  assert.equal(await choice('所属球団', '青凪ハーバーズ').getAttribute('aria-pressed'), 'false');
  await nav('日程');
  await checkLeague('西');
  await nav('編成');
  await btn('自動編成').click();
  await btn('一・二軍登録を含めて野手を編成').click();
  await btn('変更を戻す').click();
  const writes = () => page.evaluate(() => window.formationWrites);
  const savedWrites = await writes();
  const reserve = page.locator('[aria-label="一軍控え"] .ru-player').first();
  const moved = await reserve.locator('button').textContent();
  const dest = page.locator('.rf-farm .registration-zone');
  const data = await page.evaluateHandle(() => new DataTransfer());
  await reserve.dispatchEvent('dragstart', { dataTransfer: data });
  await dest.waitFor();
  await dest.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot('registration');
  await dest.dispatchEvent('drop', { dataTransfer: data });
  await page.locator('.rf-farm .ru-player').filter({ hasText: moved.trim() }).first().waitFor();
  // 有効な抹消案のまま選手詳細・ホーム・日程を見ても登録しない。
  await page.locator('.ru-screen .rp-text-button').filter({ hasText: 'を開く' }).first().click();
  await page.locator('.rp-profile-header').waitFor();
  await nav('ホーム');
  await page.locator('.ru-pending').waitFor();
  assert.ok(await page.locator('.rh-play').isDisabled());
  await shot('pending-home');
  await nav('日程');
  assert.equal(await writes(), savedWrites);
  await btn('編成に戻る').click();
  const draftPlayer = page.locator('.rf-farm .ru-player').filter({ hasText: moved.trim() }).first();
  await draftPlayer.locator('button').click();
  await page.locator('.ux-move>button').click();
  assert.ok(await btn('編成を確定').isDisabled());
  assert.equal(await writes(), savedWrites);
  // 一時的な32人目の追加で、既存登録を勝手に外さない。
  const raise = page.locator('.rf-farm .ru-player').first();
  const extra = await raise.getAttribute('data-player-id');
  const register = page.locator('[aria-label="一軍控え"] .registration-zone');
  const transfer = await page.evaluateHandle(() => new DataTransfer());
  await raise.dispatchEvent('dragstart', { dataTransfer: transfer });
  await register.waitFor();
  await register.dispatchEvent('drop', { dataTransfer: transfer });
  await page
    .locator('[aria-label="一軍控え"] .ru-player[data-player-id="' + extra + '"]')
    .waitFor();
  assert.match(await page.locator('.ru-screen').innerText(), /一軍 32 \/ 31人/);
  assert.equal(await page.locator('.ru-validation').count(), 0);
  await nav('日程');
  await page.locator('.rs-board').waitFor();
  assert.equal(await page.locator('.r-error').count(), 0);
  await btn('編成を確定').click();
  assert.match(await page.locator('.r-error').innerText(), /31人/);
  assert.equal(await writes(), savedWrites);
  await btn('編成に戻る').click();
  assert.match(await page.locator('.ru-screen').innerText(), /一軍 32 \/ 31人/);
  await nav('日程');
  const cancelDraft = await mobile(true);
  await bounds('pending-mobile');
  await cancelDraft(btn('変更を戻す'));
  await page.locator('.ru-pending').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.r-error').count(), 0);
  assert.equal(await writes(), savedWrites);
  await mobile(false);
  await nav('編成');
  assert.ok(await btn('編成を確定').isDisabled());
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
  await choice('選手区分', '投手').click();
  const pitcher = page.locator('[aria-label="一軍控え"] .ru-player').first();
  await pitcher.locator('button').press('Enter');
  await btn('1番に選択選手を配置').press('Enter');

  assert.notEqual(await first.getAttribute('data-player-id'), original);
  await btn('変更を戻す').click();
  await choice('DH起用', '先発兼DH').click();
  await page.evaluate(() => scrollTo(0, 0));
  await bounds('formation');
  await shot('formation');
  const tap = await mobile(true);
  await tap(btn('詳細表示'));
  await tap(pos(1));
  await tap(pos(2));
  await page.waitForTimeout(150);
  assert.equal(await pos(2).textContent(), label);
  await bounds('formation-touch');
  await shot('touch');
  const pane = (name) => choice('編成の表示先', name);
  await tap(pane('二軍'));
  const mobileArm = page.locator('.rf-farm .ru-player').first();
  const mobileId = await mobileArm.getAttribute('data-player-id');
  await tap(mobileArm.locator('button'));
  await tap(page.locator('.ux-move>button'));
  await page
    .locator('[aria-label="一軍控え"] .ru-player[data-player-id="' + mobileId + '"]')
    .waitFor();
  await tap(page.locator('.ux-move>button'));
  await page.locator('.rf-farm .ru-player[data-player-id="' + mobileId + '"]').waitFor();
  await tap(page.locator('.schedule-shortcut'));
  await idle();
  await checkLeague('西');
  await tap(league('東'));
  await checkLeague('東');
  await bounds('schedule-touch');
  assert.ok((await league('東').boundingBox()).height >= 44);
  await page.setViewportSize({ width: 360, height: 800 });
  await bounds('schedule-small');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => scrollTo(0, 0));
  await shot('schedule-touch');
  await mobile(false);
  await nav('選手');
  await idle();
  await choice('選手の区分', '投手').click();
  for (let cycle = 0; cycle < 2; cycle++) {
    await btn('成績').click();
    assert.equal(await page.locator('.arsenal').count(), 0);
    await choice('選手の区分', '野手').click();
    await btn('能力').click();
    assert.equal(await page.locator('.arsenal').count(), 0);
    await btn('詳細分析').click();
    await choice('選手の区分', '投手').click();
    await btn('能力').click();
  }
  const pitches = page.locator('.arsenal');
  await pitches.locator('button').nth(1).press('Enter');
  assert.equal(await pitches.locator('button').nth(1).getAttribute('aria-pressed'), 'true');
  await pitches.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot('pitchmap');
  await page.setViewportSize({ width: 390, height: 844 });
  await pitches.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await bounds('pitchmap-touch');
  await shot('pitchmap-mobile');
  await page.setViewportSize({ width: 1440, height: 900 });
  await choice('選手の区分', '全選手').click();
  await choice('並べ替え', '年齢順').click();
  await page.locator('.rp-plate').nth(16).click();
  const top = await page.locator('.rp-list-scroll').evaluate((el) => el.scrollTop);
  await btn('比較する').click();
  await page.getByLabel('比較選手追加').waitFor();
  await btn(/一覧に戻る/).click();
  assert.equal(await page.locator('.rp-list-scroll').evaluate((el) => el.scrollTop), top);
  assert.equal(await choice('並べ替え', '年齢順').getAttribute('aria-pressed'), 'true');
  await nav('編成');
  assert.equal(await choice('DH起用', '先発兼DH').getAttribute('aria-pressed'), 'true');
  await btn('投手オーダー').click();
  await btn('自動編成').click();
  await btn('現在の一軍で投手を編成').click();
  if (await btn('変更を戻す').isEnabled()) await btn('変更を戻す').click();
  await btn('野手オーダー').click();
  const down = page.locator('[aria-label="一軍控え"] .ru-player').first();
  const id = await down.getAttribute('data-player-id');
  await down.locator('button').click();
  await page.locator('.ux-move>button').click();
  await page.locator('.rf-farm .ru-player[data-player-id="' + id + '"]').waitFor();
  const beforeCommit = await writes();
  await nav('日程');
  await nav('編成');
  assert.equal(await writes(), beforeCommit);
  await btn('編成を確定').click();
  await idle();
  await page.getByText('保存済みの編成', { exact: true }).waitFor();
  assert.equal(await writes(), beforeCommit + 1);
  // 本当に抹消した選手の制限は、一軍に仮置きした時点ではなく確定時に検査。
  await page
    .locator('.rf-farm .ru-player[data-player-id="' + id + '"] button')
    .first()
    .click();
  await page.locator('.ux-move>button').click();
  assert.equal(await page.locator('.ru-validation,.r-error').count(), 0);
  await btn('編成を確定').click();
  assert.match(await page.locator('.r-error').innerText(), /再登録/);
  assert.equal(await writes(), beforeCommit + 1);
  await btn('変更を戻す').click();
  await nav('記録');
  await shot('record-menu');
  await btn('年間表彰').click();
  await page
    .locator('.an-tabs button[aria-pressed=true]')
    .filter({ hasText: '年間表彰' })
    .waitFor();
  await nav('記録');
  await btn('チーム成績').click();
  const era = page
    .locator('.rc-club-stats')
    .first()
    .getByRole('button', { name: /防御率/ });
  await era.click();
  assert.equal(await era.locator('..').getAttribute('aria-sort'), 'ascending');
  await era.click();
  assert.equal(await era.locator('..').getAttribute('aria-sort'), 'descending');
  await shot('team-stats');
  await mobile(true);
  await bounds('records-mobile');
  await mobile(false);
  await nav('日程');
  await checkLeague('東');
  await nav('補強');
  await page.locator('.fm-slot').first().click();
  await btn('比較に固定').click();
  await page.locator('.rw-scroller td button[aria-pressed]').nth(2).click();
  await page.locator('.rw-mini>div:nth-child(3)').waitFor();
  await page.locator('.rw-mini').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  assert.equal(await page.locator('.fm-card .rd-card-head>div').count(), 2);
  await shot('market');
  await page.locator('.rw-roster').getByRole('button', { name: '二軍', exact: true }).click();
  assert.equal(
    await page
      .locator('.rw-mini')
      .getByRole('button', { name: '二軍', exact: true })
      .getAttribute('aria-pressed'),
    'true',
  );
  await page.locator('.rw-mini').getByRole('button', { name: '通算', exact: true }).click();
  assert.equal(
    await page
      .locator('.rw-roster')
      .getByRole('button', { name: '通算', exact: true })
      .getAttribute('aria-pressed'),
    'true',
  );
  await bounds('market');
  await nav('セーブ');
  await btn(/^手動 01 /).click();
  await idle();
  await shot('save');
  await page.locator('[data-panel=audio] summary').click();
  await page.getByLabel('BGM音量', { exact: true }).press('ArrowLeft');
  await btn('ミュート').click();
  await btn('消音を解除').waitFor();
  assert.equal(
    JSON.parse(await page.evaluate(() => localStorage.getItem('reboot-audio-v1'))).music,
    54,
  );
  await shot('audio');
  await btn('消音を解除').click();
  await page.locator('[data-panel=audio] summary').click();
  await btn('データ管理').click();
  const download = page.waitForEvent('download');
  await btn('エクスポート').click();
  const path = await (await download).path();
  await idle();
  const started = Date.now();
  await page.locator('input[type=file]').setInputFiles(path);
  await page.locator('.r-loading,.rs-progress').waitFor({ state: 'hidden', timeout: 240000 });
  console.log('import ms', Date.now() - started);
  await btn(/^手動 02 /).waitFor();
  await bounds('system');
  await mobile(true);
  await bounds('system-touch');
  const sound = await page.evaluate(() => ({
    music: window.musicStarts,
    effects: window.effectStarts,
  }));
  console.log('sound', JSON.stringify(sound));
  assert.ok(sound.effects > 0 && sound.music.includes(48) && sound.music.includes(43));
  await mobile(false);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await idle();
  await btn('保存したプレイを選ぶ').click();
  await page.locator('[data-panel=audio] summary').click();
  assert.equal(await page.getByLabel('BGM音量', { exact: true }).inputValue(), '54');
  await btn(/^手動 01 2026/).click();
  await idle();
  await nav('編成');
  const restored = page.locator('.rf-farm .ru-player[data-player-id="' + id + '"]');
  await restored.waitFor();
  await restored.locator('button').click();
  await page.locator('.ux-move>button').click();
  assert.equal(await page.locator('.ru-validation,.r-error').count(), 0);
  await btn('編成を確定').click();
  assert.match(await page.locator('.r-error').innerText(), /再登録/);
  await btn('変更を戻す').click();
  assert.deepEqual(errors, []);
  console.log('OK');
} catch (e) {
  console.log(errors);
  await shot('error');
  throw e;
} finally {
  await browser.close();
}
