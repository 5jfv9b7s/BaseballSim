import { allGames } from './competition.ts';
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
  kind: 'career' | 'game' | 'season';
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
// 確定した年度だけを深く固定して再利用する。通常進行中の年度はキャッシュしない。
const seasonBlocks = new WeakMap<Career['season'], Block>();
const frozenSnapshots = new WeakSet<object>();
function freezeSnapshot(value: unknown): void {
  if (!value || typeof value !== 'object' || frozenSnapshots.has(value)) return;
  for (const child of Object.values(value)) freezeSnapshot(child);
  Object.freeze(value);
  frozenSnapshots.add(value);
}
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
export interface PreparedGame {
  gameId: string;
  block: Block;
}
/** 原記録は日次候補の採用前に圧縮し、進行終了までメモリに保持。途中保存・DB書込はしない。 */
export async function prepareGames(careerId: string, games: GameBlock[]): Promise<PreparedGame[]> {
  const prepared: PreparedGame[] = [];
  for (const game of games)
    prepared.push({ gameId: game.gameId, block: await pack(careerId, 'game', game.record) });
  return prepared;
}
export async function saveCareer(
  current: Career,
  games: (GameBlock | PreparedGame)[],
  expectedRevision: number,
  slot: 'auto' | 'manual',
) {
  validateCareer(current);
  const pendingIds = new Set(games.map((g) => g.gameId));
  const copyGames = (games: Career['season']['games']) =>
    games.map((g) => (pendingIds.has(g.gameId) ? { ...g } : g));
  const copySeason = (season: Career['season']) =>
    allGames(season).some((g) => pendingIds.has(g.gameId))
      ? {
          ...season,
          games: copyGames(season.games),
          ...(season.farmGames ? { farmGames: copyGames(season.farmGames) } : {}),
        }
      : season;
  // 保存で変更するのは新しい原記録の参照だけ。選手・確定済み集計は複製しない。
  const career: Career = {
    ...current,
    season: copySeason(current.season),
    archives: current.archives.map(copySeason),
  };
  const targets = new Map(
    [...career.archives, career.season].flatMap(allGames).map((g) => [g.gameId, g]),
  );
  const packed: Block[] = [];
  for (const game of games) {
    const block = 'block' in game ? game.block : await pack(career.careerId, 'game', game.record);
    ensure(
      block.careerId === career.careerId && block.kind === 'game',
      '原記録の所属が異なります。',
    );
    const target = targets.get(game.gameId);
    ensure(target?.result, '保存対象の試合参照がありません。');
    target.recordRef = block.blockId;
    packed.push(block);
  }
  const completed = [...career.archives, career.season].flatMap(allGames).filter((g) => g.result);
  ensure(
    completed.every((g) => g.recordRef),
    '完了試合の原記録が不足しています。',
  );
  // 年度別に分け、10年分の集計を64MiBの単一ブロックへ押し込まない。
  // R1/R2の旧単一ブロックは読込を維持する。
  const seasons: { ref: string; year: number; current: boolean }[] = [];
  for (const season of [...career.archives, career.season]) {
    const cached = season.phase === 'offseason' ? seasonBlocks.get(season) : undefined;
    const block =
      cached?.careerId === career.careerId ? cached : await pack(career.careerId, 'season', season);
    if (season.phase === 'offseason') {
      freezeSnapshot(season);
      seasonBlocks.set(season, block);
    }
    packed.push(block);
    seasons.push({ ref: block.blockId, year: season.year, current: season === career.season });
  }
  const { season: _season, archives: _archives, ...body } = career;
  const state = await pack(career.careerId, 'career', {
    format: 'reboot-state-manifest-v2',
    career: body,
    seasons,
  });
  packed.push(state);
  const revision = expectedRevision + 1,
    snapshotId = `${career.careerId}:snapshot:${revision}`;
  const refs = [state.blockId, ...seasons.map((s) => s.ref), ...completed.map((g) => g.recordRef!)];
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
        // careerIdの等価索引で一括取得する。anyOfによる大量のカーソル移動を避ける。
        const available = new Set(
          await db.save_blocks.where('careerId').equals(career.careerId).primaryKeys(),
        );
        const additions = [...new Map(packed.map((b) => [b.blockId, b])).values()].filter(
          (b) => !available.has(b.blockId),
        );
        if (additions.length) await db.save_blocks.bulkAdd(additions);
        for (const block of additions) available.add(block.blockId);
        ensure(
          refs.every((ref) => available.has(ref)),
          '保存の原記録参照が欠けています。',
        );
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
        const available = new Set(
          await db.save_blocks.where('careerId').equals(careerId).primaryKeys(),
        );
        ensure(
          snapshot.blockRefs.every((ref) => available.has(ref)),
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
    const data = (await unpack(source.block)) as
      | Career
      | {
          format: 'reboot-state-manifest-v2';
          career: Omit<Career, 'season' | 'archives'>;
          seasons: { ref: string; year: number; current: boolean }[];
        };
    let career: Career;
    if (data.format === 'reboot-state-manifest-v2') {
      ensure(
        data.seasons.filter((s) => s.current).length === 1 &&
          new Set(data.seasons.map((s) => s.year)).size === data.seasons.length,
        '年度目録が不正です。',
      );
      const archives: Career['archives'] = [];
      let current: Career['season'] | undefined;
      for (const ref of data.seasons) {
        const block = await db.save_blocks.get(ref.ref);
        ensure(
          block?.careerId === careerId && block.kind === 'season',
          '年度ブロックが不足しています。',
        );
        const season = (await unpack(block)) as Career['season'];
        ensure(season.year === ref.year, '年度ブロックの年が一致しません。');
        if (season.phase === 'offseason') {
          freezeSnapshot(season);
          seasonBlocks.set(season, block);
        }
        if (ref.current) current = season;
        else archives.push(season);
      }
      career = { ...data.career, season: current!, archives };
    } else career = data;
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
    .flatMap(allGames)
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
      record.state?.gameId === gameId &&
        record.result?.gameId === gameId &&
        (record.competition ?? 'first') === (game.competition ?? 'first'),
      '原記録の試合IDまたは一軍・二軍の区分が一致しません。',
    );
    return record;
  } finally {
    db.close();
  }
}

/** 容量検証用の読取。原記録を展開せず実際の圧縮Blobのサイズを測る。 */
export async function storageUsage(careerId: string) {
  const db = database();
  try {
    const blocks = await db.save_blocks.where('careerId').equals(careerId).toArray();
    return {
      blocks: blocks.length,
      rawBytes: blocks.reduce((n, b) => n + b.byteLength, 0),
      compressedBytes: blocks.reduce((n, b) => n + b.payload.size, 0),
      gameBytes: blocks.filter((b) => b.kind === 'game').reduce((n, b) => n + b.payload.size, 0),
      snapshots: await db.save_snapshots.where('careerId').equals(careerId).count(),
    };
  } finally {
    db.close();
  }
}
