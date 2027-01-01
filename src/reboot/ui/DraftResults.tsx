import { report } from '../advanced.ts';
import { measureText } from './Advanced.tsx';
import { useState } from 'react';
import type { Career } from '../types.ts';
import type { DraftState } from '../draft-types.ts';
import { playerName, money, positionLabels } from './format.ts';
import { BACKGROUND_NAMES } from '../../world/player-profile-types.ts';
import { TeamMark } from './Standings.tsx';
import './draft.css';

export function DraftResults({
  c,
  d,
  onPlayer,
  onProspect,
}: {
  c: Career;
  d: DraftState;
  onPlayer?: (id: string) => void;
  onProspect?: (id: string) => void;
}) {
  const signed = d.year < c.season.year ? report(c, 'career', 'first') : [];
  const metrics = ['WAR', 'wRC+', 'FIP'];
  const [club, setClub] = useState('all');
  const name = (id: string) => c.clubs.find((t) => t.clubId === id)!.name;
  const disclosed = d.presentation ? d.picks.slice(0, d.presentation.start) : d.picks;
  const picks = disclosed.filter(
    (p) => club === 'all' || p.clubId === club || p.bidders.includes(club),
  );
  return (
    <section className="rd-results" aria-label="全球団のドラフト結果">
      <div className="rd-section">
        <h3>
          {d.year}年　交渉権 {disclosed.length}人
        </h3>
        <select aria-label="指名結果の球団" value={club} onChange={(e) => setClub(e.target.value)}>
          <option value="all">全12球団</option>
          {c.clubs.map((t) => (
            <option key={t.clubId} value={t.clubId}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
      <div className="rd-scroll">
        <table>
          <thead>
            <tr>
              {[
                '巡',
                '交渉権獲得',
                '指名選手',
                '位置',
                '経歴',
                '競合・抽選結果',
                '契約',
                ...metrics.map((k) => '一軍通算' + k),
              ].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {picks.map((p) => {
              const t = c.clubs.find((t) => t.clubId === p.clubId)!,
                q = d.pool.find((x) => x.playerId === p.playerId)!;
              const active = onPlayer && c.players.some((x) => x.playerId === p.playerId);
              return (
                <tr key={p.playerId} data-own={t.clubId === c.controlledClubId}>
                  <td>
                    {p.round}
                    {p.attempt > 1 && <small>再{p.attempt - 1}</small>}
                  </td>
                  <th>
                    <TeamMark club={t} />
                    {t.name}
                  </th>
                  <td>
                    {active || onProspect ? (
                      <button
                        onClick={() => (active ? onPlayer!(p.playerId) : onProspect!(p.playerId))}
                      >
                        {playerName(q)} ›
                      </button>
                    ) : (
                      playerName(q)
                    )}
                  </td>
                  <td>{positionLabels[q.profile.primaryPosition]}</td>
                  <td>{BACKGROUND_NAMES[q.profile.background]}</td>
                  <td className="rd-bidders">
                    {p.bidders.length === 1
                      ? p.round === 1
                        ? '単独'
                        : '—'
                      : p.bidders.map((id) => (
                          <span key={id} className={id === p.clubId ? 'rd-winner' : ''}>
                            {name(id)} {id === p.clubId ? '当選' : '外れ'}
                          </span>
                        ))}
                  </td>
                  <td>{p.signed === null ? '交渉権' : p.signed ? money(q.askingYen) : '未契約'}</td>
                  {metrics.map((k) => (
                    <td key={k}>
                      {measureText(k, signed.find((q) => q.id === p.playerId)?.values[k])}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
        {!d.picks.length && <p>入札結果は一斉開票後に表示します。</p>}
      </div>
    </section>
  );
}
