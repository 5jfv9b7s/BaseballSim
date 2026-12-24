import { createCareer, closeSeason, rollover } from '../../src/reboot/career.ts';
import type { Career, CareerGame } from '../../src/reboot/types.ts';
import type { GameResult } from '../../src/game/types.ts';

/** UI専用の合成カウンタ。実試合・保存・能力の架空評価値は生成しない。 */
function displayResult(c: Career, game: CareerGame, index: number): GameResult {
  const clubs = [game.awayClubId, game.homeClubId].map((id) =>
    c.clubs.find((v) => v.clubId === id)!,
  );
  return {
    gameId: game.gameId,
    resultRevision: 1,
    winner: 'home',
    score: { away: 0, home: 1 },
    innings: { away: [0, 0], home: [0, 1] },
    batting: clubs.flatMap((club) =>
      club.lineup.map((s, i) => ({
        playerId: s.playerId,
        plateAppearances: 4,
        atBats: 3,
        hits: (index + i) % 3,
        doubles: 0,
        triples: 0,
        homeRuns: 0,
        runs: 0,
        runsBattedIn: 0,
        walks: 1,
        hitByPitch: 0,
        strikeouts: 1,
        sacrificeFlies: 0,
        groundedIntoDoublePlays: 0,
        fieldersChoices: 0,
      })),
    ),
    pitching: clubs.map((club) => ({
      playerId: club.pitcherIds[index % Math.min(3, club.pitcherIds.length)]!,
      pitches: 35 + index,
      battersFaced: 9,
      outsRecorded: 6,
      hitsAllowed: index % 3,
      homeRunsAllowed: 0,
      strikeouts: 2 + (index % 3),
      walks: 1,
      hitBatters: 0,
      runsAllowed: 1,
      earnedRuns: index % 2,
    })),
    fielding: clubs.flatMap((club) =>
      club.lineup
        .filter((s) => s.position !== 'DH')
        .map((s) => ({
          playerId: s.playerId,
          position: s.position as Exclude<typeof s.position, 'DH'>,
          gamesAtPosition: 1,
          fieldingOuts: 6,
          putouts: 1,
          assists: 1,
          doublePlayParticipations: 0,
          errors: 0,
        })),
    ),
    totalPitches: 80,
    completedAppearances: 18,
    contributionKey: 'records-ui-display-only',
  };
}
export function recordsDisplayFixture(): Career {
  let c = createCareer('records-ui-display-only', 20261224, 'club-h');
  c.season.games.forEach((g, i) => {
    g.result = displayResult(c, g, i);
  });
  c.season.dayIndex = c.season.dates.length;
  closeSeason(c);
  const salaries = Object.fromEntries(
    c.players
      .filter(
        (p) =>
          p.clubId === c.controlledClubId &&
          !p.retiredOn &&
          !c.season.retiringIds.includes(p.playerId),
      )
      .map((p) => [p.playerId, p.contracts.at(-1)!.salaryYen]),
  );
  c = rollover(c, c.season.year, salaries);
  c.season.games.slice(0, 4).forEach((g, i) => {
    g.result = displayResult(c, g, i);
  });
  c.season.dayIndex = 2;
  return c;
}
