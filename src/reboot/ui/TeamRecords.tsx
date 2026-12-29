import { useMemo, useState } from 'react';
import type { Career } from '../types.ts';
import type { RecordPeriod } from '../records.ts';
import { teamRecords } from '../team-records.ts';
import { leagueLabels } from '../../data/reboot/clubs.ts';
import { Crest } from './ClubControls.tsx';

type Row = ReturnType<typeof teamRecords>[number];
const columns: [string, (r: Row) => number | null, number?, boolean?][] = [
  ['試合', (r) => r.games],
  ['打率', (r) => (r.ab ? r.hits / r.ab : null), 3],
  ['安打', (r) => r.hits],
  ['本塁打', (r) => r.hr],
  ['得点', (r) => r.runs],
  ['失点', (r) => r.against, 0, true],
  ['得失差', (r) => r.runs - r.against],
  ['防御率', (r) => (r.complete && r.outs ? (r.earned * 27) / r.outs : null), 2, true],
  ['奪三振', (r) => r.k],
  ['与四球', (r) => r.walks, 0, true],
  ['失策', (r) => (r.complete ? r.errors : null), 0, true],
];
function value(row: Row, i: number) {
  if (!row.games && i !== 0) return null;
  const n = columns[i]![1](row);
  return n === null ? null : Number(n.toFixed(columns[i]![2] ?? 0));
}
export function TeamRecords({
  c,
  period,
  leagueId = '',
  clubId = 'all',
}: {
  c: Career;
  period: RecordPeriod;
  leagueId?: string;
  clubId?: string;
}) {
  const teams = useMemo(() => teamRecords(c, period), [c, period]);
  const [sort, order] = useState({ col: -1, asc: true });
  return (
    <>
      <p className="rec-key">★ リーグ最高　▽ 最低　・ 列名で並べ替え</p>
      {(c.pennant ? (['east', 'west'] as const) : [undefined])
        .filter((l) => !leagueId || leagueId === l)
        .map((l) => {
          const rows = teams.filter((r) => r.club.leagueId === l);
          const bounds = columns.map((col, i) => {
            const scores = rows
              .filter((t) => t.games)
              .map((t) => value(t, i))
              .filter((v) => v !== null);
            const min = Math.min(...scores),
              max = Math.max(...scores);
            return col[3] ? [min, max] : [max, min];
          });
          const i = sort.col;
          const sorted = rows
            .filter((r) => clubId === 'all' || r.club.clubId === clubId)
            .sort((a, b) => {
              if (i < 0) return a.club.name.localeCompare(b.club.name, 'ja') * (sort.asc ? 1 : -1);
              const x = value(a, i),
                y = value(b, i);
              return x === null || y === null
                ? Number(x === null) - Number(y === null)
                : (x - y) * (sort.asc ? 1 : -1);
            });
          if (!sorted.length) return null;
          return (
            <div key={l ?? 'all'} className="r-table ra-scroll rc-club-stats">
              <table>
                <caption>
                  {l ? leagueLabels[l] : '全体'} ・ {period === 'career' ? '通算' : period + '年度'}
                </caption>
                <thead>
                  <tr>
                    {['球団', ...columns.map((t) => t[0])].map((label, n) => (
                      <th
                        key={label}
                        aria-sort={i !== n - 1 ? 'none' : sort.asc ? 'ascending' : 'descending'}
                      >
                        <button
                          onClick={() =>
                            order({
                              col: n - 1,
                              asc: n - 1 === i ? !sort.asc : !!columns[n - 1]?.[3],
                            })
                          }
                        >
                          {label}
                          {i === n - 1 ? (sort.asc ? '▲' : '▼') : ''}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((r) => (
                    <tr key={r.club.clubId} data-own={r.club.clubId === c.controlledClubId}>
                      <th>
                        <Crest club={r.club} />
                        {r.club.name}
                      </th>
                      {columns.map(([label, , digits], k) => {
                        const num = value(r, k),
                          [best, worst] = bounds[k]!;
                        const grade =
                          !r.games || best === worst || num === null
                            ? ''
                            : num === best
                              ? '★'
                              : num === worst
                                ? '▽'
                                : '';
                        return (
                          <td key={label} data-grade={grade}>
                            {grade}
                            {num === null ? '—' : num.toFixed(digits ?? 0)}
                          </td>
                        );
                      })}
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
