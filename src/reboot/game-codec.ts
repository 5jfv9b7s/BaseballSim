import type { Career } from './types.ts';
import type { GameRecord } from '../game/types.ts';
import { ensure } from '../engine/validation.ts';

// 同じ球団史の試合から参照する固定値。値が一致しない場合は必ず試合側の値を残す。
export function fixedData(c: Career) {
  return {
    config: c.matchConfig,
    errors: c.errorConfig,
    performance: c.performanceConfig,
    profiles: c.pitchProfiles,
    players: Object.fromEntries(
      c.players.map((p) => [
        p.playerId,
        [p.familyName, p.givenName, p.throwingHand, p.battingHand, p.swingAggressionMilli],
      ]),
    ),
    pitches: Object.fromEntries(
      c.players.flatMap((p) =>
        p.pitches.map((q) => [q.pitchId, [q.pitchTypeCode, q.velocity, q.delivery ?? null]]),
      ),
    ),
  };
}
export type FixedData = ReturnType<typeof fixedData>;

// 数値が変わる能力・選手の実効値・試合時点の起用情報は試合ごとに保持する。
// 一致したオブジェクトは辞書番号に置き換える。キー順も復元する。
export function references(d: FixedData) {
  const rows = [
    d.config,
    d.errors,
    d.performance,
    d.profiles,
    ...Object.values(d.pitches).flatMap(([, velocity, delivery]) =>
      delivery ? [velocity, delivery] : [velocity],
    ),
  ];
  const map = new Map(rows.map((v, i) => [JSON.stringify(v), i]));
  const texts = [
    ...Object.keys(d.players),
    ...Object.keys(d.pitches),
    ...Object.values(d.players).flatMap((v) => v.slice(0, 2) as string[]),
  ];
  return { rows, map, texts, lookup: new Map(texts.map((s, i) => [s, i])) };
}
type Ref = ReturnType<typeof references>;
const refKeys = new Set(['config', 'errorConfig', 'pitchProfiles', 'velocity', 'delivery']);

// 1列1キー。値の下位3ビットで型を区別し、整数は符号付き可変長で保存する。
// 小数・大きい数はJSONの往復で精度を保てる数値のまま別表へ退避する。
type Meta = [string[], number[][], (string | number)[], number[], string, number[]];
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
export function columnize(game: GameRecord, ref?: Ref) {
  const keys: string[] = [''],
    byName = new Map<string, number>();
  const shapes: number[][] = [],
    byShape = new Map<string, number>();
  const strings: (string | number)[] = [],
    byString = new Map<string, number>();
  const numbers: number[] = [];
  const cols: number[][] = [[]];
  const last = new Map<number, { keys: string[]; shape: number }>();
  const id = game.state.gameId;
  const credit = id + ':credit:',
    appearance = id + ':appearance:';
  const write = (v: unknown, k: number): void => {
    const column = cols[k]!;
    if (v === null) {
      column.push(0);
      return;
    }
    if (typeof v === 'number') {
      if (Number.isSafeInteger(v) && Math.abs(v) < 2 ** 48)
        column.push((v < 0 ? -2 * v - 1 : 2 * v) * 8 + 1);
      else {
        ensure(Number.isFinite(v), '有限でない数値は保存できません。');
        column.push(numbers.length * 8 + 2);
        numbers.push(v);
      }
      return;
    }
    if (typeof v === 'string') {
      if (v.startsWith(credit)) {
        const i = v.indexOf(':', credit.length),
          a = Number(v.slice(credit.length, i)),
          b = Number(v.slice(i + 1));
        if (
          i >= 0 &&
          Number.isInteger(a) &&
          a >= 0 &&
          a < 1000000 &&
          Number.isInteger(b) &&
          b >= 0 &&
          b < 1024 &&
          credit + a + ':' + b === v
        ) {
          column.push((a * 1024 + b) * 8 + 6);
          return;
        }
      }
      if (v.startsWith(appearance)) {
        const n = Number(v.slice(appearance.length));
        if (Number.isInteger(n) && n >= 0 && n < 1000000 && appearance + n === v) {
          column.push(n * 8 + 7);
          return;
        }
      }
      let index = byString.get(v);
      if (index === undefined) {
        index = strings.length;
        byString.set(v, index);
        strings.push(ref?.lookup.get(v) ?? v);
      }
      column.push(index * 8 + 3);
      return;
    }
    if (typeof v === 'boolean') {
      column.push(v ? 16 : 8);
      return;
    }
    if (Array.isArray(v)) {
      column.push(v.length * 8 + 4);
      for (const item of v) write(item ?? null, k);
      return;
    }
    if (ref && refKeys.has(keys[k]!)) {
      const shared = ref.map.get(JSON.stringify(v));
      if (shared !== undefined) {
        column.push((shared + 3) * 8);
        return;
      }
    }
    const obj = v as Record<string, unknown>;
    const fields = Object.keys(obj);
    const known = last.get(k);
    if (
      known &&
      fields.length === known.keys.length &&
      fields.every((field, j) => field === known.keys[j] && obj[field] !== undefined)
    ) {
      column.push(known.shape * 8 + 5);
      for (const i of shapes[known.shape]!) write(obj[keys[i]!], i);
      return;
    }
    let sig = '';
    for (const key of fields) {
      if (obj[key] === undefined) continue;
      let field = byName.get(key);
      if (field === undefined) {
        field = keys.length;
        keys.push(key);
        cols.push([]);
        byName.set(key, field);
      }
      sig += String.fromCharCode(field);
    }
    let shape = byShape.get(sig);
    if (shape === undefined) {
      ensure(keys.length < 65536, '試合記録の項目数が上限を超えました。');
      shape = shapes.length;
      shapes.push(sig.split('').map((t) => t.charCodeAt(0)));
      byShape.set(sig, shape);
    }
    if (shapes[shape]!.length === fields.length) last.set(k, { keys: fields, shape });
    column.push(shape * 8 + 5);
    for (const i of shapes[shape]!) write(obj[keys[i]!], i);
  };
  write(game, 0);
  const meta: Meta = [keys, shapes, strings, numbers, id, cols.map((c) => c.length)];
  return { meta, cols };
}
// 連番が多い列だけ差分をとる。列ごとに初期値をリセットする。
const deltaKeys = new Set([
  'creditId',
  'eventSeq',
  'sourceEventSeq',
  'drawCount',
  'appearanceId',
  'swingProbability',
  'sourcePitchSeq',
]);
export function toBinary({ meta, cols }: ReturnType<typeof columnize>) {
  const header = encoder.encode(JSON.stringify(meta));
  const out = new Uint8Array(4 + header.length + cols.reduce((n, c) => n + c.length * 8, 0));
  new DataView(out.buffer).setUint32(0, header.length, true);
  out.set(header, 4);
  let at = header.length + 4;
  for (const [index, col] of cols.entries()) {
    const diff = deltaKeys.has(meta[0][index]!);
    let prev = 0;
    for (let x of col) {
      if (diff) {
        const v = x - prev;
        prev = x;
        x = v < 0 ? -v * 2 - 1 : v * 2;
      }
      while (x >= 128) {
        out[at++] = (x & 127) | 128;
        x = Math.floor(x / 128);
      }
      out[at++] = x;
    }
  }
  return out.subarray(0, at);
}
export function decodeGame(bytes: Uint8Array, ref?: Ref): GameRecord {
  const fail = '試合の列データが不正です。';
  const len = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
  const [keys, shapes, strings, numbers, id, lengths] = JSON.parse(
    decoder.decode(bytes.subarray(4, 4 + len)),
  ) as Meta;
  let offset = len + 4;
  ensure(keys.length === lengths.length && keys.length < 65536, fail);
  const cols = lengths.map((n, index) => {
    const diff = deltaKeys.has(keys[index]!);
    let prev = 0;
    ensure(Number.isSafeInteger(n) && n >= 0 && n <= bytes.length - offset, fail);
    const col = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      let x = 0,
        m = 1,
        b;
      do {
        ensure(offset < bytes.length && m <= 2 ** 49, fail);
        b = bytes[offset++]!;
        x += (b & 127) * m;
        m *= 128;
      } while (b & 128);
      if (diff) {
        x = prev + (x % 2 ? -(x + 1) / 2 : x / 2);
        prev = x;
      }
      ensure(Number.isSafeInteger(x) && x >= 0, fail);
      col[i] = x;
    }
    return col;
  });
  ensure(offset === bytes.length, fail);
  const at = keys.map(() => 0);
  const read = (k: number, depth: number): unknown => {
    const i = at[k]!;
    ensure(depth < 128 && cols[k] !== undefined && i < cols[k]!.length, fail);
    at[k] = i + 1;
    const v = cols[k]![i]!,
      n = Math.floor(v / 8);
    switch (v & 7) {
      case 0:
        if (n <= 2) return n === 0 ? null : n === 2;
        ensure(ref && ref.rows[n - 3] !== undefined, fail);
        return structuredClone(ref.rows[n - 3]);
      case 1:
        return n % 2 ? -(n + 1) / 2 : n / 2;
      case 2:
        ensure(typeof numbers[n] === 'number', fail);
        return numbers[n];
      case 3: {
        const s = strings[n];
        const text = typeof s === 'number' ? ref?.texts[s] : s;
        ensure(typeof text === 'string', fail);
        return text;
      }
      case 4: {
        ensure(n <= cols[k]!.length - i - 1, fail);
        const a = [];
        for (let j = 0; j < n; j++) a.push(read(k, depth + 1));
        return a;
      }
      case 5: {
        const obj: Record<string, unknown> = {};
        ensure(shapes[n], fail);
        for (const field of shapes[n]!) {
          const key = keys[field]!;
          ensure(typeof key === 'string' && key !== '__proto__' && !Object.hasOwn(obj, key), fail);
          obj[key] = read(field, depth + 1);
        }
        return obj;
      }
      case 6:
        return id + ':credit:' + Math.floor(n / 1024) + ':' + (n % 1024);
      default:
        return id + ':appearance:' + n;
    }
  };
  const result = read(0, 0) as GameRecord;
  ensure(
    at.every((v, i) => v === lengths[i]),
    fail,
  );
  return result;
}
