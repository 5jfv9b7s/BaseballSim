import type { CareerPlayer } from './types.ts';
export type Prospect = CareerPlayer & { style: string; askingYen: number };
export interface DraftPick {
  playerId: string;
  clubId: string;
  round: number;
  attempt: number;
  bidders: string[];
  signed: boolean | null;
}
export interface DraftState {
  year: number;
  stage: 'departures' | 'meeting' | 'contracts' | 'ready';
  pool: Prospect[];
  order: string[];
  releases: string[];
  picks: DraftPick[];
  ended: string[];
  round: number;
  attempt: number;
  cursor: number;
}
export type DraftAction =
  | { kind: 'retain'; playerId: string }
  | { kind: 'begin'; releases: string[] }
  | { kind: 'bid'; playerId: string }
  | { kind: 'end' }
  | { kind: 'auto' }
  | { kind: 'contract'; ids: string[] };
