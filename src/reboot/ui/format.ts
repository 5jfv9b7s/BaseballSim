import type { CareerPlayer } from '../types.ts';

export const playerName = (p: Pick<CareerPlayer, 'familyName' | 'givenName'>) =>
  p.familyName + ' ' + p.givenName;
export const money = (n: number) => n.toLocaleString('ja-JP') + '円';
export const trainingLabels = { batting: '打撃', pitching: '投球', fielding: '守備', rest: '休養' };
