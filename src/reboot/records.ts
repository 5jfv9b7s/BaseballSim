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
  byClub?: Record<string, PlayerTotals>;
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
  'steals',
  'caughtStealing',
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
  if (!a) {
    const line = { ...b };
    delete line.beforeRunOuts;
    delete line.afterRunOuts;
    delete line.longestClean;
    return line;
  }
  const next = { ...a };
  for (const key of pitchingKeys) next[key] += b[key];
  for (const k of [
    'wins',
    'reliefWins',
    'losses',
    'saves',
    'holds',
    'starts',
    'completeGames',
    'shutouts',
    'noHitters',
    'perfectGames',
  ] as const) {
    if (a.wins === undefined || b.wins === undefined) delete next[k];
    else next[k] = (a[k] ?? 0) + (b[k] ?? 0);
  }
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
export function merge(a: PlayerTotals, b: PlayerTotals) {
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
  const pending = new Set(season.games.filter((g) => !g.result).map((g) => g.date));
  for (const date of season.dates) {
    if (pending.has(date)) break;
    dates.add(date);
  }
  return season.games.filter((g) => dates.has(g.date) && g.result);
}
const archivedRows = new WeakMap<PlayerRecord[], SeasonRecords>();
export function seasonRecords(season: CareerSeason): SeasonRecords {
  const summary = season.summary;
  if (summary) {
    const rows = season.games === season.farmGames ? summary.farm : summary.first;
    const cached = archivedRows.get(rows);
    if (cached) return cached;
    const projected = {
      year: season.year,
      confirmedDate: season.games.at(-1)?.date ?? null,
      completedGames: season.games.length,
      rows: new Map(rows.map((row) => [row.playerId, row] as const)),
    };
    archivedRows.set(rows, projected);
    return projected;
  }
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
  // 同年の移籍を日付でたどる。開幕後に加入した選手も年度内の所属ごとに集計。
  const dates = new Map<string, { date: string; club: string | null }[]>();
  for (const x of season.transfers ?? []) {
    const row = rows.get(x.playerId) ?? {
      playerId: x.playerId,
      name: x.name ?? x.playerId,
      clubIds: [] as string[],
      totals: emptyTotals(),
      byClub: {} as Record<string, PlayerTotals>,
    };
    rows.set(x.playerId, row);
    const changes = dates.get(x.playerId) ?? [{ date: '', club: row.clubIds[0] ?? null }];
    changes.push({ date: x.date, club: x.to });
    dates.set(x.playerId, changes);
    if (x.to && !row.clubIds.includes(x.to)) row.clubIds.push(x.to);
    row.byClub = Object.fromEntries(row.clubIds.map((id) => [id, emptyTotals()]));
  }
  // 各成績行は一度だけ走査する。Mapの挿入順は当時の名簿、打撃、投球、守備の順。
  function get(id: string) {
    let row = rows.get(id);
    if (!row) {
      row = { playerId: id, name: id, clubIds: [], totals: emptyTotals() };
      rows.set(id, row);
    }
    return row.totals;
  }
  for (const game of games) {
    const result = game.result!;
    if (dates.size) {
      const ids = new Set(
        [...result.batting, ...result.pitching, ...(result.fielding ?? [])].map((l) => l.playerId),
      );
      for (const id of ids) {
        const changes = dates.get(id);
        if (!changes) continue;
        const club = changes.filter((x) => x.date <= game.date).at(-1)?.club;
        if (!club || (club !== game.homeClubId && club !== game.awayClubId))
          throw new Error('移籍履歴と試合時点の所属が一致しません。');
        addGame(rows.get(id)!.byClub![club]!, id, result);
      }
    }
    for (const b of result.batting) {
      const total = get(b.playerId);
      if (b.starts !== undefined || b.plateAppearances > 0)
        total.batting = addBatting(total.batting, b);
    }
    for (const p of result.pitching) {
      const total = get(p.playerId);
      if (isPitchingAppearance(p)) {
        total.pitching = addPitching(total.pitching, p);
        total.pitchingGames++;
      }
    }
    const played = new Set<string>();
    for (const f of result.fielding ?? []) {
      const total = get(f.playerId);
      if (!played.has(f.playerId)) {
        total.fieldingGames++;
        played.add(f.playerId);
      }
      addFielding(total.fielding, f);
    }
  }
  if (games.some((g) => g.result!.fielding === undefined))
    for (const row of rows.values()) row.totals.fieldingIncomplete = true;
  return {
    year: season.year,
    confirmedDate: games.at(-1)?.date ?? null,
    completedGames: games.length,
    rows,
  };
}
const cache = new WeakMap<Career, RecordIndex>();
// 同じ過年度集計の組合せを使う限り、再加算は当年の選手だけに限定する。
// 分岐したセーブや一軍・二軍が混ざらないよう、全年度の行の同一性を確認する。
const past = new WeakMap<SeasonRecords, RecordIndex>();
function appendSeason(index: RecordIndex, annual: SeasonRecords, copy = false) {
  for (const row of annual.rows.values()) {
    let career = index.career.get(row.playerId);
    if (!career) {
      career = { playerId: row.playerId, name: row.name, clubIds: [], totals: emptyTotals() };
    } else if (copy) {
      const clone = (t: PlayerTotals) => ({ ...t, fielding: t.fielding.map((v) => ({ ...v })) });
      career = {
        ...career,
        clubIds: [...career.clubIds],
        totals: clone(career.totals),
        byClub: Object.fromEntries(
          Object.entries(career.byClub ?? {}).map(([k, t]) => [k, clone(t)]),
        ),
      };
    }
    index.career.set(row.playerId, career);
    career.name = row.name;
    for (const id of row.clubIds) if (!career.clubIds.includes(id)) career.clubIds.push(id);
    merge(career.totals, row.totals);
    const breakdown = (career.byClub ??= {});
    for (const club of row.clubIds)
      merge((breakdown[club] ??= emptyTotals()), row.byClub?.[club] ?? row.totals);
  }
  index.seasons.set(annual.year, annual);
}
export function recordIndex(c: Career): RecordIndex {
  const cached = cache.get(c);
  if (cached) return cached;
  const archives = [...c.archives].sort((a, b) => a.year - b.year).map(seasonRecords);
  const anchor = archives[0];
  let base = anchor && past.get(anchor);
  if (
    !base ||
    base.seasons.size !== archives.length ||
    archives.some((a) => base!.seasons.get(a.year) !== a)
  ) {
    base = { seasons: new Map(), career: new Map() };
    for (const annual of archives) appendSeason(base, annual);
    if (anchor && c.archives.every((s) => s.summary)) past.set(anchor, base);
  }
  const index: RecordIndex = { seasons: new Map(base.seasons), career: new Map(base.career) };
  appendSeason(index, seasonRecords(c.season), true);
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
  if (season.summary) throw new Error('試合別成績には年度詳細が必要です。');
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
