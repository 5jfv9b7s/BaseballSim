import type { CareerPlayer } from '../types.ts';

export const playerName = (p: Pick<CareerPlayer, 'familyName' | 'givenName'>) =>
  p.familyName + ' ' + p.givenName;
export const money = (n: number) => n.toLocaleString('ja-JP') + '円';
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
export function playerAge(p: CareerPlayer, date: string) {
  return (
    Number(date.slice(0, 4)) -
    Number(p.profile.birthDate.slice(0, 4)) -
    Number(date.slice(5) < p.profile.birthDate.slice(5))
  );
}
