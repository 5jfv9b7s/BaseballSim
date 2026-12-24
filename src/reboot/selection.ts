import type { CareerClub, CareerPlayer, UsagePlayer } from './types.ts';
import type { SelectionConfig } from '../../config/reboot/pennant.ts';

export type BatPosition = CareerClub['lineup'][number]['position'];
type Hand = CareerPlayer['throwingHand'] | null;
export type Role = BatPosition | 'starter' | 'reliever';

// 采配に使う比較値だけを計算する。日次の補正・試合の基礎能力とは独立。
export function battingValue(p: CareerPlayer, hand: Hand) {
  const a = p.abilities;
  const against = (side: 'Left' | 'Right') =>
    (a[`batting.contactVs${side}`].valueMilli * 4 +
      a[`batting.powerVs${side}`].valueMilli * 3 +
      a['batting.plateDiscipline'].valueMilli) /
    8;
  if (hand === null) return (against('Left') + against('Right')) / 2;
  return against(hand === 'L' ? 'Left' : 'Right');
}

export function defenseValue(p: CareerPlayer, pos: Exclude<BatPosition, 'DH'>) {
  const a = p.abilities;
  const skill = p.development.positionSkills[pos];
  const range = a['fielding.range'].valueMilli;
  const hands = a['fielding.catching'].valueMilli;
  const arm = (a['fielding.armStrength'].valueMilli + a['fielding.throwing'].valueMilli) / 2;
  const judgment = a['fielding.positioning'].valueMilli;
  const speed = a['running.speed'].valueMilli;
  let base: number;
  switch (pos) {
    case 'C':
      base =
        (hands * 2 +
          arm * 2 +
          a['catching.blocking'].valueMilli * 2 +
          a['catching.gameCalling'].valueMilli +
          a['catching.framing'].valueMilli) /
        8;
      break;
    case '1B':
      base = (hands * 4 + range + arm + judgment) / 7;
      break;
    case '3B':
      base = (hands * 2 + range + arm * 3 + judgment) / 7;
      break;
    case 'SS':
    case '2B':
      base =
        (range * 3 + hands * 2 + arm * (pos === 'SS' ? 2 : 1) + judgment) / (pos === 'SS' ? 8 : 7);
      break;
    default:
      base =
        (range * 3 + speed * 2 + hands + judgment + arm * (pos === 'RF' ? 2 : 1)) /
        (pos === 'RF' ? 9 : 8);
  }
  return (base * 5 + skill.aptitudeMilli * 2 + skill.familiarity.valueMilli * 3) / 10;
}

export function fielderValue(p: CareerPlayer, pos: BatPosition, hand: Hand) {
  const bat = battingValue(p, hand);
  if (pos === 'DH') return bat;
  const weight = pos === 'C' || pos === 'SS' || pos === 'CF' || pos === '2B' ? 5 : 3;
  return (bat * (10 - weight) + defenseValue(p, pos) * weight) / 10;
}

export function pitcherValue(p: CareerPlayer, starter: boolean, cfg: SelectionConfig) {
  const a = p.abilities;
  const aptitude = p.development.pitchingAptitudes;
  // 球速は最速の常用球で評価。遅い変化球があること自体を減点しない。
  const quality = p.pitches
    .map(
      (pitch) =>
        (pitch.control.valueMilli * 2 +
          pitch.repeatability.valueMilli * 2 +
          pitch.acquisitionProgressMilli) /
        5,
    )
    .sort((a, b) => b - a);
  const speed = Math.max(0, ...p.pitches.map((pitch) => pitch.velocity.typicalCentiKph));
  const velocity = Math.max(0, Math.min(120000, (speed - 10000) * 16));
  const best = quality[0] ?? 0;
  const depth = starter ? ((quality[1] ?? 0) + (quality[2] ?? 0)) / 2 : (quality[1] ?? 0);
  const physical = starter ? a['physical.stamina'].valueMilli : a['physical.recovery'].valueMilli;
  const role = starter ? aptitude.starterMilli : aptitude.relieverMilli;
  const technique = (a['pitching.quickDelivery'].valueMilli + a['pitching.pickoff'].valueMilli) / 2;
  return (
    (role * 3 +
      physical * 3 +
      technique +
      velocity +
      best * cfg.pitchQualityWeight +
      depth * cfg.pitchDepthWeight) /
    (8 + cfg.pitchQualityWeight + cfg.pitchDepthWeight)
  );
}

export function dailyAdjustment(p: CareerPlayer, u: UsagePlayer, cfg: SelectionConfig) {
  return (
    ((p.energyMilli - 100000) * cfg.dailyEnergyMilli -
      p.fatigueMilli * cfg.dailyFatigueMilli +
      (u.condition.conditionMilli - 50000) * cfg.dailyConditionMilli) /
    100000
  );
}

/** 長方形の割当問題。特定の守備枠だけを先に埋めて、別の枠の唯一の候補を奪わない。 */
export function assignRoles<T>(
  roles: readonly T[],
  candidates: CareerPlayer[],
  score: (p: CareerPlayer, role: T) => number,
): CareerPlayer[] {
  const n = roles.length,
    m = candidates.length;
  if (n > m) throw new Error('起用可能な選手が不足しています。編成を確認してください。');
  const cost = roles.map((role) => candidates.map((p) => -Math.round(score(p, role))));
  // Hungarian法。列0は増加路の起点。同点は入力順。
  const rowPrice = new Float64Array(n + 1),
    colPrice = new Float64Array(m + 1);
  const match = new Int32Array(m + 1),
    previous = new Int32Array(m + 1);
  for (let row = 1; row <= n; row++) {
    match[0] = row;
    const min = new Float64Array(m + 1).fill(Infinity);
    const visited = new Set<number>();
    let col = 0;
    do {
      visited.add(col);
      const i = match[col]!;
      let step = Infinity,
        next = 0;
      for (let j = 1; j <= m; j++) {
        if (visited.has(j)) continue;
        const value = cost[i - 1]![j - 1]! - rowPrice[i]! - colPrice[j]!;
        if (value < min[j]!) {
          min[j] = value;
          previous[j] = col;
        }
        if (min[j]! < step) {
          step = min[j]!;
          next = j;
        }
      }
      if (!Number.isFinite(step)) throw new Error('選手の比較値が不正です。');
      for (let j = 0; j <= m; j++) {
        if (visited.has(j)) {
          rowPrice[match[j]!]! += step;
          colPrice[j]! -= step;
        } else min[j]! -= step;
      }
      col = next;
    } while (match[col]);
    do {
      const prev = previous[col]!;
      match[col] = match[prev]!;
      col = prev;
    } while (col);
  }
  const chosen = new Array<CareerPlayer>(n);
  for (let col = 1; col <= m; col++) if (match[col]) chosen[match[col]! - 1] = candidates[col - 1]!;
  return chosen;
}
