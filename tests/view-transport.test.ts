import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { WorldController } from '../src/world/controller.ts';
import {
  WorldViewReceiver,
  WorldViewSender,
  type WorldViewFrame,
} from '../src/world/view-transport.ts';
import { completeDay } from '../src/world/engine.ts';
import { emptyWorldSlots, type WorldStorageAdapter } from '../src/world/storage.ts';
import { WorldDatabase, DexieWorldStorage } from '../src/world/dexie-storage.ts';
import { WorldWorkspace } from '../src/world/workspace.ts';
import { createCalendarRestWorld } from './calendar-progress-fixture.ts';

function controller(world = createCalendarRestWorld()) {
  const slots = emptyWorldSlots();
  const storage: WorldStorageAdapter = {
    async listSlots() {
      return slots;
    },
    async load() {
      return { world: structuredClone(world), slots };
    },
    async save() {
      return slots;
    },
  };
  return WorldController.fromCommitted(storage, 'transport', 1, world, slots);
}

test('表示通信：固定情報の再送を省き、日次成長・null・読込を全表示と同じ値で受け取る', () => {
  const owner = controller();
  const sender = new WorldViewSender(),
    receiver = new WorldViewReceiver();
  const initial = owner.query();
  let sent = sender.encode(initial);
  const first = receiver.read(sent);
  assert.deepEqual(first, initial);
  assert.notStrictEqual(first.definitions, initial.definitions);
  const next = { ...initial, revision: 2, unsavedChanges: true };
  sent = sender.encode(next);
  assert.equal(sent.kind, 'shared');
  assert.equal(Object.hasOwn(sent, 'growth'), false);
  assert.equal(Object.hasOwn(sent.view, 'definitions'), false);
  assert.equal(Object.hasOwn(sent.view, 'growth'), false);
  const second = receiver.read(sent);
  assert.deepEqual(second, next);
  assert.strictEqual(second.definitions, first.definitions);
  assert.strictEqual(second.growth, first.growth);
  assert.equal(first.revision, 1, '後の応答で以前の表示を変更しない');
  const grown = { ...next, revision: 3, growth: structuredClone(next.growth) };
  sent = sender.encode(grown);
  assert.equal(Object.hasOwn(sent, 'growth'), true);
  assert.deepEqual(receiver.read(sent), grown);
  const absent = { ...grown, revision: 4, growth: null };
  assert.deepEqual(receiver.read(sender.encode(absent)), absent);
  const restored = { ...initial, revision: 5 };
  const full = sender.encode(restored, true);
  assert.equal(full.kind, 'full');
  assert.deepEqual(receiver.read(full), restored);
});

test('表示通信：同じIDの定義差替え・別プレイ・世界・モデルは全表示で基準を切り替える', () => {
  const initial = controller().query();
  for (const changed of [
    { ...initial, definitions: structuredClone(initial.definitions) },
    { ...initial, localWorldId: 'another-play' },
    { ...initial, worldId: 'another-world' },
    { ...initial, modelVersion: 'world-prototype-v20' as const },
  ]) {
    const sender = new WorldViewSender(),
      receiver = new WorldViewReceiver();
    receiver.read(sender.encode(initial));
    const frame = sender.encode(changed);
    assert.equal(frame.kind, 'full');
    assert.deepEqual(receiver.read(frame), changed);
  }
});

test('表示通信：欠落・重複・古い版・別世界の共有応答を混ぜず、全取得で復帰できる', () => {
  const initial = controller().query();
  const sender = new WorldViewSender(),
    receiver = new WorldViewReceiver();
  const first = sender.encode(initial);
  const second = sender.encode({ ...initial, revision: 2 });
  assert.equal(second.kind, 'shared');
  assert.throws(() => receiver.read(second), /基準/);
  receiver.read(first);
  if (second.kind !== 'shared') throw new Error('共有応答が必要');
  const invalid: WorldViewFrame[] = [
    { ...second, sequence: 3 },
    { ...second, sequence: NaN },
    { ...second, baseSequence: 0 },
    { ...second, baseRevision: 9 },
    { ...second, growth: undefined },
    { ...second, view: { ...second.view, localWorldId: 'other' } },
    { ...second, view: { ...second.view, worldId: 'other' } },
    { ...second, view: { ...second.view, modelVersion: 'world-prototype-v1' } },
  ];
  for (const frame of invalid) assert.throws(() => receiver.read(frame));
  assert.deepEqual(receiver.read(second), { ...initial, revision: 2 });
  assert.throws(() => receiver.read(second), /基準/);
  const lost = sender.encode({ ...initial, revision: 3 });
  const afterLost = sender.encode({ ...initial, revision: 4 });
  assert.equal(lost.kind, 'shared');
  assert.throws(() => receiver.read(afterLost), /基準/);
  const latest = { ...initial, revision: 4 };
  assert.deepEqual(receiver.read(sender.encode(latest, true)), latest);
  assert.deepEqual(receiver.read(structuredClone(initial)), initial, '従来の全表示も受け取る');
});

test('表示通信：返却した全表示を編集してもWorker正本・query・再取得を変更できない', () => {
  const owner = controller();
  const expected = owner.query();
  const frame = owner.queryFrame();
  if (frame.kind !== 'full') throw new Error('全表示が必要');
  frame.view.definitions.squads[0]!.team.name = '変更';
  frame.view.growth!.dates.push('2099-01-01');
  assert.deepEqual(owner.query(), expected);
  const receiver = new WorldViewReceiver();
  assert.deepEqual(receiver.read(owner.queryFrame()), expected);
});

test('表示通信：同一指示の再送は再計算せず、状態版の照合と全表示との同値を維持する', async () => {
  const owner = controller();
  const receiver = new WorldViewReceiver();
  const initial = receiver.read(owner.queryFrame());
  const command = {
    kind: 'completeDay' as const,
    date: initial.currentDate,
    save: 'defer' as const,
    commandId: 'rest-day',
    localWorldId: 'transport',
    expectedStateRevision: initial.revision,
  };
  const current = receiver.read(await owner.dispatchFrame(command));
  assert.equal(current.currentDate, '2026-09-25');
  assert.deepEqual(current, owner.query());
  assert.deepEqual(receiver.read(await owner.dispatchFrame(command)), current);
  await assert.rejects(
    owner.dispatchFrame({ ...command, date: current.currentDate }),
    /同じ指示ID/,
  );
  await assert.rejects(owner.dispatchFrame({ ...command, commandId: 'stale' }), /古い/);
  assert.deepEqual(receiver.read(owner.queryFrame()), current);
});

test('表示通信：実Workspaceの読込・日次更新・終了時保存とDB復元が同じ世界になる', async () => {
  const db = new WorldDatabase('transport-workspace-' + crypto.randomUUID());
  try {
    const initial = createCalendarRestWorld();
    const storage = new DexieWorldStorage(db);
    await storage.save(initial, 0, 'progress', 0);
    const workspace = new WorldWorkspace(db),
      receiver = new WorldViewReceiver();
    await workspace.initialize();
    let response = await workspace.handleForWorker({ kind: 'query' });
    let current = receiver.read(response.view);
    response = await workspace.handleForWorker({
      kind: 'load',
      slot: 'auto',
      commandId: 'open',
      localWorldId: current.localWorldId,
      expectedStateRevision: current.revision,
    });
    assert.equal(response.ok, true);
    assert.equal(response.view.kind, 'full');
    current = receiver.read(response.view);
    response = await workspace.handleForWorker({
      kind: 'completeDay',
      date: current.currentDate,
      save: 'defer',
      commandId: 'day',
      localWorldId: current.localWorldId,
      expectedStateRevision: current.revision,
    });
    assert.equal(response.ok, true);
    current = receiver.read(response.view);
    assert.equal(current.unsavedChanges, true);
    response = await workspace.handleForWorker({
      kind: 'saveProgress',
      commandId: 'stop',
      localWorldId: current.localWorldId,
      expectedStateRevision: current.revision,
    });
    assert.equal(response.ok, true);
    assert.equal(response.view.kind, 'shared');
    assert.equal(Object.hasOwn(response.view, 'growth'), false);
    current = receiver.read(response.view);
    assert.equal(current.unsavedChanges, false);
    assert.deepEqual((await storage.load('auto')).world, completeDay(initial, initial.currentDate));
    const full = await workspace.handle({ kind: 'query' });
    assert.deepEqual(current, full.view);
  } finally {
    await db.delete();
  }
});
