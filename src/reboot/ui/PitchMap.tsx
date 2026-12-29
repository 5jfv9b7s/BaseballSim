import { useState } from 'react';
import type { CareerPlayer } from '../types.ts';
import { pitchNames, type PitchTypeCode } from '../../data/pitch-types/index.ts';

// 投手から見た方向。物理変化・回転軸から推定しない。
export function direction(code: PitchTypeCode, left: boolean) {
  const bucket = ['fastball', 'gyroBall'].includes(code)
    ? 0
    : ['slider', 'cutter', 'sweeper', 'fastSlider', 'massura', 'slutter', 'slowSlider'].includes(
          code,
        )
      ? 1
      : ['curve', 'knuckleCurve', 'slowCurve', 'powerCurve', 'sweepingCurve', 'slurve'].includes(
            code,
          )
        ? 2
        : ['shuuto', 'naturalShuuto', 'oneSeamer', 'twoSeamer'].includes(code)
          ? 5
          : ['sinker', 'screwBall', 'circleChange', 'sinkingFastball', 'sinkingSplitter'].includes(
                code,
              )
            ? 4
            : 3;
  return left && bucket ? 6 - bucket : bucket;
}
const arrows = ['●', '←', '↙', '↓', '↘', '→'];
export function PitchMap({ p }: { p: CareerPlayer }) {
  const [selected, pick] = useState('');
  const active = p.pitches.find((x) => x.pitchId === selected) ?? p.pitches[0];
  if (!active) return null;
  return (
    <section className="arsenal" aria-label="持ち球の方向図">
      <header>
        <b>持ち球　{p.pitches.length}種</b>
        <small>投手視点 ・ {p.throwingHand === 'L' ? '左' : '右'}投</small>
      </header>
      <div className="pitch-compass">
        {[1, 0, 5, 2, 3, 4].map((k) => (
          <div key={k} data-way={k}>
            {p.pitches
              .filter((r) => direction(r.pitchTypeCode, p.throwingHand === 'L') === k)
              .map((r) => (
                <button key={r.pitchId} aria-pressed={active === r} onClick={() => pick(r.pitchId)}>
                  <span>
                    {arrows[k]} {pitchNames[r.pitchTypeCode]}
                  </span>
                  <b>{(r.velocity.typicalCentiKph / 100).toFixed(1)}</b>
                </button>
              ))}
          </div>
        ))}
      </div>
      <div className="pitch-ratings">
        <strong>{pitchNames[active.pitchTypeCode]}</strong>
        <span>最高 {(active.velocity.maxCentiKph / 100).toFixed(1)} km/h</span>
      </div>
      {(
        [
          ['習得', active.acquisitionProgressMilli, 100],
          ['制球', active.control.valueMilli, 120],
          ['再現性', active.repeatability.valueMilli, 120],
        ] as const
      ).map(([label, v, max]) => (
        <div className="pitch-grade" key={label}>
          <span>{label}</span>
          <meter max={max} value={v / 1000} />
          <b>
            {Math.floor(v / 1000)}
            {max === 100 ? '%' : ''}
          </b>
        </div>
      ))}
    </section>
  );
}
