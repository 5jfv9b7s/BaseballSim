import type { CareerPlayer } from './types.ts';
export type Terms = { salaryYen: number; years: number; bonusYen: number };
export type Deal = Terms & { year: number };
export type Policy = 'block' | 'normal' | 'list';
export type Reason = 'trade' | 'free' | 'foreign' | 'fa' | 'compensation' | 'release' | 'retire';
export type Movement = {
  lastLevel?: 'first' | 'farm';
  name?: string;
  playerId: string;
  date: string;
  reason: Reason;
  from: string | null;
  to: string | null;
  shareYen: number;
};
export type Proposal = { other: string; send: string[]; receive: string[]; cashYen: number };
export type Scout = {
  nation?: string;
  min?: number;
  max?: number;
  pos?: string;
  throws?: string;
  bats?: string;
  ability?: keyof CareerPlayer['abilities'];
  floor?: number;
  budget?: number;
};
export type International = CareerPlayer & { style: string; askingYen: number };
export type Bid = Terms & { id: string; club: string };
export type Declaration = {
  id: string;
  from: string;
  rank: 'A' | 'B' | 'C';
  salary: number;
  repeat: boolean;
  target?: string;
  compensation?: string;
  cost?: number;
};
export type Winter = {
  destinations: Record<string, string>;
  declarations: Declaration[];
  bids: Bid[];
  cursor: number;
  pending?: { offer: Bid; protected: string[] };
  rounds: Record<string, number>;
  terms: Record<string, Terms>;
  done: boolean;
};
export interface Market {
  rules: typeof import('../../config/reboot/market.ts').marketRules;
  auto: boolean;
  flags: Record<string, Policy>;
  log: Movement[];
  history: { date: string; text: string }[];
  attempts: string[];
  proposal?: { trade: Proposal; expires: string; counter: boolean };
  interrupt?: string;
  overseas: International[];
  known: string[];
  search?: { filter: Scout; date: string };
  offers: (Bid & { date: string })[];
  winter?: Winter;
}
export type MarketCommand =
  | { kind: 'auto'; enabled: boolean }
  | { kind: 'ack' }
  | { kind: 'policy'; id: string; value: Policy }
  | { kind: 'trade'; trade: Proposal }
  | { kind: 'accept' | 'reject' }
  | { kind: 'release'; id: string }
  | { kind: 'scout'; filter: Scout }
  | { kind: 'sign' | 'bidFA' | 'renew'; id: string; terms: Terms }
  | { kind: 'startWinter' | 'settleFA' | 'finishRenewals' }
  | { kind: 'protect'; ids: string[] }
  | { kind: 'compensate'; id: string | null };
