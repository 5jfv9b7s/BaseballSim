import type { Career } from '../types.ts';
import { gamesFor, qualify, scopedRows } from '../awards.ts';
import { metricText, RECORD_METRICS } from '../record-metrics.ts';
import { standings } from '../stats.ts';

export const categories = {
  batting: [
    ['avg', '打率'],
    ['hr', '本塁打'],
    ['rbi', '打点'],
    ['hits', '安打'],
    ['steals', '盗塁'],
    ['obp', '出塁率'],
    ['slg', '長打率'],
    ['ops', 'OPS'],
  ],
  pitching: [
    ['era', '防御率'],
    ['wins', '勝利'],
    ['strikeouts', '奪三振'],
    ['saves', 'セーブ'],
    ['holds', 'ホールド'],
    ['ip', '投球回'],
    ['pct', '勝率'],
    ['whip', 'WHIP'],
  ],
} as const;
export function homeLeaders(c: Career, kind: keyof typeof categories, index = 0) {
  const key = categories[kind][index]![0],
    metric = RECORD_METRICS[kind].find((v) => v.key === key);
  const league = c.clubs.find((x) => x.clubId === c.controlledClubId)!.leagueId;
  const games = new Map(standings(c, c.season).map((r) => [r.clubId, r.games]));
  const lower = key === 'era' || key === 'whip';
  return scopedRows(c, c.season, league)
    .flatMap((row) => {
      const t = row.totals,
        b = t.batting,
        p = t.pitching;
      if (kind === 'pitching' ? !t.pitchingGames : !b) return [];
      const n = gamesFor(row, games);
      const limit = c.annual ? qualify(c, n) : { pa: 1, outs: 1 };
      if (
        !n ||
        (['avg', 'obp', 'slg', 'ops'].includes(key) && (b?.plateAppearances ?? 0) < limit.pa) ||
        (lower && (p?.outsRecorded ?? 0) < limit.outs)
      )
        return [];
      const win = p?.wins,
        loss = p?.losses;
      const pct =
        win !== undefined && loss !== undefined && win >= (c.annual?.qualifying.winPctWins ?? 1)
          ? win / (win + loss)
          : null;
      const value = metric ? metric.value(t) : pct;
      if (value === null || (!metric?.decimals && !lower && key !== 'pct' && value === 0))
        return [];
      const clubId = row.clubIds.at(-1)!;
      return [
        {
          name: row.name,
          clubId,
          playerId: row.playerId,
          value,
          rate: metric ? metricText(metric, t) : value.toFixed(3),
          count: kind === 'batting' ? b!.plateAppearances : t.pitchingGames,
        },
      ];
    })
    .sort(
      (a, b) =>
        (lower ? a.value - b.value : b.value - a.value) ||
        b.count - a.count ||
        a.playerId.localeCompare(b.playerId),
    )
    .slice(0, 5);
}
