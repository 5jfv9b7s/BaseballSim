import type { Career, CareerPlayer, RebootCommand } from '../types.ts';
import { careerDate } from '../career.ts';
import { signature, pitchMix, health, lessons, zones } from '../individuality.ts';
import { FIELD_POSITIONS } from '../../players/abilities.ts';
import { positionLabels } from './format.ts';
import { PITCH_TYPES } from '../../data/pitch-types/index.ts';
import './individual.css';

export function Individual({ c, p }: { c: Career; p: CareerPlayer }) {
  if (!c.individuality) return null;
  const t = signature(p, c.individuality),
    mix = pitchMix(c, p, t),
    usage = c.management?.players[p.playerId];
  const samples = usage?.conditionSamples ?? [];
  const trend = (n: number) => {
    const values = samples.slice(-n);
    return values.length < n
      ? '—'
      : Math.round(values.reduce((s, v) => s + v.valueMilli, 0) / n / 1000);
  };
  const pull = t.pull * (p.battingHand === 'L' ? -1 : 1);
  const arrow = 90 + pull * 39;
  return (
    <section className="ri-traits" aria-label="選手の個性">
      <div>
        <strong>コース適性　捕手視点</strong>
        <div className="ri-zone">
          {[16, 9, 10, 15, 0, 1, 2, 11, 3, 4, 5, 6, 7, 8, 14, 13, 12].map((index, k) => {
            const n = t.courses[index]!;
            return (
              <span key={k} data-strike={index < 9} data-bias={n} title={zones[index]}>
                {n > 0 ? '+' + n : n === 0 ? '·' : n}
              </span>
            );
          })}
        </div>
        <small>−2 苦手　／　+2 得意</small>
      </div>
      <div>
        <strong>
          {['ダウン', 'レベル', 'アッパー'][t.style + 1]}　
          {t.pull > 0.25 ? '引っ張り' : t.pull < -0.25 ? '流し打ち' : '広角'}
        </strong>
        <svg viewBox="0 0 180 95" aria-label="打球方向の傾向">
          <path d="M90 90 24 24 Q90 -17 156 24Z" fill="#135657" stroke="#81b9ca" />
          <path
            d="M90 90V6 M55 55L90 20 125 55"
            stroke="#d3e6dc"
            fill="none"
            strokeDasharray="4 3"
          />
          <path d={'M90 90 L' + arrow + ' 14'} stroke="#ffcf73" strokeWidth="4" />
          <circle cx={arrow} cy="14" r="5" fill="#ffcf73" />
        </svg>
        <small>
          {p.battingHand === 'L' ? '左' : '右'}打席基準　積極性 {Math.round(t.aggression / 1000)}
        </small>
        <meter min="0" max="100000" value={t.aggression} />
      </div>
      <div>
        <strong>{health(usage, careerDate(c))}　調子</strong>
        <div className="ri-form">
          {samples.map((v) => (
            <i
              key={v.gameId}
              title={v.date + ' ' + Math.round(v.valueMilli / 1000)}
              style={{ height: v.valueMilli / 1000 + '%' }}
            />
          ))}
        </div>
        <small>
          直近5試合 {trend(5)} ／ 10試合 {trend(10)}
        </small>
        {usage?.injury && (
          <small>
            {usage.injury.relapse ? '再発 ' : ''}
            {usage.injury.recoverOn} 復帰予定
          </small>
        )}
        <small>盗塁判断　{t.daring > 0.3 ? '積極' : t.daring < -0.3 ? '慎重' : '標準'}</small>
      </div>
      {mix.length > 0 && (
        <div>
          <strong>基本配球</strong>
          {mix.map((v, i) => (
            <div key={p.pitches[i]!.pitchId}>
              <small>
                {PITCH_TYPES[p.pitches[i]!.pitchTypeCode].name} {Math.round(100 * v)}%
              </small>
              <meter min="0" max="1" value={v} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
export function FocusPractice({
  c,
  p,
  disabled,
  send,
}: {
  c: Career;
  p: CareerPlayer;
  disabled: boolean;
  send: (cmd: RebootCommand) => unknown;
}) {
  if (!c.individuality || p.retiredOn || p.clubId !== c.controlledClubId) return null;
  const focus = p.focus;
  return (
    <section className="ri-focus">
      <strong>個別練習　{p.familyName}</strong>
      {focus &&
        ('code' in focus ? (
          <span>
            　{PITCH_TYPES[focus.code].name} 習得 {Math.floor(focus.progress / 1000)}%
            <meter min="0" max="100000" value={focus.progress} />
          </span>
        ) : (
          <span>　{positionLabels[focus.position]}に転向中</span>
        ))}
      <div>
        {focus &&
          'position' in focus &&
          p.profile.primaryPosition !== 'P' &&
          p.profile.primaryPosition !== focus.position && (
            <button
              disabled={
                disabled ||
                !p.development.positionSkills[focus.position].familiarity.valueMilli ||
                p.development.positionSkills[focus.position].familiarity.valueMilli <
                  Math.min(
                    p.development.positionSkills[focus.position].familiarity.ceilingMilli,
                    c.pennant?.config.aiFieldingTargetMilli ?? 50000,
                  )
              }
              onClick={() =>
                send({
                  kind: 'training',
                  playerIds: [p.playerId],
                  training: 'fielding',
                  focus,
                  convert: true,
                })
              }
            >
              主守備を{positionLabels[focus.position]}に変更
            </button>
          )}
        守備転向{' '}
        {FIELD_POSITIONS.filter((pos) => pos !== 'P').map((pos) => {
          const v = p.development.positionSkills[pos].familiarity;
          return (
            <button
              key={pos}
              disabled={disabled || !v.ceilingMilli}
              aria-pressed={focus && 'position' in focus && focus.position === pos}
              onClick={() =>
                send({
                  kind: 'training',
                  playerIds: [p.playerId],
                  training: 'fielding',
                  focus: { position: pos },
                })
              }
            >
              {positionLabels[pos]} <small>{Math.floor(v.valueMilli / 1000)}</small>
            </button>
          );
        })}
      </div>
      {!!p.pitches.length && (
        <details>
          <summary>新球種を習得</summary>
          {lessons(c, p).map((q) => (
            <button
              disabled={disabled || !!(focus && 'code' in focus && focus.code === q.code)}
              key={q.code}
              onClick={() =>
                send({
                  kind: 'training',
                  playerIds: [p.playerId],
                  training: 'pitching',
                  focus: { code: q.code, progress: 0 },
                })
              }
            >
              {q.name} {p.practiced?.[q.code] ? Math.floor(p.practiced[q.code]! / 1000) + '%' : ''}
            </button>
          ))}
          {!lessons(c, p).length && '習得可能な球種なし'}
        </details>
      )}
    </section>
  );
}
