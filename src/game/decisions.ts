import type { GameRecord, GameEvent, TeamSide } from './types.ts';
import { ensure } from '../engine/validation.ts';

const sides = ['away', 'home'] as const;
const diff = (e: GameEvent, t: TeamSide) =>
  t === 'home'
    ? e.before.score.home - e.before.score.away
    : e.before.score.away - e.before.score.home;
const defense = (e: GameEvent) => (e.before.half === 'top' ? 'home' : 'away');
/** 得点順と交代時点を原記録から読む。勝利投手の裁量部分は実投球の内容・長さで決める。 */
export function decisions(record: GameRecord) {
  const result = record.result!;
  const arms = result.pitching.filter((v) => v.pitches > 0);
  const line = (id: string) => arms.find((a) => a.playerId === id)!;
  const pitchers = record.fixture.teams;
  const active = { home: pitchers.home.pitcherIds[0]!, away: pitchers.away.pitcherIds[0]! };
  const first = new Map<string, GameEvent>();
  const last = new Map<string, GameEvent>();
  let winning = '',
    loss = '';
  for (const b of result.batting) {
    b.steals = 0;
    b.caughtStealing = 0;
  }
  for (const e of record.events) {
    if (!e.pitch) continue;
    if (e.steal) {
      const batter = result.batting.find((b) => b.playerId === e.steal!.playerId)!;
      if (e.steal.safe) batter.steals!++;
      else batter.caughtStealing!++;
    }
    const side = defense(e),
      other = side === 'home' ? 'away' : 'home';
    const id = e.pitch.pitcherId;
    active[side] = id;
    if (!first.has(id)) first.set(id, e);
    last.set(id, e);
    const gap = diff(e, side);
    if (gap >= 0 && e.runDecisions.length > gap) {
      winning = active[other];
      loss = e.runDecisions[gap]!.responsiblePitcherId;
    }
  }
  // 責任走者が生還したイベントを境にした連続無失点アウト。降板後の生還も含む。
  const conceded = new Set<string>();
  const broken = new Set<string>();
  const streak = new Map<string, number>();
  for (const e of record.events) {
    if (!e.pitch) continue;
    const id = e.pitch.pitcherId,
      side = defense(e);
    for (const run of e.runDecisions) {
      const pid = run.responsiblePitcherId;
      const a = line(pid);
      if (!conceded.has(pid)) a.beforeRunOuts = streak.get(pid) ?? 0;
      conceded.add(pid);
      streak.set(pid, 0);
      if (e.after.score[side] <= e.after.score[side === 'home' ? 'away' : 'home']) broken.add(pid);
    }
    if (
      e.runDecisions.length &&
      e.after.score[side] <= e.after.score[side === 'home' ? 'away' : 'home']
    )
      broken.add(id);
    streak.set(id, (streak.get(id) ?? 0) + e.outDecisions.length);
    const a = line(id);
    a.longestClean = Math.max(a.longestClean ?? 0, streak.get(id)!);
  }
  for (const a of arms) if (a.runsAllowed) a.afterRunOuts = streak.get(a.playerId) ?? 0;
  const winner = result.winner;
  if (winner !== 'draw') {
    const starter = pitchers[winner].pitcherIds[0]!;
    const early = winning === starter && line(winning).outsRecorded < 15;
    const brief =
      winning !== starter &&
      line(winning).outsRecorded < 3 &&
      record.events.some(
        (e) =>
          e.pitch?.pitcherId === winning &&
          e.before.inning === first.get(winning)!.before.inning &&
          e.runDecisions.length,
      );
    if (early || brief) {
      const relief = arms.filter(
        (a) =>
          a.playerId !== starter &&
          pitchers[winner].pitcherIds.includes(a.playerId) &&
          (early || first.get(a.playerId)!.eventSeq > first.get(winning)!.eventSeq),
      );
      const longest = Math.max(...relief.map((a) => a.outsRecorded));
      const value = (a: (typeof relief)[number]) =>
        a.outsRecorded - 3 * a.runsAllowed - a.hitsAllowed - a.walks;
      winning =
        relief.filter((a) => a.outsRecorded > longest - 3).sort((a, b) => value(b) - value(a))[0]
          ?.playerId ?? winning;
    }
    ensure(line(winning) && line(loss) && winning !== loss, '決勝点と責任投手が一致しません。');
  }
  for (const b of arms) {
    const id = b.playerId,
      enter = first.get(id)!,
      exit = last.get(id)!,
      team = defense(enter);
    const starter = id === pitchers[team].pitcherIds[0],
      finished = active[team] === id;
    const won = winner !== 'draw' && winning === id,
      lost = winner !== 'draw' && loss === id;
    const gap = diff(enter, team),
      end = exit.after.score[team] - exit.after.score[team === 'home' ? 'away' : 'home'];
    const runners = enter.before.baseOccupants.filter(Boolean).length;
    const close =
      gap > 0 && ((gap <= 3 && b.outsRecorded >= 3) || gap <= runners + 2 || b.outsRecorded >= 9);
    const saved =
      finished &&
      winner === team &&
      !won &&
      !starter &&
      close &&
      !broken.has(id) &&
      b.outsRecorded > 0;
    const held =
      !starter &&
      !won &&
      !lost &&
      !saved &&
      (!finished ||
        (winner === 'away' && team === 'home') ||
        (winner === 'home' && team === 'away')) &&
      !broken.has(id) &&
      b.outsRecorded > 0 &&
      ((close && end > 0) || (gap === 0 && end >= 0));
    const complete = starter && finished;
    Object.assign(b, {
      wins: +won,
      reliefWins: +(won && !starter),
      losses: +lost,
      saves: +saved,
      holds: +held,
      starts: +starter,
      completeGames: +complete,
      shutouts: +(complete && winner === team && b.runsAllowed === 0),
    });
  }
  for (const team of sides) {
    const a = line(pitchers[team].pitcherIds[0]!);
    if (!a.shutouts || a.outsRecorded < 27 || a.hitsAllowed) continue;
    const perfect = !record.events.some(
      (e) =>
        e.pitch &&
        defense(e) === team &&
        e.outcome &&
        !e.outDecisions.some((o) => o.playerId === e.pitch!.batterId),
    );
    a.noHitters = 1;
    if (perfect) a.perfectGames = 1;
  }
}
