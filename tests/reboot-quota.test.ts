import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { loadCareer, listSaved } from '../src/reboot/storage.ts';
import type { RebootRequest, RebootResponse } from '../src/reboot/types.ts';

test('DBの容量不足では旧枠を保護し、未保存のキャンプ・オープン戦・公式戦を進め直さずに再保存できる', async () => {
  // Nodeの独立テストプロセスでWorkerの入出力を受け取る。
  let reply: RebootResponse;
  const worker = {} as { onmessage: (e: { data: RebootRequest }) => Promise<void> };
  Object.assign(globalThis, {
    self: worker,
    postMessage: (msg: RebootResponse) => {
      reply = msg;
    },
  });
  await import('../src/reboot/worker.ts');
  const send = async (data: RebootRequest) => {
    await worker.onmessage({ data });
    return reply;
  };
  const opened = await send({
    requestId: 'start',
    expectedRevision: 0,
    kind: 'new',
    seed: 20261227,
    controlledClubId: 'club-h',
    mode: 'pennant',
  });
  assert.ok(opened.ok, opened.error);
  let current = opened;
  // 1日進行の要求でも、春は各行事をまとめて処理する。公式戦は従来の1日単位。
  for (const nextDate of ['2026-03-01', '2026-04-01', '2026-04-02']) {
    const slots = await listSaved();
    const original = IDBObjectStore.prototype.add;
    let failed: RebootResponse;
    try {
      IDBObjectStore.prototype.add = function (...args) {
        if (this.name === 'save_blocks') throw new DOMException('no space', 'QuotaExceededError');
        return original.apply(this, args);
      };
      failed = await send({
        requestId: 'day-' + nextDate,
        expectedRevision: current.revision,
        kind: 'advance',
        days: 1,
      });
    } finally {
      IDBObjectStore.prototype.add = original;
    }
    assert.equal(failed.ok, false);
    assert.match(failed.error!, /保存容量/);
    assert.equal(failed.view!.unsaved, true);
    const pending = failed.view!.career.season;
    assert.equal(pending.dates[pending.dayIndex], nextDate);
    assert.deepEqual(await listSaved(), slots);
    const again = await send({
      requestId: 'retry-' + nextDate,
      expectedRevision: failed.revision,
      kind: 'save',
      slot: 'auto',
    });
    assert.ok(again.ok, again.error);
    assert.equal(again.view!.unsaved, false);
    const loaded = await loadCareer(again.view!.career.careerId, 'auto');
    assert.equal(loaded.career.season.dates[loaded.career.season.dayIndex], nextDate);
    const saved = loaded.career.season.calendar!;
    assert.ok(saved.games.every((g) => !g.result || g.recordRef));
    assert.deepEqual(
      { ...saved, games: saved.games.map((g) => ({ ...g, recordRef: null })) },
      {
        ...pending.calendar!,
        games: pending.calendar!.games.map((g) => ({ ...g, recordRef: null })),
      },
    );
    current = again;
    assert.deepEqual(
      loaded.career.season.games[0]!.result,
      failed.view!.career.season.games[0]!.result,
    );
    assert.deepEqual(
      loaded.career.season.farmGames![0]!.result,
      failed.view!.career.season.farmGames![0]!.result,
    );
  }
});
