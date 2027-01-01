import { recommendedTraining } from './training.ts';
import { injuryFactor } from './balance.ts';
import { stage } from './cycle.ts';
import { workload } from './substitutions.ts';
import { usesSelection } from '../../config/reboot/pennant.ts';
import {
  applyFormation,
  formationDraft,
  injured,
  fieldingFit,
  currentDate,
  dateAfter,
} from './management.ts';
import { reviewRoster } from './registration.ts';
import { usesFielderWorkload } from '../../config/reboot/pennant.ts';
import { nextRandom } from '../engine/rng.ts';
import type { Career, CareerPlayer, GameBlock } from './types.ts';

/** 健康・固定登録・再登録待ちを先に満たし、その中で実能力と位置経験を比較する。 */
export function autoManageClub(c: Career, clubId: string) {
  if (!c.pennant || !c.management) return;
  const own = clubId === c.controlledClubId;
  const plan = c.management.clubs[clubId]!;
  if (own && !plan.autoRegister) return;
  const date = currentDate(c),
    cfg = c.pennant.config,
    m = c.management;
  const club = c.clubs.find((v) => v.clubId === clubId)!;
  const roster = c.players.filter((p) => p.clubId === clubId && !p.retiredOn);
  if (usesSelection(cfg)) {
    reviewRoster(c, clubId, cfg);
  } else {
    const eligible = roster.filter((p) => {
      const u = m.players[p.playerId]!;
      return u.pin !== 'farm' && (u.level === 'first' || !u.eligibleOn || u.eligibleOn <= date);
    });
    const d = formationDraft(c, clubId);
    const first = new Set(
      roster.filter((p) => m.players[p.playerId]!.pin === 'first').map((p) => p.playerId),
    );
    const available = (p: CareerPlayer) => !injured(c, p.playerId, date);
    const health = (p: CareerPlayer) =>
      p.energyMilli * (cfg.aiEnergyWeight ?? 1) -
      p.fatigueMilli * (cfg.aiFatigueWeight ?? 1) +
      m.players[p.playerId]!.condition.conditionMilli * (cfg.aiConditionWeight ?? 1);
    const compare = (score: (p: CareerPlayer) => number) => (a: CareerPlayer, b: CareerPlayer) =>
      Number(available(b)) - Number(available(a)) ||
      score(b) - score(a) ||
      a.playerId.localeCompare(b.playerId);
    const batters = eligible.filter((p) => !club.pitcherIds.includes(p.playerId));
    const lineup = d.lineup.map((slot) => ({ ...slot }));
    const used = new Set<string>();
    // CPUは守備8枠を先に選び、残った打者からDHを選ぶ。打順自体は変更しない。
    const order =
      !own && cfg.version === 'reboot-pennant-v3'
        ? [...lineup].sort((a, b) => Number(a.position === 'DH') - Number(b.position === 'DH'))
        : lineup;
    for (const slot of order) {
      const ideal = batters.find((p) => p.playerId === slot.playerId);
      const next =
        own && ideal && available(ideal) && !used.has(ideal.playerId)
          ? ideal
          : batters
              .filter((p) => !used.has(p.playerId))
              .sort(compare((p) => fieldingFit(p, slot.position, c) + health(p)))[0];
      if (!next) throw new Error('自動編成に必要な野手が不足しています。');
      slot.playerId = next.playerId;
      used.add(next.playerId);
      first.add(next.playerId);
    }
    const fill = (
      pool: CareerPlayer[],
      target: number,
      predicate: (p: CareerPlayer) => boolean,
    ) => {
      let count = roster.filter((p) => first.has(p.playerId) && predicate(p)).length;
      for (const p of pool)
        if (count < target && !first.has(p.playerId) && first.size < m.config.firstLimit) {
          first.add(p.playerId);
          count++;
        }
    };
    fill(
      batters.sort(compare((p) => fieldingFit(p, 'DH', c) + health(p))),
      cfg.firstBatters,
      (p) => !p.pitches.length,
    );
    const pitchers = eligible.filter((p) => club.pitcherIds.includes(p.playerId));
    const pitchScore = (p: CareerPlayer, starter: boolean) =>
      p.abilities['physical.stamina'].valueMilli * (cfg.aiPitchStaminaWeight ?? 1) +
      p.development.pitchingAptitudes[starter ? 'starterMilli' : 'relieverMilli'] *
        (cfg.aiRoleAptitudeWeight ?? 1) +
      health(p);
    const intendedRotation = plan.rotation
      .map((id) => pitchers.find((p) => p.playerId === id))
      .filter((p) => p && available(p)) as CareerPlayer[];
    const starters = [
      ...intendedRotation,
      ...pitchers
        .filter((p) => !intendedRotation.includes(p))
        .sort(compare((p) => pitchScore(p, true))),
    ].slice(0, cfg.rotationSize);
    for (const p of starters) first.add(p.playerId);
    const intendedRelief = plan.relief
      .map((r) => pitchers.find((p) => p.playerId === r.playerId))
      .filter((p) => p && available(p)) as CareerPlayer[];
    fill(
      [
        ...intendedRelief,
        ...pitchers
          .filter((p) => !intendedRelief.includes(p))
          .sort(compare((p) => pitchScore(p, false))),
      ],
      cfg.firstPitchers,
      (p) => !!p.pitches.length,
    );
    // 固定指定が枠を使う場合も、登録上限違反を隠して切り捨てない。
    const starterSet = new Set(
      starters.filter((p) => first.has(p.playerId)).map((p) => p.playerId),
    );
    const rotation = [
      ...plan.rotation.filter((id) => starterSet.has(id)),
      ...[...starterSet].filter((id) => !plan.rotation.includes(id)),
    ];
    const reliefIds = pitchers
      .filter((p) => first.has(p.playerId) && !starterSet.has(p.playerId))
      .sort(compare((p) => pitchScore(p, false)))
      .map((p) => p.playerId);
    const relief = reliefIds.map((id, index) => {
      const existing = plan.relief.find((r) => r.playerId === id);
      if (own && existing) return structuredClone(existing);
      const role: import('../game/relief-types.ts').ReliefRole =
        (['closer', 'setup', 'longRelief'] as const)[index] ?? 'relief';
      return {
        playerId: id,
        role,
        priority: index + 1,
        conditions: structuredClone(m.reliefConfig.templates[role]),
      };
    });
    applyFormation(c, clubId, { ...d, firstIds: [...first], lineup, rotation, relief });
  }
  if (!own) for (const p of roster) p.training = recommendedTraining(c, p);
}
export function preparePennantDay(c: Career) {
  if (!c.pennant) return;
  for (const club of c.clubs) autoManageClub(c, club.clubId);
  for (const p of c.players)
    if (p.autoTraining && !p.retiredOn && p.clubId === c.controlledClubId)
      p.training = recommendedTraining(c, p);
}
export function finishPennantDay(
  c: Career,
  date: string,
  blocks: GameBlock[],
  loads = workload(blocks),
) {
  if (!c.pennant || !c.management) return;
  const cfg = c.pennant.config;
  for (const p of c.players.filter((p) => !p.retiredOn && p.clubId)) {
    const u = c.management.players[p.playerId]!;
    if ((!c.cycle || stage(c.season, date) === 'regular') && usesSelection(cfg)) {
      u.formWindow = [...(u.formWindow ?? []), u.condition.conditionMilli].slice(
        -cfg.slumpWindowDays,
      );
    }
    const r = c.individuality;
    if (u.injury && u.injury.recoverOn <= date) {
      if (r) u.cautionUntil = dateAfter(u.injury.recoverOn, r.recurrenceDays);
      delete u.injury;
    }
    const relapse = !!(r && u.cautionUntil && date < u.cautionUntil);
    if (loads.has(p.playerId) && !injured(c, p.playerId, date)) {
      const draw = nextRandom(c.pennant.healthRng);
      c.pennant.healthRng = draw.state;
      if (
        draw.value <
        (cfg.injuryBaseChance + (cfg.injuryFatigueChance * p.fatigueMilli) / 100000) *
          ((loads.get(p.playerId) ?? 1000) / 1000) *
          (r && relapse ? r.relapseRisk : 1) *
          injuryFactor(c, p.abilities['physical.injuryResistance'].valueMilli)
      ) {
        const duration = nextRandom(c.pennant.healthRng);
        c.pennant.healthRng = duration.state;
        const days =
          cfg.injuryMinimumDays +
          Math.floor(duration.value * (cfg.injuryMaximumDays - cfg.injuryMinimumDays + 1));
        u.injury = {
          occurredOn: date,
          recoverOn: dateAfter(date, days + 1),
          ...(r
            ? {
                relapse,
                rehabOn: dateAfter(date, Math.max(1, Math.floor(days * (1 - r.rehabShare)))),
              }
            : {}),
        };
        c.pennant.injuries.push({ playerId: p.playerId, ...u.injury });
      }
    }
    if (
      (c.cycle && stage(c.season, date) !== 'regular') ||
      (cfg.version === 'reboot-pennant-v6' && loads.has(p.playerId))
    )
      continue;
    // 非出場日の練習だけを加算する。実戦経験との二重計上や架空の守備記録は作らない。
    if (p.focus && 'position' in p.focus && p.training === 'fielding') continue;
    const pos = p.profile.primaryPosition;
    if (pos === 'DH' || injured(c, p.playerId, date) || p.training === 'rest') continue;
    let practice =
      u.level === 'farm' && p.training === 'fielding' ? cfg.farmFamiliarityGainMilli : 0;
    if (usesFielderWorkload(cfg) && !p.pitches.length && !loads.has(p.playerId)) {
      practice =
        cfg.reservePracticeMilli + (p.training === 'fielding' ? cfg.farmFamiliarityGainMilli : 0);
    }
    if (!practice) continue;
    const skill = p.development.positionSkills[pos];
    skill.familiarity.valueMilli = Math.min(
      skill.familiarity.ceilingMilli,
      skill.familiarity.valueMilli + Math.round(practice * (0.5 + skill.aptitudeMilli / 120000)),
    );
  }
}
