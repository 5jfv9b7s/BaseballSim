import { useState } from 'react';
import type { Career, CareerPlayer } from '../types.ts';
import { PITCH_TYPES } from '../../data/pitch-types/index.ts';
import { pitchMovement } from '../../engine/pitch-movement.ts';

export function PitchMap({ p, c }: { p: CareerPlayer; c: Career }) {
  const [selected, pick] = useState('');
  const rows = p.pitches
    .map((pitch) => {
      const delivery =
        pitch.delivery ??
        c.pitchProfiles.profiles.find((v) => v.code === pitch.pitchTypeCode)?.delivery;
      const speed = pitch.velocity.typicalCentiKph;
      if (!delivery || !speed) return null;
      const { horizontalBreakMm: x, verticalBreakMm: y } = pitchMovement(
        delivery,
        delivery.spinRateRpm,
        speed,
        p.throwingHand,
        c.pitchProfiles.movement,
      );
      return {
        x,
        y,
        id: pitch.pitchId,
        label: PITCH_TYPES[pitch.pitchTypeCode].name,
        speed,
        control: pitch.control.valueMilli,
        repeat: pitch.repeatability.valueMilli,
        max: pitch.velocity.maxCentiKph,
      };
    })
    .filter((r) => r !== null);
  const current = rows.find((v) => v.id === selected) ?? rows[0];
  if (!current) return <p>変化量 —</p>;
  const range = Math.max(
    100,
    ...rows.map((r) => Math.ceil(Math.max(Math.abs(r.x), Math.abs(r.y)) / 100) * 100),
  );
  return (
    <section className="ux-pitch" aria-label="個別球種の変化図">
      <h3>
        持ち球 <small>捕手視点 · 標準球速でのモデル値</small>
      </h3>
      <div>
        <svg
          role="img"
          aria-label={current.label + ' 横 ' + current.x + ' mm 縦 ' + current.y + ' mm'}
          viewBox="-125 -125 250 250"
        >
          <g stroke="#53819b" fill="none">
            <circle r="100" />
            <circle r="50" strokeDasharray="3 5" />
            <path d="M-103 0H103 M0 -103V103" />
          </g>
          <text x="0" y="-107" textAnchor="middle" fill="#c7e9fc" fontSize="14">
            +{range / 10} cm
          </text>
          {rows.map((r, i) => {
            const x = (r.x / range) * 100,
              y = (-r.y / range) * 100,
              active = r === current;
            return (
              <g key={r.id} onClick={() => pick(r.id)} opacity={active ? 1 : 0.72}>
                <line
                  x2={x}
                  y2={y}
                  stroke={active ? '#ffcf77' : '#66daca'}
                  strokeWidth={active ? 4 : 2}
                />
                <circle cx={x} cy={y} r="11" fill={active ? '#ffcf77' : '#91e0ec'} />
                <text fontSize="14" fontWeight="bold" textAnchor="middle" x={x} y={y + 5}>
                  {i + 1}
                </text>
              </g>
            );
          })}
        </svg>
        <div>
          {rows.map((r, i) => (
            <button key={r.id} aria-pressed={r === current} onClick={() => pick(r.id)}>
              <span>
                {i + 1}　{r.label}
              </span>
              <b>{(r.speed / 100).toFixed(1)} km/h</b>
            </button>
          ))}
        </div>
      </div>
      <p aria-live="polite">
        <b>{current.label}</b>　横 {current.x / 10} cm　縦 {current.y / 10} cm　最高{' '}
        {current.max / 100} km/h
        <br />
        制球 {Math.floor(current.control / 1000)}　再現性 {Math.floor(current.repeat / 1000)}　
        <small>無回転比 · 右と上が正</small>
      </p>
    </section>
  );
}
