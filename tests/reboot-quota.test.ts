import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { loadCareer, listSaved } from '../src/reboot/storage.ts';
import type { RebootRequest, RebootResponse } from '../src/reboot/types.ts';

test('DBの容量不足では旧枠を保護し、未保存の1日を進め直さずに再保存できる', async () => {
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
  const slots = await listSaved();
  const original = IDBObjectStore.prototype.add;
  let failed: RebootResponse;
  try {
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'save_blocks') throw new DOMException('no space', 'QuotaExceededError');
      return original.apply(this, args);
    };
    failed = await send({
      requestId: 'day',
      expectedRevision: opened.revision,
      kind: 'advance',
      days: 1,
    });
  } finally {
    IDBObjectStore.prototype.add = original;
  }
  assert.equal(failed.ok, false);
  assert.match(failed.error!, /保存容量/);
  assert.equal(failed.view!.unsaved, true);
  assert.equal(failed.view!.career.season.dayIndex, 1);
  assert.deepEqual(await listSaved(), slots);
  const again = await send({
    requestId: 'retry',
    expectedRevision: failed.revision,
    kind: 'save',
    slot: 'auto',
  });
  assert.ok(again.ok, again.error);
  assert.equal(again.view!.unsaved, false);
  const loaded = await loadCareer(again.view!.career.careerId, 'auto');
  assert.equal(loaded.career.season.dayIndex, 1);
  assert.deepEqual(
    loaded.career.season.games[0]!.result,
    failed.view!.career.season.games[0]!.result,
  );
  assert.deepEqual(
    loaded.career.season.farmGames![0]!.result,
    failed.view!.career.season.farmGames![0]!.result,
  );
});
