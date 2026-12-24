import { recordIndex } from './records.ts';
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
        leagueId: club.leagueId,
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
export function playerStats(career: Career, playerId: string, year?: number) {
  const index = recordIndex(career);
  const row = (year === undefined ? index.career : index.seasons.get(year)?.rows)?.get(playerId);
  return { batting: row?.totals.batting ?? null, pitching: row?.totals.pitching ?? null };
}
export const battingAverage = (b: BattingLine | null) =>
  b && b.atBats ? (b.hits / b.atBats).toFixed(3).replace(/^0/, '') : '—';
export const era = (p: PitchingLine | null) =>
  p && p.outsRecorded ? ((p.earnedRuns * 27) / p.outsRecorded).toFixed(2) : '—';
export const innings = (p: PitchingLine | null) =>
  p ? `${Math.floor(p.outsRecorded / 3)}.${p.outsRecorded % 3}` : '—';
