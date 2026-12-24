import { useState } from 'react';
import { registrationLabels } from '../registration.ts';
import type { Career } from '../types.ts';
import { playerName } from './format.ts';

export function RegistrationHistory({ c }: { c: Career }) {
  const [club, setClub] = useState(c.controlledClubId);
  const [open, setOpen] = useState(false);
  const players = new Map(c.players.map((p) => [p.playerId, p]));
  const entries = open
    ? c
        .management!.registrationLog.filter(
          (l) => l.date.startsWith(String(c.season.year)) && l.clubId === club,
        )
        .reverse()
    : [];
  return (
    <details className="rf-logs" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>今季の登録・抹消と理由</summary>
      {open && (
        <>
          <label>
            履歴の球団
            <select value={club} onChange={(e) => setClub(e.target.value)}>
              {c.clubs.map((v) => (
                <option key={v.clubId} value={v.clubId}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
          {entries.length === 0 ? (
            <p>今季の登録変更はありません。</p>
          ) : (
            <ol>
              {entries.map((log, i) => {
                const p = players.get(log.playerId);
                return (
                  <li key={i}>
                    <time dateTime={log.date}>{log.date.slice(5).replace('-', '/')}</time>
                    <b>{log.level === 'first' ? '一軍登録' : '登録抹消'}</b>
                    {p ? playerName(p) : log.playerId}
                    <span>{log.reason ? registrationLabels[log.reason] : '未記録'}</span>
                    {log.eligibleOn && (
                      <span>{log.eligibleOn.slice(5).replace('-', '/')}から再登録可</span>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </>
      )}
    </details>
  );
}
