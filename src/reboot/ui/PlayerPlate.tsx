import type { CareerPlayer } from '../types.ts';
import type { Position } from '../../game/types.ts';
import { playerName, positionLabels, battingHandLabel } from './format.ts';

/** 名前・守備位置・打席を同じ並びで示す。色だけで役割を区別しない。 */
export function PositionBadge({ position }: { position: Position }) {
  const group =
    position === 'P'
      ? 'pitcher'
      : position === 'C'
        ? 'catcher'
        : ['LF', 'CF', 'RF'].includes(position)
          ? 'outfield'
          : position === 'DH'
            ? 'dh'
            : 'infield';
  return (
    <span
      className="rp-position"
      data-group={group}
      title={`${positionLabels[position]} (${position})`}
    >
      {positionLabels[position]}
    </span>
  );
}

export function PlayerPlate({
  p,
  position = p.profile.primaryPosition,
  selected,
  action = 'の情報',
  disabled,
  onSelect,
}: {
  p: CareerPlayer;
  position?: Position;
  selected: boolean;
  action?: string;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      className="rp-plate"
      aria-pressed={selected}
      disabled={disabled}
      aria-label={`${playerName(p)}${action}`}
      onClick={onSelect}
    >
      <PositionBadge position={position} />
      <b>{playerName(p)}</b>
      <span className="rp-hand">{battingHandLabel(p.battingHand)}打</span>
    </button>
  );
}
