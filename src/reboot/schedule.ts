import type { Career, CareerSeason, RebootResponse } from './types.ts';
import { standings } from './stats.ts';

type Standing = ReturnType<typeof standings>[number];
export type ScheduleStanding = Standing & { rank: number | null; gamesBehind: number | null };
export interface RankPoint {
  date: string;
  ranks: { clubId: string; rank: number | null }[];
}
export interface ScheduleBoard {
  competition?: 'first' | 'farm';
  year: number;
  confirmedDate: string | null;
  rows: ScheduleStanding[];
  history: RankPoint[];
  completedGames: number;
  totalGames: number;
}
export interface DayMatch {
  gameId: string;
  homeClubId: string;
  awayClubId: string;
  result: { winner: 'home' | 'away' | 'draw'; score: { home: number; away: number } } | null;
}
export interface AdvanceProgress {
  board: ScheduleBoard;
  date: string;
  targetDate: string;
  completedDays: number;
  totalDays: number;
  matches: DayMatch[];
  stage: 'playing' | 'saving';
}
export interface AdvanceProgressMessage {
  kind: 'advance-progress';
  requestId: string;
  revision: number;
  progress: AdvanceProgress;
}
export type RebootMessage =
  | RebootResponse
  | AdvanceProgressMessage
  | { kind: 'transfer-progress'; revision: number; requestId: string; done: number; total: number };

function ranked(rows: Standing[]): ScheduleStanding[] {
  const leader = rows[0];
  return rows.map((row) => ({
    ...row,
    // 既存順位表と同じく、同勝率は同順位。未消化の順位は付けない。
    rank: !row.games ? null : rows.findIndex((r) => r.percentage === row.percentage) + 1,
    gamesBehind:
      !row.games || !leader?.games
        ? null
        : (leader.wins - row.wins + row.losses - leader.losses) / 2,
  }));
}
const shiftDate = (date: string, days: number) => {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** 途中の試合結果を表示へ漏らさず、日程の先頭から全試合が終わった日だけを採用。 */
export function scheduleBoard(c: Career, season: CareerSeason = c.season): ScheduleBoard {
  let confirmedDate: string | null = null;
  for (const [index, date] of season.dates.entries()) {
    const games = season.games.filter((g) => g.date === date);
    if (games.some((g) => !g.result)) break;
    if (!games.length && season.phase === 'regular' && index >= season.dayIndex) break;
    confirmedDate = date;
  }
  const games = season.games.filter((g) => confirmedDate !== null && g.date <= confirmedDate);
  const rowsAt = (date: string | null) =>
    (c.pennant ? ['east', 'west'] : [undefined]).flatMap((leagueId) =>
      ranked(
        standings(c, {
          ...season,
          games: games.filter((g) => date !== null && g.date <= date),
        }).filter((row) => !leagueId || row.leagueId === leagueId),
      ),
    );
  const history: RankPoint[] = [];
  if (confirmedDate) {
    // 月境界に依存しない直近30暦日。開幕前と未来の順位を作らない。
    const start = [season.dates[0]!, shiftDate(confirmedDate, -29)].sort().at(-1)!;
    for (let date = start; date <= confirmedDate; date = shiftDate(date, 1)) {
      history.push({ date, ranks: rowsAt(date).map(({ clubId, rank }) => ({ clubId, rank })) });
    }
  }
  return {
    competition: season.games[0]?.competition ?? 'first',
    year: season.year,
    confirmedDate,
    rows: rowsAt(confirmedDate),
    history,
    completedGames: games.length,
    totalGames: season.games.length,
  };
}
export function dayMatches(c: Career, date: string): DayMatch[] {
  const first = c.season.games !== c.season.farmGames;
  return (
    first && c.season.calendar?.games.some((g) => g.date === date)
      ? c.season.calendar.games
      : first && c.season.post?.games.some((g) => g.date === date)
        ? c.season.post.games
        : c.season.games
  )
    .filter((g) => g.date === date)
    .map((g) => ({
      gameId: g.gameId,
      homeClubId: g.homeClubId,
      awayClubId: g.awayClubId,
      result: g.result ? { winner: g.result.winner, score: { ...g.result.score } } : null,
    }));
}
export function beginAdvance(c: Career, days: number): AdvanceProgress {
  const totalDays = Math.min(days, c.season.dates.length - c.season.dayIndex);
  const date = c.season.dates[c.season.dayIndex]!;
  return {
    board: scheduleBoard(c),
    date,
    targetDate: c.season.dates[c.season.dayIndex + totalDays - 1]!,
    completedDays: 0,
    totalDays,
    matches: dayMatches(c, date),
    stage: 'playing',
  };
}
