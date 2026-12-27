import { ageOn } from './age.ts';
import type { Career, CareerPlayer } from './types.ts';
import { fnv1a32 } from '../world/identity.ts';
import { ensure } from '../engine/validation.ts';

export const factorNames = {
  base: '基礎確率',
  age: '年齢',
  decline: '能力低下',
  usage: '複数年の出場減',
  injury: '負傷の蓄積',
} as const;
export type Reason = keyof typeof factorNames;
export interface Retirement {
  playerId: string;
  age: number;
  factors: Record<Reason, number>;
  reason: Reason;
  chance: number;
  roll: number;
  usage: number[];
  injuredDays: number;
  seasonsInjured: number;
  retentionChance: number;
  outcome: 'requested' | 'declined' | 'stayed' | 'retired' | 'protected';
}
export interface ExitLog {
  usage: Record<string, number>;
  requests: Retirement[];
}
export function review(c: Career, p: CareerPlayer, decline: number, roll: number): Retirement {
  const rules = c.retirementRules!,
    year = c.season.year,
    e = c.draftConfig!.exits;
  const age = ageOn(p, year + '-11-30');
  const usage = [c.season, ...c.archives.slice().reverse()]
    .slice(0, rules.years)
    .map((s) => s.exitLog?.usage[p.playerId])
    .filter((v): v is number => v !== undefined);
  const injuries = c.pennant!.injuries.filter(
    (i) =>
      i.playerId === p.playerId &&
      Number(i.occurredOn.slice(0, 4)) > year - rules.years &&
      Number(i.occurredOn.slice(0, 4)) <= year,
  );
  const injuredDays = injuries.reduce(
    (sum, i) => sum + (Date.parse(i.recoverOn) - Date.parse(i.occurredOn)) / 86400000,
    0,
  );
  const seasonsInjured = new Set(injuries.map((i) => i.occurredOn.slice(0, 4))).size;
  const chronic =
    injuredDays >= rules.seriousDays ||
    (seasonsInjured >= rules.minYears && injuredDays >= rules.repeatedDays);
  const youth = age < rules.youngUntil;
  const sustained = usage.length >= rules.minYears ? 1 - Math.max(...usage) : 0;
  const factors = {
    base: youth ? 0 : e.base,
    age: Math.max(0, age - e.startAge) * e.perYear + Math.max(0, age - e.oldAge) * e.late,
    decline: Math.min(1, decline / e.declinePoints) * e.decline * (youth ? rules.youngDecline : 1),
    usage: age >= e.lowUseAge ? sustained * e.inactivity : 0,
    injury:
      Math.min(1, injuredDays / e.injuryDays) *
      e.injury *
      (youth ? (chronic ? rules.youngInjury : 0) : chronic ? 1 : rules.minorInjury),
  };
  const reason = (Object.keys(factors) as Reason[]).reduce((a, b) =>
    factors[a] >= factors[b] ? a : b,
  );
  const chance = Math.min(
    1,
    Object.values(factors).reduce((s, v) => s + v, 0),
  );
  const retentionChance = Math.min(
    rules.maxStay,
    Math.max(
      rules.minStay,
      rules.baseStay + rules.activeBonus * (usage[0] ?? 0) - chance * rules.riskPenalty,
    ),
  );
  return {
    playerId: p.playerId,
    age,
    factors,
    reason,
    chance,
    roll,
    usage,
    injuredDays,
    seasonsInjured,
    retentionChance,
    outcome: 'requested',
  };
}
export function negotiate(c: Career, r: Retirement) {
  // 試合や候補生成の乱数と独立。保存を読み直しても交渉結果は変わらない。
  const roll = fnv1a32([c.seed, c.season.year, r.playerId, 'stay'].join('/')) / 4294967296;
  r.outcome = roll < r.retentionChance ? 'stayed' : 'declined';
}
export function requestStay(c: Career, id: string) {
  const s = c.season;
  const r = s.exitLog?.requests.find((v) => v.playerId === id);
  ensure(
    s.draft?.stage === 'departures' &&
      s.retiringIds.includes(id) &&
      r?.outcome === 'requested' &&
      c.players.some((p) => p.playerId === id && p.clubId === c.controlledClubId),
    '残留交渉の対象外、または交渉済みです。',
  );
  const offer = { ...r };
  negotiate(c, offer);
  s.exitLog = { ...s.exitLog!, requests: s.exitLog!.requests.map((v) => (v === r ? offer : v)) };
  if (offer.outcome === 'stayed') s.retiringIds = s.retiringIds.filter((x) => x !== id);
}
