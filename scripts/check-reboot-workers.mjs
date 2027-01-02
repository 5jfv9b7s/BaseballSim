import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { readBuild, installFiles } from './reboot-phone-origin.ts';

const config = JSON.parse(readFileSync('wrangler.reboot.json', 'utf8'));
assert.equal(config.name, 'baseball-sim-reboot-test');
assert.equal(config.main, 'scripts/reboot-workers.ts');
assert.equal(config.workers_dev, true);
assert.equal(config.preview_urls, false);
assert.equal(config.routes, undefined);
assert.equal(config.route, undefined);
assert.deepEqual(config.assets, {
  directory: './dist-reboot',
  binding: 'ASSETS',
  run_worker_first: true,
  html_handling: 'none',
  not_found_handling: 'none',
});
const { html, assets } = readBuild(config.assets.directory);
assert.ok(html.includes('BaseballSim'));
assert.deepEqual(
  readdirSync(config.assets.directory).sort(),
  ['assets', 'reboot.html', ...Object.keys(installFiles)].sort(),
);
assert.deepEqual(
  readdirSync('dist-reboot/assets').sort(),
  [...assets.keys()]
    .filter((p) => p.startsWith('/assets/'))
    .map((path) => path.slice('/assets/'.length))
    .sort(),
);
assert.ok([...assets.keys()].some((path) => path.startsWith('/assets/worker-')));
const sw = assets.get('/pennant-sw.js').body.toString();
const expected = new Map(JSON.parse(sw.match(/const FILES = new Map\((.+)\);/)[1]));
const cacheable = new Map(assets);
cacheable.delete('/pennant-sw.js');
cacheable.set('/reboot.html', { body: html });
assert.equal(cacheable.size, expected.size);
for (const [key, asset] of cacheable) {
  assert.equal(expected.get(key), createHash('sha256').update(asset.body).digest('hex'), key);
}
console.log('Reboot build verified:', assets.size + 1, 'files');
