import type { CareerClub, CareerPlayer } from '../../../reboot/types.ts';
import {
  assignRoles,
  fielderValue,
  pitcherValue,
  type BatPosition,
} from '../../../reboot/selection.ts';
import {
  COMMON_ABILITIES,
  FIELD_POSITIONS,
  type FieldPosition,
} from '../../../players/abilities.ts';
import { PITCH_TYPES, type PitchTypeCode } from '../../pitch-types/index.ts';
import { createPitchProfileConfig } from '../../pitch-types/profiles.ts';
import { pennantRules, pennantConfig } from '../../../../config/reboot/pennant.ts';
import { marketRules } from '../../../../config/reboot/market.ts';
import { pennantClubs } from '../clubs.ts';
import settings from '../../../../config/reboot/initial-2026.json' with { type: 'json' };
import team0 from './club-a.json' with { type: 'json' };
import team1 from './club-h.json' with { type: 'json' };
import team2 from './kohaku.json' with { type: 'json' };
import team3 from './asagiri.json' with { type: 'json' };
import team4 from './minato.json' with { type: 'json' };
import team5 from './yamato.json' with { type: 'json' };
import team6 from './hokuto.json' with { type: 'json' };
import team7 from './sakura.json' with { type: 'json' };
import team8 from './nishino.json' with { type: 'json' };
import team9 from './seiran.json' with { type: 'json' };
import team10 from './nanpu.json' with { type: 'json' };
import team11 from './takamine.json' with { type: 'json' };

type Source = {
  id: string;
  name: [string, string];
  hands: ['R' | 'L', 'R' | 'L' | 'S'];
  size: [number, number];
  birth: string;
  origin: [string, string | null];
  primary: FieldPosition;
  drafted: number | null;
  ability: [number, number][];
  defense: [number, number, number][];
  aptitudes: [number, number];
  growth: [number, number, number, number, number];
  pitches: [
    PitchTypeCode,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    ...unknown[],
  ][];
};
const sources: Record<string, Source[]> = {
  'club-a': team0,
  'club-h': team1,
  kohaku: team2,
  asagiri: team3,
  minato: team4,
  yamato: team5,
  hokuto: team6,
  sakura: team7,
  nishino: team8,
  seiran: team9,
  nanpu: team10,
  takamine: team11,
} as unknown as Record<string, Source[]>;
const rating = (valueMilli: number, ceilingMilli: number) => ({ valueMilli, ceilingMilli });

function player(clubId: string, s: Source): CareerPlayer {
  const [talentMilli, ambitionMilli, physical, technique, judgment] = s.growth;
  const [countryCode, regionId] = s.origin;
  const foreign = countryCode !== 'JP';
  const year = pennantRules.startYear,
    playerId = s.id;
  if (
    s.ability.length !== Object.keys(COMMON_ABILITIES).length ||
    s.defense.length !== FIELD_POSITIONS.length
  )
    throw new Error(playerId + ' の査定項目が不足しています。');
  return {
    playerId,
    clubId,
    familyName: s.name[0],
    givenName: s.name[1],
    throwingHand: s.hands[0],
    battingHand: s.hands[1],
    foreign,
    swingAggressionMilli: 50000,
    profile: {
      playerId,
      displayName: null,
      birthDate: s.birth,
      birthplace: { countryCode, regionId },
      background: foreign
        ? 'overseas'
        : s.drafted && s.drafted - Number(s.birth.slice(0, 4)) <= 18
          ? 'highSchool'
          : 'university',
      heightMm: s.size[0] * 10,
      weightGrams: s.size[1] * 1000,
      primaryPosition: s.primary,
      careerStage: 'active',
      firstProYear: s.drafted === null ? null : s.drafted + 1,
      firstJapanSeasonId: null,
      generationBatchId: settings.version,
    },
    abilities: Object.fromEntries(
      Object.keys(COMMON_ABILITIES).map((key, i) => [key, rating(...s.ability[i]!)]),
    ) as CareerPlayer['abilities'],
    development: {
      positionSkills: Object.fromEntries(
        FIELD_POSITIONS.map((pos, i) => {
          const [aptitudeMilli, value, cap] = s.defense[i]!;
          return [pos, { aptitudeMilli, familiarity: rating(value, cap) }];
        }),
      ) as CareerPlayer['development']['positionSkills'],
      growthProfile: { talentMilli, ambitionMilli },
      pitchingAptitudes: { starterMilli: s.aptitudes[0], relieverMilli: s.aptitudes[1] },
    },
    pitches: s.pitches.map(
      (
        [
          pitchTypeCode,
          typicalCentiKph,
          maxCentiKph,
          spreadCentiKph,
          control,
          cc,
          repeat,
          rc,
          spinRateRpm,
          spinSpreadRpm,
          xPpm,
          yPpm,
          zPpm,
          lateralMm,
          heightMm,
          extensionMm,
        ],
        i,
      ) => ({
        pitchId: playerId + '-pitch-' + i,
        playerId,
        pitchTypeCode,
        acquisitionProgressMilli: 100000,
        velocity: { typicalCentiKph, maxCentiKph, spreadCentiKph },
        control: rating(control, cc),
        repeatability: rating(repeat, rc),
        delivery: {
          spinRateRpm,
          spinSpreadRpm,
          spinAxis: { xPpm, yPpm, zPpm },
          release: { lateralMm, heightMm, extensionMm },
        },
      }),
    ),
    retiredOn: null,
    training: s.primary === 'P' ? 'pitching' : 'batting',
    energyMilli: 100000,
    fatigueMilli: 0,
    growthPeaks: { physical, technique, judgment },
    draft: { year: null, round: null, origin: 'assessed-2026', templateId: null },
    memberships: [{ clubId, fromYear: year, untilYear: null }],
    contracts: [{ year, clubId, salaryYen: pennantRules.salaryYen, origin: 'prototype-initial' }],
    history: [],
  };
}

const positions: BatPosition[] = [
  'CF',
  '2B',
  'RF',
  '1B',
  'DH',
  '3B',
  'LF',
  'C',
  'SS',
  'C',
  'SS',
  'CF',
  '3B',
  'RF',
  'DH',
  'DH',
];
const value = (p: CareerPlayer) =>
  p.pitches.length
    ? Math.max(pitcherValue(p, true, pennantConfig), pitcherValue(p, false, pennantConfig))
    : Math.max(...positions.map((pos) => fielderValue(p, pos, null)));

// 生成時だけ読む。管理モデルが名簿先頭から登録するため投打別に先に割り当てる。
export function assessedRoster(overrides: Partial<Record<string, Source[]>> = {}) {
  const players: CareerPlayer[] = [],
    clubs: CareerClub[] = [];
  const pitchProfiles = createPitchProfileConfig();
  for (const club of pennantClubs) {
    const data = overrides[club.clubId] ?? sources[club.clubId]!;
    const own = data.map((row) => player(club.clubId, row));
    const foreigners = own
      .filter((p) => p.foreign)
      .sort((a, b) => value(b) - value(a))
      .slice(0, marketRules.registration.foreign);
    const eligible = own.filter((p) => !p.foreign || foreigners.includes(p));
    const bats = assignRoles(
      positions,
      eligible.filter((p) => !p.pitches.length),
      (p, pos) => fielderValue(p, pos, null),
    );
    const arms = assignRoles(
      Array.from({ length: pennantConfig.firstPitchers }, (_, i) => i < pennantConfig.rotationSize),
      eligible.filter((p) => p.pitches.length),
      (p, start) => pitcherValue(p, start, pennantConfig),
    );
    const ordered = [
      ...bats,
      ...arms,
      ...own.filter((p) => !bats.includes(p) && !arms.includes(p)),
    ];
    players.push(...ordered);
    clubs.push({
      ...club,
      cashYen: pennantRules.initialCashYen,
      lineup: bats.slice(0, 9).map((p, i) => ({ playerId: p.playerId, position: positions[i]! })),
      pitcherIds: ordered.filter((p) => p.pitches.length).map((p) => p.playerId),
    });
    for (const p of own)
      for (const pitch of p.pitches) {
        const code = pitch.pitchTypeCode;
        if (!pitchProfiles.profiles.some((x) => x.code === code))
          pitchProfiles.profiles.push({
            code,
            name: PITCH_TYPES[code].name,
            delivery: structuredClone(pitch.delivery!),
            selection: { baseWeight: 1, twoStrike: 1, threeBall: 1, oppositeSide: 1 },
          });
      }
  }
  return { players, clubs, pitchProfiles };
}
