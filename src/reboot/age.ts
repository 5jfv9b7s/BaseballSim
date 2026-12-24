import type { CareerPlayer } from './types.ts';

/** ゲーム内の指定日時点での満年齢。 */
export function ageOn(p: CareerPlayer, date: string): number {
  return (
    Number(date.slice(0, 4)) -
    Number(p.profile.birthDate.slice(0, 4)) -
    Number(date.slice(5) < p.profile.birthDate.slice(5))
  );
}
