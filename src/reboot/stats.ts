import type { Career, CareerSeason } from './types.ts';
import type { BattingLine, PitchingLine } from '../game/types.ts';

export function standings(career: Career, season: CareerSeason) {
  return career.clubs
    .map((club) => {
      let wins = 0,
        losses = 0,
        draws = 0,
        runsFor = 0,
        runsAgainst = 0;
      for (const game of season.games.filter(
        (g) => g.result && (g.homeClubId === club.clubId || g.awayClubId === club.clubId),
      )) {
        const side = game.homeClubId === club.clubId ? 'home' : 'away',
          other = side === 'home' ? 'away' : 'home';
        wins += Number(game.result!.winner === side);
        losses += Number(game.result!.winner === other);
        draws += Number(game.result!.winner === 'draw');
        runsFor += game.result!.score[side];
        runsAgainst += game.result!.score[other];
      }
      return {
        clubId: club.clubId,
        name: club.name,
        color: club.color,
        wins,
        losses,
        draws,
        runsFor,
        runsAgainst,
        games: wins + losses + draws,
        percentage: wins + losses ? wins / (wins + losses) : null,
      };
    })
    .sort((a, b) => (b.percentage ?? -1) - (a.percentage ?? -1));
}
function sumRows<T extends { playerId: string }>(rows: T[]): T | null {
  if (!rows.length) return null;
  const value = { ...rows[0] } as Record<string, unknown>;
  for (const row of rows.slice(1))
    for (const [key, n] of Object.entries(row))
      if (typeof n === 'number') value[key] = Number(value[key] ?? 0) + n;
  return value as T;
}
export function playerStats(career: Career, playerId: string, year?: number) {
  const seasons = [...career.archives, career.season].filter(
    (s) => year === undefined || s.year === year,
  );
  const results = seasons.flatMap((s) => s.games.flatMap((g) => (g.result ? [g.result] : [])));
  const batting = sumRows<BattingLine>(
    results.flatMap((r) => r.batting.filter((p) => p.playerId === playerId)),
  );
  const pitching = sumRows<PitchingLine>(
    results.flatMap((r) =>
      r.pitching.filter(
        (p) =>
          p.playerId === playerId && (p.pitches > 0 || p.battersFaced > 0 || p.outsRecorded > 0),
      ),
    ),
  );
  return { batting, pitching };
}
export const battingAverage = (b: BattingLine | null) =>
  b && b.atBats ? (b.hits / b.atBats).toFixed(3).replace(/^0/, '') : '—';
export const era = (p: PitchingLine | null) =>
  p && p.outsRecorded ? ((p.earnedRuns * 27) / p.outsRecorded).toFixed(2) : '—';
export const innings = (p: PitchingLine | null) =>
  p ? `${Math.floor(p.outsRecorded / 3)}.${p.outsRecorded % 3}` : '—';
