import { useState } from 'react';
import type { GameRecord, AppearanceOutcome, TeamSide } from '../../game/types.ts';
import type { Tactics, Frequency, Purpose } from '../../game/fielder-types.ts';
import { playerName, positionLabels } from './format.ts';
import { inningsText } from '../record-metrics.ts';
import './fielder-panel.css';

const labels = {
  hit: '代打',
  run: '代走',
  defense: '守備固め',
  switch: '守備変更',
  pitch: '投手交代',
  endDh: 'DH解除',
};
const options: [Frequency, string][] = [
  ['active', '積極'],
  ['normal', '普通'],
  ['cautious', '消極'],
];
export function FielderPolicy({
  value,
  disabled,
  change,
}: {
  value: Tactics;
  disabled: boolean;
  change: (key: Purpose, level: Frequency) => void;
}) {
  return (
    <section className="rt-policy" aria-label="野手の自動采配">
      <h2>
        自動采配<small>試合中の交代</small>
      </h2>
      {(['hit', 'run', 'defense'] as const).map((kind) => (
        <div key={kind} role="group" aria-label={labels[kind]}>
          <strong>{labels[kind]}</strong>
          {options.map(([level, label]) => (
            <button
              type="button"
              key={level}
              aria-pressed={value[kind] === level}
              disabled={disabled}
              onClick={() => change(kind, level)}
            >
              {label}
            </button>
          ))}
        </div>
      ))}
    </section>
  );
}

const outcomeLabels: Record<AppearanceOutcome, string> = {
  single: '単打',
  double: '二塁打',
  triple: '三塁打',
  homeRun: '本塁打',
  walk: '四球',
  hitByPitch: '死球',
  strikeout: '三振',
  battedOut: '凡退',
  sacrificeFly: '犠飛',
  fieldersChoice: '野選',
  reachedOnError: '失策出塁',
};
export function FielderLog({ game }: { game: GameRecord }) {
  const [filter, setFilter] = useState<TeamSide | 'all'>('all');
  const book = game.fielders;
  if (!book) return null;
  const entries = book.changes.filter((m) => filter === 'all' || m.side === filter);
  const name = (id: string) => playerName(game.fixture.players.find((p) => p.playerId === id)!);
  return (
    <section className="rt-log" aria-label="野手交代の記録">
      <h3>
        野手交代 <span>{entries.length}件</span>
      </h3>
      {book.changes.length > 0 && (
        <div role="group" aria-label="交代記録の球団" className="rt-filter">
          {(['all', 'away', 'home'] as const).map((side) => (
            <button
              type="button"
              key={side}
              aria-pressed={filter === side}
              onClick={() => setFilter(side)}
            >
              {side === 'all' ? '両チーム' : game.fixture.teams[side].name.slice(0, 2)}
            </button>
          ))}
        </div>
      )}
      {book.changes.length > 0 && !entries.length && <p>この球団の野手交代はありません。</p>}
      {!book.changes.length && <p>両チームとも先発野手のまま試合終了</p>}
      <ol>
        {entries.map((m, i) => {
          const b = game.result!.batting.find((p) => p.playerId === m.inId)!;
          const start = game.events[m.eventSeq - 1]!;
          const score = start.before.score;
          const outcome =
            m.kind === 'hit'
              ? game.events.find((e) => e.appearanceId === start.appearanceId && e.outcome)?.outcome
              : null;
          const result =
            m.kind === 'hit'
              ? (outcome ? outcomeLabels[outcome] : '—') +
                (b.pinchRbi ? '・' + b.pinchRbi + '打点' : '')
              : m.kind === 'run'
                ? b.pinchRunnerRuns
                  ? '生還'
                  : '得点なし'
                : m.kind === 'defense'
                  ? '守備 ' +
                    inningsText(
                      game
                        .result!.fielding!.filter((l) => l.playerId === m.inId)
                        .reduce((sum, l) => sum + l.fieldingOuts, 0),
                    ) +
                    '回'
                  : m.kind === 'switch'
                    ? '位置交換'
                    : '投手打順';
          return (
            <li key={i} data-kind={m.kind}>
              <div className="rt-when">
                <strong>
                  {m.inning}回{m.half === 'top' ? '表' : '裏'}
                </strong>
                <small>
                  {m.outs}死　{score.away}–{score.home}
                </small>
              </div>
              <div className="rt-move">
                <div>
                  <b>{labels[m.kind]}</b> {game.fixture.teams[m.side].name} · {m.slot + 1}番{' '}
                  {m.kind === 'pitch' || m.kind === 'endDh' ? '投' : positionLabels[m.position]}
                  {m.base ? ' · ' + m.base + '塁' : ''}
                </div>
                <strong>
                  {name(m.outId)} {m.otherPosition ? '⇄' : '→'} {name(m.inId)}
                </strong>
                <small>
                  {m.otherPosition
                    ? positionLabels[m.position] + ' ⇄ ' + positionLabels[m.otherPosition] + ' · '
                    : ''}
                  {m.reason}
                </small>
              </div>
              <span>{result}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** 打順は先発と交代後も同じスロット。試合終了時までの位置別アウトを表示。 */
export function FielderBox({ game }: { game: GameRecord }) {
  const changes = game.fielders!.changes;
  return (
    <>
      {(['away', 'home'] as const).map((side) => {
        const team = game.fixture.teams[side];
        return (
          <div key={side} className="r-table rt-box">
            <table>
              <caption>{team.name} · 野手出場記録</caption>
              <thead>
                <tr>
                  {[
                    '順',
                    '選手',
                    '起用',
                    '打席',
                    '打数',
                    '安打',
                    '本塁打',
                    '打点',
                    '得点',
                    '守備位置・回',
                  ].map((s) => (
                    <th key={s}>{s}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {team.lineup.flatMap((slot, index) => {
                  const entries = changes.filter(
                    (m) => m.side === side && m.slot === index && m.kind !== 'switch',
                  );
                  return [slot.playerId, ...entries.map((m) => m.inId)].map((id, i) => {
                    const b = game.result!.batting.find((p) => p.playerId === id)!;
                    const fielding = game.result!.fielding!.filter((l) => l.playerId === id);
                    return (
                      <tr key={id} data-reserve={i > 0}>
                        <td>{i ? '↳' : index + 1}</td>
                        <th>{playerName(game.fixture.players.find((p) => p.playerId === id)!)}</th>
                        <td>{i ? labels[entries[i - 1]!.kind] : '先発'}</td>
                        <td>{b.plateAppearances}</td>
                        <td>{b.atBats}</td>
                        <td>{b.hits}</td>
                        <td>{b.homeRuns}</td>
                        <td>{b.runsBattedIn}</td>
                        <td>{b.runs}</td>
                        <td>
                          {fielding
                            .map(
                              (f) => positionLabels[f.position] + ' ' + inningsText(f.fieldingOuts),
                            )
                            .join(' / ') ||
                            (slot.position === 'DH' && team.dh?.mode !== 'none' ? 'DH' : '—')}
                        </td>
                      </tr>
                    );
                  });
                })}
              </tbody>
            </table>
          </div>
        );
      })}
    </>
  );
}
