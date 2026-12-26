import { useState } from 'react';
import { COMMON_ABILITIES, type CommonAbilityCode } from '../../players/abilities.ts';
import type { CareerPlayer } from '../types.ts';
import { StatsChart } from './StatsChart.tsx';
export const historyLabels = {
  initial: '初期値',
  seasonEnd: 'シーズン終了',
  aging: '年度更新',
  joined: '入団',
};
export function AbilityHistory({ p, date }: { p: CareerPlayer; date: string }) {
  const [code, setCode] = useState<CommonAbilityCode>(
    p.profile.primaryPosition === 'P' ? 'physical.stamina' : 'batting.contactVsRight',
  );
  const points = p.history.map((h, i) => ({
    key: `${h.date}/${i}`,
    label: `${h.date.slice(0, 4)}/${h.date.slice(5, 7)}/${h.date.slice(8)}`,
    value: h.abilities[code] / 1000,
    detail: `${(h.abilities[code] / 1000).toFixed(3)} ／ ${historyLabels[h.reason]}`,
  }));
  points.push({
    key: 'current',
    label: p.releasedOn ? '退団時' : p.retiredOn ? '引退時' : '現在',
    value: p.abilities[code].valueMilli / 1000,
    detail: `${(p.abilities[code].valueMilli / 1000).toFixed(3)} ／ ${p.retiredOn ?? p.releasedOn ?? date}の保持値`,
  });
  return (
    <section className="ra-ability-history" aria-label="能力推移">
      <h3>能力の歩み</h3>
      <label className="ra-chart-choice">
        推移する能力
        <select
          aria-label="推移する能力"
          value={code}
          onChange={(e) => setCode(e.target.value as CommonAbilityCode)}
        >
          {Object.entries(COMMON_ABILITIES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <StatsChart
        title={`${COMMON_ABILITIES[code]}の推移`}
        description="記録済みの節目と保持値。線は記録点を結んだものです。"
        points={points}
        maximum={120}
        unit="能力値（0〜120）"
        decimals={3}
      />
      <p className="ra-note">
        現在の上限 {Math.floor(p.abilities[code].ceilingMilli / 1000)} ／
        過去の全位置の習熟・上限・毎日の調子は、この履歴グラフに未収録です。
        R3の実出場位置の適性・習熟と試合前状態は、各試合の原記録に保持します。
      </p>
    </section>
  );
}
