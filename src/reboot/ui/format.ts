import type { CareerPlayer } from '../types.ts';

export const playerName = (p: Pick<CareerPlayer, 'familyName' | 'givenName'>) =>
  p.familyName + ' ' + p.givenName;
// 保存は整数の円。万円表示は小数4桁まで保持し、小数の乗算誤差を避ける。
export function salaryText(yen: number) {
  const digits = String(Math.abs(yen)).padStart(5, '0');
  const fraction = digits.slice(-4).replace(/0+$/, '');
  return (yen < 0 ? '-' : '') + digits.slice(0, -4) + (fraction ? '.' + fraction : '');
}
export function salaryToYen(input: string) {
  const match = /^(0|[1-9][0-9]*)(?:\.([0-9]{1,4}))?$/.exec(input.normalize('NFKC').trim());
  if (!match) return NaN;
  const yen = Number(match[1] + (match[2] ?? '').padEnd(4, '0'));
  return Number.isSafeInteger(yen) ? yen : NaN;
}
export function money(yen: number) {
  if (!Number.isSafeInteger(yen)) return '—';
  const [integer, fraction] = salaryText(yen).split('.');
  return Number(integer).toLocaleString('ja-JP') + (fraction ? '.' + fraction : '') + '万円';
}
export const trainingLabels = { batting: '打撃', pitching: '投球', fielding: '守備', rest: '休養' };

export const positionLabels = {
  P: '投',
  C: '捕',
  '1B': '一',
  '2B': '二',
  '3B': '三',
  SS: '遊',
  LF: '左',
  CF: '中',
  RF: '右',
  DH: 'DH',
} as const;
export const throwingHandLabel = (hand: CareerPlayer['throwingHand']) =>
  hand === 'R' ? '右' : '左';
export const battingHandLabel = (hand: CareerPlayer['battingHand']) =>
  ({ R: '右', L: '左', S: '両' })[hand];
/** 実時刻ではなく、世界の日付と生年月日から満年齢を表示する。 */
export { ageOn as playerAge } from '../age.ts';
