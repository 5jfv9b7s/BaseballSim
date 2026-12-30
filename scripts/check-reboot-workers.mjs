import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { readBuild } from './reboot-phone-origin.ts';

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
assert.deepEqual(readdirSync(config.assets.directory).sort(), ['assets', 'reboot.html']);
assert.deepEqual(
  readdirSync('dist-reboot/assets').sort(),
  [...assets.keys()].map((path) => path.slice('/assets/'.length)).sort(),
);
assert.ok([...assets.keys()].some((path) => path.startsWith('/assets/worker-')));
console.log('Reboot build verified:', assets.size + 1, 'files');
