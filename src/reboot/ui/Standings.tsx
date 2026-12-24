import type { CSSProperties } from 'react';
import type { Career } from '../types.ts';
import { standings } from '../stats.ts';

export function TeamMark({ club }: { club: Pick<Career['clubs'][number], 'name' | 'color'> }) {
  return (
    <span className="r-mark" style={{ '--club': club.color } as CSSProperties} aria-hidden="true">
      {club.name.slice(0, 2)}
    </span>
  );
}
export function Standings({ c, year }: { c: Career; year: number }) {
  const season = [...c.archives, c.season].find((s) => s.year === year)!;
  const rows = standings(c, season);
  return (
    <div className="r-table">
      <table>
        <caption>{year}年度・一軍公式戦（試作）</caption>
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
          {rows.map((row) => (
            <tr key={row.clubId} data-own={row.clubId === c.controlledClubId}>
              <td>
                {row.games ? rows.findIndex((r) => r.percentage === row.percentage) + 1 : '—'}
              </td>
              <th scope="row">
                <span className="r-color" style={{ background: row.color }} />
                {row.name}
                {row.clubId === c.controlledClubId && <span className="r-own-label">自球団</span>}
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
}
