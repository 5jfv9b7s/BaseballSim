import {
  COMMON_ABILITIES,
  FIELD_POSITIONS,
  type CommonAbilityCode,
  type FieldPosition,
} from '../players/abilities.ts';
import { ensure } from '../engine/validation.ts';
import { ageOn } from './age.ts';
import { daysBetween, injured, currentDate } from './management.ts';
import { drawFor } from './service.ts';
import { cycleRules } from '../../config/reboot/cycle.ts';
import { stage } from './cycle.ts';
import type { Career, CareerPlayer } from './types.ts';
import type { Ability } from '../engine/types.ts';
export type CampPlan = { target: string; intensity: 'rest' | 'light' | 'normal' | 'hard' };
export type CampAction = { id: string; plan: CampPlan } | { auto: true };
type Change = { key: string; before: number; after: number };
export type TrainingDelta = { changes: Change[]; days: number; rest: number };
export type Awakening = {
  kind: 'camp' | 'rookie' | 'transfer';
  id: string;
  date: string;
  club: string;
  changes: Change[];
};
export const groups = ['batting', 'running', 'fielding', 'catching', 'pitching', 'physical'];
export const codes = Object.keys(COMMON_ABILITIES) as CommonAbilityCode[];
export const growthTotal = (changes: Change[]) =>
  changes.reduce(
    (n, x) => n + (Object.hasOwn(COMMON_ABILITIES, x.key) ? x.after - x.before : 0),
    0,
  );
export const targets = (p: CareerPlayer) => [
  ...groups.map((k) => 'group:' + k),
  ...codes,
  ...FIELD_POSITIONS.map((k) => 'position:' + k),
  ...p.pitches.map((q) => 'pitch:' + q.pitchId),
];
function focus(p: CareerPlayer, target: string): [string, Ability][] {
  if (target.startsWith('group:'))
    return codes.filter((k) => k.startsWith(target.slice(6) + '.')).map((k) => [k, p.abilities[k]]);
  if (target.startsWith('position:'))
    return [[target, p.development.positionSkills[target.slice(9) as FieldPosition].familiarity]];
  if (target.startsWith('pitch:')) {
    const q = p.pitches.find((v) => v.pitchId === target.slice(6));
    return q
      ? [
          [target + ':control', q.control],
          [target + ':repeatability', q.repeatability],
        ]
      : [];
  }
  return [[target, p.abilities[target as CommonAbilityCode]]];
}
export function recommend(p: CareerPlayer, cfg = cycleRules.camp): CampPlan {
  const candidates = p.pitches.length
    ? ['group:pitching', 'group:physical', ...p.pitches.map((q) => 'pitch:' + q.pitchId)]
    : ['group:batting', 'group:fielding', 'group:running', 'position:' + p.profile.primaryPosition];
  const need = (target: string) => {
    const items = focus(p, target);
    return (
      items.reduce((n, [, a]) => n + a.ceilingMilli - a.valueMilli, 0) / Math.max(1, items.length)
    );
  };
  const target = candidates
    .filter((t) => t !== 'position:DH')
    .sort((a, b) => need(b) - need(a))[0]!;
  return {
    target,
    intensity:
      p.fatigueMilli > cfg.lightFatigue || p.energyMilli < cfg.lightEnergy ? 'light' : 'normal',
  };
}
/** 過年度のキャンプ結果は終了日までの補強と移籍を反映した名簿で表示する。 */
export function campRoster(s: Career['season'], clubId: string) {
  const roster = new Set(s.rosterAtStart.filter((r) => r.clubId === clubId).map((r) => r.playerId));
  for (const m of s.transfers ?? []) {
    if (m.date > s.calendar!.end) continue;
    if (m.from === clubId) roster.delete(m.playerId);
    if (m.to === clubId) roster.add(m.playerId);
  }
  return roster;
}
export function changeCamp(c: Career, action: CampAction) {
  ensure(
    c.cycle && c.season.calendar && stage(c.season) === 'camp' && c.season.dayIndex === 0,
    'キャンプの期間外です。',
  );
  const plans = { ...c.season.calendar.plans };
  const roster = c.players.filter((p) => p.clubId === c.controlledClubId && !p.retiredOn);
  if ('auto' in action) for (const p of roster) plans[p.playerId] = recommend(p, c.cycle.camp);
  else {
    const p = roster.find((x) => x.playerId === action.id);
    ensure(
      p &&
        targets(p).includes(action.plan.target) &&
        Object.hasOwn(c.cycle.camp.intensity, action.plan.intensity),
      'キャンプの選手またはメニューが無効です。',
    );
    plans[p.playerId] = { ...action.plan };
  }
  return { ...c, season: { ...c.season, calendar: { ...c.season.calendar, plans } } };
}
function gain(items: [string, Ability][], amount: number) {
  const changes: Change[] = [];
  for (const [key, a] of items) {
    const before = a.valueMilli;
    a.valueMilli = Math.min(a.ceilingMilli, before + Math.round(amount));
    if (a.valueMilli !== before) changes.push({ key, before, after: a.valueMilli });
  }
  return changes;
}
function awaken(c: Career, p: CareerPlayer, kind: Awakening['kind'], target: string, date: string) {
  const a = c.season.calendar!,
    cfg = c.cycle!.awakening,
    rule = cfg[kind];
  const id = p.playerId,
    key = kind + '/' + id;
  if (Object.hasOwn(a.draws, key)) return [];
  const items = focus(p, target);
  const room = items.reduce((n, [, v]) => n + v.ceilingMilli - v.valueMilli, 0);
  const profile = p.development.growthProfile;
  const chance = Math.min(
    1,
    rule.chance *
      (cfg.ambitionFloor + profile.ambitionMilli / 120000) *
      Math.min(1, room / cfg.room),
  );
  // 機会を消費した時点を保存する。対象・進行単位を変えても抽選キーは変えない。
  a.draws[key] = chance;
  if (drawFor(c, 'burst/' + key) >= chance || injured(c, id, date)) return [];
  const amount =
    (rule.min + drawFor(c, 'magnitude/' + key) * rule.spread) *
    (cfg.talentFloor + profile.talentMilli / 120000);
  const changes = gain(items, amount);
  if (changes.length) a.awakenings.push({ kind, id, date, club: p.clubId!, changes });
  return changes;
}
export function trainCamp(c: Career, loads: Map<string, number>) {
  const a = c.season.calendar!,
    cfg = c.cycle!.camp,
    date = currentDate(c),
    day = daysBetween(a.start, date),
    length = daysBetween(a.start, a.end) + 1;
  for (const p of c.players) {
    if (!p.clubId || p.retiredOn) continue;
    const id = p.playerId,
      plan = (a.plans[id] ??= recommend(p, cfg));
    const log = (a.training[id] = { ...(a.training[id] ?? { days: 0, rest: 0, changes: [] }) });
    const intensity = cfg.intensity[plan.intensity];
    if (
      !intensity ||
      injured(c, id, date) ||
      p.energyMilli < cfg.minimumEnergy ||
      p.fatigueMilli >= cfg.maxFatigue ||
      (day + 1) % cfg.restEvery === 0
    ) {
      log.rest++;
      continue;
    }
    log.days++;
    loads.set(id, Math.round(1000 * cfg.load * intensity));
    const { ambitionMilli, talentMilli } = p.development.growthProfile;
    const changes: Change[] = [];
    if (
      drawFor(c, 'practice/' + date + '/' + id) <
      cfg.opportunity + (cfg.ambition * ambitionMilli) / 120000
    ) {
      const amount =
        ((c.pennant!.config.annualGrowthBudgetMilli * cfg.share) / length) *
        intensity *
        cfg.focus *
        (cfg.talent + talentMilli / 120000);
      for (const item of focus(p, plan.target)) {
        const group = /^physical\.|^running.speed|^fielding.armStrength/.test(item[0])
          ? 'physical'
          : /Discipline|positioning|^catching\./.test(item[0])
            ? 'judgment'
            : 'technique';
        changes.push(
          ...gain([item], amount * (ageOn(p, date) > p.growthPeaks[group] ? cfg.pastPeak : 1)),
        );
      }
    }
    // 1人1キャンプ、最終練習週の固定日以降、最初に練習した日だけ。
    if (day >= length - cfg.restEvery) changes.push(...awaken(c, p, 'camp', plan.target, date));
    if (changes.length) {
      const merged = new Map(log.changes.map((x) => [x.key, x]));
      for (const x of changes)
        merged.set(x.key, { ...x, before: merged.get(x.key)?.before ?? x.before });
      log.changes = [...merged.values()];
    }
  }
}
export function seasonAwakenings(c: Career, date: string) {
  const a = c.season.calendar!,
    cfg = c.cycle!.awakening;
  const day = daysBetween(a.opening, date);
  const moves = new Map(
    c
      .market!.log.filter(
        (x) =>
          x.to &&
          ['trade', 'fa', 'compensation', 'free'].includes(x.reason) &&
          x.date >= String(c.season.year - 1) + '-' + cfg.previousSeasonFrom &&
          x.date <= date,
      )
      .map((x) => [x.playerId, x]),
  );
  for (const p of c.players) {
    if (!p.clubId || p.retiredOn) continue;
    const m = moves.get(p.playerId);
    if (day === cfg.rookieDay && p.profile.firstProYear === c.season.year)
      awaken(c, p, 'rookie', recommend(p, c.cycle!.camp).target, date);
    if (
      m &&
      m.to === p.clubId &&
      day >= cfg.transferDelay &&
      daysBetween(m.date, date) >= cfg.transferDelay &&
      !Object.hasOwn(a.draws, 'transfer/' + p.playerId)
    )
      awaken(c, p, 'transfer', recommend(p, c.cycle!.camp).target, date);
  }
}
