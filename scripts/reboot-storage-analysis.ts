import 'fake-indexeddb/auto';
import { writeFile, mkdir } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { createCareer, playDay } from '../src/reboot/career.ts';
import {
  columnize,
  decodeGame,
  toBinary,
  references,
  fixedData,
} from '../src/reboot/game-codec.ts';
import {
  prepareGames,
  saveCareer,
  storageTiming,
  loadCareer,
  readGame,
  storageUsage,
  type PreparedGame,
} from '../src/reboot/storage.ts';
import { recordIndex } from '../src/reboot/records.ts';
import { competitionView } from '../src/reboot/competition.ts';
import { exportSlot, importSlot } from '../src/reboot/portable.ts';

const id = 'bench-061';
let c = createCareer(id, 20261227, 'club-h', 'pennant');
c.management!.clubs['club-h']!.autoRegister = true;
const totals: Record<string, { raw: number; gzip: number }> = {};
const measure = (key: string, value: unknown) => {
  const bytes = value instanceof Uint8Array ? value : Buffer.from(JSON.stringify(value));
  const row = (totals[key] ??= { raw: 0, gzip: 0 });
  row.raw += bytes.length;
  row.gzip += gzipSync(bytes).length;
};
const activity = {
  gameMs: 0,
  dayMs: 0,
  compressionMs: 0,
  statsMs: 0,
  cachedMs: 0,
  saveMs: 0,
  dbWriteMs: 0,
  loadMs: 0,
  dbReadMs: 0,
  exportMs: 0,
  importMs: 0,
};
const dict = fixedData(c),
  ref = references(dict);
measure('fixed', dict);
const pending: PreparedGame[] = [];
for (let i = 0; i < 7; i++) {
  const start = performance.now();
  const next = await playDay(c, undefined, activity);
  activity.dayMs += performance.now() - start;
  c = next.career;
  const t = performance.now();
  pending.push(...(await prepareGames(id, next.blocks, c)));
  activity.compressionMs += performance.now() - t;
  for (const { record } of next.blocks) {
    measure('game', record);
    for (const [key, v] of Object.entries(record)) measure('game.' + key, v);
    measure('players', record.fixture.players);
    measure('pitches', record.fixture.pitches);
    measure('settings', [
      record.state.config,
      record.fixture.pitchProfiles,
      record.state.errorConfig,
      record.performance?.config,
    ]);
    const ordered = columnize(record, ref),
      binary = toBinary(ordered);
    measure('columnJSON', ordered);
    measure('binaryNoShared', toBinary(columnize(record)));
    measure('binary', binary);
    assert.equal(JSON.stringify(decodeGame(binary, ref)), JSON.stringify(record));
  }
}
const t = performance.now();
recordIndex(c);
recordIndex(competitionView(c, 'farm'));
activity.statsMs = performance.now() - t;
const cached = performance.now();
for (let i = 0; i < 100; i++) {
  recordIndex(c);
  recordIndex(competitionView(c, 'farm'));
}
activity.cachedMs = (performance.now() - cached) / 100;
const write = performance.now();
const saved = await saveCareer(c, pending, 0, 'auto');
activity.saveMs = performance.now() - write;
activity.dbWriteMs = storageTiming.writeMs;
const load = performance.now();
const loaded = await loadCareer(id, 'auto');
activity.loadMs = performance.now() - load;
activity.dbReadMs = storageTiming.readMs;
assert.deepEqual(loaded.career, saved.career);
const out = performance.now();
const file = await exportSlot(id, 'auto');
activity.exportMs = performance.now() - out;
const into = performance.now();
const imported = await importSlot(file);
activity.importMs = performance.now() - into;
for (const g of pending)
  assert.deepEqual(
    await readGame(imported.career, g.gameId),
    await readGame(loaded.career, g.gameId),
  );
const result = {
  days: 7,
  games: pending.length,
  totals,
  activity,
  usage: await storageUsage(id),
  exportBytes: file.size,
};
await mkdir('.tmp/reboot-qa', { recursive: true });
await writeFile('.tmp/reboot-qa/061-components.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify(result));
