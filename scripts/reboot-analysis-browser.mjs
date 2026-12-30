import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { chromium } from 'playwright';

// 生成済みのファイルを検査用ページにだけ渡す。外部通信や利用中の開発サーバーへの依存を避ける。
export async function inspectBuild(options = {}) {
  const override = process.env.PLAYWRIGHT_EXECUTABLE;
  const browser = await chromium.launch({
    headless: true,
    ...(override
      ? { executablePath: override }
      : { channel: process.env.BROWSER_CHANNEL ?? 'msedge' }),
    args: ['--enable-precise-memory-info'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, ...options });
  const dir = resolve('dist-reboot');
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const path = resolve(dir, '.' + url.pathname);
    if (url.hostname !== '127.0.0.1' || !path.startsWith(dir + sep) || !existsSync(path))
      return route.abort();
    return route.fulfill({ path });
  });
  return { page, browser };
}
