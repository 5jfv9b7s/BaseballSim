import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { saveCareer, loadCareer, readGame } from '../src/reboot/storage.ts';
import type { Career } from '../src/reboot/types.ts';

/** 自分で出力した検証用gzipを再配置。ユーザー向けの無検査インポート機能ではない。 */
const input = '.tmp/reboot-qa/long-pennant-corrected';
const db = new Dexie('baseball-sim-reboot-r1');
db.version(1).stores({
  local_worlds: 'careerId',
  save_slots: 'key,careerId',
  save_snapshots: 'snapshotId,careerId',
  save_blocks: 'blockId,careerId',
});
const imported = new Set<string>(),
  measurements = [];
let revision = 0;
let priorAuto: Career | null = null;
try {
  for (const years of [1, 5, 10]) {
    const c = JSON.parse(
      gunzipSync(await readFile(`${input}/career-${2025 + years}.json.gz`)).toString('utf8'),
    ) as Career;
    const games = [...c.archives, c.season].flatMap((s) => s.games);
    const missing = games.filter((g) => !imported.has(g.recordRef!));
    for (let index = 0; index < missing.length; index += 100) {
      const batch = [];
      for (const game of missing.slice(index, index + 100)) {
        const bytes = await readFile(`${input}/raw/${game.gameId}.json.gz`);
        assert.equal(bytes[0], 31);
        assert.equal(bytes[1], 139);
        const byteLength = bytes.readUInt32LE(bytes.length - 4);
        assert.ok(byteLength > 0 && byteLength < 64 * 1048576);
        const blockId = game.recordRef!;
        batch.push({
          blockId,
          careerId: c.careerId,
          kind: 'game',
          digest: blockId.slice(-64),
          byteLength,
          payload: new Blob([bytes]),
        });
        imported.add(blockId);
      }
      await db.table('save_blocks').bulkAdd(batch);
    }
    console.log(JSON.stringify({ stage: 'fixture loaded', years, games: games.length }));
    let start = performance.now();
    const saved = await saveCareer(c, [], revision, 'auto');
    const coldSaveMs = performance.now() - start;
    revision = saved.revision;
    assert.deepEqual(saved.career, c);
    start = performance.now();
    const loaded = await loadCareer(c.careerId, 'auto');
    const loadMs = performance.now() - start;
    assert.deepEqual(loaded.career, c);
    start = performance.now();
    const manual = await saveCareer(loaded.career, [], revision, 'manual');
    const repeatedSaveMs = performance.now() - start;
    revision = manual.revision;
    if (priorAuto)
      assert.deepEqual((await loadCareer(c.careerId, 'previousAuto')).career, priorAuto);
    priorAuto = saved.career;
    for (const game of [games[0]!, games.at(-1)!]) {
      const raw = await readGame(manual.career, game.gameId);
      const expected = JSON.parse(
        gunzipSync(await readFile(`${input}/raw/${game.gameId}.json.gz`)).toString('utf8'),
      );
      assert.deepEqual(raw, expected);
    }
    const keys = await db.table('save_blocks').where('careerId').equals(c.careerId).primaryKeys();
    start = performance.now();
    const indexed = await db
      .table('save_blocks')
      .where('careerId')
      .equals(c.careerId)
      .primaryKeys();
    const indexedQueryMs = performance.now() - start;
    start = performance.now();
    const legacy = await db.table('save_blocks').where('blockId').anyOf(keys).primaryKeys();
    const legacyQueryMs = performance.now() - start;
    assert.deepEqual(new Set(legacy), new Set(indexed));
    const row = {
      years,
      games: games.length,
      coldSaveMs,
      loadMs,
      repeatedSaveMs,
      indexedQueryMs,
      legacyQueryMs,
      allStateEqual: true,
      firstAndLastRawEqual: true,
    };
    measurements.push(row);
    console.log(JSON.stringify(row));
    await writeFile(
      `${input}/storage-benchmark.json`,
      JSON.stringify({ method: 'reloaded-actual-checkpoint-original-gzip', measurements }, null, 2),
    );
    globalThis.gc?.();
  }
} finally {
  db.close();
}
