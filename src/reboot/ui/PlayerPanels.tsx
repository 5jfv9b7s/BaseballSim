import { COMMON_ABILITIES, abilityRank, type CommonAbilityCode } from '../../players/abilities.ts';
import type { CareerPlayer } from '../types.ts';

export type PlayerInfoTab = 'abilities' | 'stats' | 'development';
const labels: [PlayerInfoTab, string][] = [
  ['abilities', '能力'],
  ['stats', '成績'],
  ['development', '状態・成長'],
];

export function PlayerInfoTabs({
  value,
  onChange,
}: {
  value: PlayerInfoTab;
  onChange: (tab: PlayerInfoTab) => void;
}) {
  return (
    <div className="rp-tabs" role="group" aria-label="選手情報の切替">
      {labels.map(([tab, label]) => (
        <button key={tab} aria-pressed={value === tab} onClick={() => onChange(tab)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function AbilityGrid({
  p,
  codes = Object.keys(COMMON_ABILITIES) as CommonAbilityCode[],
}: {
  p: CareerPlayer;
  codes?: readonly CommonAbilityCode[];
}) {
  return (
    <div className="r-abilities">
      {codes.map((code) => {
        const a = p.abilities[code];
        const rank = abilityRank(a.valueMilli);
        return (
          <div key={code}>
            <span>{COMMON_ABILITIES[code]}</span>
            <b>
              <em className="rp-rank" data-rank={rank}>
                {rank}
              </em>{' '}
              {Math.floor(a.valueMilli / 1000)}
            </b>
            <meter min="0" max="120000" value={a.valueMilli} aria-label={COMMON_ABILITIES[code]} />
            <small>上限 {Math.floor(a.ceilingMilli / 1000)}</small>
          </div>
        );
      })}
    </div>
  );
}

export function PlayerCondition({
  p,
  condition,
  boundaries = [20000, 40000, 60000, 80000],
}: {
  p: CareerPlayer;
  condition?: number;
  boundaries?: number[];
}) {
  return (
    <div className="r-state">
      {condition !== undefined && (
        <span>
          調子{' '}
          <b>
            {
              ['絶不調', '不調', '普通', '好調', '絶好調'][
                boundaries.filter((v) => condition >= v).length
              ]
            }
          </b>
          <meter min="0" max="100000" value={condition} aria-label="調子" />
        </span>
      )}
      <span>
        体力{' '}
        <b>
          {Math.floor(p.energyMilli / 1000)}
          <small> / 100</small>
        </b>
        <meter min="0" max="100000" value={p.energyMilli} aria-label="体力" />
      </span>
      <span>
        疲労{' '}
        <b>
          {Math.floor(p.fatigueMilli / 1000)}
          <small> / 100</small>
        </b>
        <meter min="0" max="100000" value={p.fatigueMilli} aria-label="疲労" />
      </span>
    </div>
  );
}
