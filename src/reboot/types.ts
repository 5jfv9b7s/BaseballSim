import type { Ability, PitchRepertoire, RngState } from '../engine/types.ts';
import type { GameFixture, GameRecord, GameResult, Team } from '../game/types.ts';
import type { CommonAbilityCode } from '../players/abilities.ts';
import type { PlayerProfile } from '../world/player-profile-types.ts';
import type { PlayerDevelopmentInput } from '../world/player-development-types.ts';
import type { MatchConfig } from '../game/config.ts';
import type { ErrorConfig } from '../game/error-config.ts';
import type { prototypeRules } from '../../config/reboot/prototype.ts';

export const REBOOT_VERSION = 'reboot-prototype-0.1.0';
export interface CareerPlayer {
  playerId: string;
  familyName: string;
  givenName: string;
  throwingHand: 'R' | 'L';
  battingHand: 'R' | 'L' | 'S';
  swingAggressionMilli: number;
  profile: PlayerProfile;
  abilities: Record<CommonAbilityCode, Ability>;
  development: Omit<PlayerDevelopmentInput, 'playerId' | 'additionalAbilities'>;
  pitches: PitchRepertoire[];
  clubId: string | null;
  retiredOn: string | null;
  training: 'batting' | 'pitching' | 'fielding' | 'rest';
  energyMilli: number;
  fatigueMilli: number;
  growthPeaks: { physical: number; technique: number; judgment: number };
  draft: {
    year: number | null;
    round: number | null;
    origin: 'legacy-fictional' | 'prototype-replacement';
    templateId: string | null;
  };
  memberships: { clubId: string; fromYear: number; untilYear: number | null }[];
  contracts: {
    year: number;
    clubId: string;
    salaryYen: number;
    origin: 'prototype-initial' | 'prototype-renewal' | 'prototype-rookie';
  }[];
  history: {
    year: number;
    date: string;
    reason: 'initial' | 'seasonEnd' | 'aging' | 'joined';
    abilities: Record<CommonAbilityCode, number>;
  }[];
}
export interface CareerClub {
  clubId: string;
  name: string;
  color: string;
  cashYen: number;
  lineup: Team['lineup'];
  pitcherIds: string[];
}
export interface CareerGame {
  gameId: string;
  date: string;
  homeClubId: string;
  awayClubId: string;
  result: GameResult | null;
  recordRef: string | null;
}
export interface CareerSeason {
  seasonId: string;
  year: number;
  phase: 'regular' | 'offseason';
  dayIndex: number;
  dates: string[];
  games: CareerGame[];
  rosterAtStart: { playerId: string; clubId: string; name: string; salaryYen: number }[];
  retiringIds: string[];
  recruits: CareerPlayer[];
}
export interface Career {
  format: 'reboot-career-v1';
  careerId: string;
  seed: number;
  controlledClubId: string;
  rules: typeof prototypeRules;
  matchConfig: MatchConfig;
  errorConfig: ErrorConfig;
  performanceConfig: import('../game/performance-types.ts').PerformanceConfig;
  pitchProfiles: NonNullable<GameFixture['pitchProfiles']>;
  rng: RngState;
  generationRng: RngState;
  players: CareerPlayer[];
  clubs: CareerClub[];
  season: CareerSeason;
  archives: CareerSeason[];
  transactions: {
    year: number;
    clubId: string;
    kind: 'initial' | 'income' | 'payroll';
    amountYen: number;
  }[];
}
export interface GameBlock {
  gameId: string;
  record: GameRecord;
}
export type SaveSlot = 'auto' | 'manual' | 'previousAuto';
export interface SavedPlay {
  careerId: string;
  label: string;
  revision: number;
  slots: { slot: SaveSlot; year: number; date: string; savedAt: string }[];
}
export interface CareerView {
  version: typeof REBOOT_VERSION;
  career: Career;
  unsaved: boolean;
  storageRevision: number;
}
export type RebootCommand =
  | { kind: 'query' }
  | { kind: 'new'; seed: number; controlledClubId: string }
  | { kind: 'advance'; days: number }
  | { kind: 'lineup'; slot: number; playerId: string }
  | { kind: 'training'; playerId: string; training: CareerPlayer['training'] }
  | { kind: 'rollover'; year: number; salaries: Record<string, number> }
  | { kind: 'save'; slot: 'manual' | 'auto' }
  | { kind: 'load'; careerId: string; slot: SaveSlot }
  | { kind: 'game'; gameId: string };
export type RebootRequest = RebootCommand & { requestId: string; expectedRevision: number };
export type RebootResponse = {
  requestId: string;
  revision: number;
  ok: boolean;
  error?: string;
  view: CareerView | null;
  plays: SavedPlay[];
  game?: GameRecord;
};
