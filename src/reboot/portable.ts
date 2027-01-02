import { ensure } from '../engine/validation.ts';
import { sha256 } from '../storage/canonical.ts';
import { allGames } from './competition.ts';
import {
  database,
  decodeState,
  unpackGame,
  readDictionary,
  prepareGames,
  saveCareer,
  unpack,
  type Block,
  packArchive,
  forStorage,
  readSizes,
  indexBlock,
  sizeArray,
  type Snapshot,
  type SizeIndex,
} from './storage.ts';
import type { SaveSlot, CareerSeason, Career } from './types.ts';

interface Entry extends Omit<Block, 'payload'> {
  size: number;
}
interface Header {
  version: 'pennant-backup-v1';
  careerId: string;
  stateRef: string;
  entries: Entry[];
}
const maxHeader = 32 * 1024 * 1024;
const encoder = new TextEncoder();
const marker = 'PENNANT1';
const fail = 'バックアップの形式・長さが不正です。元の保存は変更していません。';

// 旧目録や未索引の部分は初回だけ調べる。失敗してもキャッシュは破棄可能。
async function measure(
  db: ReturnType<typeof database>,
  snapshot: Snapshot,
  known: SizeIndex,
  signal?: AbortSignal,
) {
  readSizes(snapshot, known);
  // 旧版で他端末から移した辞書は、圧縮長だけが移行先の値になっている場合がある。
  const keys = snapshot.blockRefs.filter(
    (id) => !known.has(id) || id.startsWith(snapshot.careerId + ':fixed:'),
  );
  let changed = false;
  if (!keys.length) return;
  for (let i = 0; i < keys.length; i += 64) {
    signal?.throwIfAborted();
    const batch = await db.save_blocks.bulkGet(keys.slice(i, i + 64));
    for (const b of batch)
      if (b) {
        const size = indexBlock(b);
        if (known.get(b.blockId)?.[0] !== size[0]) changed = true;
        known.set(b.blockId, size);
      }
  }
  if (changed && keys.every((k) => known.has(k)))
    await db.save_snapshots
      .update(snapshot.snapshotId, { lengths: sizeArray(snapshot.blockRefs, known) })
      .catch(() => {});
}

export async function inspectStorage(signal?: AbortSignal) {
  const db = database();
  try {
    const known: SizeIndex = new Map();
    const bySlot: Record<string, { bytes: number; legacy: number }> = {};
    for (const s of await db.save_slots.toArray()) {
      const snap = await db.save_snapshots.get(s.snapshotId);
      if (!snap) continue;
      await measure(db, snap, known, signal);
      if (!snap.blockRefs.every((k) => known.has(k))) continue;
      let bytes = 0,
        legacy = 0;
      for (const k of snap.blockRefs) {
        const length = known.get(k)![0];
        bytes += Math.abs(length);
        if (length < 0) legacy++;
      }
      bySlot[s.key] = { bytes, legacy };
    }
    let total = 0;
    for (const [size] of known.values()) total += Math.abs(size);
    return { total, bySlot };
  } finally {
    db.close();
  }
}

// 同じPENNANT1形式を先頭から出力する。直接書き出す経路では全試合のBlobを保持しない。
export async function exportSlot(
  careerId: string,
  slot: SaveSlot,
  progress?: (done: number, total: number) => void,
  write?: (part: Blob) => Promise<void>,
  expected?: string,
) {
  const db = database();
  const parts: Blob[] = [];
  const emit = async (part: Blob) => {
    if (write) await write(part);
    else parts.push(part);
  };
  try {
    const entry = await db.save_slots.get(careerId + ':' + slot);
    const snapshot = entry && (await db.save_snapshots.get(entry.snapshotId));
    ensure(
      snapshot?.careerId === careerId && (!expected || entry?.snapshotId === expected),
      '保存枠が更新されたか見つかりません。',
    );
    const known: SizeIndex = new Map();
    await measure(db, snapshot, known);
    const entries: Entry[] = snapshot.blockRefs.map((blockId) => {
      const pair = known.get(blockId);
      ensure(pair && blockId.startsWith(careerId + ':'), '保存データの一部が不足しています。');
      const [kind, digest, dictionary] = blockId.slice(careerId.length + 1).split(':');
      ensure(kind && digest, fail);
      return {
        blockId,
        careerId,
        kind: kind as Block['kind'],
        digest,
        byteLength: pair[1],
        size: Math.abs(pair[0]),
        ...(dictionary ? { dictionary } : {}),
        ...(kind === 'game' && pair[0] > 0 ? { encoding: 'columns-v1' as const } : {}),
      };
    });
    const header: Header = {
      version: 'pennant-backup-v1',
      careerId,
      stateRef: snapshot.stateRef,
      entries,
    };
    const text = JSON.stringify(header),
      bytes = encoder.encode(text);
    ensure(bytes.length <= maxHeader, 'バックアップの目録が大きすぎます。');
    const len = new Uint8Array(4);
    new DataView(len.buffer).setUint32(0, bytes.length, true);
    await emit(new Blob([marker, len, await sha256(text), bytes]));
    for (let i = 0; i < entries.length;) {
      let end = i,
        size = 0;
      while (end < entries.length && end - i < 96 && size < 4 * 1024 * 1024)
        size += entries[end++]!.size;
      const batch = await db.save_blocks.bulkGet(snapshot.blockRefs.slice(i, end));
      const chunk = batch.map((b, n) => {
        const meta = entries[i + n]!;
        ensure(
          b?.careerId === careerId &&
            b.kind === meta.kind &&
            b.digest === meta.digest &&
            b.encoding === meta.encoding &&
            b.dictionary === meta.dictionary &&
            b.payload.size === meta.size &&
            b.byteLength === meta.byteLength,
          'バックアップの照合に失敗しました。' +
            meta.kind +
            ' #' +
            (i + n + 1) +
            ' ' +
            (b
              ? '容量 ' +
                b.payload.size +
                '/' +
                meta.size +
                '・原記録 ' +
                b.byteLength +
                '/' +
                meta.byteLength
              : '未取得'),
        );
        return b.payload;
      });
      await emit(new Blob(chunk));
      i = end;
      progress?.(i, entries.length);
    }
    return new Blob(parts, { type: 'application/octet-stream' });
  } finally {
    db.close();
  }
}

// 処理中の球団史は保存枠に載せない。中断した場合は次の起動時に未公開の断片だけを回収する。
const lockName = (id: string) => 'pennant-import-' + id;

async function removePartial(db: ReturnType<typeof database>, id: string) {
  const batch = 256;
  for (;;) {
    const removed = await db.transaction('rw', db.tables, async () => {
      const local = await db.local_worlds.get(id);
      if (
        !local?.pendingImport ||
        local.revision !== 0 ||
        (await db.save_slots.where('careerId').equals(id).count())
      )
        return 0;
      const keys = await db.save_blocks.where('careerId').equals(id).limit(batch).primaryKeys();
      if (keys.length) await db.save_blocks.bulkDelete(keys);
      else await db.local_worlds.delete(id);
      return keys.length;
    });
    if (!removed) break;
  }
}
export async function recoverImports() {
  const locks = globalThis.navigator?.locks;
  const db = database();
  try {
    for (const world of await db.local_worlds.toArray())
      if (world.pendingImport) {
        if (!locks) {
          if (world.touchedAt && Date.now() - world.touchedAt > 86400000)
            await removePartial(db, world.careerId);
          continue;
        }
        await locks.request(lockName(world.careerId), { ifAvailable: true }, async (lock) => {
          if (lock) await removePartial(db, world.careerId);
        });
      }
  } finally {
    db.close();
  }
}

export async function importSlot(file: Blob, progress?: (done: number, total: number) => void) {
  const careerId = crypto.randomUUID();
  const run = async () => {
    const db = database();
    try {
      await db.local_worlds.add({
        careerId,
        revision: 0,
        label: '',
        pendingImport: true,
        touchedAt: Date.now(),
      });
      return await importChecked(db, careerId, file, progress);
    } catch (error) {
      await removePartial(db, careerId).catch(() => {
        /* 異常終了時と同じく次回起動時に回収する。 */
      });
      throw error;
    } finally {
      db.close();
    }
  };
  return globalThis.navigator?.locks ? navigator.locks.request(lockName(careerId), run) : run();
}
async function importChecked(
  db: ReturnType<typeof database>,
  careerId: string,
  file: Blob,
  progress?: (done: number, total: number) => void,
) {
  const prefix = 76;
  ensure(file.size >= prefix && (await file.slice(0, 8).text()) === marker, fail);
  const len = new DataView(await file.slice(8, 12).arrayBuffer()).getUint32(0, true);
  ensure(len > 0 && len <= maxHeader && prefix + len <= file.size, fail);
  const text = await file.slice(prefix, prefix + len).text();
  ensure(
    (await sha256(text)) === (await file.slice(12, prefix).text()),
    'バックアップの目録が破損しています。',
  );
  const header = JSON.parse(text) as Header;
  ensure(
    header.version === 'pennant-backup-v1' &&
      Array.isArray(header.entries) &&
      typeof header.careerId === 'string',
    fail,
  );
  let at = prefix + len;
  const blocks = new Map<string, Entry & { offset: number }>();
  let total = 0;
  for (const b of header.entries) {
    const size = b.size;
    ensure(
      Number.isSafeInteger(size) &&
        size > 0 &&
        size <= 65 * 1024 * 1024 &&
        at + size <= file.size &&
        b.careerId === header.careerId &&
        Number.isSafeInteger(b.byteLength) &&
        b.byteLength > 0 &&
        b.byteLength <= 64 * 1024 * 1024 &&
        typeof b.blockId === 'string' &&
        !blocks.has(b.blockId) &&
        /^[a-f0-9]{64}$/.test(b.digest),
      fail,
    );
    if (b.kind === 'game') total++;
    blocks.set(b.blockId, Object.assign(b, { offset: at }));
    at += size;
  }
  function take(key: string, kind?: Block['kind']): Block {
    const entry = blocks.get(key);
    ensure(entry && (!kind || kind === entry.kind), fail);
    blocks.delete(key);
    const { size, offset, ...b } = entry;
    ensure(
      b.blockId ===
        header.careerId + ':' + b.kind + ':' + b.digest + (b.dictionary ? ':' + b.dictionary : ''),
      fail,
    );
    return { ...b, payload: file.slice(offset, offset + size) };
  }
  ensure(at === file.size, fail);
  // 実際の残量は変動する。明らかに格納できない場合だけ公開前に中止する。
  const capacity = await globalThis.navigator?.storage?.estimate?.().catch(() => undefined);
  if (
    capacity?.quota &&
    capacity.usage !== undefined &&
    header.entries.reduce((sum, b) => sum + b.size, 0) > capacity.quota - capacity.usage
  )
    throw Error(
      '取り込み用の空き容量が不足しています。サイトデータは消さず、端末の空きを確保してください。',
    );
  const state = take(header.stateRef, 'career');
  let count = 0;
  const dicts = new Map<string, Awaited<ReturnType<typeof readDictionary>>>();
  const written = new Set<string>();
  const verifiedPayloads = new WeakMap<Blob, Uint8Array<ArrayBuffer>>();
  const known: SizeIndex = new Map();
  let touched = Date.now();
  const saveParts = async (items: Block[]) => {
    if (!globalThis.navigator?.locks && Date.now() - touched > 60000) {
      touched = Date.now();
      await db.local_worlds.update(careerId, { touchedAt: touched });
    }
    const fresh = items.filter((b) => {
      if (written.has(b.blockId)) return false;
      if (b.kind === 'fixed') written.add(b.blockId);
      return true;
    });
    for (const b of fresh) known.set(b.blockId, indexBlock(b));
    if (fresh.length)
      await db.save_blocks.bulkAdd(
        await Promise.all(
          fresh.map((b) => {
            const payload = verifiedPayloads.get(b.payload);
            return payload ? { ...b, payload } : forStorage(b);
          }),
        ),
      );
  };
  // WebKitではFile.sliceをそのままIndexedDBへ渡さず、圧縮片だけを独立させる。
  // 検査に使った圧縮バイトを保存にも使い、同じファイル片の再読込を省く。
  const detach = async (b: Block) => {
    const bytes = new Uint8Array(await b.payload.arrayBuffer());
    b.payload = new Blob([bytes]);
    verifiedPayloads.set(b.payload, bytes);
  };
  for (const row of blocks.values()) {
    if (row.kind !== 'fixed') continue;
    const block = take(row.blockId, 'fixed');
    await detach(block);
    dicts.set(block.digest, await readDictionary(block));
    await saveParts([{ ...block, careerId, blockId: careerId + ':fixed:' + block.digest }]);
  }
  const visit = async (
    season: CareerSeason,
    ref: { current: boolean; summary?: string },
    body: Omit<Career, 'season' | 'archives'>,
  ) => {
    if (ref.summary) {
      const old = (await unpack(take(ref.summary, 'summary'))) as CareerSeason;
      ensure(old.year === season.year, fail);
    }
    const context = { ...body, careerId, season, archives: [] };
    const games = allGames(season).filter((g) => g.result);
    const check = async (game: (typeof games)[number]) => {
      const b = take(game.recordRef!, 'game');
      await detach(b);
      const dictionary = b.dictionary ? dicts.get(b.dictionary) : undefined;
      ensure(!b.dictionary || dictionary, fail);
      const record = await unpackGame(b, dictionary);
      ensure(
        record.state.gameId === game.gameId &&
          record.result?.gameId === game.gameId &&
          (record.competition ?? 'first') === (game.competition ?? 'first') &&
          JSON.stringify(game.result) === JSON.stringify(record.result),
        '原記録と試合結果が一致しません。',
      );
      if (b.encoding === 'columns-v1') {
        game.recordRef = careerId + b.blockId.slice(header.careerId.length);
        return [{ ...b, careerId, blockId: game.recordRef }];
      }
      const item = (await prepareGames(careerId, [{ gameId: game.gameId, record }], context))[0]!;
      const restored = await unpackGame(
        item.block,
        item.shared ? await readDictionaryOnce(item.shared) : undefined,
      );
      ensure(
        JSON.stringify(restored) === JSON.stringify(record),
        '旧試合の全記録の照合に失敗しました。',
      );
      game.recordRef = item.block.blockId;
      return item.shared ? [item.shared, item.block] : [item.block];
    };
    for (let i = 0; i < games.length; i += 48) {
      const group = games.slice(i, i + 48);
      const ready: Block[] = [];
      for (let j = 0; j < group.length; j += 4) {
        const parts = await Promise.all(group.slice(j, j + 4).map(check));
        ready.push(...parts.flat());
      }
      await saveParts(ready);
      count += group.length;
      progress?.(count, total);
    }
    if (ref.current) return season;
    const { projection, parts } = await packArchive(careerId, season);
    await saveParts(parts);
    return projection;
  };
  const original = await decodeState(
    state,
    header.careerId,
    false,
    async (key) => take(key, 'season'),
    visit,
  );
  ensure(!blocks.size && count === total, fail);
  return saveCareer({ ...original, careerId }, [], 0, 'newManual', undefined, false, known);
}
const converted = new WeakMap<Block, ReturnType<typeof readDictionary>>();
function readDictionaryOnce(b: Block) {
  if (!converted.has(b)) converted.set(b, readDictionary(b));
  return converted.get(b)!;
}
export async function convertSlot(
  id: string,
  slot: SaveSlot,
  progress?: (done: number, total: number) => void,
) {
  return importSlot(await exportSlot(id, slot), progress);
}
