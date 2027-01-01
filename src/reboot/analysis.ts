import type {
  GameRecord,
  GameResult,
  BattingLine,
  PitchingLine,
  FieldingLine,
  BattedBall,
} from '../game/types.ts';
import type { Career, CareerSeason, CareerGame } from './types.ts';
import { seasonRecords, merge, emptyTotals, type PlayerRecord } from './records.ts';
import { eventSeason } from './events.ts';

export const levels = {
  first: '一軍',
  farm: '二軍',
  open: 'オープン戦',
  stars: 'オールスター',
  cs: 'CS',
  japan: '日本シリーズ',
};
export type Scope = keyof typeof levels;
export type Period = number | 'career';
export type Side = 'bat' | 'arm';
export function selection(s: CareerSeason, level: Scope): CareerSeason {
  if (level === 'first') return s;
  const { summary, ...season } = s;
  if (level === 'farm')
    return s.farmGames ? { ...s, games: s.farmGames } : { ...season, games: [] };
  if (level === 'open' || level === 'stars')
    return s.calendar ? eventSeason(s, level) : { ...season, games: [] };
  return {
    ...season,
    games: (s.post?.games ?? []).filter(
      (g) => g.series?.startsWith('japan-') === (level === 'japan'),
    ),
  };
}
export function seasons(c: Career, period: Period) {
  return [...c.archives, c.season].filter((s) => period === 'career' || period === s.year);
}
const indices = new WeakMap<
  CareerSeason,
  Partial<Record<Scope, ReturnType<typeof seasonRecords>>>
>();
export function lines(s: CareerSeason, level: Scope) {
  const levels = indices.get(s) ?? {};
  indices.set(s, levels);
  return (levels[level] ??= seasonRecords(selection(s, level)));
}
const totals = new WeakMap<Career, Partial<Record<Scope, Map<string, PlayerRecord>>>>();
export function totalRows(c: Career, period: Period, level: Scope) {
  const memo = totals.get(c) ?? {};
  if (period === 'career' && memo[level]) return memo[level];
  const rows = new Map<string, PlayerRecord>();
  for (const s of seasons(c, period)) {
    for (const [id, x] of lines(s, level).rows) {
      let r = rows.get(id);
      if (!r) {
        r = { playerId: id, name: x.name, clubIds: [], totals: emptyTotals() };
        rows.set(id, r);
      }
      merge(r.totals, x.totals);
      const ids =
        level === 'stars'
          ? (s.calendar?.stars.filter((v) => v.id === id).map((v) => v.club) ?? [])
          : x.clubIds;
      for (const club of ids) if (!r.clubIds.includes(club)) r.clubIds.push(club);
    }
  }
  if (period === 'career') {
    memo[level] = rows;
    totals.set(c, memo);
  }
  return rows;
}
export type Ref = Pick<CareerGame, 'date' | 'gameId' | 'awayClubId' | 'homeClubId'> & {
  ref: string;
  seasonRef?: string;
};
export type Query = { id: string; careerId: string; refs: Ref[]; missing: number };
export function participated(r: GameResult, id: string) {
  return (
    r.batting.some(
      (b) => b.playerId === id && (b.starts || b.substitutions || b.plateAppearances || b.runs),
    ) ||
    r.pitching.some((p) => p.playerId === id && (p.pitches || p.outsRecorded || p.battersFaced)) ||
    !!r.fielding?.some((f) => f.playerId === id && f.gamesAtPosition)
  );
}
// 過年度は成績行と所属だけで試合候補を絞る。年度全体の試合原本を取得しない。
export function queryFor(c: Career, id: string, period: Period, level: Scope): Query {
  const refs: Ref[] = [];
  let missing = 0;
  for (const s of seasons(c, period)) {
    const row = lines(s, level).rows.get(id);
    if (!row || (!row.totals.batting && !row.totals.pitching && !row.totals.fieldingGames))
      continue;
    const lazy = s.summary && (level === 'first' || level === 'farm');
    const all = selection(s, level).games;
    const index = s.summary?.appearances;
    const indexed = level === 'first' || level === 'farm' ? index?.[level]?.[id] : undefined;
    const games =
      indexed !== undefined ? Array.from(indexed, (k) => all[k.charCodeAt(0) - 0x100]!) : all;
    for (const g of games) {
      if (!g.result) continue;
      if (
        lazy
          ? row.clubIds.length && !row.clubIds.some((x) => x === g.homeClubId || x === g.awayClubId)
          : !participated(g.result, id)
      )
        continue;
      if (!g.recordRef) {
        missing++;
        continue;
      }
      refs.push({
        gameId: g.gameId,
        date: g.date,
        ref: g.recordRef,
        // 投手は登板のない日が多いため、圧縮原記録の前に年度別の出場行を参照する。
        ...(lazy && indexed === undefined && row.totals.pitchingGames
          ? { seasonRef: s.summary!.fullRef }
          : {}),
        awayClubId: g.awayClubId,
        homeClubId: g.homeClubId,
      });
    }
  }
  return { careerId: c.careerId, id, refs, missing };
}
export const directions = {
  left: '左翼',
  leftCenter: '左中間',
  center: '中堅',
  rightCenter: '右中間',
  right: '右翼',
};
export const ballTypes = { ground: 'ゴロ', line: 'ライナー', fly: 'フライ', popup: 'ポップ' };
export const zoneOrder = [
  'B_NW',
  'B_N',
  'B_NE',
  'B_W',
  'S_HL',
  'S_HC',
  'S_HR',
  'B_E',
  'S_ML',
  'S_MC',
  'S_MR',
  'S_LL',
  'S_LC',
  'S_LR',
  'B_SW',
  'B_S',
  'B_SE',
];
export const counts = Array.from({ length: 12 }, (_, i) => Math.floor(i / 3) + '-' + (i % 3));
export function lane(zone: string, stand: 'R' | 'L') {
  const left = zone.startsWith('S_') ? zone.endsWith('L') : zone.endsWith('W');
  const right = zone.startsWith('S_') ? zone.endsWith('R') : zone.endsWith('E');
  return !left && !right ? '中央' : left === (stand === 'R') ? '内角' : '外角';
}
export type Ball = Pick<
  BattedBall,
  | 'type'
  | 'directionCode'
  | 'distanceMm'
  | 'exitVelocityCentiKph'
  | 'launchAngleCentiDegree'
  | 'terminalLocation'
>;
export type Pitch = {
  role: Side;
  seq: number;
  date: string;
  game: string;
  opponent: string;
  club: string;
  inning: number;
  half: string;
  bases: string;
  outs: number;
  vs: string;
  count: string;
  zone: string;
  lane: string;
  type: string;
  key: string;
  pitcher: string;
  batter: string;
  speed: number;
  x: number;
  z: number;
  bounds: { leftMm: number; rightMm: number; topMm: number; bottomMm: number };
  dx: number | null;
  dz: number | null;
  swing: boolean;
  miss: boolean;
  contact: boolean;
  result: string;
  ball: Ball | null;
  pa: number;
  ab: number;
  h: number;
  hr: number;
  k: number;
  bb: number;
  hbp: number;
  tb: number;
  rbi: number;
};
export type FieldPoint = {
  date: string;
  seq: number;
  type: Ball['type'];
  position: string;
  point: { xMm: number; yMm: number } | null;
  success: boolean;
  error: boolean | null;
  difficulty: number | null;
};
export type GameSample = {
  gameId: string;
  date: string;
  opponent: string;
  club: string;
  bat?: BattingLine;
  arm?: PitchingLine;
  defense: FieldingLine[];
  pitches: Pitch[];
  field: FieldPoint[];
  moves: number;
  extra: number;
  scored: number;
};
export function extract(record: GameRecord, ref: Ref, id: string): GameSample | null {
  const r = record.result!;
  if (record.state.gameId !== ref.gameId || !r || r.gameId !== ref.gameId)
    throw new Error('試合IDが一致しません。');
  if (!participated(r, id)) return null;
  const club = record.fixture.clubs.find((t) => t.playerIds.includes(id))?.clubId;
  if (!club) throw new Error('当日の出場名簿がありません。');
  const opponent = club === ref.homeClubId ? ref.awayClubId : ref.homeClubId;
  const bat = r.batting.find((x) => x.playerId === id);
  const arm = r.pitching.find(
    (x) => x.playerId === id && !!(x.pitches || x.battersFaced || x.outsRecorded),
  );
  const defense = r.fielding?.filter((x) => x.playerId === id) ?? [];
  const game: GameSample = {
    gameId: r.gameId,
    date: ref.date,
    opponent,
    club,
    ...(bat ? { bat } : {}),
    ...(arm ? { arm } : {}),
    defense,
    pitches: [],
    field: [],
    moves: 0,
    extra: 0,
    scored: 0,
  };
  for (const e of record.events) {
    for (const a of e.runnerActions)
      if (a.runnerId === id && a.from !== 'batter' && !e.steal) {
        game.moves++;
        if ((a.to === 'home' ? 4 : a.to) - a.from >= 2) game.extra++;
        if (a.to === 'home') game.scored++;
      }
    const p = e.pitch,
      b = e.battedBall;
    if (b?.fielderId === id) {
      const err = e.errorEvaluation?.playerId === id ? e.errorEvaluation : undefined;
      game.field.push({
        date: ref.date,
        seq: e.eventSeq,
        type: b.type,
        position: b.fieldingPosition ?? '—',
        point: b.fieldingContact?.location ?? null,
        success:
          e.outDecisions.some((o) => o.kind === 'battedOut' || o.kind === 'forceOut') &&
          !err?.occurred,
        error: err?.occurred ?? null,
        difficulty: err?.probability ?? null,
      });
    }
    if (!p || (p.batterId !== id && p.pitcherId !== id)) continue;
    const role = p.batterId === id ? 'bat' : 'arm';
    const swing = p.action === 'swing';
    // 打席の安打・打数などは当該打者への確定クレジットのみ。走者や打者交代のイベントは対象外。
    const credit = (code: string) =>
      e.credits
        .filter(
          (x) => x.category === 'batting' && x.playerId === p.batterId && x.metricCode === code,
        )
        .reduce((s, x) => s + x.amount, 0);
    const h = credit('hits'),
      hr = credit('homeRuns');
    game.pitches.push({
      role,
      seq: e.eventSeq,
      date: ref.date,
      game: r.gameId,
      opponent,
      club,
      inning: e.before.inning,
      half: e.before.half,
      outs: e.before.outs,
      bases: e.before.baseOccupants.map((x, i) => (x ? String(i + 1) : '')).join('') || 'なし',
      vs: role === 'bat' ? p.throwingSide : p.battingSide,
      count: p.countBefore.balls + '-' + p.countBefore.strikes,
      zone: p.zoneCode,
      lane: lane(p.zoneCode, p.battingSide),
      type: p.pitchTypeCode,
      key: p.pitchId,
      pitcher: p.pitcherId,
      batter: p.batterId,
      speed: p.velocityCentiKph / 100,
      x: p.actualLocation.xMm,
      z: p.actualLocation.zMm,
      bounds: p.zoneBounds,
      dx: p.measurement?.horizontalBreakMm ?? null,
      dz: p.measurement?.verticalBreakMm ?? null,
      swing,
      contact: swing && p.contact !== 'none',
      miss: swing && p.contact === 'none',
      result: e.outcome ?? p.ruling,
      ball: b
        ? {
            type: b.type,
            directionCode: b.directionCode,
            distanceMm: b.distanceMm,
            exitVelocityCentiKph: b.exitVelocityCentiKph,
            launchAngleCentiDegree: b.launchAngleCentiDegree,
            terminalLocation: b.terminalLocation,
          }
        : null,
      pa: credit('plateAppearances'),
      ab: credit('atBats'),
      h,
      hr,
      bb: credit('walks'),
      hbp: credit('hitByPitch'),
      k: credit('strikeouts'),
      rbi: credit('runsBattedIn'),
      tb: h + credit('doubles') + 2 * credit('triples') + 3 * hr,
    });
  }
  return game;
}
export const ratio = (x: number, y: number) => (y > 0 ? x / y : null);
export function summary(rows: Pitch[]) {
  let speed = 0,
    top = 0,
    swing = 0,
    contact = 0,
    miss = 0,
    out = 0,
    chase = 0,
    pa = 0,
    ab = 0,
    h = 0,
    hr = 0,
    k = 0,
    bb = 0,
    hbp = 0,
    tb = 0,
    rbi = 0;
  for (const x of rows) {
    speed += x.speed;
    top = Math.max(top, x.speed);
    swing += +x.swing;
    contact += +x.contact;
    miss += +x.miss;
    if (x.zone.startsWith('B_')) {
      out++;
      chase += +x.swing;
    }
    pa += x.pa;
    ab += x.ab;
    h += x.h;
    hr += x.hr;
    k += x.k;
    bb += x.bb;
    hbp += x.hbp;
    tb += x.tb;
    rbi += x.rbi;
  }
  return {
    n: rows.length,
    pa,
    ab,
    h,
    hr,
    k,
    bb,
    hbp,
    tb,
    rbi,
    swing,
    miss,
    contact,
    out,
    chase,
    avg: ratio(h, ab),
    mean: ratio(speed, rows.length),
    max: rows.length ? top : null,
    whiff: ratio(miss, rows.length),
    missSwing: ratio(miss, swing),
    touch: ratio(contact, swing),
    offer: ratio(swing, rows.length),
    outside: ratio(chase, out),
  };
}
export function group<T>(items: T[], key: (x: T) => string, keys: string[] = []) {
  const bins = new Map(keys.map((k) => [k, [] as T[]]));
  for (const v of items) {
    const k = key(v);
    if (!bins.has(k)) bins.set(k, []);
    bins.get(k)!.push(v);
  }
  return [...bins];
}
export function pitchingMetrics(games: GameSample[], constant: number | null) {
  const lines = games.flatMap((g) => (g.arm ? [g.arm] : []));
  const total = (k: keyof PitchingLine) => lines.reduce((s, x) => s + Number(x[k] ?? 0), 0);
  const k = total('strikeouts'),
    bb = total('walks'),
    hr = total('homeRunsAllowed'),
    hbp = total('hitBatters'),
    outs = total('outsRecorded'),
    bf = total('battersFaced');
  const starts = lines.every((x) => x.starts !== undefined) ? total('starts') : null;
  const qs =
    starts === null
      ? null
      : lines.filter((x) => x.starts && x.outsRecorded >= 18 && x.earnedRuns <= 3).length;
  return {
    k,
    bb,
    hr,
    hbp,
    outs,
    bf,
    qs,
    starts,
    constant,
    k9: ratio(k * 27, outs),
    bb9: ratio(bb * 27, outs),
    hr9: ratio(hr * 27, outs),
    kbb: ratio(k, bb),
    kp: ratio(k, bf),
    bp: ratio(bb, bf),
    gap: ratio(k - bb, bf),
    quality: qs === null ? null : ratio(qs, starts!),
    fip:
      outs && constant !== null ? ((13 * hr + 3 * (bb + hbp) - 2 * k) * 3) / outs + constant : null,
  };
}
export function fipConstant(rows: Iterable<PlayerRecord>) {
  let outs = 0,
    diff = 0;
  for (const {
    totals: { pitching: p },
  } of rows)
    if (p) {
      outs += p.outsRecorded;
      diff +=
        27 * p.earnedRuns -
        3 * (13 * p.homeRunsAllowed + 3 * (p.walks + p.hitBatters) - 2 * p.strikeouts);
    }
  return ratio(diff, outs);
}
