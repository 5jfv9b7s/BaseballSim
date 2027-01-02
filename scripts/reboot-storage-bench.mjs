// 実ブラウザーの専用プロファイルでのみ実行。既存のプレイ領域には接続しない。
import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { resolve } from 'node:path';
import { statfs, mkdir, writeFile, open } from 'node:fs/promises';

const metrics = process.env.BENCH_METRICS === '1';
const baseline = process.argv[2] === 'baseline';
const compare928 = process.argv[2] === 'phone928';
if (compare928 && !metrics) throw Error('比較には BENCH_METRICS=1 を指定してください');
const out = resolve(
  metrics
    ? process.env.BENCH_PROFILE
      ? '.tmp/storage930-ssd'
      : '.tmp/storage930'
    : baseline
      ? '.tmp/storage925-ssd'
      : '.tmp/storage926' +
        (process.env.BENCH_PROFILE
          ? '-ssd'
          : process.env.BENCH_VARIANT === 'binary'
            ? '-binary'
            : ''),
);
await mkdir(out, { recursive: true });
const test = process.argv[2] ?? 'seasons';
// 比較対象だけをgitオブジェクトから取得。作業ツリーは切り替えない。
const legacy = {
  name: 'baseline',
  setup(build) {
    build.onLoad(
      { filter: /[\\/]src[\\/]reboot[\\/](storage|portable|records|analysis|types)\.ts$/ },
      ({ path }) => ({
        contents: execFileSync(
          'git',
          [
            '-c',
            'safe.directory=' + process.cwd().replaceAll('\\', '/'),
            'show',
            (compare928 ? '53749f6' : '4a5e3db') + ':src/reboot/' + basename(path),
          ],
          { encoding: 'utf8' },
        ),
        loader: 'ts',
      }),
    );
  },
};
const result = await build({
  define: { __BENCH_METRICS__: JSON.stringify(metrics) },
  plugins: baseline || compare928 ? [legacy] : [],
  entryPoints: ['scripts/reboot-storage-page.ts'],
  bundle: true,
  write: false,
  format: 'iife',
  globalName: 'bench',
  platform: 'browser',
  target: 'es2022',
});
const phone = test === 'phone' || test === 'phone930' || compare928;
const profile = process.env.BENCH_PROFILE ? resolve(process.env.BENCH_PROFILE) : resolve(out, 'db');
const browser = await chromium.launchPersistentContext(profile, {
  headless: true,
  args: ['--enable-precise-memory-info', '--disable-background-timer-throttling'],
  ...(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : {}),
});
try {
  const page = await browser.newPage();
  page.setDefaultNavigationTimeout(120000);
  page.on('console', (m) => console.log(m.text()));
  page.on('pageerror', (e) => console.log(e.stack));
  await page.route('http://127.0.0.1:19261/**', (r) =>
    r.fulfill({ body: '<html></html>', contentType: 'text/html' }),
  );
  await page.goto('http://127.0.0.1:19261/');
  await page.addScriptTag({ content: result.outputFiles[0].text });
  const session = await browser.newCDPSession(page);
  if (phone) await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  console.log(browser.browser()?.version(), test);
  const gc = async () => {
    await session.send('HeapProfiler.collectGarbage');
    return (await session.send('Runtime.getHeapUsage')).usedSize;
  };
  if (test === 'seasons' || baseline) {
    const limit = Number(process.argv[3] ?? 30);
    for (let i = 0; i < limit; i++) {
      const space = await statfs(profile);
      if (space.bavail * space.bsize < 4 * 2 ** 30) throw Error('残り容量が4GiBを下回るため中断');
      const row = await page.evaluate((n) => bench.year(n), limit);
      if (!row) break;
      row.retained = await gc();
      row.disk = (
        await session.send('Storage.getUsageAndQuota', { origin: 'http://127.0.0.1:19261' })
      ).usageBreakdown.find((v) => v.storageType === 'indexeddb')?.usage;
      console.log(JSON.stringify(row));
      await writeFile(resolve(out, row.year + '.json'), JSON.stringify(row));
    }
  } else {
    const file = process.env.BENCH_FILE;
    let target;
    if (test === 'export') {
      if (!file) throw Error('BENCH_FILE が必要です');
      target = await open(file, 'wx');
      await page.exposeFunction('appendChunk', (str) =>
        target.writeFile(Buffer.from(str, 'base64')),
      );
    }
    if (test === 'transfer') {
      if (!file) throw Error('BENCH_FILE が必要です');
      await page.evaluate(() => {
        document.body.innerHTML = '<input type="file">';
      });
      await page.locator('input').setInputFiles(file);
    }
    const row = await page
      .evaluate((name) => bench.check(name), test)
      .finally(() => target?.close());
    row.retained = await gc();
    console.log(JSON.stringify(row));
    await writeFile(resolve(out, test + '.json'), JSON.stringify(row));
  }
} finally {
  await browser.close();
}
