import 'fake-indexeddb/auto';
import { writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import {
  loadCareer,
  saveCareer,
  readGame,
  archiveDetail,
  prepareGames,
  storageUsage,
  type PreparedGame,
} from '../src/reboot/storage.ts';
import { recordIndex } from '../src/reboot/records.ts';
import { teamRecords } from '../src/reboot/team-records.ts';
import { competitionView } from '../src/reboot/competition.ts';
import { convertSlot } from '../src/reboot/portable.ts';
import { playDay } from '../src/reboot/career.ts';

const old = '../.tmp/reboot-qa/v060/src/reboot/';
const game: typeof import('../src/reboot/career.ts') = await import(old + 'career.ts');
const storage: typeof import('../src/reboot/storage.ts') = await import(old + 'storage.ts');
const draft: typeof import('../src/reboot/draft.ts') = await import(old + 'draft.ts');
const id = 'v060-real';
let c = game.createCareer(id, 20261227, 'club-h', 'pennant');
c.management!.clubs[c.controlledClubId]!.autoRegister = true;
const pending: PreparedGame[] = [];
while (c.season.phase === 'regular') {
  const next = await game.playDay(c);
  c = next.career;
  pending.push(...(await storage.prepareGames(id, next.blocks)));
  if (c.season.dayIndex % 40 === 0) console.log(c.season.dayIndex, pending.length);
}
let saved = await storage.saveCareer(c, pending, 0, 'auto');
pending.length = 0;
const oldSize = await storage.storageUsage(id);
console.log('old saved', oldSize.compressedBytes);
c = draft.autoOffseason(saved.career);
c = game.rollover(
  c,
  2026,
  Object.fromEntries(
    draft.retained(c, c.controlledClubId).map((p) => [p.playerId, p.contracts.at(-1)!.salaryYen]),
  ),
);
saved = await storage.saveCareer(c, [], saved.revision, 'auto');
const before = performance.now(),
  oldLoad = await loadCareer(id, 'auto', true),
  beforeMs = performance.now() - before;
assert.deepEqual(oldLoad.career, saved.career);
const start = performance.now();
const copy = await convertSlot(id, 'auto', (n, t) => {
  if (n % 500 === 0) console.log('verified', n, t);
});
const elapsed = performance.now() - start;
assert.equal(copy.career.retirementRules, undefined);
const resultId = copy.career.careerId;
const t = performance.now(),
  lazy = await loadCareer(resultId, 'auto', true),
  lazyMs = performance.now() - t;
const fullStart = performance.now(),
  full = await loadCareer(resultId, 'auto'),
  fullMs = performance.now() - fullStart;
const stats = [];
for (const level of ['first', 'farm'] as const) {
  const a = competitionView(c, level),
    b = competitionView(lazy.career, level);
  const from = performance.now(),
    x = recordIndex(a),
    aMs = performance.now() - from;
  const to = performance.now(),
    y = recordIndex(b),
    bMs = performance.now() - to;
  assert.deepEqual(x, y);
  assert.deepEqual(teamRecords(a, 'career'), teamRecords(b, 'career'));
  stats.push({ level, aMs, bMs });
}
assert.deepEqual(full.career, copy.career);
assert.deepEqual(await archiveDetail(resultId, lazy.career.archives[0]!), full.career.archives[0]);
const sample = full.career.archives[0]!.games[0]!.gameId;
assert.deepEqual(await readGame(lazy.career, sample), await storage.readGame(c, sample));
const converted = await storageUsage(resultId);
const next = await playDay(lazy.career);
const stored = await saveCareer(
  next.career,
  await prepareGames(resultId, next.blocks, next.career),
  lazy.revision,
  'auto',
);
const again = await loadCareer(resultId, 'auto', true);
assert.deepEqual(again.career, stored.career);
assert.deepEqual((await loadCareer(id, 'auto')).career, c);
const result = {
  games: 1578,
  elapsed,
  beforeMs,
  lazyMs,
  fullMs,
  stats,
  oldSize,
  converted,
  year: again.career.season.year,
  day: again.career.season.dayIndex,
};
console.log(JSON.stringify(result));
await writeFile('.tmp/reboot-qa/061-migration.json', JSON.stringify(result, null, 2));
