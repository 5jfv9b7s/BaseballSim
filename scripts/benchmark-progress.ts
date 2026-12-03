import { WorldViewReceiver } from '../src/world/view-transport.ts';
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { createPitchLearningWorld } from '../src/world/engine.ts';
import { createPitchLearningDefinitions } from '../src/data/world/pitch-learning.ts';
import { WorldController, type WorldView } from '../src/world/controller.ts';
import { emptyWorldSlots, type WorldStorageAdapter } from '../src/world/storage.ts';
import { canonicalJson } from '../src/storage/canonical.ts';
import type { WorldRecord } from '../src/world/types.ts';

// 同じ年間初期世界の最初の1試合だけ。日付・DB・利用者保存を進めない。
const mode = process.argv[2] ?? 'shared';
if (mode !== 'full' && mode !== 'shared') throw new Error('full または shared を指定してください');
const originalClone = globalThis.structuredClone;
let cloneMs = 0,
  cloneCount = 0;
globalThis.structuredClone = ((value: unknown, options?: StructuredSerializeOptions) => {
  const start = performance.now();
  const result = originalClone(value, options);
  cloneMs += performance.now() - start;
  cloneCount++;
  return result;
}) as typeof structuredClone;
const slots = emptyWorldSlots();
let captured: WorldRecord | undefined;
const storage: WorldStorageAdapter = {
  async listSlots() {
    return slots;
  },
  async load() {
    throw new Error('not used');
  },
  async save(world) {
    captured = world;
    return slots;
  },
};
const initial = createPitchLearningWorld(
  20260924,
  undefined,
  createPitchLearningDefinitions('annual'),
);
const owner = WorldController.fromCommitted(storage, 'measure', 1, initial, slots);
const shared = mode === 'shared';
const receiver = new WorldViewReceiver();
let view = shared ? receiver.read(owner.queryFrame()) : owner.query();
const gameId = view.dayPlan.gameIds[0]!;
const hashes: string[] = [];
const hash = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex');
let requests = 0,
  dispatchMs = 0,
  transferMs = 0,
  bytes = 0;
cloneMs = 0;
cloneCount = 0;
while (view.dayPlan.cursor === 0 && view.phase === 'playing') {
  if (++requests > 100) throw new Error('single game limit');
  const start = performance.now();
  const dispatch = shared ? owner.dispatchFrame.bind(owner) : owner.dispatch.bind(owner);
  const response = await dispatch({
    kind: 'advanceBatch',
    count: 25,
    batches: 4,
    commandId: 'step-' + requests,
    localWorldId: 'measure',
    expectedStateRevision: view.revision,
  });
  dispatchMs += performance.now() - start;
  const sendStart = performance.now();
  const delivered = structuredClone(response);
  view = shared ? receiver.read(delivered) : (delivered as WorldView);
  transferMs += performance.now() - sendStart;
  bytes += Buffer.byteLength(JSON.stringify(response));
  hashes.push(hash(view));
}
const measuredClones = { cloneMs, cloneCount };
await owner.dispatch({
  kind: 'save',
  commandId: 'capture',
  localWorldId: 'measure',
  expectedStateRevision: view.revision,
});
const game = captured!.games[gameId]!;
const result = {
  mode,
  requests,
  dispatchMs,
  transferMs,
  bytes,
  ...measuredClones,
  viewHashes: hashes,
  worldHash: hash(captured),
  gameId,
  events: game.events.length,
  rng: game.state.rng,
  score: game.result?.score,
  date: view.currentDate,
  completedDates: view.completedDates,
};
globalThis.structuredClone = originalClone;
console.log(JSON.stringify(result, null, 2));
