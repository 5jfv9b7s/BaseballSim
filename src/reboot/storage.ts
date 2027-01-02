import { freeSlot, slotNumber } from './slots.ts';
import { standings } from './stats.ts';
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
import type { Career, GameBlock, SavedPlay, SaveSlot, SlotCaption } from './types.ts';
import { ensure } from '../engine/validation.ts';

const DB_NAME = 'baseball-sim-reboot-r1';
const MAX_BLOCK_BYTES = 64 * 1024 * 1024;
interface Local {
  pendingImport?: boolean;
  touchedAt?: number;
  careerId: string;
  revision: number;
  label: string;
}
interface Slot extends SlotCaption {
  key: string;
  careerId: string;
  slot: SaveSlot;
  snapshotId: string;
  year: number;
  date: string;
  savedAt: string;
}
export interface Snapshot {
  snapshotId: string;
  careerId: string;
  stateRef: string;
  blockRefs: string[];
  lengths?: Int32Array;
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
// 保存枠の容量表示とバックアップ目録で共用。負の圧縮長は旧JSON試合を示す。
export function indexBlock(b: Block): [number, number] {
  return [b.kind === 'game' && !b.encoding ? -b.payload.size : b.payload.size, b.byteLength];
}
export type SizeIndex = Map<string, [number, number]>;
export function readSizes(s: Snapshot, known: SizeIndex) {
  if (s.lengths?.length !== s.blockRefs.length * 2) return;
  const values = s.lengths;
  s.blockRefs.forEach((k, i) => {
    const size = values[i * 2],
      raw = values[i * 2 + 1];
    if (size && raw) known.set(k, [size, raw]);
  });
}
export function sizeArray(refs: string[], known: SizeIndex) {
  const out = new Int32Array(refs.length * 2);
  refs.forEach((k, i) => {
    const pair = known.get(k);
    if (pair) out.set(pair, i * 2);
  });
  return out;
}

type StoredBlock = Omit<Block, 'payload'> & { payload: Blob | Uint8Array<ArrayBuffer> };
// 小さな試合を一つずつ別ファイルにせず、圧縮済みバイト列のままDB内に格納する。
export async function forStorage(block: Block): Promise<StoredBlock> {
  // WebKitのWorkerでBlob/Fileを直接書き込むと失敗する端末があるため、年度・辞書も同じ形にする。
  return { ...block, payload: new Uint8Array(await block.payload.arrayBuffer()) };
}

class RebootDatabase extends Dexie {
  local_worlds!: Table<Local, string>;
  save_slots!: Table<Slot, string>;
  save_snapshots!: Table<Snapshot, string>;
  save_blocks!: Table<Block, string, StoredBlock>;
  constructor() {
    super(DB_NAME);
    this.version(1).stores({
      local_worlds: 'careerId',
      save_slots: 'key,careerId',
      save_snapshots: 'snapshotId,careerId',
      save_blocks: 'blockId,careerId',
    });
    this.save_blocks.hook('reading', (b: StoredBlock | undefined) => {
      if (b?.payload instanceof Uint8Array) return { ...b, payload: new Blob([b.payload]) };
      return b;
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
  ensure(
    Number.isSafeInteger(block.byteLength) &&
      block.byteLength > 0 &&
      block.byteLength <= MAX_BLOCK_BYTES,
    '保存ブロックのサイズが不正です。',
  );
  const bytes = new Uint8Array(block.byteLength);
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
      bytes.set(next.value, length - next.value.byteLength);
    }
  } finally {
    await reader.cancel();
  }
  ensure(length === block.byteLength, '保存ブロックの長さが一致しません。');
  ensure((await hashBytes(bytes)) === block.digest, '保存ブロックの整合性が一致しません。');
  return bytes;
}
export async function unpack(block: Block): Promise<unknown> {
  const bytes = await unpackBytes(block);
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}
export function catalogToken(plays: SavedPlay[]) {
  return signature(plays.flatMap((p) => p.slots.map((s) => ({ ...s, careerId: p.careerId }))));
}
function signature(slots: Pick<Slot, 'careerId' | 'slot' | 'snapshotId'>[]) {
  return JSON.stringify(slots.map((s) => [s.careerId, s.slot, s.snapshotId]).sort());
}
const conflict = '別タブで保存が更新されました。保存先を確認してから再開してください。';
async function catalog(db: RebootDatabase, expected?: string) {
  const slots = await db.save_slots.toArray();
  // 旧版の複数の自動・予備・手動枠を、参照先と保存日時を変えずに番号へ割り当てる。
  const taken = new Set<SaveSlot>();
  const latest = slots
    .filter((s) => s.slot === 'auto')
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0];
  const previous =
    slots.find((s) => s.slot === 'previousAuto' && s.careerId === latest?.careerId) ??
    slots
      .filter((s) => s.slot === 'previousAuto')
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0];
  for (const s of slots) {
    if (s === latest || s === previous) continue;
    if (slotNumber(s.slot) && !taken.has(s.slot)) {
      taken.add(s.slot);
      continue;
    }
    await db.save_slots.delete(s.key);
    s.slot = freeSlot(slots);
    s.key = s.careerId + ':' + s.slot;
    s.inherited = true;
    taken.add(s.slot);
    await db.save_slots.add(s);
  }
  ensure(expected === undefined || signature(slots) === expected, conflict);
  return slots.sort((a, b) => a.key.localeCompare(b.key));
}

function describe(c: Career) {
  const rows = standings(c, c.season);
  const row = rows.find((r) => r.clubId === c.controlledClubId)!;
  return {
    clubId: row.clubId,
    color: row.color,
    years: c.archives.length + 1,
    wins: row.wins,
    losses: row.losses,
    draws: row.draws,
    rank:
      row.percentage === null
        ? null
        : 1 +
          rows.filter((r) => r.leagueId === row.leagueId && (r.percentage ?? -1) > row.percentage!)
            .length,
  };
}

// 旧枠の見出しは当年のみから一度復元。破損した枠があっても一覧と復旧枠は残す。
async function fillCaption(db: RebootDatabase, s: Slot) {
  if (s.clubId) return;
  try {
    const snap = await db.save_snapshots.get(s.snapshotId);
    const state = snap && (await db.save_blocks.get(snap.stateRef));
    if (!state) return;
    const data = (await unpack(state)) as
      Career | { format: 'reboot-state-manifest-v2'; career: Career; seasons: SeasonRef[] };
    let c: Career;
    if (data.format === 'reboot-state-manifest-v2') {
      const block = await db.save_blocks.get(data.seasons.find((v) => v.current)!.ref);
      if (!block) return;
      c = {
        ...data.career,
        season: (await unpack(block)) as Season,
        archives: new Array(data.seasons.length - 1),
      };
    } else c = data;
    const info = describe(c);
    Object.assign(s, info);
    await db.save_slots
      .where(':id')
      .equals(s.key)
      .and((v) => v.snapshotId === s.snapshotId)
      .modify(info);
  } catch {
    /* 読み込めない枠は個別に復旧・退避できるよう残す。 */
  }
}

export async function listSaved(): Promise<SavedPlay[]> {
  const db = database();
  try {
    const { locals, slots } = await db.transaction(
      'rw',
      db.local_worlds,
      db.save_slots,
      async () => ({
        locals: await db.local_worlds.toArray(),
        slots: await catalog(db),
      }),
    );
    for (const s of slots) await fillCaption(db, s);
    return locals
      .map((local) => ({
        ...local,
        slots: slots
          .filter((s) => s.careerId === local.careerId)
          .map(({ key, careerId, ...row }) => row),
      }))
      .filter((p) => p.slots.length);
  } finally {
    db.close();
  }
}

// 差し替えた目録のうち、どの枠も参照しない中間状態だけを解放する。
async function releaseSnapshot(db: RebootDatabase, removed: Slot, eraseGames = false) {
  const others = await db.save_slots.where('careerId').equals(removed.careerId).toArray();
  if (others.some((s) => s.snapshotId === removed.snapshotId)) return;
  const old = await db.save_snapshots.get(removed.snapshotId);
  if (!old) return;
  const keep = new Set<string>();
  for (const s of others) {
    const snap = await db.save_snapshots.get(s.snapshotId);
    ensure(snap?.careerId === removed.careerId, '保存目録がありません。');
    for (const ref of snap.blockRefs)
      if (eraseGames || !ref.startsWith(removed.careerId + ':game:')) keep.add(ref);
  }
  const discard = old.blockRefs.filter(
    (k) =>
      !keep.has(k) &&
      (eraseGames ||
        ['career', 'season', 'summary'].some((t) =>
          k.startsWith(removed.careerId + ':' + t + ':'),
        )),
  );
  for (let i = 0; i < discard.length; i += 256)
    await db.save_blocks.bulkDelete(discard.slice(i, i + 256));
  await db.save_snapshots.delete(removed.snapshotId);
}

async function publishSlot(db: RebootDatabase, slots: Slot[], next: Slot, protect = false) {
  const replaced = slots.find((s) => s.slot === next.slot);
  const expired = next.slot === 'auto' ? slots.find((s) => s.slot === 'previousAuto') : replaced;
  if (expired) await db.save_slots.delete(expired.key);
  if (next.slot === 'auto' && replaced) {
    if (protect && !slots.some((s) => slotNumber(s.slot) && s.snapshotId === replaced.snapshotId)) {
      const manual = freeSlot(slots);
      await db.save_slots.add({ ...replaced, key: replaced.careerId + ':' + manual, slot: manual });
    }
    await db.save_slots.delete(replaced.key);
    await db.save_slots.add({
      ...replaced,
      key: replaced.careerId + ':previousAuto',
      slot: 'previousAuto',
    });
  }
  await db.save_slots.put(next);
  if (expired) await releaseSnapshot(db, expired, next.slot !== 'auto');
  return signature(await db.save_slots.toArray());
}

// 操作済みの状態は自動保存に確定している。手動保存では参照だけを追加する。
export async function copyManual(
  id: string,
  sourceId: string,
  slot: Exclude<SaveSlot, 'auto' | 'previousAuto'>,
  revision: number,
  expected: string,
) {
  const db = database();
  try {
    return await db.transaction('rw', db.tables, async () => {
      const slots = await catalog(db, expected);
      const source = slots.find((s) => s.careerId === id && s.snapshotId === sourceId);
      ensure(source && (await db.local_worlds.get(id))?.revision === revision, conflict);
      const next = revision + 1;
      await db.local_worlds.update(id, { revision: next });
      const token = await publishSlot(db, slots, {
        ...source,
        key: id + ':' + slot,
        slot,
        inherited: false,
        savedAt: new Date().toISOString(),
      });
      return { revision: next, token };
    });
  } finally {
    db.close();
  }
}

// 完全に読み込めた枠だけを「続きから」に昇格。原記録を複製しない。
export async function resumeSlot(id: string, slot: SaveSlot, expected?: string, protect = false) {
  const loaded = await loadCareer(id, slot, true);
  const db = database();
  try {
    const token = await db.transaction('rw', db.tables, async () => {
      const slots = await catalog(db, expected);
      const source = slots.find((s) => s.careerId === id && s.slot === slot);
      ensure(
        source?.snapshotId === loaded.snapshotId &&
          (await db.local_worlds.get(id))?.revision === loaded.revision,
        conflict,
      );
      if (
        slot === 'auto' ||
        slots.some((s) => s.slot === 'auto' && s.snapshotId === source.snapshotId)
      )
        return signature(slots);
      return publishSlot(
        db,
        slots,
        {
          ...source,
          slot: 'auto',
          key: id + ':auto',
          savedAt: new Date().toISOString(),
          inherited: false,
        },
        protect,
      );
    });
    return { ...loaded, token };
  } finally {
    db.close();
  }
}
export async function deleteSlot(id: string, slot: SaveSlot, expected: string) {
  const db = database();
  try {
    return await db.transaction('rw', db.tables, async () => {
      const rows = await catalog(db, expected);
      const target = rows.find((s) => s.careerId === id && s.slot === slot);
      ensure(target, '保存枠がありません。');
      await db.save_slots.delete(target.key);
      await releaseSnapshot(db, target, true);
      const local = await db.local_worlds.get(id);
      ensure(local, conflict);
      if (!rows.some((s) => s.careerId === id && s.key !== target.key)) {
        await db.save_snapshots.where('careerId').equals(id).delete();
        await db.save_blocks.where('careerId').equals(id).delete();
        await db.local_worlds.delete(id);
      } else await db.local_worlds.update(id, { revision: local.revision + 1 });
      return { revision: local.revision + 1, token: signature(await db.save_slots.toArray()) };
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
const sharedCache = new Map<string, Promise<ReturnType<typeof references>>>();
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
    // 一括読込中に同じ辞書を何度も展開しない。失敗時は次回再取得する。
    ref = (async () => {
      const block = await db.save_blocks.get(key);
      ensure(
        block && block.digest === b.dictionary && block.careerId === b.careerId,
        '試合の共通辞書がありません。',
      );
      return readDictionary(block);
    })();
    if (sharedCache.size >= 3) sharedCache.delete(sharedCache.keys().next().value!);
    sharedCache.set(key, ref);
    ref.catch(() => {
      if (sharedCache.get(key) === ref) sharedCache.delete(key);
    });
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
  slot: Exclude<SaveSlot, 'previousAuto'> | 'newManual',
  expectedCatalog?: string,
  protect = false,
  known: SizeIndex = new Map(),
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
  const targets = new Map<string, Season['games'][number]>();
  const completed: Season['games'] = [];
  for (const season of [...career.archives, career.season])
    for (const g of allGames(season)) {
      if (g.result) completed.push(g);
      if (pendingIds.has(g.gameId)) targets.set(g.gameId, g);
    }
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
    const tail = g.recordRef!.slice(career.careerId.length + 6 + 65);
    if (tail) dependencies.add(career.careerId + ':fixed:' + tail);
  }
  refs.push(...dependencies);
  const db = database();
  const writeStart = performance.now();
  const encoded: StoredBlock[] = [];
  for (let i = 0; i < packed.length; i += 64)
    encoded.push(...(await Promise.all(packed.slice(i, i + 64).map(forStorage))));
  try {
    const token = await db.transaction(
      'rw',
      db.local_worlds,
      db.save_slots,
      db.save_snapshots,
      db.save_blocks,
      async () => {
        const slots = await catalog(db, expectedCatalog);
        const local = await db.local_worlds.get(career.careerId);
        ensure(
          (local?.revision ?? 0) === expectedRevision,
          '別タブで保存が更新されました。未保存の作業を保持して停止しました。',
        );
        // careerIdの等価索引で一括取得する。anyOfによる大量のカーソル移動を避ける。
        const available = new Set(
          await db.save_blocks.where('careerId').equals(career.careerId).primaryKeys(),
        );
        const additions = [...new Map(encoded.map((b) => [b.blockId, b])).values()].filter(
          (b) => !available.has(b.blockId),
        );
        for (let i = 0; i < additions.length; i += 64)
          await db.save_blocks.bulkAdd(additions.slice(i, i + 64));
        for (const block of additions) available.add(block.blockId);
        ensure(
          refs.every((ref) => available.has(ref)),
          '保存の原記録参照が欠けています。',
        );
        if (expectedRevision) {
          const ref = slots.find(
            (s) => s.careerId === career.careerId && s.slot === 'auto',
          )?.snapshotId;
          const last = ref ? await db.save_snapshots.get(ref) : undefined;
          if (last) readSizes(last, known);
        }
        // 同じ内容でも圧縮後の長さはブラウザーごとに異なる。
        // 重複排除で既存ブロックを残した場合、再圧縮した側の長さを記録しない。
        const added = new Set(additions.map((b) => b.blockId));
        const reused = new Set<string>();
        for (const block of packed) {
          if (added.has(block.blockId)) known.set(block.blockId, indexBlock(block));
          else reused.add(block.blockId);
        }
        const existing = [...reused];
        for (let i = 0; i < existing.length; i += 48) {
          const rows = await db.save_blocks.bulkGet(existing.slice(i, i + 48));
          for (const row of rows) {
            ensure(row, '既存の保存ブロックがありません。');
            known.set(row.blockId, indexBlock(row));
          }
        }
        await db.save_snapshots.add({
          snapshotId,
          careerId: career.careerId,
          stateRef: state.blockId,
          blockRefs: refs,
          lengths: sizeArray(refs, known),
        });
        const destination = slot === 'newManual' ? freeSlot(slots) : slot;
        const label = career.clubs.find((c) => c.clubId === career.controlledClubId)!.name;
        await db.local_worlds.put({ careerId: career.careerId, revision, label });
        return publishSlot(
          db,
          slots,
          {
            key: career.careerId + ':' + destination,
            ...describe(career),
            careerId: career.careerId,
            slot: destination,
            snapshotId,
            year: career.season.year,
            date: careerDate(career),
            savedAt: new Date().toISOString(),
          },
          protect,
        );
      },
    );
    storageTiming.writeMs += performance.now() - writeStart;
    return { career, revision, snapshotId, token };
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
  let game: Season['games'][number] | undefined;
  for (const s of [career.season, ...career.archives]) {
    game = allGames(s).find((g) => g.gameId === gameId);
    if (game) break;
  }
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

export async function packArchive(careerId: string, season: Season) {
  const full = await pack(careerId, 'season', season);
  const projection = compact(season, full.blockId);
  const summary = await pack(careerId, 'summary', projection);
  projection.summary!.summaryRef = summary.blockId;
  return { projection, parts: [full, summary] };
}

export async function decodeState(
  state: Block,
  careerId: string,
  lazy: boolean,
  get: (id: string) => Promise<Block | undefined>,
  visit?: (
    season: Season,
    ref: SeasonRef,
    body: Omit<Career, 'season' | 'archives'>,
  ) => Promise<Season>,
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
    // 旧形式やインポートは順次処理。読込だけは最大2年度ずつ集計ブロックを先読みする。
    for (let i = 0; i < data.seasons.length; i++) {
      const ref = data.seasons[i]!;
      if (lazy && !ref.current && ref.summary) {
        const next = data.seasons[i + 1];
        const batch = next?.summary && !next.current ? [ref, next] : [ref];
        const projections = await Promise.all(
          batch.map(async (ref) => {
            const summary = await get(ref.summary!);
            ensure(
              summary?.kind === 'summary' && summary.careerId === careerId,
              '過年度集計がありません。',
            );
            const projection = (await unpack(summary)) as Season;
            ensure(
              projection.year === ref.year && projection.summary?.fullRef === ref.ref,
              '過年度集計の参照が不正です。',
            );
            projection.summary.summaryRef = ref.summary!;
            freezeSnapshot(projection);
            return projection;
          }),
        );
        archives.push(...projections);
        i += batch.length - 1;
        continue;
      }
      const block = await get(ref.ref);
      ensure(
        block?.careerId === careerId && block.kind === 'season',
        '年度ブロックが不足しています。',
      );
      const season = (await unpack(block)) as Career['season'];
      ensure(!season.summary && season.year === ref.year, '年度ブロックの年が一致しません。');
      if (visit) {
        const mapped = await visit(season, ref, data.career);
        if (ref.current) current = mapped;
        else archives.push(mapped);
        continue;
      }
      if (season.phase === 'offseason') {
        freezeSnapshot(season);
        seasonBlocks.set(season, block);
      }
      if (ref.current) current = season;
      else archives.push(season);
    }
    career = { ...data.career, season: current!, archives };
  } else {
    career = data;
    if (visit) {
      for (const s of [...career.archives, career.season]) {
        const current = s === career.season;
        const mapped = await visit(s, { current, ref: '', year: s.year }, career);
        if (current) career.season = mapped;
        else career.archives[career.archives.indexOf(s)] = mapped;
      }
    }
  }
  validateCareer(career);
  ensure(career.careerId === careerId, '保存した世界が異なります。');
  return career;
}
