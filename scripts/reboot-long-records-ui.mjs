import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const dir = resolve('.tmp/reboot-qa');
await mkdir(resolve(dir, 'temp'), { recursive: true });
process.env.TEMP = resolve(dir, 'temp');
process.env.TMP = process.env.TEMP;
const input = process.env.REBOOT_LONG_UI_INPUT ?? 'long-pennant-v3';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }),
  errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const nav = () => page.getByRole('navigation', { name: 'メインメニュー', exact: true });
try {
  await page.addInitScript(
    ({ path }) => {
      // 実計算した世界の閲覧のみ。原記録の再計算・DB書込・合成成績の挿入は行わない。
      window.Worker = class {
        constructor() {
          window.__longUiWorker = this;
          this.requests = [];
          this.active = true;
        }
        async postMessage(request) {
          this.requests.push(request.kind);
          if (request.kind !== 'query') throw new Error('閲覧専用検証');
          const start = performance.now();
          const response = await fetch(path);
          if (!response.ok) throw new Error('10年チェックポイントがありません');
          const bytes = await response.arrayBuffer();
          const stream = new Blob([bytes]).stream();
          this.career = await new Response(
            new Uint8Array(bytes)[0] === 31
              ? stream.pipeThrough(new DecompressionStream('gzip'))
              : stream,
          ).json();
          this.loadMs = performance.now() - start;
          if (this.active)
            this.onmessage({
              data: {
                requestId: request.requestId,
                revision: 1,
                ok: true,
                view: {
                  version: 'reboot-prototype-0.4.0',
                  career: this.career,
                  unsaved: false,
                  storageRevision: 20,
                },
                plays: [],
              },
            });
        }
        terminate() {
          this.active = false;
        }
      };
    },
    { path: `/.tmp/reboot-qa/${input}/career-2035.json.gz` },
  );
  await page.goto('http://127.0.0.1:5174/reboot.html', {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });
  await nav().getByRole('button', { name: '成績', exact: true }).waitFor({ timeout: 120000 });
  const counts = await page.evaluate(() => {
    const c = window.__longUiWorker.career;
    return {
      active: c.players.filter((p) => !p.retiredOn).length,
      retired: c.players.filter((p) => p.retiredOn).length,
      archives: c.archives.length,
      games: [...c.archives, c.season].reduce(
        (n, s) => n + s.games.filter((g) => g.result).length,
        0,
      ),
      loadMs: window.__longUiWorker.loadMs,
    };
  });
  assert.equal(counts.active, 840);
  assert.equal(counts.archives, 9);
  assert.equal(counts.games, 8580);
  assert.ok(counts.retired > 0);
  const recordsStart = performance.now();
  await nav().getByRole('button', { name: '成績', exact: true }).click();
  const screen = page.getByRole('region', { name: '全球団の成績閲覧', exact: true });
  await screen.waitFor();
  await screen.getByLabel('表示年度', { exact: true }).selectOption('2026');
  await screen.getByLabel('現役・引退', { exact: true }).selectOption('retired');
  await screen.getByLabel('最小打席数', { exact: true }).fill('200');
  await screen.getByRole('checkbox', { name: '記録のある選手のみ', exact: true }).check();
  const table = screen.getByRole('region', { name: '全球団の個人成績表', exact: true });
  const first = table.locator('tbody tr').first();
  await first.waitFor();
  const id = await first.getAttribute('data-player-id');
  const expected = await page.evaluate((id) => {
    const c = window.__longUiWorker.career;
    const rows = [...c.archives, c.season].flatMap((s) =>
      s.games.flatMap((g) => g.result.batting.filter((p) => p.playerId === id)),
    );
    const hits = rows.reduce((n, p) => n + p.hits, 0),
      ab = rows.reduce((n, p) => n + p.atBats, 0);
    return {
      avg: Number((hits / ab).toFixed(3)),
      player: c.players.find((p) => p.playerId === id),
    };
  }, id);
  await first.getByRole('button').click();
  const dialog = page.getByRole('dialog', { name: '成績からの選手詳細', exact: true });
  const detail = dialog.getByRole('region', { name: '選手詳細', exact: true });
  await detail.getByLabel('成績の期間', { exact: true }).selectOption('career');
  assert.equal(Number(await detail.locator('tr.r-total td').first().innerText()), expected.avg);
  await detail.getByRole('button', { name: '能力', exact: true }).click();
  await detail.getByText(/能力・状態は引退時の保持値/).waitFor();
  assert.equal(await detail.locator('.r-abilities').getByRole('meter').count(), 22);
  assert.equal(
    await detail
      .getByRole('group', { name: '守備位置を選択', exact: true })
      .getByRole('button')
      .count(),
    9,
  );
  await detail.getByRole('button', { name: '状態・成長', exact: true }).click();
  await detail.getByRole('img', { name: /推移/ }).waitFor();
  await page.screenshot({ path: resolve(dir, `${input}-ten-year-detail.png`) });
  await dialog.getByRole('button', { name: '一覧へ戻る', exact: true }).click();
  assert.equal(await screen.getByLabel('表示年度', { exact: true }).inputValue(), '2026');
  const recordsAndDetailMs = performance.now() - recordsStart;
  await screen.getByRole('button', { name: '世代別起用', exact: true }).click();
  const report = screen.getByRole('region', { name: '世代別起用' });
  const annual = screen.getByLabel('表示年度', { exact: true });
  await annual.selectOption('2035');
  const cohort = report.locator('[data-group="joined"]');
  const entryPA = cohort.locator('[data-measure="pa"] strong');
  const readShare = async (club, year) => {
    const expected = await page.evaluate(
      ({ club, year }) => {
        const c = window.__longUiWorker.career;
        const initial = new Set(c.archives[0].rosterAtStart.map((p) => p.playerId));
        let pa = 0,
          joined = 0;
        for (const season of [...c.archives, c.season]) {
          if (year !== 'career' && season.year !== year) continue;
          const players = new Set(
            season.rosterAtStart
              .filter((r) => club === 'all' || r.clubId === club)
              .map((r) => r.playerId),
          );
          for (const g of season.games)
            for (const b of g.result.batting)
              if (players.has(b.playerId)) {
                pa += b.plateAppearances;
                if (!initial.has(b.playerId)) joined += b.plateAppearances;
              }
        }
        return ((joined * 100) / pa).toFixed(2) + '%';
      },
      { club, year },
    );
    assert.equal(await entryPA.innerText(), expected);
    return expected;
  };
  const newBatterShare = await readShare('all', 2035);
  await cohort.getByRole('button').click();
  assert.equal(await report.locator('svg circle').count(), 10);
  await report.getByRole('img', { name: /翌年以降の加入の打席割合/ }).waitFor();
  await report.screenshot({
    animations: 'disabled',
    path: resolve(dir, `${input}-generation-report.png`),
  });
  await report.getByLabel('起用の球団').selectOption('club-h');
  await readShare('club-h', 2035);
  await annual.selectOption('career');
  await readShare('club-h', 'career');
  await report.getByRole('button', { name: '投球アウト', exact: true }).click();
  await report.getByRole('img', { name: /翌年以降の加入の投球アウト割合/ }).waitFor();
  for (const width of [1280, 1024, 860, 768, 560, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const fit = await report.evaluate((el) => ({
      document: document.documentElement.scrollWidth,
      screen: innerWidth,
      overflows: [...el.querySelectorAll('.rg-share,.rg-line,.rg-grid')].filter(
        (v) => v.scrollWidth > v.clientWidth + 1,
      ).length,
    }));
    assert.ok(fit.document <= fit.screen + 1 && fit.overflows === 0, JSON.stringify(fit));
    const overlap = await report
      .locator('.ra-chart-date')
      .evaluateAll((nodes) =>
        nodes.some(
          (v, i) =>
            i > 0 && nodes[i - 1].getBoundingClientRect().right > v.getBoundingClientRect().left,
        ),
      );
    assert.equal(overlap, false, `年度表示が重なっています ${width}px`);
    if (width === 390)
      await report.screenshot({
        animations: 'disabled',
        path: resolve(dir, `${input}-generation-390.png`),
      });
  }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    assert.ok(fits);
  }
  assert.deepEqual(await page.evaluate(() => window.__longUiWorker.requests), ['query']);
  assert.deepEqual(errors, []);
  const result = {
    ...counts,
    newBatterShare,
    recordsAndDetailMs,
    retiredCareerAverage: expected.avg,
    queriesOnly: true,
    pageErrors: errors,
    input,
  };
  await writeFile(resolve(dir, `${input}-ten-year-ui.json`), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} catch (e) {
  await page.screenshot({ path: resolve(dir, 'ten-year-ui-failure.png'), fullPage: true });
  throw e;
} finally {
  await browser.close();
}
