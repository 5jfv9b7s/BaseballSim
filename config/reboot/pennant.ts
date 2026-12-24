import { prototypeRules } from './prototype.ts';

/** R3通常日程の試作条件。実在球団の名簿・NPBの制度の完全再現ではない。 */
export const pennantConfig = {
  version: 'reboot-pennant-v2' as const,
  // 成長機会を短縮日程から暦日へ移した際の膨張を防ぐ年間の基礎予算。
  // 才能・向上心・練習の既存倍率を掛ける前のmilli/年。校正済みの値ではない。
  annualGrowthBudgetMilli: 2_000,
  rosterSize: 70,
  pitchersPerClub: 35,
  firstBatters: 16,
  firstPitchers: 15,
  rotationSize: 6,
  leagueGamesPerOpponent: 25,
  interleagueGamesPerOpponent: 3,
  playingDaysPerWeek: 6,
  starterRestDays: 5,
  // 怪我は試合出場者だけに、独立乱数で日末に判定。翌日から復帰日未満まで出場不可。
  injuryBaseChance: 0.001,
  injuryFatigueChance: 0.003,
  injuryMinimumDays: 3,
  injuryMaximumDays: 21,
  aiFieldingTargetMilli: 50_000,
  aiEnergyWeight: 1,
  aiFatigueWeight: 1,
  aiConditionWeight: 1,
  aiPitchStaminaWeight: 1,
  aiRoleAptitudeWeight: 1,
  // 6/1生まれの生年を決める年末年齢。4/1開幕時は誕生日前なので1歳若い。
  initialAgeMinimum: 18,
  initialAgeRange: 20,
  rosterVariationMilli: 6_000,
  farmFamiliarityGainMilli: 50,
  // 習熟0でも基礎守備の70%を残す。適性は習熟速度に作用し、重ねて減衰させない。
  positionExperienceFloorPermille: 700,
};
export type PennantConfig = {
  [K in keyof typeof pennantConfig]: K extends 'version'
    ? 'reboot-pennant-v1' | 'reboot-pennant-v2'
    : number;
};
export const pennantRules = {
  ...prototypeRules,
  version: 'reboot-rules-v2' as const,
  // 人数の拡張に合わせた仮の経済。年俸・成績係数は元のモデルを維持。
  initialCashYen: 300_000_000,
  annualBaseRevenueYen: 100_000_000,
};
