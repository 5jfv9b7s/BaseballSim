import type { Team, TeamSide, Runner, GameState } from './types.ts';
import type { SubstitutionConfig } from '../../config/reboot/substitutions.ts';

export type FielderPosition = Team['lineup'][number]['position'];
export type Purpose = 'hit' | 'run' | 'defense';
export type Frequency = 'active' | 'normal' | 'cautious';
export type Tactics = Record<Purpose, Frequency>;
export const defaultTactics: Tactics = { hit: 'normal', run: 'normal', defense: 'normal' };
export type FielderCommand = {
  side: TeamSide;
  kind: Purpose | 'switch';
  outId: string;
  /** 守備位置交換だけは、ベンチ選手ではなくもう一方の出場選手を指定。 */
  inId: string;
  reason: string;
};
export interface FielderChange extends Omit<FielderCommand, 'kind'> {
  kind: FielderCommand['kind'] | 'pitch' | 'endDh';
  eventSeq: number;
  inning: number;
  half: GameState['half'];
  outs: number;
  slot: number;
  position: FielderPosition;
  otherPosition?: FielderPosition;
  base?: number;
  runInstanceId?: Runner['runInstanceId'];
}
export interface FielderState {
  version: 'fielder-usage-v1';
  settings: SubstitutionConfig;
  tactics: Record<TeamSide, Tactics>;
  values: Record<
    string,
    {
      hit: Record<'L' | 'R', number>;
      running: number;
      rest: boolean;
      defense: Partial<Record<FielderPosition, number>>;
      factors: Partial<Record<FielderPosition, number>>;
      range: number;
      catching: number;
    }
  >;
  teams: Record<
    TeamSide,
    {
      arm?: {
        reserve: number;
        margin: number;
        current: string;
        unused: string[];
        noDh: boolean;
        cancelFrom?: number;
        dhFaced: boolean;
      };
      order: Team['lineup'];
      bench: string[];
      removed: string[];
    }
  >;
  changes: FielderChange[];
}
