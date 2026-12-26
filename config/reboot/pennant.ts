import { farmConfig } from './farm.ts';
import { substitutionConfig } from './substitutions.ts';
import { prototypeRules } from './prototype.ts';

/** R3通常日程の試作条件。実在球団の名簿・NPBの制度の完全再現ではない。 */
export const pennantV2Config = {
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
/** v3の試作。旧保存は旧式・旧設定のまま使う。 */
export const pennantV3Config = {
  ...pennantV2Config,
  version: 'reboot-pennant-v3' as const,
  // 野手は1試合で疲労+4500、日次回復-3000。投手は従来の出場＋球数負荷。
  batterEnergyUseMilli: 13_500,
  // 18歳野手は初期名簿の同型選手から2年分の基礎成長相当を引き、個人差を加える。
  rookieBatterGapMilli: 4_000,
  // 非出場野手の基礎ノック。守備練習中は通常の練習分も加算する。
  reservePracticeMilli: 50,
};

/** 通常v4。登録は中期の戦力比較、当日選考は相手と健康状態を含めた比較。 */
export const pennantV4Config = {
  ...pennantV3Config,
  version: 'reboot-pennant-v4' as const,
  reviewDays: 14,
  registrationMarginMilli: 4_000,
  slumpThresholdMilli: 30_000,
  slumpWindowDays: 28,
  slumpDays: 21,
  slumpPenaltyMilli: 9_000,
  // 一軍内の日替わり選考だけに使う。満点差をRatingMilliに換算。
  dailyEnergyMilli: 12_000,
  dailyFatigueMilli: 15_000,
  dailyConditionMilli: 16_000,
  // 二番手以下の守備枠も評価する。重みは選考用で試合能力値には足さない。
  minimumPositionMilli: 50_000,
  pitchQualityWeight: 5,
  pitchDepthWeight: 2,
};

export const pennantV5Config = {
  ...pennantV4Config,
  version: 'reboot-pennant-v5' as const,
  substitutions: substitutionConfig,
};
export const pennantConfig = {
  ...pennantV5Config,
  version: 'reboot-pennant-v6' as const,
  farm: farmConfig,
};
export type SelectionConfig =
  typeof pennantV4Config | typeof pennantV5Config | typeof pennantConfig;
export function usesSubstitutions(
  config?: PennantConfig,
): config is typeof pennantV5Config | typeof pennantConfig {
  return config?.version === 'reboot-pennant-v5' || config?.version === 'reboot-pennant-v6';
}
export function usesSelection(config?: PennantConfig): config is SelectionConfig {
  return config?.version === 'reboot-pennant-v4' || usesSubstitutions(config);
}
export function usesFielderWorkload(
  config?: PennantConfig,
): config is typeof pennantV3Config | SelectionConfig {
  return config?.version === 'reboot-pennant-v3' || usesSelection(config);
}

export type PennantConfig =
  | (Omit<typeof pennantV2Config, 'version'> & {
      version: 'reboot-pennant-v1' | 'reboot-pennant-v2';
    })
  | typeof pennantV3Config
  | SelectionConfig;

export function usesAnnualGrowth(config?: PennantConfig) {
  return config?.version === 'reboot-pennant-v2' || usesFielderWorkload(config);
}

export const pennantRules = {
  ...prototypeRules,
  version: 'reboot-rules-v2' as const,
  // 人数の拡張に合わせた仮の経済。年俸・成績係数は元のモデルを維持。
  initialCashYen: 300_000_000,
  annualBaseRevenueYen: 100_000_000,
};
