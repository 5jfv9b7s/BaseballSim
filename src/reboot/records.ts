import type { BattingLine, FieldingLine, GameResult, PitchingLine } from '../game/types.ts';
import type { Career, CareerSeason } from './types.ts';

export type RecordPeriod = number | 'career';
export type RecordKind = 'batting' | 'pitching' | 'fielding';
export interface PlayerTotals {
  batting: BattingLine | null;
  pitching: PitchingLine | null;
  pitchingGames: number;
  fielding: FieldingLine[];
  fieldingGames: number;
  /** この選手が名簿にいた年度に、守備記録を持たない完了試合がある。 */
  fieldingIncomplete: boolean;
}
export interface PlayerRecord {
  playerId: string;
  name: string;
  clubIds: string[];
  totals: PlayerTotals;
}
export interface SeasonRecords {
  year: number;
  confirmedDate: string | null;
  completedGames: number;
  rows: Map<string, PlayerRecord>;
}
export interface RecordIndex {
  seasons: Map<number, SeasonRecords>;
  career: Map<string, PlayerRecord>;
}
export const emptyTotals = (): PlayerTotals => ({
  batting: null,
  pitching: null,
  pitchingGames: 0,
  fielding: [],
  fieldingGames: 0,
  fieldingIncomplete: false,
});
const battingKeys = [
  'plateAppearances',
  'atBats',
  'hits',
  'doubles',
  'triples',
  'homeRuns',
  'runs',
  'runsBattedIn',
  'walks',
  'hitByPitch',
  'strikeouts',
] as const;
const optionalBattingKeys = [
  'sacrificeFlies',
  'groundedIntoDoublePlays',
  'fieldersChoices',
  'starts',
  'substitutions',
  'pinchAppearances',
  'pinchAtBats',
  'pinchHits',
  'pinchRbi',
  'pinchRuns',
  'pinchRunnerRuns',
  'defensiveEntries',
] as const;
const pitchingKeys = [
  'pitches',
  'battersFaced',
  'outsRecorded',
  'hitsAllowed',
  'homeRunsAllowed',
  'strikeouts',
  'walks',
  'hitBatters',
  'runsAllowed',
  'earnedRuns',
] as const;
const fieldingKeys = [
  'gamesAtPosition',
  'fieldingOuts',
  'putouts',
  'assists',
  'doublePlayParticipations',
] as const;

/** 旧版で未取得の任意カウンタは、部分的に分かっていても完全な合計に見せない。 */
function addBatting(a: BattingLine | null, b: BattingLine): BattingLine {
  if (!a) return { ...b };
  const next = { ...a };
  for (const key of battingKeys) next[key] += b[key];
  for (const key of optionalBattingKeys) {
    if (a[key] === undefined || b[key] === undefined) delete next[key];
    else next[key] = a[key] + b[key];
  }
  return next;
}
function addPitching(a: PitchingLine | null, b: PitchingLine): PitchingLine {
  if (!a) return { ...b };
  const next = { ...a };
  for (const key of pitchingKeys) next[key] += b[key];
  return next;
}
function addFielding(rows: FieldingLine[], line: FieldingLine) {
  const old = rows.find((v) => v.position === line.position);
  if (!old) {
    rows.push({ ...line });
    return;
  }
  for (const key of fieldingKeys) old[key] += line[key];
  if (old.errors === undefined || line.errors === undefined) delete old.errors;
  else old.errors += line.errors;
}
export function isPitchingAppearance(line: PitchingLine) {
  return line.pitches > 0 || line.battersFaced > 0 || line.outsRecorded > 0;
}
function addGame(totals: PlayerTotals, playerId: string, result: GameResult) {
  const b = result.batting.find((v) => v.playerId === playerId);
  if (b && (b.starts !== undefined || b.plateAppearances > 0))
    totals.batting = addBatting(totals.batting, b);
  const p = result.pitching.find((v) => v.playerId === playerId);
  if (p && isPitchingAppearance(p)) {
    totals.pitching = addPitching(totals.pitching, p);
    totals.pitchingGames++;
  }
  const lines = result.fielding?.filter((v) => v.playerId === playerId) ?? [];
  if (lines.length) totals.fieldingGames++;
  for (const line of lines) addFielding(totals.fielding, line);
}
function merge(a: PlayerTotals, b: PlayerTotals) {
  if (b.batting) a.batting = addBatting(a.batting, b.batting);
  if (b.pitching) a.pitching = addPitching(a.pitching, b.pitching);
  a.pitchingGames += b.pitchingGames;
  a.fieldingGames += b.fieldingGames;
  a.fieldingIncomplete ||= b.fieldingIncomplete;
  for (const line of b.fielding) addFielding(a.fielding, line);
}
/** 同日の全試合が終わった結果だけ。閲覧で日次や原記録の読込は実行しない。 */
export function confirmedGames(season: CareerSeason) {
  const dates = new Set<string>();
  for (const date of season.dates) {
    const games = season.games.filter((g) => g.date === date);
    if (games.some((g) => !g.result)) break;
    dates.add(date);
  }
  return season.games.filter((g) => dates.has(g.date) && g.result);
}
const cache = new WeakMap<Career, RecordIndex>();
/** immutableなWorker応答ごとに一度だけ構築し、年度/通算/詳細の閲覧で共用する。 */
export function recordIndex(c: Career): RecordIndex {
  const cached = cache.get(c);
  if (cached) return cached;
  const index: RecordIndex = { seasons: new Map(), career: new Map() };
  for (const season of [...c.archives, c.season].sort((a, b) => a.year - b.year)) {
    const games = confirmedGames(season);
    const rows = new Map<string, PlayerRecord>(
      season.rosterAtStart.map((p) => [
        p.playerId,
        {
          playerId: p.playerId,
          name: p.name,
          clubIds: [p.clubId],
          totals: emptyTotals(),
        },
      ]),
    );
    for (const game of games) {
      const result = game.result!;
      const ids = new Set(
        [...result.batting, ...result.pitching, ...(result.fielding ?? [])].map((v) => v.playerId),
      );
      for (const id of ids) {
        let row = rows.get(id);
        if (!row) {
          // 当時の名簿にない名前・所属を現在値で補わない。
          row = { playerId: id, name: id, clubIds: [], totals: emptyTotals() };
          rows.set(id, row);
        }
        addGame(row.totals, id, result);
      }
    }
    const fieldingIncomplete = games.some((g) => g.result!.fielding === undefined);
    for (const row of rows.values()) {
      row.totals.fieldingIncomplete = fieldingIncomplete;
      let career = index.career.get(row.playerId);
      if (!career) {
        career = { playerId: row.playerId, name: row.name, clubIds: [], totals: emptyTotals() };
        index.career.set(row.playerId, career);
      }
      career.name = row.name;
      for (const id of row.clubIds) if (!career.clubIds.includes(id)) career.clubIds.push(id);
      merge(career.totals, row.totals);
    }
    index.seasons.set(season.year, {
      year: season.year,
      confirmedDate: games.at(-1)?.date ?? null,
      completedGames: games.length,
      rows,
    });
  }
  cache.set(c, index);
  return index;
}
export function recordRows(c: Career, period: RecordPeriod): PlayerRecord[] {
  const index = recordIndex(c);
  const rows = period === 'career' ? index.career : index.seasons.get(period)?.rows;
  return rows ? [...rows.values()] : [];
}
export function annualRecords(c: Career, playerId: string) {
  return [...recordIndex(c).seasons.values()].flatMap((season) => {
    const row = season.rows.get(playerId);
    return row ? [{ year: season.year, ...row }] : [];
  });
}
export interface PerformancePoint {
  key: string;
  label: string;
  totals: PlayerTotals;
}
export function performanceSeries(
  c: Career,
  playerId: string,
  period: RecordPeriod,
): PerformancePoint[] {
  if (period === 'career')
    return annualRecords(c, playerId).map((r) => ({
      key: String(r.year),
      label: `${r.year}年`,
      totals: r.totals,
    }));
  const season = [...c.archives, c.season].find((v) => v.year === period);
  if (!season) return [];
  let totals = emptyTotals();
  const points: PerformancePoint[] = [];
  for (const game of confirmedGames(season)) {
    const result = game.result!;
    const played =
      result.batting.some(
        (v) => v.playerId === playerId && (v.starts !== undefined || v.plateAppearances > 0),
      ) ||
      result.pitching.some((v) => v.playerId === playerId && isPitchingAppearance(v)) ||
      result.fielding?.some((v) => v.playerId === playerId);
    if (!played) continue;
    totals = structuredClone(totals);
    addGame(totals, playerId, result);
    totals.fieldingIncomplete ||= result.fielding === undefined;
    points.push({ key: game.gameId, label: game.date.slice(5).replace('-', '/'), totals });
  }
  return points;
}
