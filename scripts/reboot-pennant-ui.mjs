import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { openMenu } from './reboot-navigation.mjs';
import assert from 'node:assert/strict';
const dir = resolve('.tmp/reboot-qa');
await mkdir(resolve(dir, 'temp'), { recursive: true });
process.env.TEMP = resolve(dir, 'temp');
process.env.TMP = process.env.TEMP;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.setDefaultTimeout(60000);
page.on('pageerror', (e) => errors.push(e.message));
const wait = () =>
  page.locator('.r-loading,.rs-progress').waitFor({ state: 'hidden', timeout: 120000 });
const nav = () => page.getByRole('navigation', { name: 'メインメニュー', exact: true });
try {
  await page.addInitScript(() => {
    window.__qa = { replies: [], progress: [] };
    const Original = window.Worker;
    window.Worker = class extends Original {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', (e) => {
          if (e.data.kind === 'advance-progress') window.__qa.progress.push(e.data);
          else if (e.data.requestId) window.__qa.replies.push(e.data);
        });
      }
    };
  });
  await page.goto('http://127.0.0.1:5174/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  const start = page.getByRole('button', { name: '新しい球団史を始める', exact: true });
  await start.waitFor();
  await page.getByLabel('日程規模').selectOption('managed');
  await start.click();
  await wait();
  await nav().getByRole('button', { name: '編成', exact: true }).click();
  await page.getByRole('button', { name: '投手オーダー', exact: true }).click();
  const id = 'reboot-reserve-club-h-2';
  await page.locator(`[aria-label="二軍投手"] [data-player-id="${id}"] button`).click();
  await page.getByRole('button', { name: '一軍へ登録', exact: true }).click();
  const unassigned = page.getByRole('region', { name: '一軍・役割未設定の投手', exact: true });
  assert.equal(await unassigned.locator(`[data-player-id="${id}"]`).count(), 1);
  assert.equal(await page.locator(`[aria-label="二軍投手"] [data-player-id="${id}"]`).count(), 0);
  await unassigned.locator('button').click();
  await page.getByLabel('投手の役割', { exact: true }).selectOption('closer');
  await page.getByRole('button', { name: '編成を確定', exact: true }).click();
  await wait();
  let c = await page.evaluate(() => window.__qa.replies.at(-1).view.career);
  assert.equal(c.management.players[id].level, 'first');
  assert.equal(
    c.management.clubs[c.controlledClubId].relief.find((r) => r.playerId === id).role,
    'closer',
  );
  console.log('promotion saved');
  await page.screenshot({
    animations: 'disabled',
    timeout: 60000,
    path: resolve(dir, 'pitcher-promotion-fixed.png'),
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await wait();
  await nav().getByRole('button', { name: 'セーブ', exact: true }).click();
  page.once('dialog', (d) => d.accept());
  await page
    .getByRole('button', { name: /^自動保存/ })
    .first()
    .click();
  await wait();
  c = await page.evaluate(() => window.__qa.replies.at(-1).view.career);
  assert.equal(c.management.players[id].level, 'first');
  // 独立した2つ目のプレイは標準条件。
  await nav().getByRole('button', { name: 'セーブ', exact: true }).click();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '別の球団史を新しく作る', exact: true }).click();
  await wait();
  // 新規条件の選択状態は再読込後の初期値pennant。
  c = await page.evaluate(() => window.__qa.replies.at(-1).view.career);
  assert.equal(c.clubs.length, 12);
  assert.equal(c.players.length, 840);
  assert.equal(c.season.games.length, 858);
  console.log('normal play created');
  assert.equal(c.pennant.config.version, 'reboot-pennant-v6');
  assert.equal(c.season.farmGames.length, 720);
  await nav().getByRole('button', { name: '編成', exact: true }).click();
  const panel = page.getByRole('region', { name: '選択選手情報' });
  const field = panel.getByRole('region', { name: '野手の守備情報' });
  await field.waitFor();
  const firstBatter = c.clubs.find((t) => t.clubId === c.controlledClubId).lineup[0].playerId;
  const skills = c.players.find((p) => p.playerId === firstBatter).development.positionSkills;
  assert.equal(await field.locator('[data-position]').count(), 9);
  for (const [position, skill] of Object.entries(skills)) {
    const row = field.locator(`[data-position="${position}"]`);
    assert.equal(
      Number(await row.locator('meter').getAttribute('value')),
      skill.familiarity.valueMilli,
    );
    assert.equal(
      await row.locator('td').first().innerText(),
      String(Math.floor(skill.aptitudeMilli / 1000)),
    );
  }
  await field.screenshot({ path: resolve(dir, 'formation-field.png') });
  await page.getByRole('button', { name: '投手オーダー', exact: true }).click();
  const repertoire = panel.getByRole('region', { name: '投手の持ち球' });
  const pitcherId = c.management.clubs[c.controlledClubId].rotation[0];
  const pitches = c.players.find((p) => p.playerId === pitcherId).pitches;
  assert.equal(await repertoire.locator('[data-pitch]').count(), pitches.length);
  for (const pitch of pitches) {
    const row = repertoire.locator(`[data-pitch="${pitch.pitchId}"]`);
    assert.ok((await row.innerText()).includes((pitch.velocity.typicalCentiKph / 100).toFixed(1)));
    assert.equal(
      Number(await row.locator('b').first().innerText()),
      Math.floor(pitch.control.valueMilli / 1000),
    );
  }
  await repertoire.screenshot({ path: resolve(dir, 'formation-pitches.png') });
  for (const width of [1280, 900, 390, 320]) {
    await page.setViewportSize({ width, height: 840 });
    for (const name of ['野手オーダー', '投手オーダー']) {
      await page.getByRole('button', { name, exact: true }).click();
      const fits = await panel
        .locator('.rf-skills')
        .evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth + 1 &&
            document.documentElement.scrollWidth <= innerWidth + 1,
        );
      assert.ok(fits, `${name} ${width}px`);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await nav().getByRole('button', { name: 'ホーム', exact: true }).click();
  const cards = page.getByRole('region', { name: '球団情報カード', exact: true });
  for (const [width, height] of [
    [1440, 900],
    [1280, 640],
  ]) {
    await page.setViewportSize({ width, height });
    for (const label of ['日程・結果', '順位', '収支', '打撃', '投手']) {
      await cards.getByRole('button', { name: label, exact: true }).click();
      const fits = await page.evaluate(() => ({
        height: document.documentElement.scrollHeight,
        screen: innerHeight,
      }));
      assert.ok(fits.height <= fits.screen + 2, JSON.stringify({ width, label, ...fits }));
    }
  }
  await page.screenshot({
    animations: 'disabled',
    timeout: 60000,
    path: resolve(dir, 'pennant-home-1280.png'),
  });
  await nav().getByRole('button', { name: '編成', exact: true }).click();
  await page.getByRole('button', { name: '投手オーダー', exact: true }).click();
  assert.equal(await page.locator('[aria-label="先発ローテーション"] .ru-player').count(), 6);
  const auto = page.getByLabel(/登録の自動調整を許可/);
  await auto.check();
  await page.getByRole('button', { name: '編成を確定', exact: true }).click();
  await wait();
  c = await page.evaluate(() => window.__qa.replies.at(-1).view.career);
  assert.equal(c.management.clubs[c.controlledClubId].autoRegister, true);
  await nav().getByRole('button', { name: '選手', exact: true }).click();
  assert.equal(await page.locator('.rp-directory-list .rp-plate').count(), 60);
  await page.getByLabel('所属球団', { exact: true }).selectOption('club-h');
  assert.equal(await page.locator('.rp-directory-list .rp-plate').count(), 60);
  await page.getByLabel('選手一覧のページ').getByRole('button', { name: '次へ' }).click();
  assert.equal(await page.locator('.rp-directory-list .rp-plate').count(), 10);
  await openMenu(page, '日程');
  await page
    .getByRole('region', { name: '自球団の月間日程' })
    .getByRole('button', { name: /2026-04-07 休養日/ })
    .click();
  const confirm = page.getByRole('dialog', { name: '日程を進めますか？', exact: true });
  assert.match(await confirm.innerText(), /最大7日、指定日を含めて/);
  await confirm.getByRole('button', { name: 'キャンセル', exact: true }).click();
  const cell = page
    .getByRole('region', { name: '自球団の月間日程' })
    .getByRole('button', { name: /2026-04-07 休養日/ });
  await cell.hover();
  assert.equal(
    await cell.evaluate((el) => getComputedStyle(el).backgroundColor),
    'rgb(43, 82, 108)',
  );
  await page
    .getByRole('group', { name: '順位を表示するリーグ' })
    .getByRole('button', { name: '西リーグ' })
    .click();
  assert.equal(await page.locator('.rs-standings tbody tr').count(), 6);
  await page.screenshot({
    animations: 'disabled',
    timeout: 60000,
    path: resolve(dir, 'pennant-league-west.png'),
  });
  await nav().getByRole('button', { name: 'ホーム', exact: true }).click();
  const before = await page.evaluate(() => window.__qa.replies.at(-1).view.storageRevision);
  await page.getByRole('button', { name: /今日の試合へ/ }).click();
  await wait();
  console.log('normal day completed');
  const final = await page.evaluate(() => window.__qa.replies.at(-1));
  assert.equal(final.view.storageRevision, before + 1);
  await nav().getByRole('button', { name: '編成', exact: true }).click();
  await page.locator('.rf-logs summary').click();
  const firstLog = final.view.career.management.registrationLog[0];
  assert.ok(firstLog.reason);
  await page.getByLabel('履歴の球団').selectOption(firstLog.clubId);
  await page.locator('.rf-logs li').first().waitFor();
  assert.ok(!(await page.locator('.rf-logs').innerText()).includes('未記録'));
  assert.equal(final.view.career.season.games.filter((g) => g.result).length, 6);
  assert.equal(final.view.career.season.farmGames.filter((g) => g.result).length, 6);
  const button = (root, name) => root.getByRole('button', { name, exact: true });
  const switchLevel = async (label, level) =>
    button(page.getByRole('group', { name: label, exact: true }), level).click();
  await page.locator('[aria-label="二軍野手"] [data-player-id] button').first().click();
  await page.getByLabel('二軍の直近成績').waitFor();
  await openMenu(page, '日程');
  await switchLevel('日程の切替', '二軍');
  assert.match(await page.locator('.rs-standings caption').innerText(), /二軍順位/);
  const calendar = page.getByRole('region', { name: '自球団の月間日程' });
  await calendar.getByRole('button', { name: /2026-04-01/ }).click();
  await wait();
  await page.getByRole('heading', { name: '二軍 · 試合記録' }).waitFor();
  assert.equal(await page.evaluate(() => window.__qa.replies.at(-1).game.competition), 'farm');
  await button(page, '閉じる').click();
  await calendar.getByRole('button', { name: /2026-04-02/ }).click();
  await button(confirm, '進める').click();
  await wait();
  const second = await page.evaluate(() => window.__qa.replies.at(-1));
  assert.ok(second.ok, second.error);
  assert.equal(second.view.career.season.games.filter((g) => g.result).length, 12);
  assert.equal(second.view.career.season.farmGames.filter((g) => g.result).length, 12);
  assert.equal(
    await page.evaluate(() => window.__qa.progress.at(-1).progress.board.competition),
    'farm',
  );
  console.log('farm day and raw record verified');
  assert.ok(
    (await page.evaluate(() => window.__qa.progress)).some(
      (p) => p.progress.board.completedGames === 6,
    ),
  );
  await nav().getByRole('button', { name: '年度記録', exact: true }).click();
  await page.getByRole('button', { name: '順位', exact: true }).click();
  assert.equal(
    await page
      .locator('table')
      .filter({ has: page.locator('caption', { hasText: 'リーグ' }) })
      .count(),
    2,
  );
  await switchLevel('成績の切替', '二軍');
  await button(page, 'チーム成績').click();
  assert.equal(await page.locator('.rc-club-stats tbody tr').count(), 12);
  await page.screenshot({ path: resolve(dir, 'farm-team.png') });
  await button(page, '打撃').click();
  await page.locator('.ra-record-table tbody button').first().click();
  const stats = page.getByLabel('年度別・通算成績', { exact: true });
  await stats.waitFor();
  assert.match(await stats.innerText(), /二軍公式戦/);
  await switchLevel('選手成績の切替', '一軍');
  assert.match(await stats.innerText(), /一軍公式戦/);
  await button(page, '一覧へ戻る').click();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const name of ['ホーム', '編成', '選手', '日程', '記録']) {
      await openMenu(page, name);
      const fits = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth,
        screen: innerWidth,
      }));
      assert.ok(fits.width <= fits.screen + 1, JSON.stringify({ name, ...fits }));
    }
  }
  assert.deepEqual(errors, []);
  const result = {
    pitcherPromotion: true,
    reload: true,
    normalRoster: 840,
    leagueTables: 2,
    actualGames: 24,
    farmDay: true,
    farmRaw: true,
    farmPlayerStats: true,
    saveAtEnd: true,
    pageErrors: errors,
  };
  await writeFile(resolve(dir, 'pennant-ui-summary.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} catch (e) {
  console.error(e);
  try {
    await page.screenshot({
      animations: 'disabled',
      timeout: 10000,
      path: resolve(dir, 'pennant-ui-failure.png'),
      fullPage: true,
    });
  } catch (captureError) {
    console.error('Failure screenshot unavailable:', captureError.message);
  }
  throw e;
} finally {
  await browser.close();
}
