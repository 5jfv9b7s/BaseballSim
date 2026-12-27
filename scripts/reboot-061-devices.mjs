import { chromium } from 'playwright';
import { resolve } from 'node:path';
import { writeFile, mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';

const root = resolve('.tmp/reboot-qa');
await mkdir(resolve(root, 'temp'), { recursive: true });
process.env.TEMP = process.env.TMP = resolve(root, 'temp');
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const results = [];
const file = resolve(root, '061-export.pennant');
try {
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    const mobile = width === 390;
    const context = await browser.newContext({
      viewport: { width, height },
      isMobile: mobile,
      hasTouch: mobile,
      acceptDownloads: true,
    });
    const page = await context.newPage(),
      errors = [];
    page.setDefaultTimeout(60000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => d.accept());
    const click = (name) =>
      page
        .getByRole('button', { name, exact: typeof name === 'string' })
        .first()
        .click();
    const shot = (s) =>
      page.screenshot({
        path: resolve(root, '061-' + width + '-' + s + '.png'),
        animations: 'disabled',
        fullPage: s === 'system',
      });
    const wait = () => page.locator('.r-loading').waitFor({ state: 'hidden', timeout: 120000 });
    try {
      await page.goto('http://127.0.0.1:5174/reboot.html', {
        waitUntil: 'domcontentloaded',
        timeout: 90000,
      });
      await page.getByRole('button', { name: '保存したプレイを選ぶ' }).waitFor();
      if (!mobile) {
        // 旧保存の形式で一日をテスト用IndexedDBに準備。画面から変換する。
        await page.evaluate(async () => {
          const { createCareer, playDay } = await import('/src/reboot/career.ts');
          const { saveCareer } = await import('/src/reboot/storage.ts');
          const { sha256 } = await import('/src/storage/canonical.ts');
          const c = createCareer('device-legacy', 20261227, 'club-h', 'pennant');
          delete c.retirementRules;
          const { career, blocks } = await playDay(c);
          const originals = [];
          for (const { gameId, record } of blocks) {
            const raw = JSON.stringify(record),
              blob = new Blob([raw]),
              digest = await sha256(raw);
            const payload = await new Response(
              blob.stream().pipeThrough(new CompressionStream('gzip')),
            ).blob();
            originals.push({
              gameId,
              block: {
                blockId: c.careerId + ':game:' + digest,
                careerId: c.careerId,
                kind: 'game',
                digest,
                byteLength: blob.size,
                payload,
              },
            });
          }
          await saveCareer(career, originals, 0, 'auto');
        });
        await page.reload({ waitUntil: 'domcontentloaded' });
      }
      await wait();
      await click('保存したプレイを選ぶ');
      if (!mobile) {
        await click('旧記録を変換');
        await page.getByText(/保存を追加しました/).waitFor();
        assert.equal(await page.locator('.r-saves section').count(), 2);
        const converted = page
          .locator('.r-saves section')
          .filter({ hasNot: page.getByText(/device-l/) });
        const download = page.waitForEvent('download');
        await converted.getByRole('button', { name: 'エクスポート' }).click();
        await (await download).saveAs(file);
        await wait();
      } else {
        await page.getByLabel('バックアップファイル').setInputFiles(file);
        await page.getByText(/保存を追加しました/).waitFor();
        assert.equal(await page.locator('.r-saves section').count(), 1);
      }
      await page
        .locator('.r-save-slot strong')
        .filter({ hasText: /MiB|KiB/ })
        .first()
        .waitFor();
      await shot('system');
      const sizing = await page.evaluate(() => ({
        width: document.documentElement.clientWidth,
        scroll: document.documentElement.scrollWidth,
      }));
      assert.ok(sizing.scroll <= sizing.width + 1);
      await click(/^自動保存/);
      await wait();
      await click('現在のプレイを手動保存');
      await page
        .getByRole('button', { name: /^手動保存 2026/ })
        .first()
        .waitFor();
      await click('ホーム');
      await wait();
      await click('収支');
      await page.getByText(/万円/).first().waitFor();
      await shot('finance');
      await click('システム');
      await page.getByLabel('バックアップファイル').setInputFiles({
        name: 'invalid.pennant',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from('broken'),
      });
      await page.getByRole('alert').first().waitFor();
      assert.equal(await page.locator('.r-saves section').count(), mobile ? 1 : 2);
      if (!mobile) {
        // 引退申し出のあるオフを作り、残留交渉の操作まで通す。
        await page.evaluate(async () => {
          const { createCareer } = await import('/src/reboot/career.ts');
          const { startOffseason } = await import('/src/reboot/draft.ts');
          const { saveCareer } = await import('/src/reboot/storage.ts');
          const c = createCareer('stay-061', 7434, 'club-h', 'pennant');
          c.season.phase = 'offseason';
          startOffseason(c);
          if (!c.season.exitLog.requests.some((r) => r.outcome === 'requested'))
            throw new Error('引退申し出がありません');
          await saveCareer(c, [], 0, 'auto');
        });
        await page.reload({ waitUntil: 'domcontentloaded' });
        await wait();
        await click('保存したプレイを選ぶ');
        await page
          .locator('.r-saves section')
          .filter({ hasText: 'stay-061' })
          .getByRole('button', { name: /^自動保存/ })
          .click();
        await wait();
        await click('ホーム');
        await click(/来季の準備へ進む/);
        await click('残留交渉');
        await click('確定する');
        await wait();
        await page
          .getByText(/残留承諾|交渉不成立・引退/)
          .first()
          .waitFor();
        await shot('stay');
      }
      assert.deepEqual(errors, []);
      results.push({
        width,
        height,
        mobile,
        sizing,
        transfer: true,
        manual: true,
        rejectedDamaged: true,
        retentionConfirmed: mobile ? undefined : true,
        errors,
      });
      console.log('passed', width);
    } catch (e) {
      await shot('failure');
      throw e;
    } finally {
      await context.close();
    }
  }
  await writeFile(resolve(root, '061-devices.json'), JSON.stringify(results, null, 2));
} finally {
  await browser.close();
}
