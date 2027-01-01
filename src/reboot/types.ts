import type { Ability, PitchRepertoire, RngState } from '../engine/types.ts';
import type { GameFixture, GameRecord, GameResult, Team } from '../game/types.ts';
import type { CommonAbilityCode } from '../players/abilities.ts';
import type { PlayerProfile } from '../world/player-profile-types.ts';
import type { PlayerDevelopmentInput } from '../world/player-development-types.ts';
import type { MatchConfig } from '../game/config.ts';
import type { ErrorConfig } from '../game/error-config.ts';
import type { prototypeRules } from '../../config/reboot/prototype.ts';

export const REBOOT_VERSION = 'reboot-prototype-0.9.2.8';
export interface CareerPlayer {
  focus?: import('./individuality.ts').Focus;
  practiced?: Partial<Record<import('../data/pitch-types/index.ts').PitchTypeCode, number>>;
  foreign?: boolean;
  exemptYear?: number;
  service?: { days: number; thisYear: number; exercises: number; loyalty: number };
  deal?: import('./market-types.ts').Deal;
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
  releasedOn?: string;
  autoTraining?: boolean;
  training: 'batting' | 'pitching' | 'fielding' | 'rest';
  energyMilli: number;
  fatigueMilli: number;
  growthPeaks: { physical: number; technique: number; judgment: number };
  draft: {
    year: number | null;
    round: number | null;
    origin:
      | 'assessed-2026'
      | 'legacy-fictional'
      | 'prototype-replacement'
      | 'prototype-roster-extension'
      | 'draft'
      | 'international';
    templateId: string | null;
  };
  memberships: { clubId: string; fromYear: number; untilYear: number | null }[];
  contracts: {
    year: number;
    clubId: string;
    salaryYen: number;
    // 当年の所属先ごとの契約内容。契約金は支払い発生時だけ記録する。
    effectiveOn?: string;
    throughYear?: number;
    bonusYen?: number;
    origin:
      'prototype-initial' | 'prototype-renewal' | 'prototype-rookie' | 'transfer' | 'negotiated';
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
  leagueId?: 'east' | 'west';
  name: string;
  color: string;
  cashYen: number;
  lineup: Team['lineup'];
  pitcherIds: string[];
}
export type Competition = 'first' | 'farm';
export interface CareerGame {
  event?: 'open' | 'stars';
  series?: string;
  extraRule?: 'csDrawAdvances' | 'decisive';
  competition?: Competition;
  gameId: string;
  date: string;
  homeClubId: string;
  awayClubId: string;
  result: GameResult | null;
  recordRef: string | null;
}
export interface CareerSeason {
  tracking?: Partial<Record<Competition, import('./tracking.ts').Tracking>>;
  calendar?: import('./cycle.ts').Calendar;
  awards?: import('./awards.ts').Award[];
  memory?: import('./memorial.ts').Memory;
  post?: import('./postseason.ts').Tournament;
  transfers?: import('./market-types.ts').Movement[];
  winter?: import('./market-types.ts').Winter;
  /** 過年度の表示用。原本は別の年度ブロックから取得する。 */
  summary?: {
    /** 出場した試合だけの添字を一文字ずつ記録。0.9.1以前は年度原本から抽出。 */
    appearances?: Record<'first' | 'farm', Record<string, string>>;
    fullRef: string;
    summaryRef?: string;
    first: import('./records.ts').PlayerRecord[];
    farm: import('./records.ts').PlayerRecord[];
  };
  seasonId: string;
  year: number;
  phase: 'regular' | 'offseason';
  dayIndex: number;
  dates: string[];
  games: CareerGame[];
  farmGames?: CareerGame[];
  rosterAtStart: { playerId: string; clubId: string; name: string; salaryYen: number }[];
  retiringIds: string[];
  exitLog?: import('./retirement.ts').ExitLog;
  recruits: CareerPlayer[];
  draft?: import('./draft-types.ts').DraftState;
}
export interface Career {
  flex?: typeof import('../../config/reboot/flex.ts').flexRules;
  reliefLoad?: typeof import('../../config/reboot/relief-load.ts').reliefLoad;
  individuality?: import('../../config/reboot/individuality.ts').IndividualityRules;
  balance?:
    | typeof import('../../config/reboot/balance.ts').balanceRules
    | typeof import('../../config/reboot/balance.ts').balanceRules925;
  cycle?: import('../../config/reboot/cycle.ts').CycleRules;
  annual?: import('../../config/reboot/annual.ts').AnnualRules;
  market?: import('./market-types.ts').Market;
  format: 'reboot-career-v1';
  retirementRules?: typeof import('../../config/reboot/retirement.ts').retirementRules;
  draftConfig?: import('../../config/reboot/draft.ts').DraftRules;
  /** 無い保存はR1のまま実行し、黙って新制度へ変換しない。 */
  management?: CareerManagement;
  /** R3だけが持つ。R1/R2保存を自動的に通常日程へ変換しない。 */
  pennant?: {
    config: import('../../config/reboot/pennant.ts').PennantConfig;
    healthRng: RngState;
    injuries: {
      playerId: string;
      occurredOn: string;
      recoverOn: string;
      rehabOn?: string;
      relapse?: boolean;
    }[];
  };
  careerId: string;
  seed: number;
  controlledClubId: string;
  rules: {
    [K in keyof typeof prototypeRules]: K extends 'version'
      ? 'reboot-rules-v1' | 'reboot-rules-v2'
      : K extends 'startMonthDay'
        ? string
        : number;
  };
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
    kind: 'initial' | 'income' | 'payroll' | 'settlement' | 'trade' | 'bonus' | 'compensation';
    amountYen: number;
  }[];
}
export interface GameBlock {
  gameId: string;
  record: GameRecord;
}
export type SaveSlot = 'auto' | 'manual' | `manual${number}` | 'previousAuto';
export interface SlotCaption {
  clubId?: string;
  color?: string;
  years?: number;
  rank?: number | null;
  wins?: number;
  losses?: number;
  draws?: number;
  inherited?: boolean;
}
export interface SavedPlay {
  careerId: string;
  label: string;
  revision: number;
  slots: (SlotCaption & {
    slot: SaveSlot;
    year: number;
    date: string;
    savedAt: string;
    snapshotId: string;
  })[];
}
export interface CareerView {
  version: typeof REBOOT_VERSION;
  career: Career;
  unsaved: boolean;
  storageRevision: number;
  snapshotId?: string;
}
export type RebootCommand =
  | { kind: 'camp'; action: import('./camp.ts').CampAction }
  | { kind: 'market'; action: import('./market-types.ts').MarketCommand }
  | { kind: 'query' }
  | {
      kind: 'export' | 'convert';
      careerId: string;
      slot: SaveSlot;
      handle?: FileSystemFileHandle;
      snapshotId?: string;
    }
  | { kind: 'import'; file: Blob }
  | {
      kind: 'new';
      protect?: boolean;
      seed: number;
      controlledClubId: string;
      mode?: 'managed' | 'pennant';
    }
  | { kind: 'advance'; days: number; competition?: Competition }
  | { kind: 'formation'; draft: FormationDraft }
  | { kind: 'lineup'; slot: number; playerId: string }
  | {
      kind: 'training';
      playerIds: string[];
      convert?: boolean;
      focus?: import('./individuality.ts').Focus;
      training: CareerPlayer['training'] | 'auto';
    }
  | { kind: 'training'; playerId: string; training: CareerPlayer['training'] }
  | { kind: 'draft'; year: number; action: import('./draft-types.ts').DraftAction }
  | { kind: 'rollover'; year: number; salaries: Record<string, number> }
  | { kind: 'save'; slot: 'newManual' | Exclude<SaveSlot, 'previousAuto'> }
  | { kind: 'delete'; careerId: string; slot: SaveSlot }
  | { kind: 'load'; protect?: boolean; careerId: string; slot: SaveSlot }
  | { kind: 'game'; gameId: string };
export type RebootRequest = RebootCommand & {
  archiveKeys?: string[];
  requestId: string;
  expectedRevision: number;
};
export type RebootResponse = {
  requestId: string;
  revision: number;
  ok: boolean;
  error?: string;
  view: CareerView | null;
  plays: SavedPlay[];
  game?: GameRecord;
  backup?: Blob;
  reuseArchives?: number;
  notice?: string;
};

export interface FormationDraft {
  dh?: import('../game/usage-types.ts').DhPlan;
  firstIds: string[];
  pins: Record<string, 'auto' | 'first' | 'farm'>;
  lineup: CareerClub['lineup'];
  rotation: string[];
  relief: import('../game/relief-types.ts').ReliefRoleRule[];
  autoRest: boolean;
  tactics?: import('../game/fielder-types.ts').Tactics;
  autoRegister?: boolean;
}
export interface UsagePlayer {
  level: 'first' | 'farm';
  pin: 'auto' | 'first' | 'farm';
  eligibleOn: string | null;
  condition: import('../world/condition-types.ts').ConditionState;
  lastPitchedOn: string | null;
  recentPitches: number;
  consecutiveDays: number;
  injury?: { occurredOn: string; recoverOn: string; rehabOn?: string; relapse?: boolean };
  cautionUntil?: string;
  /** 通常v4以降、在籍中の全選手の暦日ベースの調子。一軍出場記録とは独立。 */
  formWindow?: number[];
  conditionSamples: { gameId: string; date: string; valueMilli: number }[];
}
export interface UsageClub {
  dh?: import('../game/usage-types.ts').DhPlan;
  rotation: string[];
  rotationCursor: number;
  relief: import('../game/relief-types.ts').ReliefRoleRule[];
  autoRest: boolean;
  tactics?: import('../game/fielder-types.ts').Tactics;
  autoRegister?: boolean;
}
export type RegistrationReason =
  'manual' | 'injury' | 'slump' | 'ability' | 'role' | 'position' | 'vacancy';
export interface CareerManagement {
  version: 'reboot-management-v1';
  reliefConfig: import('../game/relief-types.ts').ReliefConfig;
  config: import('../../config/reboot/management.ts').ManagementConfig;
  conditionConfig: import('../world/condition-types.ts').ConditionConfig;
  players: Record<string, UsagePlayer>;
  clubs: Record<string, UsageClub>;
  registrationLog: {
    reason?: RegistrationReason;
    clubId?: string;
    playerId: string;
    date: string;
    level: 'first' | 'farm';
    eligibleOn: string | null;
  }[];
}
export type GameSelection = import('../game/usage-types.ts').GameSelection;
