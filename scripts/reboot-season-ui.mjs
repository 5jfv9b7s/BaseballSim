import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const dir = resolve('.tmp/reboot-qa');
await mkdir(resolve(dir, 'temp'), { recursive: true });
process.env.TEMP = resolve(dir, 'temp');
process.env.TMP = process.env.TEMP;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
let stage = 'start';
const started = performance.now();
const pulse = setInterval(
  () =>
    console.log(
      JSON.stringify({ stage, elapsedSeconds: Math.round((performance.now() - started) / 1000) }),
    ),
  15000,
);
const wait = async () => {
  await page.locator('.r-loading, .rs-progress').waitFor({ state: 'hidden', timeout: 600000 });
};
const reply = () => page.evaluate(() => window.__rebootQa.replies.at(-1));
const career = async () => {
  const r = await reply();
  assert.equal(r.ok, true, r.error);
  return r.view.career;
};
const name = (p) => `${p.familyName} ${p.givenName}`;
const nav = () => page.getByRole('navigation', { name: 'メインメニュー', exact: true });
try {
  await page.addInitScript(() => {
    window.__rebootQa = { replies: [], requests: [], progress: [] };
    const Original = window.Worker;
    window.Worker = class extends Original {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', (e) => {
          if (e.data.kind === 'advance-progress') window.__rebootQa.progress.push(e.data);
          else if (e.data.requestId) window.__rebootQa.replies.push(e.data);
        });
      }
      postMessage(message, ...args) {
        window.__rebootQa.requests.push({ kind: message.kind });
        return super.postMessage(message, ...args);
      }
    };
  });
  await page.goto('http://127.0.0.1:5174/', { timeout: 60000 });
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
  let c = await career();
  assert.equal(c.players.length, 128);
  const club = c.clubs.find((v) => v.clubId === c.controlledClubId),
    originalYear = c.season.year;
  const oldStarter = club.pitcherIds[0],
    wantedStarter = club.pitcherIds[2];
  const reserve = club.lineup[0].playerId.replace(/01$/, '13');
  const promoted = club.lineup[0].playerId.replace(/01$/, '16');
  const closer = c.management.clubs[club.clubId].relief.find((r) => r.role === 'closer').playerId;
  stage = 'edit formation';
  await nav().getByRole('button', { name: '編成', exact: true }).click();
  const form = page.getByRole('region', { name: '球団編成', exact: true });
  await form.getByRole('button', { name: '投手オーダー', exact: true }).click();
  const wantedName = name(c.players.find((p) => p.playerId === wantedStarter));
  for (let i = 0; i < 2; i++)
    await form
      .getByRole('button', { name: `${wantedName}をローテーションで前へ`, exact: true })
      .click();
  const closerName = name(c.players.find((p) => p.playerId === closer));
  await form.getByRole('button', { name: `${closerName}の情報`, exact: true }).click();
  // この確認プレイだけ、全局面で選べる抑えに設定し、登板への反映を確実に観察する。
  await form.getByLabel('救援の開始回', { exact: true }).fill('1');
  await form.getByLabel('救援の点差下限', { exact: true }).fill('');
  await form.getByLabel('救援の点差上限', { exact: true }).fill('');
  for (const label of ['同点', 'ビハインド'])
    await form.getByRole('checkbox', { name: label, exact: true }).check();
  await form.getByRole('button', { name: '野手オーダー', exact: true }).click();
  await form
    .getByRole('button', {
      name: `${name(c.players.find((p) => p.playerId === reserve))}の情報`,
      exact: true,
    })
    .click();
  await form.getByRole('button', { name: '二軍へ移す', exact: true }).click();
  await form
    .getByRole('button', {
      name: `${name(c.players.find((p) => p.playerId === promoted))}の情報`,
      exact: true,
    })
    .click();
  await form.getByRole('button', { name: '一軍へ登録', exact: true }).click();
  await form.getByLabel('控え選手を入れる打順', { exact: true }).selectOption('0');
  await form
    .getByRole('checkbox', {
      name: '理想オーダーを基本に、疲労・体力・調子による休養を自動調整',
      exact: true,
    })
    .uncheck();
  assert.equal((await career()).management.registrationLog.length, 0);
  await page.screenshot({ path: resolve(dir, 'usage-formation.png'), fullPage: true });
  await nav().getByRole('button', { name: 'ホーム', exact: true }).click();
  await wait();
  c = await career();
  assert.equal(c.management.clubs[club.clubId].rotation[0], wantedStarter);
  assert.deepEqual(
    c.management.registrationLog.map((v) => v.playerId).sort(),
    [reserve, promoted].sort(),
  );
  assert.equal(c.management.players[reserve].eligibleOn, '2026-04-11');
  stage = 'first day and pause';
  const storageBeforePause = (await reply()).view.storageRevision;
  await nav().getByRole('button', { name: '日程', exact: true }).click();
  assert.equal(await nav().getByRole('button', { name: 'オフ', exact: true }).count(), 0);
  await page.getByRole('button', { name: '今季終了まで', exact: true }).click();
  await page
    .getByRole('dialog', { name: '日程を進めますか？' })
    .getByRole('button', { name: '進める', exact: true })
    .click();
  const advancing = page.getByRole('dialog', { name: '日程進行', exact: true });
  await advancing.waitFor();
  await advancing.getByRole('button', { name: '当日終了後に一時停止', exact: true }).click();
  await advancing.getByRole('button', { name: '当日終了後に停止します', exact: true }).waitFor();
  await page.screenshot({ path: resolve(dir, 'schedule-progress-pausing.png') });
  await wait();
  assert.equal((await reply()).view.storageRevision, storageBeforePause + 1);
  const pausePackets = await page.evaluate(() => window.__rebootQa.progress);
  assert.ok(pausePackets.some((p) => p.progress.completedDays === 1));
  assert.ok(pausePackets.every((p) => p.progress.completedDays <= 1));
  assert.ok(
    pausePackets.every((p) => p.progress.board.completedGames === p.progress.completedDays * 2),
  );

  c = await career();
  assert.equal(c.season.dayIndex, 1);
  await nav().getByRole('button', { name: '日程', exact: true }).click();
  await page.locator('.r-calendar > button').first().click();
  await wait();
  const record = (await reply()).game;
  assert.ok(record);
  const side = record.fixture.teams.home.clubId === club.clubId ? 'home' : 'away';
  assert.equal(record.fixture.teams[side].pitcherIds[0], wantedStarter);
  assert.equal(record.fixture.teams[side].lineup[0].playerId, promoted);
  assert.ok(record.result.batting.some((v) => v.playerId === promoted && v.plateAppearances > 0));
  assert.ok(record.state.usedPitcherIds[side].includes(closer));
  assert.ok(record.result.pitching.find((p) => p.playerId === closer).pitches > 0);
  assert.ok(!record.state.usedPitcherIds[side].includes(oldStarter));
  assert.ok(!record.selection.teams[side].benchIds.includes(reserve));
  await page.getByRole('region', { name: '登板と自動采配の結果', exact: true }).waitFor();
  await page.screenshot({ path: resolve(dir, 'usage-game.png'), fullPage: true });
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  stage = 'actual first-day statistics';
  await nav().getByRole('button', { name: '年度記録', exact: true }).click();
  const recordScreen = page.getByRole('region', { name: '全球団の成績閲覧', exact: true });
  await recordScreen.getByLabel('成績の球団', { exact: true }).selectOption(club.clubId);
  const statsTable = recordScreen.getByRole('region', { name: '全球団の個人成績表', exact: true });
  const promotedLine = record.result.batting.find((v) => v.playerId === promoted);
  assert.equal(
    Number(
      await statsTable
        .locator(`tr[data-player-id="${promoted}"] td[data-metric="pa"]`)
        .textContent(),
    ),
    promotedLine.plateAppearances,
  );
  await recordScreen
    .getByRole('group', { name: '成績画面の表示', exact: true })
    .getByRole('button', { name: '投手', exact: true })
    .click();
  assert.equal(
    Number(
      await statsTable
        .locator(`tr[data-player-id="${closer}"] td[data-metric="pitches"]`)
        .textContent(),
    ),
    record.result.pitching.find((v) => v.playerId === closer).pitches,
  );
  await nav().getByRole('button', { name: '日程', exact: true }).click();
  stage = 'finish first season';
  const storageBeforeFinish = (await reply()).view.storageRevision;
  await page.evaluate(() => {
    window.__rebootQa.progress = [];
  });
  await page.locator('.r-calendar > button').last().click();
  await page
    .getByRole('dialog', { name: '日程を進めますか？' })
    .getByRole('button', { name: '進める', exact: true })
    .click();
  await page.waitForFunction(() =>
    window.__rebootQa.progress.some((p) => p.progress.completedDays >= 2),
  );
  await page.screenshot({ path: resolve(dir, 'schedule-progress-live.png') });
  await wait();
  assert.equal((await reply()).view.storageRevision, storageBeforeFinish + 1);
  const finishPackets = await page.evaluate(() => window.__rebootQa.progress);
  assert.ok(
    finishPackets.some((p) => p.progress.completedDays === 5 && p.progress.stage === 'saving'),
  );
  assert.ok(
    finishPackets.every(
      (p) => !('players' in p) && !('view' in p) && JSON.stringify(p).length < 30000,
    ),
  );
  assert.ok(
    finishPackets.every(
      (p) => p.progress.board.completedGames === (p.progress.completedDays + 1) * 2,
    ),
  );
  await page.screenshot({ path: resolve(dir, 'schedule-complete.png'), fullPage: true });
  c = await career();
  assert.equal(c.season.phase, 'offseason');
  assert.equal(c.season.games.filter((g) => g.result).length, 12);
  const past = JSON.parse(JSON.stringify(c.season)),
    pastResults = past.games.map((g) => g.result);
  const firstRecord = JSON.stringify(record.result);
  const pastProjection = await page.evaluate(async () => {
    const { recordRows } = await import('/src/reboot/records.ts');
    const c = window.__rebootQa.replies.at(-1).view.career;
    return recordRows(c, c.season.year);
  });
  await nav().getByRole('button', { name: 'ホーム', exact: true }).click();
  await page.getByRole('button', { name: '来季の準備へ進む', exact: false }).click();
  const off = page.getByRole('dialog', { name: '来季の準備', exact: true });
  await off.waitFor();
  const salary = off.getByRole('textbox').first();
  const oldSalary = await salary.inputValue();
  await salary.fill('invalid');
  assert.equal(
    await off
      .getByRole('button', { name: `条件を確定して${originalYear + 1}年度へ`, exact: true })
      .isDisabled(),
    true,
  );
  await salary.fill(oldSalary);
  await off.getByRole('button', { name: '戻る', exact: true }).click();
  await page.getByRole('button', { name: '来季の準備へ進む', exact: false }).click();
  assert.equal(await salary.inputValue(), oldSalary);
  await page.screenshot({ path: resolve(dir, 'offseason-progress-flow.png') });
  await page
    .getByRole('checkbox', { name: '引退・補充・更新条件を確認しました', exact: true })
    .check();
  stage = 'rollover';
  await page
    .getByRole('button', { name: `条件を確定して${originalYear + 1}年度へ`, exact: true })
    .click();
  await wait();
  c = await career();
  assert.equal(c.season.year, originalYear + 1);
  assert.equal(c.season.dayIndex, 0);
  assert.deepEqual(
    c.archives[0].games.map((g) => g.result),
    pastResults,
  );
  assert.equal(c.players.filter((p) => !p.retiredOn).length, 128);
  stage = 'save and reload';
  await nav().getByRole('button', { name: 'システム', exact: true }).click();
  await page.getByRole('button', { name: '現在のプレイを手動保存', exact: true }).click();
  await wait();
  const beforeReload = await career();
  await page.reload();
  await wait();
  await nav().getByRole('button', { name: 'セーブ', exact: true }).click();
  page.on('dialog', (d) => d.accept());
  await page
    .getByRole('button', { name: /^手動保存/ })
    .first()
    .click();
  await wait();
  c = await career();
  assert.deepEqual(c, beforeReload);
  stage = 'resume next year';
  await nav().getByRole('button', { name: 'ホーム', exact: true }).click();
  await page.getByRole('button', { name: /今日の試合へ/ }).click();
  await wait();
  c = await career();
  assert.equal(c.season.year, originalYear + 1);
  assert.equal(c.season.dayIndex, 1);
  assert.deepEqual(
    c.archives[0].games.map((g) => g.result),
    pastResults,
  );
  stage = 'past records';
  await nav().getByRole('button', { name: '成績', exact: true }).click();
  await page.getByLabel('表示年度', { exact: true }).selectOption(String(originalYear));
  const restoredProjection = await page.evaluate(async (year) => {
    const { recordRows } = await import('/src/reboot/records.ts');
    return recordRows(window.__rebootQa.replies.at(-1).view.career, year);
  }, originalYear);
  assert.deepEqual(restoredProjection, pastProjection);
  const records = page.getByRole('region', { name: '全球団の成績閲覧', exact: true });
  await records.getByLabel('成績の球団', { exact: true }).selectOption(club.clubId);
  await records
    .getByRole('region', { name: '全球団の個人成績表', exact: true })
    .locator(`tr[data-player-id="${promoted}"]`)
    .getByRole('button')
    .click();
  const playerDialog = page.getByRole('dialog', { name: '成績からの選手詳細', exact: true });
  const playerDetail = playerDialog.getByRole('region', { name: '選手詳細', exact: true });
  await playerDetail.getByLabel('成績の期間', { exact: true }).selectOption('career');
  const allBatting = [...c.archives, c.season].flatMap((s) =>
    s.games.flatMap((g) => g.result?.batting.filter((p) => p.playerId === promoted) ?? []),
  );
  const totalHits = allBatting.reduce((n, v) => n + v.hits, 0),
    totalAB = allBatting.reduce((n, v) => n + v.atBats, 0);
  assert.equal(
    await playerDetail.locator('.ra-stat-strip dd').first().textContent(),
    totalAB ? (totalHits / totalAB).toFixed(3) : '—',
  );
  await playerDetail.getByRole('button', { name: '能力', exact: true }).click();
  assert.equal(
    Number(
      await playerDetail
        .getByRole('meter', { name: '対右ミート', exact: true })
        .getAttribute('value'),
    ),
    c.players.find((p) => p.playerId === promoted).abilities['batting.contactVsRight'].valueMilli,
  );
  await playerDetail
    .getByText(new RegExp(`現在能力・状態：${c.season.dates[c.season.dayIndex]}`))
    .waitFor();
  await playerDialog.getByRole('button', { name: '一覧へ戻る', exact: true }).click();
  await records
    .getByRole('group', { name: '成績画面の表示', exact: true })
    .getByRole('button', { name: '年度のメンバー', exact: true })
    .click();
  await page.getByRole('heading', { name: '年度のメンバー', exact: true }).waitFor();
  await page.screenshot({ path: resolve(dir, 'usage-archives.png'), fullPage: true });
  await nav().getByRole('button', { name: '日程', exact: true }).click();
  await page.getByLabel('表示年度', { exact: true }).selectOption(String(originalYear));
  await page.locator('.r-calendar > button').first().click();
  await wait();
  assert.equal(JSON.stringify((await reply()).game.result), firstRecord);
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  for (const [width, height] of [
    [1280, 720],
    [390, 844],
    [320, 720],
  ]) {
    await page.setViewportSize({ width, height });
    await nav().getByRole('button', { name: '編成', exact: true }).click();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    );
    await nav().getByRole('button', { name: '選手', exact: true }).click();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    );
  }
  assert.deepEqual(errors, []);
  const summary = {
    status: 'passed',
    calculatedGames: 14,
    firstSeasonGames: 12,
    nextYearDays: 1,
    year: c.season.year,
    configuredStarter: wantedStarter,
    configuredCloser: closer,
    promotedBatter: promoted,
    actualPitcherOrder: record.state.usedPitcherIds[side],
    retainedArchives: c.archives.length,
    retainedRetiredPlayers: c.players.filter((p) => p.retiredOn).length,
    pageErrors: errors.length,
    seconds: Math.round((performance.now() - started) / 1000),
    longTermPerformanceAndBalance: 'not tested',
  };
  await writeFile(resolve(dir, 'season-ui-summary.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary));
} catch (e) {
  console.log(JSON.stringify({ stage, error: e.message }));
  await page.screenshot({ path: resolve(dir, 'season-ui-failure.png'), fullPage: true });
  throw e;
} finally {
  clearInterval(pulse);
  await browser.close();
}
