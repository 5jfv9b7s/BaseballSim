import { useState } from 'react';
import type { CSSProperties } from 'react';
import { FIELD_POSITIONS, abilityRank, type FieldPosition } from '../../players/abilities.ts';
import type { CareerPlayer } from '../types.ts';
import { positionLabels } from './format.ts';
const locations: Record<FieldPosition, [number, number]> = {
  CF: [50, 14],
  LF: [17, 29],
  RF: [83, 29],
  SS: [33, 47],
  '2B': [67, 47],
  '3B': [15, 65],
  '1B': [85, 65],
  P: [50, 68],
  C: [50, 89],
};

export function DefenseSkills({ p }: { p: CareerPlayer }) {
  const [position, setPosition] = useState<FieldPosition>(
    p.profile.primaryPosition === 'DH' ? 'SS' : p.profile.primaryPosition,
  );
  const [mode, setMode] = useState<'aptitude' | 'familiarity'>('aptitude');
  const skill = p.development.positionSkills[position];
  return (
    <section className="ra-defense" aria-label="守備位置ごとの適性・習熟度">
      <h3>守備位置 · 適性と習熟</h3>
      <div className="rp-tabs" role="group" aria-label="守備位置図の表示">
        <button aria-pressed={mode === 'aptitude'} onClick={() => setMode('aptitude')}>
          適性
        </button>
        <button aria-pressed={mode === 'familiarity'} onClick={() => setMode('familiarity')}>
          習熟度
        </button>
      </div>
      <div className="ra-defense-board">
        <div className="ra-field" role="group" aria-label="守備位置を選択">
          <svg viewBox="0 0 300 300" aria-hidden="true">
            <path className="ra-field-grass" d="M150 280 L15 100 Q150 -60 285 100 Z" />
            <path className="ra-field-dirt" d="M150 275 L65 190 L150 105 L235 190 Z" />
            <path
              className="ra-field-lines"
              d="M150 280 L15 145 M150 280 L285 145 M150 265 L75 190 L150 115 L225 190 Z"
            />
          </svg>
          {FIELD_POSITIONS.map((code) => {
            const s = p.development.positionSkills[code];
            const value = mode === 'aptitude' ? s.aptitudeMilli : s.familiarity.valueMilli;
            return (
              <button
                key={code}
                aria-pressed={position === code}
                aria-label={`${positionLabels[code]} (${code}) の適性と習熟度`}
                onClick={() => setPosition(code)}
                style={
                  {
                    '--field-x': `${locations[code][0]}%`,
                    '--field-y': `${locations[code][1]}%`,
                  } as CSSProperties
                }
              >
                <b>{positionLabels[code]}</b>
                <span>
                  {Math.floor(value / 1000)}
                  <em className="rp-rank" data-rank={abilityRank(value)}>
                    {abilityRank(value)}
                  </em>
                </span>
              </button>
            );
          })}
        </div>
        <div className="ra-position-detail">
          <h4>
            {positionLabels[position]} ({position})
          </h4>
          <dl>
            <div>
              <dt>適性</dt>
              <dd>
                {Math.floor(skill.aptitudeMilli / 1000)} <small>/ 120</small>
              </dd>
              <meter
                min="0"
                max="120000"
                value={skill.aptitudeMilli}
                aria-label={`${position}の守備適性`}
              />
            </div>
            <div>
              <dt>習熟度</dt>
              <dd>
                {Math.floor(skill.familiarity.valueMilli / 1000)}{' '}
                <small>/ 上限 {Math.floor(skill.familiarity.ceilingMilli / 1000)}</small>
              </dd>
              <meter
                min="0"
                max="120000"
                value={skill.familiarity.valueMilli}
                aria-label={`${position}の守備習熟度`}
              />
            </div>
          </dl>
          <p>適性は位置への向きやすさ。習熟度はその位置での慣れ・経験です。</p>
          <p>基礎守備能力は上の5項目。DHは守備位置の習熟を持ちません。</p>
        </div>
      </div>
      <div className="r-table ra-scroll">
        <table>
          <caption>全9位置の保存値 · 0〜120</caption>
          <thead>
            <tr>
              <th>位置</th>
              <th>適性</th>
              <th>習熟度</th>
              <th>習熟上限</th>
            </tr>
          </thead>
          <tbody>
            {FIELD_POSITIONS.map((code) => {
              const s = p.development.positionSkills[code];
              return (
                <tr key={code} data-own={position === code}>
                  <th>
                    {positionLabels[code]} ({code})
                  </th>
                  <td>{Math.floor(s.aptitudeMilli / 1000)}</td>
                  <td>{Math.floor(s.familiarity.valueMilli / 1000)}</td>
                  <td>{Math.floor(s.familiarity.ceilingMilli / 1000)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="ra-pitching-aptitudes">
        <div>
          <span>先発適性</span>
          <b>{Math.floor(p.development.pitchingAptitudes.starterMilli / 1000)}</b>
          <meter
            min="0"
            max="120000"
            value={p.development.pitchingAptitudes.starterMilli}
            aria-label="先発適性"
          />
        </div>
        <div>
          <span>救援適性</span>
          <b>{Math.floor(p.development.pitchingAptitudes.relieverMilli / 1000)}</b>
          <meter
            min="0"
            max="120000"
            value={p.development.pitchingAptitudes.relieverMilli}
            aria-label="救援適性"
          />
        </div>
      </div>
    </section>
  );
}
