import 'fake-indexeddb/auto';
import { writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import type { PreparedGame } from '../src/reboot/storage.ts';

const legacy = process.argv[2] === 'baseline',
  root = '.tmp/reboot-qa/061-';
// baseline は .tmp/reboot-qa/v060 に展開した 5f44088 のソースを必ず利用する。
const src = legacy ? '../.tmp/reboot-qa/v060/src/reboot/' : '../src/reboot/';
const { createCareer, playDay }: typeof import('../src/reboot/career.ts') = await import(
  src + 'career.ts'
);
const { recordIndex }: typeof import('../src/reboot/records.ts') = await import(src + 'records.ts');
const {
  storageTiming,
  prepareGames,
  saveCareer,
  loadCareer,
  storageUsage,
  readGame,
}: typeof import('../src/reboot/storage.ts') = await import(src + 'storage.ts');
const seed = 20261227;
const start = performance.now();
let c = createCareer('baseline', seed, 'club-h', 'pennant');
c.management!.clubs['club-h']!.autoRegister = true;
delete (c as { retirementRules?: unknown }).retirementRules;
const pending: PreparedGame[] = [];
const hashes: Record<string, string> = {};
const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
let advance = 0,
  compression = 0,
  hashing = 0;
while (c.season.phase === 'regular') {
  const t = performance.now(),
    next = await playDay(c);
  advance += performance.now() - t;
  c = next.career;
  const h = performance.now();
  for (const b of next.blocks) hashes[b.gameId] = digest(b.record);
  hashing += performance.now() - h;
  const p = performance.now();
  pending.push(...(await prepareGames(c.careerId, next.blocks, c)));
  compression += performance.now() - p;
  if (c.season.dayIndex % 50 === 0) console.log(c.season.dayIndex);
}
const dbStart = performance.now();
const saved = await saveCareer(c, pending, 0, 'auto');
const save = performance.now() - dbStart;
const load = performance.now(),
  loaded = await loadCareer(c.careerId, 'auto');
const read = performance.now() - load;
const stats = performance.now(),
  index = recordIndex(loaded.career);
const aggregation = performance.now() - stats;
const statsHash = digest([...index.career]);
const usage = await storageUsage(c.careerId);
const report = {
  seed,
  games: pending.length,
  advance,
  compression,
  save,
  read,
  aggregation,
  hashing,
  elapsed: performance.now() - start,
  usage,
  statsHash,
  storageTiming,
};
console.log(JSON.stringify(report));
assert.deepEqual(loaded.career, saved.career);
const file = root + 'baseline-hashes.json';
if (legacy) await writeFile(file, JSON.stringify(hashes));
else {
  assert.deepEqual(hashes, JSON.parse(await readFile(file, 'utf8')));
  assert.equal(statsHash, JSON.parse(await readFile(root + 'baseline.json', 'utf8')).statsHash);
  for (const b of pending)
    assert.equal(digest(await readGame(loaded.career, b.gameId)), hashes[b.gameId]);
}
await writeFile(root + (legacy ? 'baseline' : 'packed') + '.json', JSON.stringify(report, null, 2));
