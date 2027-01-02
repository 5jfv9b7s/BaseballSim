import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const types = {
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
  mp3: 'audio/mpeg',
};

export const installFiles = {
  'pennant-sw.js': 'text/javascript; charset=utf-8',
  'pennant.webmanifest': 'application/manifest+json',
  'pennant-180.png': 'image/png',
  'pennant-192.png': 'image/png',
  'pennant-512.png': 'image/png',
};
export function readBuild(dir: string) {
  // 公開対象を先にメモリへ読み込む。リクエストからファイルパスを組み立てない。
  const html = readFileSync(join(dir, 'reboot.html'));
  const assets = new Map<string, { type: string; body: Buffer }>();
  for (const item of readdirSync(join(dir, 'assets'), { withFileTypes: true })) {
    if (!item.isFile() || !/^[a-zA-Z0-9_-]+-[a-zA-Z0-9_-]{8}\.(js|css|svg|mp3)$/.test(item.name))
      continue;
    const type = types[item.name.split('.').at(-1) as keyof typeof types];
    const body = readFileSync(join(dir, 'assets', item.name));
    assets.set('/assets/' + item.name, { type, body });
  }
  for (const [name, type] of Object.entries(installFiles)) {
    assets.set('/' + name, { type, body: readFileSync(join(dir, name)) });
  }
  const links = [...html.toString().matchAll(/(?:src|href)="([^"]+)"/g)];
  if (
    !links.length ||
    links.some(([, path]) => !path || (path !== '/reboot.html' && !assets.has(path))) ||
    !html.includes('type="module"')
  ) {
    throw Error('Invalid reboot build. Run npm.cmd run build:reboot.');
  }
  return { html, assets };
}

export function createOrigin(dir: string) {
  let build = readBuild(dir);
  const server = createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cache-Control', 'private, no-store');
    if (!['GET', 'HEAD'].includes(req.method ?? '')) return res.writeHead(405).end();
    const path = (req.url ?? '').split('?')[0]!;
    const file =
      path === '/reboot.html'
        ? { type: 'text/html; charset=utf-8', body: build.html }
        : build.assets.get(path);
    if (!file) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': file.type, 'Content-Length': file.body.length });
    res.end(file.body);
  });
  return {
    server,
    refresh() {
      const next = readBuild(dir);
      // 更新前のタブからも遅延読込できるよう旧ハッシュを保持する。
      for (const [path, asset] of build.assets)
        if (!next.assets.has(path)) next.assets.set(path, asset);
      build = next;
    },
  };
}
