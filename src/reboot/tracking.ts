import { sabermetrics } from '../../config/reboot/sabermetrics.ts';
import type { GameRecord, Situation } from '../game/types.ts';
import type { Career, CareerSeason, Competition } from './types.ts';

export type Counts = Record<string, number>;
export interface Tracking {
  games: number;
  reduced?: boolean;
  // 個別情報の欠損を年全体で管理。旧版での未記録を成功ゼロと扱わない。
  complete: boolean;
  clubs: Record<string, Record<string, Counts>>;
}
export const emptyTracking = (): Tracking => ({ games: 0, complete: true, clubs: {} });
export const get = (row: Counts, k: string) => row[k] ?? 0;
export function add(row: Counts, k: string, v = 1) {
  row[k] = get(row, k) + v;
}
export function accumulate(row: Counts, other: Counts) {
  for (const k in other) add(row, k, other[k]!);
}
export const keyFor = (s: Situation) =>
  s.outs * 8 + s.baseOccupants.reduce((n, p, i) => n + (p ? 1 << i : 0), 0);
const value = (bases: number) =>
  [
    0,
    sabermetrics.weights.single,
    sabermetrics.weights.double,
    sabermetrics.weights.triple,
    sabermetrics.weights.hr,
  ][bases]!;
const stateWeight = (s: Situation) =>
  s.outs >= 3
    ? 0
    : ((3 - s.outs) / 3) *
      (0.47 + s.baseOccupants.reduce((n, b, i) => n + (b ? [0.34, 0.54, 0.8][i]! : 0), 0));
// 同点を.5とする試作の勝率曲線。表裏の残り攻撃機会を区別、最終打席は実結果に接続。
function win(s: Situation) {
  const away = s.half === 'top';
  const diff = (away ? 1 : -1) * (s.score.away - s.score.home);
  const innings = Math.max(0, 9 - s.inning);
  const left = innings + (3 - s.outs) / 3 + innings + Number(away);
  const swing = 1.45 / Math.sqrt(0.65 + left * 0.48);
  const mean = diff + stateWeight(s) - (away ? 0.47 : 0);
  const prob = (runs: number) => 1 / (1 + Math.exp(-(mean + runs) * swing));
  return { we: prob(0), leverage: prob(0.5) - prob(-0.5) };
}
export function trackRecord(book: Tracking, r: GameRecord) {
  if (!r.result) throw new Error('試合未確定');
  book.games++;
  if (!r.fixture.individuality) book.complete = false;
  const rows = new Map<string, Counts>();
  for (const club of r.fixture.clubs) {
    const lines = (book.clubs[club.clubId] ??= {});
    for (const id of club.playerIds) {
      const key = '@' + id;
      if (rows.has(id)) continue;
      const data = (lines[key] = { ...lines[key] });
      rows.set(id, data);
    }
  }
  const at = (id: string) => rows.get(id)!;
  for (const p of r.result.pitching) {
    if (!p.starts) continue;
    add(at(p.playerId), 'starts');
    if (p.outsRecorded >= 18 && p.earnedRuns <= 3) add(at(p.playerId), 'qs');
    if (p.outsRecorded >= 21 && p.earnedRuns <= 2) add(at(p.playerId), 'hqs');
  }
  const plays = r.events.filter(
    (e) => e.pitch && (e.outcome || e.steal || (e.block && !e.block.held)),
  );
  let future = 0,
    half = '';
  // 24局面の観測回数と残り得点、個人別の遷移係数を別に残す。
  for (let i = plays.length - 1; i >= 0; i--) {
    const e = plays[i]!,
      b = e.before,
      a = e.after,
      q = e.pitch!;
    const label = b.inning + b.half;
    if (half !== label) {
      half = label;
      future = 0;
    }
    const runner = e.steal?.playerId ?? e.block?.runnerId;
    const bat = at(runner ?? q.batterId),
      arm = at(q.pitcherId);
    const scored = e.runDecisions.length;
    future += scored;
    const s = keyFor(b);
    add(bat, 'vis' + s);
    add(bat, 'future' + s, future);
    add(bat, 're' + s, -1);
    add(bat, 'scored', scored);
    if (a.outs < 3) add(bat, 're' + keyFor(a));
    const pre = win(b),
      post =
        i === plays.length - 1
          ? r.result.winner === 'draw'
            ? 0.5
            : Number(r.result.winner === (b.half === 'top' ? 'away' : 'home'))
          : win(a).we;
    add(bat, 'wpa', post - pre.we);
    add(arm, 'pWpa', pre.we - post);
    add(bat, 'li', pre.leverage);
    add(bat, 'plays');
    add(arm, 'pli', pre.leverage);
    add(arm, 'pplays');
  }
  const dh = {
    home: r.fixture.teams.home.lineup.find((v) => v.position === 'DH')?.playerId,
    away: r.fixture.teams.away.lineup.find((v) => v.position === 'DH')?.playerId,
  };
  const changes = r.fielders?.changes ?? [];
  let j = 0;
  for (const e of r.events) {
    while (j < changes.length && changes[j]!.eventSeq <= e.eventSeq) {
      const change = changes[j++]!;
      if (change.kind === 'endDh') dh[change.side] = undefined;
      else if (change.outId === dh[change.side]) dh[change.side] = change.inId;
    }
    if (e.outcome && e.pitch && dh[e.before.half === 'top' ? 'away' : 'home'] === e.pitch.batterId)
      add(at(e.pitch.batterId), 'dhPa');
    const q = e.pitch;
    if (!q) continue;
    const catcher = at(q.catcherId);
    const frame = e.pitchDecision?.frame;
    if (frame) {
      add(catcher, 'frames');
      add(catcher, 'strikes', Number(frame.strike) - frame.neutral);
    }
    if (e.block) {
      add(catcher, 'blocks');
      add(catcher, 'held', Number(e.block.held) - e.block.neutral);
    }
    if (e.stealOpportunity) add(at(e.stealOpportunity.playerId), 'opportunities');
    if (e.steal) {
      add(at(e.steal.playerId), 'attempts');
      if (e.steal.safe) add(at(e.steal.playerId), 'sb');
    }
    const ball = e.battedBall;
    if (!ball) continue;
    const hitter = at(q.batterId),
      arm = at(q.pitcherId);
    if (ball.type === 'fly' || ball.type === 'popup' || e.outcome === 'homeRun') add(arm, 'fb');
    const ev = ball.exitVelocityCentiKph / 100,
      angle = ball.launchAngleCentiDegree / 100;
    const mph = ev / 1.609344;
    const extra = Math.min(18, Math.floor(mph) - 98);
    add(hitter, 'bbe');
    add(hitter, 'ev', ev);
    add(hitter, 'angle', angle);
    if (mph >= 95) add(hitter, 'hard');
    if (
      extra >= 0 &&
      angle >= Math.max(8, 26 - extra) &&
      angle <= Math.min(50, 30 + (extra * 20) / 18)
    )
      add(hitter, 'barrel');
    const bin = Math.floor(ev / 15) + '_' + Math.floor(angle / 12);
    const bases =
      e.outcome === 'homeRun'
        ? 4
        : e.outcome === 'triple'
          ? 3
          : e.outcome === 'double'
            ? 2
            : e.outcome === 'single'
              ? 1
              : 0;
    add(hitter, 'b:' + bin);
    add(hitter, 'h:' + bin, Number(bases > 0));
    add(hitter, 't:' + bin, bases);
    add(hitter, 'w:' + bin, value(bases));
    const f = ball.opportunity;
    if (f) {
      const margin = Math.min(3, Math.max(-3, Math.floor(f.difficultyMm / 3000)));
      const bucket = f.position + ':' + ball.type + ':' + margin,
        player = at(f.playerId);
      add(player, 'f:' + bucket);
      if (e.outDecisions.length > 0) add(player, 'o:' + bucket);
    }
    if (bases === 1 || bases === 2)
      for (const [i, b] of e.before.baseOccupants.entries()) {
        if (!b || i + 1 + bases >= 4) continue;
        const action = e.runnerActions.find((m) => m.runInstanceId === b.runInstanceId);
        const run = at(b.currentRunnerId);
        add(run, 'chances');
        if (action && (action.to === 'home' || action.to > i + 1 + bases)) add(run, 'extra');
      }
  }
}
export function trackDay(c: Career, blocks: { record: GameRecord }[]) {
  const s = c.season;
  const tracking = { ...s.tracking };
  for (const level of ['first', 'farm'] as const) {
    const games = level === 'first' ? s.games : (s.farmGames ?? []);
    const daily = blocks.filter(
      (b) =>
        (b.record.competition ?? 'first') === level &&
        games.some((g) => g.gameId === b.record.state.gameId),
    );
    if (!daily.length) continue;
    const old = tracking[level] ?? emptyTracking();
    // 同一年度途中でのアップデートに備え、冒頭の未取得分をゼロで埋めない。
    if (old.games + daily.length !== games.filter((g) => g.result).length) continue;
    const book = (tracking[level] = {
      ...old,
      clubs: Object.fromEntries(Object.entries(old.clubs).map(([id, rows]) => [id, { ...rows }])),
    });
    for (const b of daily) trackRecord(book, b.record);
  }
  if (Object.keys(tracking).length) s.tracking = tracking;
}
export function trackingFor(s: CareerSeason, level: Competition) {
  const book = s.tracking?.[level];
  return book?.games === s.games.filter((g) => g.result).length ? book : undefined;
}

// 観測を年度・リーグ内で照合。過年度の見出しには細かいセルを持ち回らない。
export function reduceTracking(book: Tracking, clubs: Career['clubs']): Tracking {
  if (book.reduced) return book;
  const ids = new Map(clubs.map((c) => [c.clubId, c.leagueId ?? 'all']));
  const league: Record<string, Counts> = {};
  for (const [id, table] of Object.entries(book.clubs)) {
    const total = (league[ids.get(id)!] ??= {});
    for (const row of Object.values(table)) accumulate(total, row);
  }
  const next: Tracking = { ...book, clubs: {}, reduced: true };
  for (const [id, table] of Object.entries(book.clubs)) {
    const lg = league[ids.get(id)!]!;
    const out: Record<string, Counts> = (next.clubs[id] = {});
    const all = get(lg, 'bbe');
    let totals = [0, 0, 0];
    for (const key in lg) {
      const i = ['h:', 't:', 'w:'].indexOf(key.slice(0, 2));
      if (i >= 0) totals[i]! += lg[key]!;
    }
    for (const [key, row] of Object.entries(table)) {
      const result: Counts = (out[key] = {});
      for (const [k, n] of Object.entries(row)) {
        if (k.startsWith('b:')) {
          const cell = k.slice(2);
          for (const [i, prefix] of ['h', 't', 'w'].entries()) {
            // 速度15km/h × 角度12度。少数セルは同一リーグ全打球8球分で縮小。
            add(
              result,
              'x' + prefix,
              (n * (get(lg, prefix + ':' + cell) + (8 * totals[i]!) / all)) / (8 + get(lg, k)),
            );
          }
        } else if (k.startsWith('f:')) {
          const pos = k.split(':')[1]!;
          const outs = 'o:' + k.slice(2);
          const diff = get(row, outs) - (n * get(lg, outs)) / get(lg, k);
          add(result, 'oaa', diff);
          add(result, 'oa' + pos, diff);
          add(result, 'ch', n);
        } else if (k.startsWith('re')) {
          const state = k.slice(2);
          const count = get(lg, 'vis' + state);
          if (count) add(result, 'RE24', (n * get(lg, 'future' + state)) / count);
          else if (n) result.reMissing = 1;
        } else if (!k.includes(':') && !k.startsWith('vis') && !k.startsWith('future'))
          add(result, k, n);
      }
      add(result, 'RE24', get(result, 'scored'));
    }
  }
  return next;
}
export function finishTracking(c: Career) {
  if (!c.season.tracking) return;
  const copy = { ...c.season.tracking };
  for (const level of ['first', 'farm'] as const)
    if (copy[level]) copy[level] = reduceTracking(copy[level], c.clubs);
  c.season.tracking = copy;
}
