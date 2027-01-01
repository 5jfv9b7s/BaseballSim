// 旧版の10年試験データを原本に書き戻さず、年度ブロックだけで比較表を構築する。
import { deserialize } from 'node:v8';
import { readFile } from 'node:fs/promises';
import { strict as assert } from 'node:assert';
import { decodeState } from '../src/reboot/storage.ts';
import { report } from '../src/reboot/advanced.ts';
const root = '.tmp/reboot-qa/ten-811/';
const read = async (n) => deserialize(await readFile(root + n));
const slot = (await read('save_slots0')).find((x) => x.slot === 'auto');
const snapshot = (await read('save_snapshots0')).find((x) => x.snapshotId === slot.snapshotId);
const count = Number(await readFile(root + 'save_blocks.count', 'utf8'));
const index = new Map();
for (let i = 0; i < count; i++) {
  for (const row of await read('save_blocks' + i)) {
    if (!snapshot.blockRefs.includes(row.blockId) || row.kind === 'game' || row.kind === 'fixed')
      continue;
    index.set(row.blockId, { ...row, payload: new Blob([row.payload]) });
  }
}
const t = performance.now();
const c = await decodeState(index.get(snapshot.stateRef), slot.careerId, true, async (id) =>
  index.get(id),
);
console.log('legacy', c.archives.length, 'years', performance.now() - t, 'ms');
for (const level of ['first', 'farm']) {
  const start = performance.now(),
    rows = report(c, 'career', level);
  const first = performance.now() - start;
  const next = performance.now();
  for (let i = 0; i < 100; i++) report(c, 'career', level);
  const ms = performance.now() - next;
  console.log(level, rows.length, first, ms, 'heapMiB', process.memoryUsage().heapUsed / 1048576);
  assert.ok(
    rows.length && rows.every((x) => x.values.WAR === null && x.values['OAA相当'] === null),
  );
  assert.ok(rows.some((x) => x.values.wOBA > 0));
}
