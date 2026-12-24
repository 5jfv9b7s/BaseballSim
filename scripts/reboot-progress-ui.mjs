import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
const dir = resolve('.tmp/reboot-qa');
await mkdir(resolve(dir, 'temp'), { recursive: true });
process.env.TEMP = resolve(dir, 'temp');
process.env.TMP = process.env.TEMP;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
try {
  // 表示だけの合成順位。実Worker・試合・IndexedDBへは書き込まない。
  await page.addInitScript(() => {
    window.Worker = class {
      constructor() {
        window.__progressFixture = this;
        this.requests = [];
      }
      async postMessage(request) {
        this.requests.push(request);
        const { createCareer, closeSeason } = await import('/src/reboot/career.ts');
        const { beginAdvance } = await import('/src/reboot/schedule.ts');
        if (request.kind === 'query') {
          this.career = createCareer('progress-display-only', 20261224, 'club-h');
          const c = this.career;
          const off = location.search.includes('off-fixture');
          if (!off) {
            const template = c.season.games.slice(0, 2);
            c.season.dates = Array.from({ length: 42 }, (_, i) =>
              new Date(Date.UTC(2026, 3, i + 1)).toISOString().slice(0, 10),
            );
            c.season.games = c.season.dates.flatMap((date, i) =>
              template.map((g) => ({
                ...g,
                gameId: `display-${i}-${g.gameId}`,
                date,
                result: null,
              })),
            );
          }
          c.season.dayIndex = off ? c.season.dates.length : 40;
          for (const [i, g] of c.season.games.entries()) {
            if (c.season.dates.indexOf(g.date) >= c.season.dayIndex) continue;
            const winner = i % 5 === 0 ? 'draw' : i % 3 === 0 ? 'away' : 'home';
            g.result = {
              gameId: g.gameId,
              winner,
              resultRevision: 1,
              score: { home: winner === 'away' ? 0 : 1, away: winner === 'home' ? 0 : 1 },
              innings: { home: [0], away: [0] },
              batting: [],
              pitching: [],
              totalPitches: 0,
              completedAppearances: 0,
              contributionKey: 'display-fixture-only',
            };
          }
          if (off) closeSeason(c);
          this.onmessage({
            data: {
              requestId: request.requestId,
              revision: 1,
              ok: true,
              view: {
                version: 'reboot-prototype-0.2.0',
                career: c,
                storageRevision: 0,
                unsaved: false,
              },
              plays: [],
            },
          });
        } else if (request.kind === 'advance') {
          this.advanceRequest = request;
          this.progress = beginAdvance(this.career, request.days);
          this.onmessage({
            data: {
              kind: 'advance-progress',
              requestId: request.requestId,
              revision: 1,
              progress: this.progress,
            },
          });
        }
      }
      terminate() {}
    };
  });
  await page.goto('http://127.0.0.1:5174/reboot.html', {
    waitUntil: 'domcontentloaded',
    timeout: 90000,
  });
  await page.getByRole('button', { name: /今日の試合へ/ }).click();
  const dialog = page.getByRole('dialog', { name: '日程進行', exact: true });
  await dialog.waitFor();
  for (const [width, height] of [
    [1440, 900],
    [1280, 768],
    [900, 720],
    [390, 844],
    [320, 720],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(100);
    const layout = await dialog.evaluate((d) => ({
      wide: d.scrollWidth > d.clientWidth + 1,
      tall: d.scrollHeight > d.clientHeight + 1,
    }));
    assert.equal(layout.wide, false, `${width} progress width`);
    if (layout.tall && width >= 900)
      console.log(
        await dialog.evaluate((d) =>
          [...d.children].map((e) => ({
            class: e.className,
            height: e.getBoundingClientRect().height,
          })),
        ),
      );
    if (width >= 900) assert.equal(layout.tall, false, `${width}x${height} progress height`);
    const labels = await dialog.locator('.rs-date-label').evaluateAll((nodes) =>
      nodes.map((n) => ({
        name: n.textContent,
        left: n.getBoundingClientRect().left,
        right: n.getBoundingClientRect().right,
      })),
    );
    assert.equal(labels[0].name, '4/11');
    assert.equal(labels.at(-1).name, '5/10');
    for (let i = 1; i < labels.length; i++)
      assert.ok(labels[i].left > labels[i - 1].right + 2, `日付重複 ${width}px`);
    const viewBox = await dialog.locator('.rs-chart > svg').getAttribute('viewBox');
    assert.ok(Number(viewBox.split(' ')[2]) < width);
    await page.screenshot({ path: resolve(dir, `progress-display-${width}.png`) });
  }
  await page.keyboard.press('Escape');
  await dialog.getByRole('button', { name: '当日終了後に停止します', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(
    await page.evaluate(
      () => window.__progressFixture.requests.filter((r) => r.kind === 'pause').length,
    ),
    1,
  );
  await page.evaluate(() => {
    const w = window.__progressFixture;
    // 保存失敗のUI境界。実際の保存や試合の失敗ではない。
    w.onmessage({
      data: {
        requestId: w.advanceRequest.requestId,
        revision: 2,
        ok: false,
        error: '表示確認用の保存失敗',
        view: {
          version: 'reboot-prototype-0.2.0',
          career: w.career,
          storageRevision: 0,
          unsaved: true,
        },
        plays: [],
      },
    });
  });
  await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '保存を再試行', exact: true }).waitFor();
  page.on('dialog', (d) => d.accept());
  await page.goto('http://127.0.0.1:5174/reboot.html?off-fixture');
  const next = page.getByRole('button', { name: /来季の準備へ進む/ });
  await next.click();
  const off = page.getByRole('dialog', { name: '来季の準備', exact: true });
  await off.waitFor();
  assert.equal(
    await page
      .getByRole('navigation', { name: 'メインメニュー', exact: true })
      .getByRole('button', { name: 'オフ', exact: true })
      .count(),
    0,
  );
  assert.equal(await off.evaluate((d) => d.scrollWidth > d.clientWidth + 1), false);
  await page.screenshot({ path: resolve(dir, 'offseason-display-320.png') });
  await off.getByRole('button', { name: '戻る', exact: true }).click();
  await off.waitFor({ state: 'hidden' });
  await next.click();
  await off.waitFor();
  await page.keyboard.press('Escape');
  await off.waitFor({ state: 'hidden' });
  await next.waitFor();
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify({
      status: 'passed',
      calculatedGames: 0,
      fixture: 'display-only',
      desktopFit: ['1440x900', '1280x768', '900x720'],
      mobile: [390, 320],
      escapePausesOnce: true,
      saveFailureBoundary: true,
      offseasonFromAdvance: true,
      pageErrors: errors.length,
    }),
  );
} catch (error) {
  await page.screenshot({ path: resolve(dir, 'progress-display-failure.png') }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
