import type { Team } from './types.ts';
export interface PitcherUsageSnapshot {
  version: 'pitcher-usage-v1';
  limits: Record<string, number>;
  roleHandover: boolean;
  load?: typeof import('../../config/reboot/relief-load.ts').reliefLoad;
}
export interface DhPlan {
  mode: 'standard' | 'dual' | 'none';
  /** 打者として最初の打席を終えた後、指定回以降に投手がDHの打順に入る。 */
  cancelFrom?: number;
}
export interface GameSelection {
  dh?: DhPlan;
  /** 当時の控え・ベンチ外を含む表示名。後の所属や改名で補わない。 */
  playerNames?: Record<string, string>;
  clubId: string;
  starterId: string;
  starterReason: string;
  rotationNext: number;
  lineup: Team['lineup'];
  notices?: { playerId: string; reason: string }[];
  changes: { slot: number; idealId: string; actualId: string; reason: string }[];
  benchIds: string[];
  excluded: { playerId: string; reason: string }[];
  pitchLimits: Record<string, number>;
}
