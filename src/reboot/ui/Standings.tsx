import { Crest } from './ClubControls.tsx';
import type { Career } from '../types.ts';
import { leagueLabels } from '../../data/reboot/clubs.ts';
import { standings } from '../stats.ts';

export function TeamMark({
  club,
}: {
  club: Pick<Career['clubs'][number], 'clubId' | 'name' | 'color'>;
}) {
  return (
    <span className="r-mark">
      <Crest club={club} />
    </span>
  );
}
export function Standings({
  c,
  year,
  league,
  target,
}: {
  c: Career;
  year: number;
  league?: string;
  target?: string;
}) {
  const season = [...c.archives, c.season].find((s) => s.year === year)!;
  const all = standings(c, season);
  return (
    <>
      {(c.pennant ? (['east', 'west'] as const) : [undefined])
        .filter((id) => !league || league === id)
        .map((leagueId) => {
          const rows = all.filter((row) => !leagueId || row.leagueId === leagueId);
          return (
            <div className="r-table" key={leagueId ?? 'all'}>
              <table>
                <caption>
                  {year}年度・{leagueId ? leagueLabels[leagueId] : '一軍公式戦'}
                </caption>
                <thead>
                  <tr>
                    <th>順位</th>
                    <th>球団</th>
                    <th>試合</th>
                    <th>勝</th>
                    <th>敗</th>
                    <th>分</th>
                    <th>勝率</th>
                    <th>得点</th>
                    <th>失点</th>
                  </tr>
                </thead>
                <tbody>
                  {rows
                    .filter((r) => !target || target === 'all' || r.clubId === target)
                    .map((row) => (
                      <tr key={row.clubId} data-own={row.clubId === c.controlledClubId}>
                        <td>
                          {row.games
                            ? rows.findIndex((r) => r.percentage === row.percentage) + 1
                            : '—'}
                        </td>
                        <th scope="row">
                          <Crest club={row} />
                          {row.name}
                          {row.clubId === c.controlledClubId && (
                            <span className="r-own-label">自球団</span>
                          )}
                        </th>
                        <td>{row.games}</td>
                        <td>{row.wins}</td>
                        <td>{row.losses}</td>
                        <td>{row.draws}</td>
                        <td>{row.percentage?.toFixed(3) ?? '—'}</td>
                        <td>{row.runsFor}</td>
                        <td>{row.runsAgainst}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          );
        })}
    </>
  );
}
