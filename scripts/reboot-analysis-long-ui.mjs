import { openMenu } from './reboot-navigation.mjs';
import { inspectBuild } from './reboot-analysis-browser.mjs';
import { resolve } from 'node:path';
import { deserialize } from 'node:v8';
import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const root = resolve('.tmp/reboot-qa');
process.env.TEMP = process.env.TMP = resolve(root, 'temp');
const phone = process.env.REBOOT_MOBILE === '1';
const { browser, page } = await inspectBuild(
  phone
    ? {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2,
      }
    : {},
);
const heapMiB = () =>
  page.evaluate(() => Math.round(performance.memory.usedJSHeapSize / 104857.6) / 10);
page.setDefaultTimeout(120000);
const rootURL = 'http://127.0.0.1:5192/reboot.html';
page.on('dialog', (d) => d.accept());
const log = [];
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
try {
  await page.goto(rootURL);
  await page.getByLabel('シード', { exact: true }).waitFor();
  await page.locator('.r-loading').waitFor({ state: 'hidden' });
  // Playwrightが新規作成した一時プロファイル内だけにテスト用の10年データを戻す。
  const folder = resolve(root, 'ten-811');
  for (const table of ['save_blocks', 'save_snapshots', 'local_worlds', 'save_slots']) {
    const file = resolve(folder, table);
    const count = Number(await readFile(file + '.count', 'utf8'));
    for (let i = 0; i < count; i++) {
      const rows = deserialize(await readFile(file + i));
      let payload = Buffer.alloc(0);
      if (table === 'save_blocks') {
        payload = Buffer.concat(rows.map((r) => Buffer.from(r.payload)));
        for (const row of rows) row.payload = row.payload.byteLength;
        await page.route(
          '**/measurement.bin',
          (route) => route.fulfill({ body: payload, contentType: 'application/octet-stream' }),
          { times: 1 },
        );
      }
      await page.evaluate(
        async ({ table, rows }) => {
          if (table === 'save_blocks') {
            const blob = await (await fetch('/measurement.bin')).blob();
            let at = 0;
            for (const r of rows) {
              const n = r.payload;
              r.payload = blob.slice(at, at + n);
              at += n;
            }
          }
          await new Promise((ok, fail) => {
            const req = indexedDB.open('baseball-sim-reboot-r1');
            req.onsuccess = () => {
              const db = req.result;
              const tx = db.transaction(table, 'readwrite');
              tx.oncomplete = () => {
                db.close();
                ok();
              };
              tx.onabort = () => fail(tx.error?.message);
              for (const r of rows) tx.objectStore(table).add(r);
            };
            req.onerror = () => fail(req.error);
          });
        },
        { table, rows },
      );
      if (i % 30 === 0) console.log(table, i, count);
    }
  }
  const bench = JSON.parse(await readFile(resolve(root, 'bench9.json'), 'utf8'));
  console.log('snapshot restored');
  await page.reload();
  const click = async (name) =>
    page
      .getByRole('button', { name, exact: typeof name === 'string' })
      .first()
      .click();
  await click('保存したプレイを選ぶ');
  const t = Date.now();
  await click(/^自動保存/);
  console.log('selected auto');
  await page.locator('.r-loading').waitFor({ state: 'hidden' });
  await page.locator('.rh-home').waitFor();
  const load = Date.now() - t;
  const loadedHeap = await heapMiB();
  console.log('load', load, loadedHeap);
  await openMenu(page, '選手');
  const dx = page.locator('.dx');
  async function timed(mode, phase, fn) {
    const begin = performance.now();
    await fn();
    await dx.locator('.dx-heat button:not(:disabled)').first().waitFor();
    await dx.getByRole('button', { name: '再集計' }).waitFor();
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
    const ms = Math.round(performance.now() - begin);
    const heap = await page.evaluate(
      () => Math.round(performance.memory.usedJSHeapSize / 104857.6) / 10,
    );
    const status = await dx.locator('.dx-status').innerText();
    log.push({ mode, phase, ms, heap, status });
    console.log(log.at(-1));
  }
  for (const mode of ['bat', 'arm']) {
    const row = bench.results.find((r) => r.mode === mode);
    const search = page.locator('.rp-filters input').first();
    for (const target of ['全球団', '引退選手', '自由契約']) {
      await click(target);
      await search.fill(row.id);
      if (await page.locator('.rp-directory-list .rp-plate').count()) break;
    }
    await page
      .locator('.rp-directory-list .rp-plate')
      .filter({ hasText: row.name })
      .first()
      .click();
    await timed(mode, '2035', async () => {
      await click('詳細分析');
      await dx.getByRole('button', { name: mode === 'bat' ? '打者' : '投手', exact: true }).click();
    });
    const select = dx.getByLabel('分析対象年度');
    await timed(mode, 'career', () => select.selectOption('career'));
    await dx.evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
    await page.screenshot({
      path: resolve(root, (phone ? 'phone-ten-' : 'analysis-ten-') + mode + '.png'),
    });
    await timed(mode, '2035-cache', () => select.selectOption('2035'));
    await timed(mode, 'career-cache', () => select.selectOption('career'));
    await click('能力');
  }
  // 旧10年保存を実ブラウザーで手動保存・再読込・ファイル退避。
  const system = () => openMenu(page, 'セーブ');
  await system();
  const writeStart = Date.now();
  await click('現在のプレイを手動保存');
  await page.locator('.r-loading').waitFor({ state: 'hidden' });
  const writeMs = Date.now() - writeStart;
  await click(/^手動保存 /);
  await page.locator('.r-loading').waitFor({ state: 'hidden' });
  if (!(await page.locator('.r-save-slot').count())) await system();
  const start = Date.now();
  const download = page.waitForEvent('download', { timeout: 300000 });
  await page
    .locator('.r-save-slot')
    .filter({ hasText: '手動保存' })
    .first()
    .getByText('エクスポート')
    .click();
  const path = await (await download).path();
  const bytes = (await (await import('node:fs/promises')).stat(path)).size;
  const exportMs = Date.now() - start;
  const savedHeap = await heapMiB();
  console.log('backup', bytes, exportMs, savedHeap, { writeMs });
  assert.ok(bytes > 500 * 1024 * 1024);
  assert.deepEqual(errors, []);
  await writeFile(
    resolve(root, phone ? 'phone-long.json' : 'edge92.json'),
    JSON.stringify({ load, loadedHeap, writeMs, exportMs, bytes, savedHeap, log, errors }, null, 2),
  );
} catch (e) {
  console.error(e);
  await page.screenshot({ path: resolve(root, 'analysis-ten-error.png') }).catch(() => {});
  throw e;
} finally {
  await browser.close();
}
