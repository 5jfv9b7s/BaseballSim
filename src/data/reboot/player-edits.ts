import type { CareerPlayer } from '../../reboot/types.ts';
import type { CommonAbilityCode } from '../../players/abilities.ts';
import type { Ability, PitchRepertoire } from '../../engine/types.ts';

/** 個人だけ変更する入力。IDは固定し、未指定の値はテンプレート生成を使う。 */
export const playerEdits: Record<
  string,
  {
    familyName?: string;
    givenName?: string;
    birthDate?: string;
    abilities?: Partial<Record<CommonAbilityCode, Ability>>;
    positionSkills?: Partial<CareerPlayer['development']['positionSkills']>;
    pitches?: PitchRepertoire[];
  }
> = {};
