import { players as hFarm } from '../data/farm/hoshihara/players.ts';
import { players as aFarm } from '../data/farm/aonagi/players.ts';
import { players as kFarm } from '../data/farm/kohaku/players.ts';
import { players as sFarm } from '../data/farm/asagiri/players.ts';
import { createRosterSquads } from '../data/world/rosters.ts';
import { createProfileCatalog } from '../data/profiles/index.ts';
import { createPlayerDevelopmentCatalog } from '../data/development/index.ts';
import { individualRepertoires } from '../data/repertoires/individual/index.ts';
import { physicalInputs as a } from '../data/physical/aonagi.ts';
import { physicalInputs as h } from '../data/physical/hoshihara.ts';
import { physicalInputs as k } from '../data/physical/kohaku.ts';
import { physicalInputs as s } from '../data/physical/asagiri.ts';
import { fnv1a32 } from '../world/identity.ts';
import type { CareerClub, CareerPlayer } from './types.ts';
import { prototypeRules as rules } from '../../config/reboot/prototype.ts';

export function initialData(extended = false) {
  const profiles = new Map(createProfileCatalog().players.map((p) => [p.playerId, p]));
  const development = new Map(createPlayerDevelopmentCatalog().players.map((p) => [p.playerId, p]));
  const physical = new Map([...a, ...h, ...k, ...s].map((p) => [p.playerId, p]));
  const clubs: CareerClub[] = [],
    players: CareerPlayer[] = [];
  const colors = ['#315d9c', '#147c79', '#805c9d', '#bc7137'];
  for (const [i, squad] of createRosterSquads().entries()) {
    clubs.push({ ...squad.team, color: colors[i]!, cashYen: rules.initialCashYen });
    for (const p of [...squad.players, ...(extended ? [hFarm, aFarm, kFarm, sFarm][i]! : [])]) {
      const d = development.get(p.playerId),
        b = physical.get(p.playerId),
        profile = profiles.get(p.playerId);
      if (!d || !b || !profile || !p.fielding)
        throw new Error('元データの共通能力・プロフィールが不足しています。');
      const { additionalAbilities, playerId: _id, ...rest } = d;
      const ageOffset = fnv1a32(p.playerId) % 7;
      players.push({
        playerId: p.playerId,
        familyName: p.familyName,
        givenName: p.givenName,
        throwingHand: p.throwingHand,
        battingHand: p.battingHand,
        swingAggressionMilli: p.swingAggressionMilli,
        profile,
        abilities: {
          ...additionalAbilities,
          'batting.contactVsRight': p.batting.contactVsRight,
          'batting.contactVsLeft': p.batting.contactVsLeft,
          'batting.powerVsRight': p.powerVsRight,
          'batting.powerVsLeft': p.powerVsLeft,
          'batting.plateDiscipline': p.batting.plateDiscipline,
          'running.speed': p.runningSpeed,
          'fielding.range': p.fieldingRange,
          'fielding.catching': p.fielding.catching,
          'fielding.armStrength': p.armStrength,
          'physical.stamina': b.physical.stamina,
          'physical.recovery': b.physical.recovery,
        },
        development: rest,
        pitches: structuredClone(individualRepertoires.filter((r) => r.playerId === p.playerId)),
        clubId: squad.team.clubId,
        retiredOn: null,
        training: individualRepertoires.some((pitch) => pitch.playerId === p.playerId)
          ? 'pitching'
          : 'batting',
        energyMilli: b.energyMilli,
        fatigueMilli: b.fatigueMilli,
        growthPeaks: {
          physical: 25 + ageOffset,
          technique: 29 + ageOffset,
          judgment: 32 + ageOffset,
        },
        draft: { year: null, round: null, origin: 'legacy-fictional', templateId: null },
        memberships: [{ clubId: squad.team.clubId, fromYear: rules.startYear, untilYear: null }],
        contracts: [
          {
            year: rules.startYear,
            clubId: squad.team.clubId,
            salaryYen: rules.salaryYen,
            origin: 'prototype-initial',
          },
        ],
        history: [],
      });
    }
  }
  if (extended)
    for (const club of clubs) {
      const pitchers = players.filter((p) => p.clubId === club.clubId && p.pitches.length);
      club.pitcherIds = pitchers.map((p) => p.playerId);
      // 役割別起用と二軍投手の入替を試すため、追加2人を独立IDで用意する。
      for (let i = 0; i < 2; i++) {
        const p = structuredClone(pitchers[i + 3]!);
        const id = `reboot-reserve-${club.clubId}-${i + 1}`;
        p.playerId = id;
        p.familyName = ['試作', '控野'][i]!;
        p.givenName = ['救援', '投手'][i]!;
        p.profile.playerId = id;
        p.profile.generationBatchId = 'reboot-roster-extension-v1';
        p.profile.firstProYear = rules.startYear;
        p.draft = {
          year: null,
          round: null,
          origin: 'prototype-roster-extension',
          templateId: pitchers[i + 3]!.playerId,
        };
        p.profile.birthDate = `${rules.startYear - 24 - i}-06-01`;
        p.pitches = p.pitches.map((v, n) => ({
          ...v,
          playerId: id,
          pitchId: `${id}-pitch-${n + 1}`,
        }));
        players.push(p);
        club.pitcherIds.push(id);
      }
    }
  return structuredClone({ clubs, players });
}
