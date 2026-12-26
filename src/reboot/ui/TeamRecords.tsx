import { useMemo } from 'react';
import type { Career } from '../types.ts';
import type { RecordPeriod } from '../records.ts';
import { teamRecords } from '../team-records.ts';
import { leagueLabels } from '../../data/reboot/clubs.ts';
import { TeamMark } from './Standings.tsx';

export function TeamRecords({ c, period }: { c: Career; period: RecordPeriod }) {
  const teams = useMemo(() => teamRecords(c, period), [c, period]);
  return (
    <>
      {(c.pennant ? (['east', 'west'] as const) : [undefined]).map((league) => (
        <div className="r-table ra-scroll rc-club-stats" key={league ?? 'all'}>
          <table>
            <caption>
              {league ? leagueLabels[league] : '全体'} ・{' '}
              {period === 'career' ? '通算' : period + '年度'}
            </caption>
            <thead>
              <tr>
                {[
                  '球団',
                  '試合',
                  '打率',
                  '安打',
                  '本塁打',
                  '得点',
                  '失点',
                  '得失差',
                  '防御率',
                  '奪三振',
                  '与四球',
                  '失策',
                ].map((label) => (
                  <th key={label}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {teams
                .filter((r) => r.club.leagueId === league)
                .map((r) => (
                  <tr key={r.club.clubId} data-own={r.club.clubId === c.controlledClubId}>
                    <th scope="row">
                      <TeamMark club={r.club} />
                      {r.club.name}
                    </th>
                    <td>{r.games}</td>
                    <td>{r.ab ? (r.hits / r.ab).toFixed(3).replace(/^0/, '') : '—'}</td>
                    <td>{r.hits}</td>
                    <td>{r.hr}</td>
                    <td>{r.runs}</td>
                    <td>{r.against}</td>
                    <td>
                      {r.runs > r.against ? '+' : ''}
                      {r.runs - r.against}
                    </td>
                    <td>{r.complete && r.outs ? ((r.earned * 27) / r.outs).toFixed(2) : '—'}</td>
                    <td>{r.k}</td>
                    <td>{r.walks}</td>
                    <td>{r.complete ? r.errors : '—'}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ))}
    </>
  );
}
