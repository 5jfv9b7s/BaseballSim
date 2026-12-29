import type {
  Career,
  CareerGame,
  CareerPlayer,
  GameSelection,
  GameBlock,
  CareerSeason,
} from './types.ts';
import { ensure } from '../engine/validation.ts';
import {
  assignRoles,
  pitcherValue,
  dailyAdjustment,
  fielderValue,
  type BatPosition,
} from './selection.ts';
import { daysBetween, injured, currentDate } from './management.ts';
import { ageOn } from './age.ts';
import { farmRelief } from './farm.ts';
import { seasonRecords, type PlayerTotals } from './records.ts';
import { eventTeams, starName, type Star } from './cycle.ts';
import { usesSelection } from '../../config/reboot/pennant.ts';
import { FIELD_POSITIONS } from '../players/abilities.ts';
import type { CycleRules } from '../../config/reboot/cycle.ts';

export function eventSeason(s: CareerSeason, event: 'open' | 'stars') {
  const { summary, ...data } = s;
  // 球宴の所属は選抜チーム内で固定。実球団の移籍明細は合算しない。
  return {
    ...data,
    ...(event === 'stars' ? { transfers: [] } : {}),
    games: s.calendar!.games.filter((g) => g.event === event),
  };
}
const openCache = new WeakMap<CareerSeason, Map<string, PlayerTotals>>();
function springLines(s: CareerSeason) {
  let lines = openCache.get(s);
  if (!lines) {
    lines = new Map(
      [...seasonRecords(eventSeason(s, 'open')).rows].map(([id, row]) => [id, row.totals]),
    );
    openCache.set(s, lines);
  }
  return lines;
}
export function springBonus(c: Career, p: CareerPlayer) {
  const a = c.season.calendar;
  if (!a || !c.cycle) return 0;
  const cfg = c.cycle.open,
    day = daysBetween(a.opening, currentDate(c));
  if (day < 0 || day >= cfg.openingDays) return 0;
  const t = springLines(c.season).get(p.playerId);
  const b = t?.batting,
    r = t?.pitching;
  if (p.pitches.length)
    return r
      ? (cfg.weight * ((cfg.era * r.outsRecorded) / 27 - r.earnedRuns)) /
          (cfg.shrinkOuts + r.outsRecorded)
      : 0;
  return b ? (cfg.weight * (b.hits - cfg.batAverage * b.atBats)) / (cfg.shrinkPA + b.atBats) : 0;
}
type Weights = CycleRules['stars']['weights'];
function value(
  b: PlayerTotals['batting'] | undefined,
  p: PlayerTotals['pitching'] | undefined,
  w: Weights,
) {
  return (
    (b
      ? w.hit * b.hits +
        w.extra * (b.doubles + 2 * b.triples) +
        w.hr * b.homeRuns +
        w.rbi * b.runsBattedIn +
        w.run * b.runs +
        w.walk * (b.walks + b.hitByPitch) +
        w.sb * (b.steals ?? 0) -
        w.ab * b.atBats
      : 0) +
    (p
      ? w.out * p.outsRecorded +
        w.k * p.strikeouts -
        w.earned * p.earnedRuns +
        w.win * (p.wins ?? 0) +
        w.save * (p.saves ?? 0) +
        w.hold * (p.holds ?? 0)
      : 0)
  );
}
/** 実績による推薦を残してから、当日の辞退と代替を確定する。 */
export function selectStars(c: Career) {
  const a = c.season.calendar!,
    rules = c.cycle!.stars,
    entries = a.stars;
  const stats = seasonRecords(c.season).rows;
  const league = (p: CareerPlayer) => c.clubs.find((t) => t.clubId === p.clubId)?.leagueId;
  const available = (p: CareerPlayer) =>
    !injured(c, p.playerId) &&
    p.energyMilli >= rules.minEnergy &&
    p.fatigueMilli < rules.maxFatigue;
  const byId = new Map(c.players.map((p) => [p.playerId, p]));
  const fresh = !entries.length;
  for (const [i, lg] of (['east', 'west'] as const).entries()) {
    const team = eventTeams[i]!;
    const pool = c.players
      .filter((p) => p.clubId && !p.retiredOn && league(p) === lg)
      .flatMap((p) => {
        const t = stats.get(p.playerId)?.totals;
        if (!t || !(t.batting?.plateAppearances || t.pitchingGames)) return [];
        return [{ p, t, score: value(t.batting, t.pitching, rules.weights) }];
      })
      .sort((a, b) => b.score - a.score);
    const add = (pos: string, out?: Star) => {
      const eligible = pool.filter(
        (x) =>
          !!x.p.pitches.length === (pos === 'P') &&
          !entries.some((e) => e.id === x.p.playerId) &&
          (!out || available(x.p)),
      );
      const choice =
        eligible.find(
          (x) =>
            pos === 'P' ||
            pos === 'DH' ||
            pos === '控' ||
            x.t.fielding.some((f) => f.position === pos && f.fieldingOuts > 0),
        ) ?? eligible[0];
      ensure(choice, '選抜候補が不足しています。');
      entries.push({
        team,
        id: choice.p.playerId,
        club: choice.p.clubId!,
        score: choice.score,
        position: pos,
        ...(out ? { replaces: out.id } : {}),
      });
    };
    if (fresh) {
      for (const pos of FIELD_POSITIONS) if (pos !== 'P') add(pos);
      add('DH');
      for (let n = 9; n < rules.bats; n++) add('控');
      for (let n = 0; n < rules.pitchers; n++) add('P');
    }
    for (const e of entries.filter((v) => v.team === team && !v.withdrawn)) {
      const p = byId.get(e.id)!;
      if (league(p) !== lg || !available(p)) {
        e.withdrawn = currentDate(c);
        add(e.position, e);
      }
    }
  }
}
export function eventContext(c: Career, g: CareerGame) {
  const stars = g.event === 'stars';
  const m = c.management!,
    a = c.season.calendar!,
    cfg = c.pennant!.config;
  ensure(usesSelection(cfg), '行事用の選手起用設定がありません。');
  const policy = cfg;
  const teams = { ...m.clubs };
  const clubs = [...c.clubs];
  const settings = c.cycle!,
    open = settings.open;
  const rules = stars ? settings.stars : open;
  const lines = stars ? null : springLines(c.season);
  const firstStar = a.games.find((v) => v.event === 'stars')?.result;
  function side(id: string): GameSelection {
    const base = c.clubs.find((t) => t.clubId === id) ?? c.clubs[0]!;
    const selected = a.stars.filter((e) => e.team === id && !e.withdrawn);
    const pool = c.players.filter(
      (p) =>
        !p.retiredOn &&
        !injured(c, p.playerId) &&
        (stars ? selected.some((e) => e.id === p.playerId) : p.clubId === id),
    );
    const state = (p: CareerPlayer) => m.players[p.playerId]!;
    const priority = (p: CareerPlayer) => {
      const previous = lines?.get(p.playerId);
      const raw = dailyAdjustment(p, state(p), policy);
      if (stars) {
        const played =
          firstStar?.batting.some((b) => b.playerId === p.playerId) ||
          firstStar?.pitching.some((b) => b.playerId === p.playerId && b.pitches > 0);
        return raw + (played ? -settings.stars.secondGamePenalty : 0);
      }
      const amount = p.pitches.length
        ? (previous?.pitchingGames ?? 0) * open.opportunityUnit
        : (previous?.batting?.plateAppearances ?? 0);
      const early = daysBetween(g.date, a.opening) > open.openingDays;
      return (
        raw +
        open.underused / (1 + amount / open.opportunityUnit) +
        (early && ageOn(p, g.date) <= open.youngAge ? open.trial : 0) +
        (state(p).level === 'first'
          ? open.regular * (early ? open.earlyRegular : open.lateRegular)
          : 0)
      );
    };
    const batters = pool.filter((p) => !p.pitches.length);
    const arms = pool.filter((p) => p.pitches.length);
    const score = (p: CareerPlayer, pos: BatPosition) =>
      fielderValue(p, pos, null) +
      priority(p) +
      (stars && selected.some((e) => e.id === p.playerId && e.position === pos)
        ? settings.stars.positionBonus
        : 0);
    const chosen = assignRoles(base.lineup, batters, (p, s) => score(p, s.position));
    const lineup = base.lineup.map((v, i) => ({ ...v, playerId: chosen[i]!.playerId }));
    const rank = (p: CareerPlayer, starter: boolean) => {
      const last = state(p).lastPitchedOn;
      const rest = last ? daysBetween(last, g.date) : 99;
      return (
        pitcherValue(p, starter, policy) +
        priority(p) -
        (rest <= (starter ? m.config.starterRestDays : settings.exhibitionRotation.reliefRest)
          ? settings.exhibitionRotation.insufficientRestPenalty
          : 0)
      );
    };
    const starter = arms.sort((a, b) => rank(b, true) - rank(a, true))[0];
    ensure(starter && arms.length >= 3, '行事の登板候補が不足しています。');
    const pitchers = [
      starter,
      ...arms.slice(1).sort((a, b) => rank(b, false) - rank(a, false)),
    ].slice(0, settings.stars.pitchers);
    const pitchIds = pitchers.map((p) => p.playerId);
    const benchIds = [
      ...chosen,
      ...pitchers,
      ...batters.filter((p) => !chosen.includes(p)).sort((a, b) => priority(b) - priority(a)),
    ]
      .slice(0, m.config.benchLimit)
      .map((p) => p.playerId);
    const lineupPlan = m.clubs[base.clubId]!;
    teams[id] = {
      ...lineupPlan,
      autoRest: true,
      rotation: [starter.playerId],
      rotationCursor: 0,
      relief: farmRelief(m, pitchIds.slice(1)),
    };
    if (stars)
      clubs.push({ ...base, clubId: id, name: starName(id), lineup, pitcherIds: pitchIds });
    return {
      clubId: id,
      starterId: starter.playerId,
      starterReason: stars
        ? 'リーグ選抜・登板間隔と第1戦の出場を考慮'
        : '調整・試用・登板間隔を考慮',
      rotationNext: 0,
      lineup,
      benchIds,
      excluded: [],
      changes: [],
      pitchLimits: Object.fromEntries(
        pitchIds.map((k, i) => [k, i ? rules.reliever : rules.starter]),
      ),
    };
  }
  const selection = { away: side(g.awayClubId), home: side(g.homeClubId) };
  // 試合用のコピーだけで選抜IDを使い、実所属・登録・契約には書き込まない。
  const teamById = new Map(a.stars.filter((v) => !v.withdrawn).map((v) => [v.id, v.team]));
  const players = stars
    ? c.players.map((p) =>
        teamById.has(p.playerId) ? { ...p, clubId: teamById.get(p.playerId)! } : p,
      )
    : c.players;
  return { context: { ...c, clubs, players, management: { ...m, clubs: teams } }, selection };
}
export function recordCalendarGame(c: Career, g: CareerGame, b: GameBlock) {
  const a = c.season.calendar!;
  if (g.event === 'stars') {
    const r = b.record.result!,
      scores = new Map<string, number>();
    for (const line of [...r.batting, ...r.pitching.filter((p) => p.pitches)]) {
      const id = line.playerId;
      scores.set(
        id,
        value(
          r.batting.find((x) => x.playerId === id),
          r.pitching.find((x) => x.playerId === id),
          c.cycle!.stars.weights,
        ),
      );
    }
    a.mvp[g.gameId] = [...scores].sort((a, b) => b[1] - a[1])[0]![0];
  }
  if (!g.event && !g.series && g.competition !== 'farm') {
    for (const team of Object.values(b.record.fixture.teams)) {
      if (team.dh?.mode === 'none') continue;
      const id = team.lineup.find((slot) => slot.position === 'DH')?.playerId;
      if (id) {
        const counts = a.dh[team.clubId] ?? {};
        a.dh[team.clubId] = { ...counts, [id]: (counts[id] ?? 0) + 1 };
      }
    }
  }
}
