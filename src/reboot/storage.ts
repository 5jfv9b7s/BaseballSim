import Dexie, { type Table } from 'dexie';
import { sha256 } from '../storage/canonical.ts';
import { validateCareer, careerDate } from './career.ts';
import type { Career, GameBlock, SavedPlay, SaveSlot } from './types.ts';
import { ensure } from '../engine/validation.ts';

const DB_NAME = 'baseball-sim-reboot-r1';
const MAX_BLOCK_BYTES = 64 * 1024 * 1024;
interface Local {
  careerId: string;
  revision: number;
  label: string;
}
interface Slot {
  key: string;
  careerId: string;
  slot: SaveSlot;
  snapshotId: string;
  year: number;
  date: string;
  savedAt: string;
}
interface Snapshot {
  snapshotId: string;
  careerId: string;
  stateRef: string;
  blockRefs: string[];
}
interface Block {
  blockId: string;
  careerId: string;
  kind: 'career' | 'game';
  digest: string;
  byteLength: number;
  payload: Blob;
}
class RebootDatabase extends Dexie {
  local_worlds!: Table<Local, string>;
  save_slots!: Table<Slot, string>;
  save_snapshots!: Table<Snapshot, string>;
  save_blocks!: Table<Block, string>;
  constructor() {
    super(DB_NAME);
    this.version(1).stores({
      local_worlds: 'careerId',
      save_slots: 'key,careerId',
      save_snapshots: 'snapshotId,careerId',
      save_blocks: 'blockId,careerId',
    });
  }
}
const database = () => new RebootDatabase();
async function pack(careerId: string, kind: Block['kind'], value: unknown): Promise<Block> {
  const text = JSON.stringify(value),
    bytes = new TextEncoder().encode(text),
    digest = await sha256(text);
  ensure(
    bytes.length <= MAX_BLOCK_BYTES,
    '保存ブロックの上限を超えました。以前の保存を保持して停止しました。',
  );
  const payload = await new Response(
    new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip')),
  ).blob();
  return {
    blockId: `${careerId}:${kind}:${digest}`,
    careerId,
    kind,
    digest,
    byteLength: bytes.length,
    payload,
  };
}
async function unpack(block: Block): Promise<unknown> {
  // 自前の保存だけを扱う。展開時も長さを監視し、壊れたブロックを採用しない。
  const reader = block.payload.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.byteLength;
      ensure(
        length <= block.byteLength && length <= MAX_BLOCK_BYTES,
        '保存ブロックの展開上限を超えました。',
      );
      chunks.push(next.value);
    }
  } finally {
    await reader.cancel();
  }
  ensure(length === block.byteLength, '保存ブロックの長さが一致しません。');
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  ensure((await sha256(text)) === block.digest, '保存ブロックの整合性が一致しません。');
  return JSON.parse(text);
}
export async function listSaved(): Promise<SavedPlay[]> {
  const db = database();
  try {
    return await db.transaction('r', db.local_worlds, db.save_slots, async () => {
      const locals = await db.local_worlds.toArray(),
        slots = await db.save_slots.toArray();
      return locals.map((local) => ({
        ...local,
        slots: slots
          .filter((s) => s.careerId === local.careerId)
          .map(({ slot, year, date, savedAt }) => ({ slot, year, date, savedAt })),
      }));
    });
  } finally {
    db.close();
  }
}
export async function saveCareer(
  current: Career,
  games: GameBlock[],
  expectedRevision: number,
  slot: 'auto' | 'manual',
) {
  validateCareer(current);
  const career = structuredClone(current),
    packed: Block[] = [];
  for (const game of games) {
    const block = await pack(career.careerId, 'game', game.record);
    const target = [...career.archives, career.season]
      .flatMap((s) => s.games)
      .find((g) => g.gameId === game.gameId);
    ensure(target?.result, '保存対象の試合参照がありません。');
    target.recordRef = block.blockId;
    packed.push(block);
  }
  const completed = [...career.archives, career.season]
    .flatMap((s) => s.games)
    .filter((g) => g.result);
  ensure(
    completed.every((g) => g.recordRef),
    '完了試合の原記録が不足しています。',
  );
  const state = await pack(career.careerId, 'career', career);
  packed.push(state);
  const revision = expectedRevision + 1,
    snapshotId = `${career.careerId}:snapshot:${revision}`;
  const refs = [state.blockId, ...completed.map((g) => g.recordRef!)];
  const db = database();
  try {
    await db.transaction(
      'rw',
      db.local_worlds,
      db.save_slots,
      db.save_snapshots,
      db.save_blocks,
      async () => {
        const local = await db.local_worlds.get(career.careerId);
        ensure(
          (local?.revision ?? 0) === expectedRevision,
          '別タブで保存が更新されました。未保存の作業を保持して停止しました。',
        );
        for (const block of packed)
          if (!(await db.save_blocks.get(block.blockId))) await db.save_blocks.add(block);
        const keys = await db.save_blocks.where('blockId').anyOf(refs).primaryKeys();
        ensure(new Set(keys).size === new Set(refs).size, '保存の原記録参照が欠けています。');
        await db.save_snapshots.add({
          snapshotId,
          careerId: career.careerId,
          stateRef: state.blockId,
          blockRefs: refs,
        });
        if (slot === 'auto') {
          const previous = await db.save_slots.get(`${career.careerId}:auto`);
          if (previous)
            await db.save_slots.put({
              ...previous,
              key: `${career.careerId}:previousAuto`,
              slot: 'previousAuto',
            });
        }
        const label = career.clubs.find((c) => c.clubId === career.controlledClubId)!.name;
        await db.local_worlds.put({ careerId: career.careerId, revision, label });
        await db.save_slots.put({
          key: `${career.careerId}:${slot}`,
          careerId: career.careerId,
          slot,
          snapshotId,
          year: career.season.year,
          date: careerDate(career),
          savedAt: new Date().toISOString(),
        });
      },
    );
    return { career, revision };
  } finally {
    db.close();
  }
}
export async function loadCareer(careerId: string, slot: SaveSlot) {
  const db = database();
  try {
    const source = await db.transaction(
      'r',
      db.local_worlds,
      db.save_slots,
      db.save_snapshots,
      db.save_blocks,
      async () => {
        const local = await db.local_worlds.get(careerId),
          ref = await db.save_slots.get(`${careerId}:${slot}`);
        ensure(local && ref, '選択した保存枠がありません。');
        const snapshot = await db.save_snapshots.get(ref.snapshotId);
        ensure(snapshot?.careerId === careerId, '保存目録が一致しません。');
        const keys = await db.save_blocks.where('blockId').anyOf(snapshot.blockRefs).primaryKeys();
        ensure(
          new Set(keys).size === new Set(snapshot.blockRefs).size,
          '保存に必要な原記録が欠けています。',
        );
        const block = await db.save_blocks.get(snapshot.stateRef);
        ensure(
          block?.careerId === careerId && block.kind === 'career',
          '世界ブロックがありません。',
        );
        return { local, block };
      },
    );
    const career = (await unpack(source.block)) as Career;
    validateCareer(career);
    ensure(career.careerId === careerId, '保存した世界が異なります。');
    ensure(
      (await db.local_worlds.get(careerId))?.revision === source.local.revision,
      '読込中に別タブで更新されました。',
    );
    return { career, revision: source.local.revision };
  } finally {
    db.close();
  }
}
export async function readGame(career: Career, gameId: string) {
  const game = [...career.archives, career.season]
    .flatMap((s) => s.games)
    .find((g) => g.gameId === gameId);
  ensure(game?.result && game.recordRef, '保存済みの試合を選択してください。');
  const db = database();
  try {
    const block = await db.save_blocks.get(game.recordRef);
    ensure(
      block?.careerId === career.careerId && block.kind === 'game',
      '試合原記録がありません。',
    );
    const record = (await unpack(block)) as GameBlock['record'];
    ensure(
      record.state?.gameId === gameId && record.result?.gameId === gameId,
      '原記録の試合IDが一致しません。',
    );
    return record;
  } finally {
    db.close();
  }
}
