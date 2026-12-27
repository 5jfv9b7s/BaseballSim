import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
const dir = resolve('.tmp/reboot-qa');
await mkdir(resolve(dir, 'temp'), { recursive: true });
const reference = resolve(dir, 'farm-v6-311001-results.json.gz');
await access(reference).catch(() => {
  throw new Error(
    '比較データを先に生成してください。node scripts/reboot-farm-bench.ts v6 311001:1',
  );
});
process.env.TEMP = resolve(dir, 'temp');
process.env.TMP = process.env.TEMP;
const preview = process.env.REBOOT_PREVIEW
  ? await (
      await import('vite')
    ).preview({
      configFile: 'vite.reboot.config.ts',
      preview: { host: '127.0.0.1', port: 5189, strictPort: true },
    })
  : null;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }),
  errors = [];
page.on('pageerror', (e) => errors.push(e.message));
let stage = 'start';
const start = performance.now();
const pulse = setInterval(
  () =>
    console.log(JSON.stringify({ stage, seconds: Math.round((performance.now() - start) / 1000) })),
  15000,
);
const nav = () => page.getByRole('navigation', { name: 'メインメニュー', exact: true });
const wait = () =>
  page.locator('.r-loading,.rs-progress').waitFor({ state: 'hidden', timeout: 600000 });
const reply = () => page.evaluate(() => window.__normalQa.last);
try {
  await page.addInitScript(() => {
    window.__normalQa = { last: null, progress: 0, frames: [] };
    const Original = window.Worker;
    window.Worker = class extends Original {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', (e) => {
          if (e.data.kind === 'advance-progress') {
            window.__normalQa.progress++;
            const start = performance.now();
            requestAnimationFrame(() =>
              requestAnimationFrame(() => window.__normalQa.frames.push(performance.now() - start)),
            );
          } else if (e.data.requestId) window.__normalQa.last = e.data;
        });
      }
    };
  });
  await page.goto(
    preview ? 'http://127.0.0.1:5189/reboot.html' : 'http://127.0.0.1:5174/reboot.html',
    {
      waitUntil: 'domcontentloaded',
      timeout: 60000,
    },
  );
  await page.getByLabel('シード', { exact: true }).fill('311001');
  await page.getByRole('button', { name: '新しい球団史を始める', exact: true }).click();
  await wait();
  await nav().getByRole('button', { name: '編成', exact: true }).click();
  await page.getByLabel(/登録の自動調整を許可/).check();
  await page.getByRole('button', { name: '編成を確定', exact: true }).click();
  await wait();
  await nav().getByRole('button', { name: '日程', exact: true }).click();
  const beforeRevision = (await reply()).view.storageRevision;
  stage = 'normal year: 1578 actual games';
  const progressStart = performance.now();
  await page.getByRole('button', { name: '今季終了まで', exact: true }).click();
  await page
    .getByRole('dialog', { name: '日程を進めますか？', exact: true })
    .getByRole('button', { name: '進める', exact: true })
    .click();
  await wait();
  const simulatedMs = performance.now() - progressStart;
  const progressPackets = await page.evaluate(() => window.__normalQa.progress);
  const frames = await page.evaluate(() => window.__normalQa.frames.sort((a, b) => a - b));
  const finished = await reply();
  assert.equal(finished.ok, true, finished.error);
  const before = finished.view.career;
  assert.equal(before.season.phase, 'offseason');
  assert.equal(before.season.games.filter((g) => g.result).length, 858);
  assert.equal(finished.view.storageRevision, beforeRevision + 1);
  const node = JSON.parse(gunzipSync(await readFile(reference)).toString('utf8'));
  assert.deepEqual(
    before.season.games.map((g) => g.result),
    node[0],
  );
  assert.deepEqual(
    before.season.farmGames.map((g) => g.result),
    node[1],
  );
  const storage = await page.evaluate(async (careerId) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('baseball-sim-reboot-r1');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const blocks = await new Promise((resolve, reject) => {
      const req = db.transaction('save_blocks').objectStore('save_blocks').getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    db.close();
    const own = blocks.filter((b) => b.careerId === careerId);
    return {
      blocks: own.length,
      compressedBytes: own.reduce((n, b) => n + b.payload.size, 0),
      gameBlocks: own.filter((b) => b.kind === 'game').length,
      originEstimate: await navigator.storage.estimate(),
    };
  }, before.careerId);
  assert.equal(storage.gameBlocks, 1578);
  stage = 'reload actual browser IndexedDB';
  const reloadStart = performance.now();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await wait();
  await nav().getByRole('button', { name: 'セーブ', exact: true }).click();
  page.on('dialog', (d) => d.accept());
  await page
    .getByRole('button', { name: /^自動保存/ })
    .first()
    .click();
  await wait();
  // 全年度データをPlaywrightへ転送して照合する時間は画面の再開時間に含めない。
  const reloadMs = performance.now() - reloadStart;
  assert.deepEqual((await reply()).view.career, before);
  await nav().getByRole('button', { name: 'ホーム', exact: true }).click();
  await page.getByRole('button', { name: /来季の準備へ進む/ }).click();
  stage = 'first ballot and mid-draft reload';
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  const confirm = async (name) => {
    await click(name);
    await click('確定する');
    await wait();
  };
  await confirm('ドラフト会議へ');
  await page.getByLabel('候補の守備位置').selectOption('P');
  await page.locator('button.rd-prospect').first().click();
  await click('比較に固定');
  await page.locator('button.rd-prospect').nth(1).click();
  await click('持ち球');
  await page.screenshot({ path: resolve(dir, 'draft-real.png') });
  await confirm('入札する');
  await page
    .getByRole('status')
    .filter({ hasText: /当選|外れ|交渉権/ })
    .first()
    .waitFor();
  const getDraft = () => page.evaluate(() => window.__normalQa.last.view.career.season.draft);
  const mid = await getDraft();
  assert.ok(mid.picks.length);
  assert.deepEqual(mid.pool, before.season.draft.pool);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await wait();
  await nav().getByRole('button', { name: 'セーブ', exact: true }).click();
  await page
    .getByRole('button', { name: /^自動保存/ })
    .first()
    .click();
  await wait();
  assert.deepEqual(await getDraft(), mid);
  await nav().getByRole('button', { name: 'ホーム', exact: true }).click();
  await page.getByRole('button', { name: /来季の準備へ進む/ }).click();
  await confirm('自動指名');
  assert.ok((await getDraft()).picks.every((p) => p.signed === null));
  await confirm('入団契約を確定');
  await page
    .getByRole('checkbox', { name: '退団・入団・更新条件を確認しました', exact: true })
    .check();
  stage = 'rollover and archived game';
  await page.getByRole('button', { name: '条件を確定して2027年度へ', exact: true }).click();
  await wait();
  const after = (await reply()).view.career;
  assert.equal(after.season.year, 2027);
  assert.equal(after.archives.length, 1);
  const draft = after.archives[0].draft;
  assert.equal(draft.stage, 'ready');
  const signed = draft.picks.filter((p) => p.signed);
  assert.equal(
    after.players.filter((p) => p.clubId).length,
    840 - draft.releases.length - before.season.retiringIds.length + signed.length,
  );
  for (const pick of signed)
    assert.ok(after.players.some((p) => p.clubId === pick.clubId && p.playerId === pick.playerId));
  await nav().getByRole('button', { name: '成績', exact: true }).click();
  await click('ドラフト');
  await page.getByLabel('表示年度', { exact: true }).selectOption('2026');
  assert.equal(await page.locator('.rd-results tbody tr').count(), draft.picks.length);
  await page.locator('.rd-results tbody button').first().click();
  await page.locator('.ra-detail-dialog').waitFor();
  await page.screenshot({ path: resolve(dir, 'draft-history.png') });
  await click('一覧へ戻る');
  assert.deepEqual(
    after.archives[0].games.map((g) => g.result.score),
    before.season.games.map((g) => g.result.score),
  );
  await nav().getByRole('button', { name: '日程', exact: true }).click();
  assert.ok(after.archives[0].summary?.fullRef);
  assert.deepEqual(
    after.archives[0].farmGames.map((g) => [g.recordRef, g.result.score]),
    before.season.farmGames.map((g) => [g.recordRef, g.result.score]),
  );
  await page
    .getByRole('group', { name: '日程の切替' })
    .getByRole('button', { name: '二軍' })
    .click();
  await page.getByLabel('表示年度', { exact: true }).selectOption('2026');
  await page
    .getByRole('region', { name: '自球団の月間日程', exact: true })
    .getByRole('button', { name: /2026-04-01/ })
    .click();
  await wait();
  const raw = (await reply()).game;
  assert.deepEqual(
    raw.result,
    before.season.farmGames.find((g) => g.gameId === raw.state.gameId).result,
  );
  await page.screenshot({ path: resolve(dir, 'normal-year-archived-game.png') });
  assert.deepEqual(errors, []);
  const summary = {
    status: 'passed',
    actualGames: 1578,
    nodeResultsIdentical: true,
    simulatedMs,
    reloadMs,
    storage,
    progressPackets,
    frameMs: {
      count: frames.length,
      median: frames[Math.floor(frames.length / 2)],
      p95: frames[Math.floor(frames.length * 0.95)],
    },
    endedAt2027: true,
    archivedRaw: true,
    draftReload: true,
    draftHistory: true,
    signed: signed.length,
    pageErrors: errors,
  };
  await writeFile(
    resolve(dir, 'normal-season-v6-ui-summary.json'),
    JSON.stringify(summary, null, 2),
  );
  console.log(JSON.stringify(summary));
} catch (e) {
  await page.screenshot({ path: resolve(dir, 'normal-season-ui-failure.png'), fullPage: true });
  throw e;
} finally {
  clearInterval(pulse);
  await browser.close();
  if (preview) await preview.close();
}
