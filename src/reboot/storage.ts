import { seasonRecords } from './records.ts';
import { allGames } from './competition.ts';
import Dexie, { type Table } from 'dexie';
import {
  columnize,
  toBinary,
  decodeGame,
  fixedData,
  references,
  type FixedData,
} from './game-codec.ts';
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
export interface Block {
  encoding?: 'columns-v1';
  dictionary?: string;
  blockId: string;
  careerId: string;
  kind: 'career' | 'game' | 'season' | 'fixed' | 'summary';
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
export const database = () => new RebootDatabase();
// 確定した年度だけを深く固定して再利用する。通常進行中の年度はキャッシュしない。
const seasonBlocks = new WeakMap<Career['season'], Block>();
const frozenSnapshots = new WeakSet<object>();
function freezeSnapshot(value: unknown): void {
  if (!value || typeof value !== 'object' || frozenSnapshots.has(value)) return;
  for (const child of Object.values(value)) freezeSnapshot(child);
  Object.freeze(value);
  frozenSnapshots.add(value);
}
const utf8 = new TextEncoder();
async function hashBytes(bytes: Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
async function packBytes(
  careerId: string,
  kind: Block['kind'],
  bytes: Uint8Array<ArrayBuffer>,
  dictionary?: string,
): Promise<Block> {
  ensure(bytes.length <= MAX_BLOCK_BYTES, '保存ブロックの上限を超えました。');
  const [digest, payload] = await Promise.all([
    hashBytes(bytes),
    new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).blob(),
  ]);
  return {
    blockId: careerId + ':' + kind + ':' + digest + (dictionary ? ':' + dictionary : ''),
    careerId,
    kind,
    digest,
    byteLength: bytes.length,
    payload,
    ...(dictionary ? { dictionary } : {}),
  };
}
async function pack(careerId: string, kind: Block['kind'], value: unknown) {
  return packBytes(careerId, kind, utf8.encode(JSON.stringify(value)));
}
async function unpackBytes(block: Block) {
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
  ensure((await hashBytes(bytes)) === block.digest, '保存ブロックの整合性が一致しません。');
  return bytes;
}
export async function unpack(block: Block): Promise<unknown> {
  const bytes = await unpackBytes(block);
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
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
  shared?: Block;
}
const dictionaries = new WeakMap<
  Career['matchConfig'],
  Promise<{ block: Block; ref: ReturnType<typeof references> }>
>();
async function sharedData(c: Career) {
  let cached = dictionaries.get(c.matchConfig);
  if (!cached) {
    const d = fixedData(c),
      ref = references(d);
    cached = pack(c.careerId, 'fixed', d).then((block) => ({ block, ref }));
    dictionaries.set(c.matchConfig, cached);
    cached.catch(() => dictionaries.delete(c.matchConfig));
  }
  return cached;
}
/** 一日分の圧縮は同時に進める。ゲームの計算順、乱数、保存タイミングは維持する。 */
export async function prepareGames(
  careerId: string,
  games: GameBlock[],
  career?: Career,
): Promise<PreparedGame[]> {
  if (!games.length) return [];
  const dict = career ? await sharedData(career) : undefined;
  return Promise.all(
    games.map(async (game) => {
      const bytes = toBinary(columnize(game.record, dict?.ref));
      const block = await packBytes(careerId, 'game', bytes, dict?.block.digest);
      block.encoding = 'columns-v1';
      return { gameId: game.gameId, block, shared: dict?.block };
    }),
  );
}
export async function unpackGame(
  block: Block,
  ref?: ReturnType<typeof references>,
): Promise<GameBlock['record']> {
  if (!block.encoding) return (await unpack(block)) as GameBlock['record'];
  ensure(block.encoding === 'columns-v1', '未対応の試合保存方式です。');
  return decodeGame(await unpackBytes(block), ref);
}
const sharedCache = new Map<string, ReturnType<typeof references>>();
export async function readDictionary(block: Block) {
  ensure(block.kind === 'fixed', '試合の共通辞書がありません。');
  const data = (await unpack(block)) as FixedData;
  return references(data);
}
export async function dictionaryFor(db: RebootDatabase, b: Block) {
  if (!b.dictionary) return undefined;
  const key = b.careerId + ':fixed:' + b.dictionary;
  let ref = sharedCache.get(key);
  if (!ref) {
    const block = await db.save_blocks.get(key);
    ensure(
      block?.digest === b.dictionary && block.careerId === b.careerId,
      '試合の共通辞書がありません。',
    );
    ref = await readDictionary(block);
    if (sharedCache.size >= 3) sharedCache.clear();
    sharedCache.set(key, ref);
  }
  return ref;
}
type Season = Career['season'];
type SeasonRef = { ref: string; year: number; current: boolean; summary?: string };
const compactSeasons = new WeakMap<Season, Season>();
const summaryBlocks = new WeakMap<Season, Block>();
function appearanceIndex(games: Season['games']) {
  const rows: Record<string, string> = Object.create(null);
  for (const [i, g] of games.entries()) {
    const result = g.result!;
    const ids = new Set(
      result.batting
        .filter((b) => b.starts || b.substitutions || b.plateAppearances || b.runs)
        .map((b) => b.playerId),
    );
    for (const p of result.pitching)
      if (p.pitches || p.outsRecorded || p.battersFaced) ids.add(p.playerId);
    for (const f of result.fielding ?? []) if (f.gamesAtPosition) ids.add(f.playerId);
    for (const id of ids) rows[id] = (rows[id] ?? '') + String.fromCharCode(0x100 + i);
  }
  return rows;
}
export function compact(season: Season, fullRef: string): Season {
  const project = (games: Season['games']) =>
    games.map((g) => {
      ensure(g.result, '過年度に未完了の試合があります。');
      // 日程・順位で使う確定結果を残し、各試合の成績行は年度ブロックでのみ保持する。
      return { ...g, result: { ...g.result, batting: [], pitching: [], fielding: [] } };
    });
  const first = [...seasonRecords(season).rows.values()];
  const farm = season.farmGames
    ? [...seasonRecords({ ...season, games: season.farmGames }).rows.values()]
    : [];
  return {
    ...season,
    games: project(season.games),
    ...(season.farmGames ? { farmGames: project(season.farmGames) } : {}),
    summary: {
      fullRef,
      first,
      farm,
      appearances: {
        first: appearanceIndex(season.games),
        farm: appearanceIndex(season.farmGames ?? []),
      },
    },
  };
}
/** 初回の年度更新直後も、過年度を毎回画面に転送しない。 */
export function deferArchives(c: Career): Career {
  if (!c.archives.length) return c;
  const archives = c.archives.map((s) => compactSeasons.get(s) ?? s);
  return { ...c, archives };
}
export async function archiveDetail(id: string, summary: Season) {
  if (!summary.summary) return summary;
  const db = database();
  try {
    const block = await db.save_blocks.get(summary.summary.fullRef);
    ensure(block?.kind === 'season' && block.careerId === id, '過年度の詳細がありません。');
    const season = (await unpack(block)) as Season;
    ensure(season.year === summary.year && !season.summary, '年度の詳細が一致しません。');
    return season;
  } finally {
    db.close();
  }
}
export const storageTiming = { writeMs: 0, readMs: 0 };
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
          ...(season.calendar
            ? { calendar: { ...season.calendar, games: copyGames(season.calendar.games) } }
            : {}),
          ...(season.post ? { post: { ...season.post, games: copyGames(season.post.games) } } : {}),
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
  const shared = new Map<string, Block>();
  for (const game of games) {
    const item = 'block' in game ? game : (await prepareGames(career.careerId, [game], career))[0]!;
    const block = item.block;
    if (item.shared) shared.set(item.shared.blockId, item.shared);
    ensure(
      block.careerId === career.careerId && block.kind === 'game',
      '原記録の所属が異なります。',
    );
    const target = targets.get(game.gameId);
    ensure(target?.result, '保存対象の試合参照がありません。');
    target.recordRef = block.blockId;
    packed.push(block);
  }
  packed.push(...shared.values());
  const completed = [...career.archives, career.season].flatMap(allGames).filter((g) => g.result);
  ensure(
    completed.every((g) => g.recordRef),
    '完了試合の原記録が不足しています。',
  );
  // 年度別に分け、10年分の集計を64MiBの単一ブロックへ押し込まない。
  // R1/R2の旧単一ブロックは読込を維持する。
  const seasons: SeasonRef[] = [];
  for (const season of [...career.archives, career.season]) {
    if (season.summary) {
      ensure(
        season !== career.season &&
          season.summary.summaryRef &&
          season.summary.fullRef.startsWith(career.careerId + ':season:'),
        '過年度への参照が一致しません。',
      );
      seasons.push({
        ref: season.summary.fullRef,
        summary: season.summary.summaryRef,
        year: season.year,
        current: false,
      });
      continue;
    }
    const cached = season.phase === 'offseason' ? seasonBlocks.get(season) : undefined;
    const block =
      cached?.careerId === career.careerId ? cached : await pack(career.careerId, 'season', season);
    if (season.phase === 'offseason') {
      freezeSnapshot(season);
      seasonBlocks.set(season, block);
    }
    packed.push(block);
    const entry: SeasonRef = {
      ref: block.blockId,
      year: season.year,
      current: season === career.season,
    };
    if (!entry.current) {
      let summary = summaryBlocks.get(season);
      if (!summary || summary.careerId !== career.careerId) {
        const projection = compact(season, block.blockId);
        summary = await pack(career.careerId, 'summary', projection);
        projection.summary!.summaryRef = summary.blockId;
        freezeSnapshot(projection);
        compactSeasons.set(season, projection);
        summaryBlocks.set(season, summary);
      }
      packed.push(summary);
      entry.summary = summary.blockId;
    }
    seasons.push(entry);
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
  const refs = [
    state.blockId,
    ...seasons.flatMap((s) => (s.summary ? [s.ref, s.summary] : [s.ref])),
    ...completed.map((g) => g.recordRef!),
  ];
  const dependencies = new Set<string>();
  for (const g of completed) {
    const tail = g.recordRef!.slice((career.careerId + ':game:').length).split(':')[1];
    if (tail) dependencies.add(career.careerId + ':fixed:' + tail);
  }
  refs.push(...dependencies);
  const db = database();
  const writeStart = performance.now();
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
    storageTiming.writeMs += performance.now() - writeStart;
    return { career, revision, snapshotId };
  } finally {
    db.close();
  }
}
export async function loadCareer(careerId: string, slot: SaveSlot, lazy = false) {
  const db = database();
  try {
    const start = performance.now();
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
        return { local, block, snapshotId: snapshot.snapshotId };
      },
    );
    storageTiming.readMs += performance.now() - start;
    const career = await decodeState(source.block, careerId, lazy, (id) => db.save_blocks.get(id));
    ensure(
      (await db.local_worlds.get(careerId))?.revision === source.local.revision,
      '読込中に別タブで更新されました。',
    );
    return { career, revision: source.local.revision, snapshotId: source.snapshotId };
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
    const record = await unpackGame(block, await dictionaryFor(db, block));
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
    // 長期セーブの容量表示で全試合のBlobを配列に保持しない。
    let blocks = 0,
      rawBytes = 0,
      compressedBytes = 0,
      gameBytes = 0;
    await db.save_blocks
      .where('careerId')
      .equals(careerId)
      .each((b) => {
        blocks++;
        rawBytes += b.byteLength;
        compressedBytes += b.payload.size;
        if (b.kind === 'game') gameBytes += b.payload.size;
      });
    return {
      blocks,
      rawBytes,
      compressedBytes,
      gameBytes,
      snapshots: await db.save_snapshots.where('careerId').equals(careerId).count(),
    };
  } finally {
    db.close();
  }
}

export async function decodeState(
  state: Block,
  careerId: string,
  lazy: boolean,
  get: (id: string) => Promise<Block | undefined>,
) {
  const data = (await unpack(state)) as
    | Career
    | {
        format: 'reboot-state-manifest-v2';
        career: Omit<Career, 'season' | 'archives'>;
        seasons: SeasonRef[];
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
      if (lazy && !ref.current && ref.summary) {
        const summary = await get(ref.summary);
        ensure(
          summary?.kind === 'summary' && summary.careerId === careerId,
          '過年度集計がありません。',
        );
        const projection = (await unpack(summary)) as Season;
        ensure(
          projection.year === ref.year && projection.summary?.fullRef === ref.ref,
          '過年度集計の参照が不正です。',
        );
        projection.summary.summaryRef = ref.summary;
        freezeSnapshot(projection);
        archives.push(projection);
        continue;
      }
      const block = await get(ref.ref);
      ensure(
        block?.careerId === careerId && block.kind === 'season',
        '年度ブロックが不足しています。',
      );
      const season = (await unpack(block)) as Career['season'];
      ensure(!season.summary && season.year === ref.year, '年度ブロックの年が一致しません。');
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
  return career;
}
