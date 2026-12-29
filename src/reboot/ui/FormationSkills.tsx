import { PITCH_TYPES } from '../../data/pitch-types/index.ts';
import type { CareerPlayer, CareerClub } from '../types.ts';
import { positionLabels, throwingHandLabel, battingHandLabel } from './format.ts';
import './formation-skills.css';

const rating = (n: number) => Math.floor(n / 1000);
const positions = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'P'] as const;

/** 編成中の比較用。選択中の仮配置と主位置を分け、保存内の個人値だけを表示する。 */
export function FormationSkills({
  p,
  position,
  asBatter = false,
}: {
  p: CareerPlayer;
  asBatter?: boolean;
  position?: CareerClub['lineup'][number]['position'];
}) {
  const primary = p.profile.primaryPosition;
  const pitcher = !!p.pitches.length && !asBatter;
  return (
    <section className="rf-skills" aria-label={pitcher ? '投手の持ち球' : '野手の守備情報'}>
      <header>
        <strong>
          {pitcher ? `持ち球 · ${p.pitches.length}球種` : `主位置 ${positionLabels[primary]}`}
        </strong>
        {!pitcher && position && <span>配置 {positionLabels[position]}</span>}
        <span>
          {throwingHandLabel(p.throwingHand)}投{battingHandLabel(p.battingHand)}打
        </span>
      </header>
      {pitcher ? (
        <div className="rf-repertoire">
          {p.pitches.map((pitch) => (
            <div key={pitch.pitchId} data-pitch={pitch.pitchId}>
              <div>
                <strong>{PITCH_TYPES[pitch.pitchTypeCode].name}</strong>
                <span>
                  {(pitch.velocity.typicalCentiKph / 100).toFixed(1)} <small>km/h</small>
                </span>
              </div>
              <div>
                <span>最高 {(pitch.velocity.maxCentiKph / 100).toFixed(1)}</span>
                <span>
                  制球 <b>{rating(pitch.control.valueMilli)}</b>
                </span>
                <span>
                  再現性 <b>{rating(pitch.repeatability.valueMilli)}</b>
                </span>
                <span>習得 {rating(pitch.acquisitionProgressMilli)}%</span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="rf-glove">
            <span>
              範囲 <b>{rating(p.abilities['fielding.range'].valueMilli)}</b>
            </span>
            <span>
              捕球 <b>{rating(p.abilities['fielding.catching'].valueMilli)}</b>
            </span>
            <span>
              肩力 <b>{rating(p.abilities['fielding.armStrength'].valueMilli)}</b>
            </span>
            <span>
              送球 <b>{rating(p.abilities['fielding.throwing'].valueMilli)}</b>
            </span>
            <span>
              位置取り <b>{rating(p.abilities['fielding.positioning'].valueMilli)}</b>
            </span>
          </div>
          <table aria-label="守備位置ごとの適性と習熟">
            <thead>
              <tr>
                <th>位置</th>
                <th>適性</th>
                <th>習熟度</th>
                <th>上限</th>
              </tr>
            </thead>
            <tbody>
              {positions.map((pos) => {
                const s = p.development.positionSkills[pos];
                return (
                  <tr key={pos} data-position={pos} data-assigned={position === pos}>
                    <th>
                      {positionLabels[pos]}
                      {primary === pos && <small> 主</small>}
                    </th>
                    <td>{rating(s.aptitudeMilli)}</td>
                    <td>
                      <span className="rf-familiarity">
                        <meter
                          min="0"
                          max="120000"
                          value={s.familiarity.valueMilli}
                          aria-label={positionLabels[pos] + 'の習熟度'}
                        />
                        {rating(s.familiarity.valueMilli)}
                      </span>
                    </td>
                    <td>{rating(s.familiarity.ceilingMilli)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {(primary === 'C' || position === 'C') && (
            <div className="rf-glove">
              <span>配球 {rating(p.abilities['catching.gameCalling'].valueMilli)}</span>
              <span>ブロッキング {rating(p.abilities['catching.blocking'].valueMilli)}</span>
              <span>フレーミング {rating(p.abilities['catching.framing'].valueMilli)}</span>
            </div>
          )}
        </>
      )}
    </section>
  );
}
