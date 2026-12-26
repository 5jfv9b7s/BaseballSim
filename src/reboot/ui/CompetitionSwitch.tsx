import type { Competition } from '../types.ts';
import './competition.css';

export const competitionNames = { first: '一軍', farm: '二軍' };
export function CompetitionSwitch({
  value,
  change,
  label,
}: {
  value: Competition;
  change: (value: Competition) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="rc-tier">
      {(['first', 'farm'] as const).map((level) => (
        <button
          type="button"
          key={level}
          aria-pressed={value === level}
          onClick={() => change(level)}
        >
          {competitionNames[level]}
        </button>
      ))}
    </div>
  );
}
