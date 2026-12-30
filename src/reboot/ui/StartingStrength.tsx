import { useState } from 'react';
import type { CSSProperties } from 'react';
import { leagueLabels, pennantClubs } from '../../data/reboot/clubs.ts';
import strengths from '../../data/reboot/starting-strength.json' with { type: 'json' };
import { Choices, Crest } from './ClubControls.tsx';

export type StartMode = keyof typeof strengths;
const axes = [
  ['contact', 'ミート'],
  ['power', '長打力'],
  ['running', '走塁'],
  ['defense', '守備'],
  ['relief', '救援'],
  ['starter', '先発'],
] as const;

export function startingClubs(mode: StartMode) {
  return pennantClubs.filter((club) => Object.hasOwn(strengths[mode], club.clubId));
}

const center = [200, 163] as const;
function point(index: number, fraction: number) {
  const angle = (Math.PI * index) / 3;
  const radius = 101 * fraction;
  return [center[0] + Math.sin(angle) * radius, center[1] - Math.cos(angle) * radius] as const;
}
const polygon = (radius: (index: number) => number) =>
  axes.map((_, i) => point(i, radius(i)).join(',')).join(' ');

export function StartingStrength({ mode, clubId }: { mode: StartMode; clubId: string }) {
  const [display, setDisplay] = useState<'rank' | 'ability'>('rank');
  const club = pennantClubs.find((t) => t.clubId === clubId)!;
  const rows = Object.entries(strengths[mode]);
  const selected = rows.find(([id]) => id === clubId)![1];
  const ranking = display === 'rank';
  const metrics = axes.map(([key, label]) => {
    const score = selected[key];
    const values = rows.map(([, row]) => row[key]);
    const rank = 1 + values.filter((v) => v > score).length;
    const tied = values.filter((v) => v === score).length > 1;
    const average = values.reduce((sum, v) => sum + v, 0) / rows.length;
    return {
      label,
      text: ranking ? (tied ? '同率' : '') + rank + '位' : score.toFixed(1),
      radius: ranking ? (rows.length + 1 - rank) / rows.length : score / 120,
      average,
      leader: ranking && rank === 1,
    };
  });

  return (
    <section
      className="r-strength"
      aria-label="初期戦力"
      style={{ '--team-color': club.color } as CSSProperties}
    >
      <header>
        <Crest club={club} />
        <div>
          <small>{mode === 'pennant' ? leagueLabels[club.leagueId] : '短縮日程'}　初期戦力</small>
          <h3>{club.name}</h3>
        </div>
        <Choices
          label="戦力の表示"
          options={[
            ['rank', '順位'],
            ['ability', '能力値'],
          ]}
          value={display}
          change={setDisplay}
        />
      </header>
      <svg
        viewBox="0 -6 400 340"
        role="img"
        aria-label={
          club.name +
          'の' +
          (ranking ? rows.length + '球団中の順位' : '能力平均') +
          '　' +
          metrics
            .map(
              (m) =>
                m.label + ' ' + m.text + (ranking ? '' : '、全球団平均 ' + m.average.toFixed(1)),
            )
            .join('　')
        }
      >
        <g className="strength-grid">
          {[1, 0.75, 0.5, 0.25].map((radius) => (
            <polygon key={radius} points={polygon(() => radius)} />
          ))}
          {axes.map(([key], i) => {
            const [x, y] = point(i, 1);
            return <line key={key} x1={center[0]} y1={center[1]} x2={x} y2={y} />;
          })}
        </g>
        <polygon className="strength-profile" points={polygon((i) => metrics[i]!.radius)} />
        {!ranking && (
          <polygon className="strength-mean" points={polygon((i) => metrics[i]!.average / 120)} />
        )}
        {metrics.map((m, i) => {
          const [x, y] = point(i, m.radius);
          const labelX = i % 3 === 0 ? center[0] : i < 3 ? 347 : 53;
          const labelY = i % 3 === 0 ? (i === 0 ? 17 : 292) : point(i, 1)[1] - 5;
          return (
            <g key={m.label} textAnchor="middle">
              <circle cx={x} cy={y} r="4.5" />
              <text x={labelX} y={labelY}>
                {m.label}
              </text>
              <text x={labelX} y={labelY + 32} className="strength-score" data-leader={m.leader}>
                {m.text}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="strength-key">
        {ranking ? (
          <span>{rows.length}球団中の順位　外側ほど上位</span>
        ) : (
          <>
            <span className="strength-key-team">{club.name.slice(0, 2)}</span>
            <span className="strength-key-mean">{rows.length}球団平均</span>
            <span>0〜120</span>
          </>
        )}
      </div>
    </section>
  );
}
