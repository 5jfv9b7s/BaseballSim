import 'fake-indexeddb/auto';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createCareer, playDay } from '../src/reboot/career.ts';
import {
  copyManual,
  catalogToken,
  database,
  saveCareer,
  listSaved,
  loadCareer,
  resumeSlot,
  readGame,
  deleteSlot,
} from '../src/reboot/storage.ts';
import { exportSlot, importSlot, inspectStorage, recoverImports } from '../src/reboot/portable.ts';
import { playSlots } from '../src/reboot/slots.ts';

const all = async () => playSlots(await listSaved());
const token = async () => catalogToken(await listSaved());
const create = (id: string) => createCareer(id, 926, 'club-h', 'managed');
beforeEach(async () => {
  await database().delete();
});

test('旧複数枠を参照のまま引き継ぎ、再開と復旧と削除を分離する', async () => {
  const a = await saveCareer(create('first'), [], 0, 'auto');
  const b = await saveCareer(create('second'), [], 0, 'auto');
  const db = database();
  try {
    // 旧版の2球団・自動/手動/直前の計6枠。キャプションは未記録。
    for (const { career, snapshotId } of [a, b]) {
      const id = career.careerId;
      for (const slot of ['auto', 'previousAuto', 'manual'] as const)
        await db.save_slots.put({
          careerId: id,
          key: id + ':' + slot,
          slot,
          snapshotId,
          date: '2026-04-01',
          year: 2026,
          savedAt: id === 'second' ? '2026-04-02T01:01:01.000Z' : '2026-04-01T01:01:01.000Z',
        });
    }
    const count = await db.save_blocks.count();
    const rows = await all();
    assert.equal(rows.length, 6);
    assert.equal(new Set(rows.map((s) => s.slot)).size, 6);
    assert.equal(rows.find((s) => s.slot === 'auto')?.careerId, 'second');
    assert.equal(rows.filter((s) => s.inherited).length, 3);
    assert.ok(rows.every((s) => s.clubId === 'club-h' && s.years === 1));
    assert.deepEqual(await all(), rows);
    for (const s of rows)
      assert.equal((await loadCareer(s.careerId, s.slot)).snapshotId, s.snapshotId);
    assert.equal(await db.save_blocks.count(), count);
    const first = rows.find((s) => s.careerId === 'first')!;
    await resumeSlot(first.careerId, first.slot, await token());
    assert.equal((await loadCareer('first', 'auto')).snapshotId, a.snapshotId);
    assert.equal((await loadCareer('second', 'previousAuto')).snapshotId, b.snapshotId);
    await deleteSlot('first', first.slot, await token());
    assert.equal((await loadCareer('first', 'auto')).snapshotId, a.snapshotId);
    await resumeSlot('second', 'previousAuto', await token());
    assert.equal((await loadCareer('second', 'auto')).snapshotId, b.snapshotId);
  } finally {
    db.close();
  }
});
test('別タブの球団切替後に自動・手動の上書きと誤削除を止める', async () => {
  const a = await saveCareer(create('a'), [], 0, 'auto');
  const stale = await token();
  const b = await saveCareer(create('b'), [], 0, 'auto', stale, true);
  const saved = await all();
  assert.equal(saved.find((s) => s.slot === 'manual')?.snapshotId, a.snapshotId);
  await assert.rejects(saveCareer(a.career, [], 1, 'auto', stale), /別タブ/);
  await assert.rejects(saveCareer(a.career, [], 1, 'manual', stale), /別タブ/);
  await assert.rejects(deleteSlot('a', 'manual', stale), /別タブ/);
  assert.deepEqual(await all(), saved);
  const t = await token();
  const writes = await Promise.allSettled(
    ['manual2', 'manual3'].map((slot) =>
      saveCareer(b.career, [], 1, slot as 'manual2' | 'manual3', t),
    ),
  );
  assert.equal(writes.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await loadCareer('b', 'auto')).snapshotId, b.snapshotId);
});
test('中断・破損時は旧枠と容量を保ち、完了時だけ検査済みの手動枠を追加する', async () => {
  const a = create('game');
  const day = await playDay(a);
  const saved = await saveCareer(day.career, day.blocks, 0, 'auto');
  const file = await exportSlot('game', 'auto');
  const size = await inspectStorage();
  const slots = await all();
  await assert.rejects(
    importSlot(file, () => {
      throw Error('意図した中断');
    }),
    /意図した中断/,
  );
  assert.deepEqual(await all(), slots);
  assert.deepEqual(await inspectStorage(), size);
  const added = await importSlot(file);
  assert.equal((await loadCareer('game', 'auto')).snapshotId, saved.snapshotId);
  assert.equal((await loadCareer(added.career.careerId, 'manual')).snapshotId, added.snapshotId);
  for (const g of day.blocks)
    assert.deepEqual(
      await readGame(added.career, g.gameId),
      await readGame(saved.career, g.gameId),
    );
  await deleteSlot(added.career.careerId, 'manual', await token());
  assert.deepEqual(await inspectStorage(), size);
  if (navigator.locks) {
    const db = database();
    try {
      await db.local_worlds.put({
        careerId: 'partial',
        pendingImport: true,
        label: '',
        revision: 0,
      });
      await navigator.locks.request('pennant-import-partial', async () => {
        await recoverImports();
        assert.ok(await db.local_worlds.get('partial'));
      });
      await recoverImports();
      assert.ok(!(await db.local_worlds.get('partial')));
    } finally {
      db.close();
    }
  }
});

test('手動保存は自動保存と同じ目録を共有し、分割出力は通常バックアップとバイト一致する', async () => {
  const day = await playDay(create('shared'));
  const saved = await saveCareer(day.career, day.blocks, 0, 'auto');
  const size = await inspectStorage();
  const copy = await copyManual('shared', saved.snapshotId, 'manual2', saved.revision, saved.token);
  assert.equal((await inspectStorage()).total, size.total);
  const parts: Blob[] = [];
  await exportSlot('shared', 'manual2', undefined, async (blob) => {
    parts.push(blob);
  });
  assert.ok(parts.length >= 2);
  const file = await exportSlot('shared', 'auto');
  assert.deepEqual(await new Blob(parts).arrayBuffer(), await file.arrayBuffer());
  await assert.rejects(
    copyManual('shared', saved.snapshotId, 'manual3', copy.revision, saved.token),
    /別タブ/,
  );
  await deleteSlot('shared', 'manual2', copy.token);
  assert.deepEqual((await loadCareer('shared', 'auto')).career, saved.career);
});

test('別端末の圧縮長が残った共通辞書は原記録を変更せず再出力できる', async () => {
  const day = await playDay(create('move'));
  const first = await saveCareer(day.career, day.blocks, 0, 'auto');
  const expected = await exportSlot('move', 'auto');
  const db = database();
  try {
    const snap = (await db.save_snapshots.get(first.snapshotId))!;
    const i = snap.blockRefs.findIndex((id) => id.startsWith('move:fixed:'));
    assert.ok(i >= 0);
    const lengths = snap.lengths!.slice();
    lengths[2 * i] = lengths[2 * i]! + 5624;
    await db.save_snapshots.update(snap.snapshotId, { lengths });
    assert.deepEqual(
      await (await exportSlot('move', 'auto')).arrayBuffer(),
      await expected.arrayBuffer(),
    );
    assert.deepEqual((await db.save_snapshots.get(first.snapshotId))!.lengths, snap.lengths);
    const second = await playDay(first.career);
    await db.save_snapshots.update(snap.snapshotId, { lengths });
    const next = await saveCareer(second.career, second.blocks, first.revision, 'auto');
    const nextSnap = (await db.save_snapshots.get(next.snapshotId))!;
    const index = nextSnap.blockRefs.indexOf(snap.blockRefs[i]!);
    assert.equal(nextSnap.lengths![2 * index], snap.lengths![2 * i]);
    const added = await importSlot(await exportSlot('move', 'auto'));
    assert.deepEqual(
      await readGame(added.career, day.blocks[0]!.gameId),
      await readGame(first.career, day.blocks[0]!.gameId),
    );
  } finally {
    db.close();
  }
});
