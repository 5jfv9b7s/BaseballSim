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
  type PreparedGame,
} from './storage.ts';
import type { SaveSlot } from './types.ts';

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

/** 容量表示はシステム画面を開いたときだけ。枠間で共有するデータは全体では1回数える。 */
export async function inspectStorage(signal?: AbortSignal) {
  const db = database();
  try {
    const slots = await db.save_slots.toArray();
    const sizes = new Map<string, number>();
    let total = 0;
    const old = new Set<string>();
    // 原記録を展開せず、Blobを一括でメモリに蓄積しない。
    const keys = await db.save_blocks.toCollection().primaryKeys();
    for (let i = 0; i < keys.length; i += 256) {
      signal?.throwIfAborted();
      const batch = await db.save_blocks.bulkGet(keys.slice(i, i + 256));
      for (const block of batch)
        if (block) {
          sizes.set(block.blockId, block.payload.size);
          total += block.payload.size;
          if (block.kind === 'game' && !block.encoding) old.add(block.blockId);
        }
    }
    const bySlot: Record<string, { bytes: number; legacy: number }> = {};
    for (const s of slots) {
      const snap = await db.save_snapshots.get(s.snapshotId);
      if (!snap || snap.blockRefs.some((ref) => !sizes.has(ref))) continue;
      bySlot[s.key] = {
        bytes: snap.blockRefs.reduce((n, k) => n + sizes.get(k)!, 0),
        legacy: snap.blockRefs.filter((k) => old.has(k)).length,
      };
    }
    return { total, bySlot };
  } finally {
    db.close();
  }
}

/** 1枠の参照閉包だけを書き出す。長期保存をbase64や巨大なJSON文字列に展開しない。 */
export async function exportSlot(
  careerId: string,
  slot: SaveSlot,
  progress?: (done: number, total: number) => void,
) {
  const db = database();
  try {
    const entry = await db.save_slots.get(careerId + ':' + slot);
    const snapshot = entry && (await db.save_snapshots.get(entry.snapshotId));
    ensure(snapshot && snapshot.careerId === careerId, '保存枠がありません。');
    const entries: Entry[] = [],
      parts: Blob[] = [];
    for (let i = 0; i < snapshot.blockRefs.length; i += 128) {
      const batch = await db.save_blocks.bulkGet(snapshot.blockRefs.slice(i, i + 128));
      for (const block of batch) {
        ensure(block?.careerId === careerId, '保存データの一部が不足しています。');
        const { payload, ...meta } = block;
        entries.push({ ...meta, size: payload.size });
        parts.push(payload);
      }
      progress?.(parts.length, snapshot.blockRefs.length);
    }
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
    return new Blob([marker, len, await sha256(text), bytes, ...parts], {
      type: 'application/octet-stream',
    });
  } finally {
    db.close();
  }
}

/** 旧形式を含めすべての試合を検査した後、新しい球団史を単一トランザクションで追加する。 */
export async function importSlot(file: Blob, progress?: (done: number, total: number) => void) {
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
  const blocks = new Map<string, Block>();
  for (const entry of header.entries) {
    const { size, ...b } = entry;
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
    blocks.set(b.blockId, { ...b, payload: file.slice(at, at + size) });
    at += size;
  }
  const state = blocks.get(header.stateRef);
  ensure(at === file.size && state?.kind === 'career', fail);
  const used = new Set([state.blockId]);
  const original = await decodeState(state, header.careerId, false, async (key) => {
    used.add(key);
    return blocks.get(key);
  });
  const careerId = crypto.randomUUID();
  const c = { ...original, careerId };
  const prepared: PreparedGame[] = [];
  const dicts = new Map<
    string,
    { ref: Awaited<ReturnType<typeof readDictionary>>; shared: Block }
  >();
  for (const b of blocks.values()) {
    // WebKit の IndexedDB に File.slice() の参照を渡すと再出力時に
    // 元ファイル全体が各ブロックに混入する。保存する圧縮片だけ独立させる。
    if (b.kind === 'fixed' || b.kind === 'game')
      b.payload = new Blob([await b.payload.arrayBuffer()]);
    if (b.kind === 'fixed') {
      ensure(b.blockId === header.careerId + ':fixed:' + b.digest, fail);
      dicts.set(b.digest, {
        ref: await readDictionary(b),
        shared: { ...b, careerId, blockId: careerId + ':fixed:' + b.digest },
      });
      used.add(b.blockId);
    }
    if (b.kind === 'summary') {
      await unpack(b);
      used.add(b.blockId);
    }
  }
  const games = [...c.archives, c.season].flatMap(allGames).filter((g) => g.result);
  let count = 0;
  for (const game of games) {
    const b = blocks.get(game.recordRef!);
    ensure(b?.kind === 'game' && !used.has(b.blockId), fail);
    used.add(b.blockId);
    const dictionary = b.dictionary ? dicts.get(b.dictionary) : undefined;
    ensure(!b.dictionary || dictionary, fail);
    const record = await unpackGame(b, dictionary?.ref);
    ensure(
      record.state.gameId === game.gameId &&
        record.result?.gameId === game.gameId &&
        (record.competition ?? 'first') === (game.competition ?? 'first') &&
        JSON.stringify(game.result) === JSON.stringify(record.result),
      '原記録と試合結果が一致しません。',
    );
    if (b.encoding === 'columns-v1') {
      const suffix = ':game:' + b.digest + (b.dictionary ? ':' + b.dictionary : '');
      ensure(b.blockId === header.careerId + suffix, fail);
      prepared.push({
        block: { ...b, careerId, blockId: careerId + suffix },
        shared: dictionary?.shared,
        gameId: game.gameId,
      });
    } else {
      const [item] = await prepareGames(careerId, [{ gameId: game.gameId, record }], c);
      const ref = item!.shared ? await readDictionaryOnce(item!.shared) : undefined;
      const restored = await unpackGame(item!.block, ref);
      ensure(
        JSON.stringify(restored) === JSON.stringify(record),
        '旧試合の全記録の照合に失敗しました。',
      );
      prepared.push(item!);
    }
    if (++count % 25 === 0 || count === games.length) progress?.(count, games.length);
  }
  ensure(used.size === blocks.size, fail);
  return saveCareer(c, prepared, 0, 'auto');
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
