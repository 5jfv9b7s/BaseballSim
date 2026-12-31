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
  presentation?: { start: number; ticket?: number };
}
export type DraftAction =
  | { kind: 'retain'; playerId: string }
  | { kind: 'begin'; releases: string[] }
  | { kind: 'bid'; playerId: string; present?: boolean }
  | { kind: 'end'; present?: boolean }
  | { kind: 'reveal'; ticket?: number }
  | { kind: 'auto' }
  | { kind: 'contract'; ids: string[] };
