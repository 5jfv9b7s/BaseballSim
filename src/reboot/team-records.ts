import { seasonRecords, confirmedGames, type RecordPeriod } from './records.ts';
import type { Career } from './types.ts';

/** 球団の自責点はチーム判定を用いる。投手個人の自責点を足した数とは異なる。 */
export function teamRecords(c: Career, period: RecordPeriod) {
  const rows = new Map(
    c.clubs.map((club) => [
      club.clubId,
      {
        club,
        games: 0,
        runs: 0,
        against: 0,
        ab: 0,
        hits: 0,
        hr: 0,
        outs: 0,
        earned: 0,
        errors: 0,
        walks: 0,
        k: 0,
        complete: true,
      },
    ]),
  );
  for (const season of [...c.archives, c.season]) {
    if (period !== 'career' && period !== season.year) continue;
    const clubs = new Map(season.rosterAtStart.map((p) => [p.playerId, p.clubId]));
    if (season.summary) {
      for (const { playerId, totals } of seasonRecords(season).rows.values()) {
        const row = rows.get(clubs.get(playerId)!);
        if (!row) continue;
        const b = totals.batting,
          p = totals.pitching;
        if (b) {
          row.ab += b.atBats;
          row.hits += b.hits;
          row.hr += b.homeRuns;
        }
        if (p) {
          row.outs += p.outsRecorded;
          row.k += p.strikeouts;
          row.walks += p.walks;
        }
      }
    }
    for (const g of confirmedGames(season)) {
      const result = g.result!;
      for (const side of ['away', 'home'] as const) {
        const row = rows.get(side === 'away' ? g.awayClubId : g.homeClubId)!;
        row.games++;
        row.runs += result.score[side];
        row.against += result.score[side === 'home' ? 'away' : 'home'];
        const team = result.teamStats?.[side];
        if (team) {
          row.earned += team.earnedRuns;
          row.errors += team.errors;
        } else row.complete = false;
      }
      for (const b of result.batting) {
        const row = rows.get(clubs.get(b.playerId)!)!;
        row.ab += b.atBats;
        row.hits += b.hits;
        row.hr += b.homeRuns;
      }
      for (const p of result.pitching) {
        const row = rows.get(clubs.get(p.playerId)!)!;
        row.outs += p.outsRecorded;
        row.k += p.strikeouts;
        row.walks += p.walks;
      }
    }
  }
  return [...rows.values()];
}
