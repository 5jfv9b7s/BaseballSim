import type { Career } from '../types.ts';

/** 当季の確定カウンタだけを一巡して集計。原記録の読込や試合計算はしない。 */
export function homeLeaders(c: Career, kind: 'batting' | 'pitching') {
  const totals = new Map<
    string,
    {
      atBats: number;
      hits: number;
      homeRuns: number;
      runsBattedIn: number;
      outs: number;
      earnedRuns: number;
      strikeouts: number;
    }
  >();
  const get = (id: string) => {
    let row = totals.get(id);
    if (!row) {
      row = {
        atBats: 0,
        hits: 0,
        homeRuns: 0,
        runsBattedIn: 0,
        outs: 0,
        earnedRuns: 0,
        strikeouts: 0,
      };
      totals.set(id, row);
    }
    return row;
  };
  for (const game of c.season.games) {
    if (!game.result) continue;
    if (kind === 'batting')
      for (const line of game.result.batting) {
        const row = get(line.playerId);
        row.atBats += line.atBats;
        row.hits += line.hits;
        row.homeRuns += line.homeRuns;
        row.runsBattedIn += line.runsBattedIn;
      }
    else
      for (const line of game.result.pitching) {
        const row = get(line.playerId);
        row.outs += line.outsRecorded;
        row.earnedRuns += line.earnedRuns;
        row.strikeouts += line.strikeouts;
      }
  }
  const roster = new Map(c.season.rosterAtStart.map((p) => [p.playerId, p]));
  return [...totals]
    .filter(([, v]) => (kind === 'batting' ? v.atBats > 0 : v.outs > 0))
    .map(([playerId, v]) => {
      const player = roster.get(playerId)!;
      const rate = kind === 'batting' ? v.hits / v.atBats : (v.earnedRuns * 27) / v.outs;
      return {
        playerId,
        clubId: player.clubId,
        name: player.name,
        clubName: c.clubs.find((club) => club.clubId === player.clubId)!.name,
        sortRate: rate,
        denominator: kind === 'batting' ? v.atBats : v.outs,
        rate: kind === 'batting' ? rate.toFixed(3).replace(/^0/, '') : rate.toFixed(2),
        primary:
          kind === 'batting' ? String(v.homeRuns) : `${Math.floor(v.outs / 3)}.${v.outs % 3}`,
        secondary: kind === 'batting' ? v.runsBattedIn : v.strikeouts,
      };
    })
    .sort(
      (a, b) =>
        (kind === 'batting' ? b.sortRate - a.sortRate : a.sortRate - b.sortRate) ||
        b.denominator - a.denominator ||
        a.playerId.localeCompare(b.playerId),
    )
    .slice(0, 5);
}
