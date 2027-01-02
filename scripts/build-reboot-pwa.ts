import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { installFiles } from './reboot-phone-origin.ts';

const digest = (input: Buffer | string) => createHash('sha256').update(input).digest('hex');

// Viteが書き出した全分割モジュール（Worker・音源を含む）を一世代にまとめる。
export function buildOffline(dir: string) {
  const files = [
    'reboot.html',
    ...Object.keys(installFiles).filter((name) => name !== 'pennant-sw.js'),
    ...readdirSync(join(dir, 'assets')).map((name) => 'assets/' + name),
  ].sort();
  const items = files.map((path) => ['/' + path, digest(readFileSync(join(dir, path)))]);
  const source = readFileSync('scripts/reboot-sw.js', 'utf8').replaceAll('\r\n', '\n');
  const manifest = JSON.stringify(items);
  const version = digest(source + manifest);
  writeFileSync(
    join(dir, 'pennant-sw.js'),
    'const BUILD = ' +
      JSON.stringify(version) +
      ';\nconst FILES = new Map(' +
      manifest +
      ');\n' +
      source,
  );
}
