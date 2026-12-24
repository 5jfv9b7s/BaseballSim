import type { ConditionConfig } from '../../src/world/condition-types.ts';

/** R2起用試作。単位は日・球・RatingMilli。正式制度・校正済み係数ではない。 */
export const managementConfig = {
  version: 'reboot-usage-v1' as const,
  initialConditionSpreadMilli: 30000,
  firstLimit: 31,
  benchLimit: 26,
  reentryDays: 10,
  starterRestDays: 2,
  starterMinEnergyMilli: 35000,
  starterMaxFatigueMilli: 70000,
  restEnergyMilli: 50000,
  restFatigueMilli: 45000,
  restConditionMilli: 20000,
  reliefMaxFatigueMilli: 85000,
  reliefMinEnergyMilli: 15000,
  preferredConsecutiveReliefDays: 2,
  starterBasePitches: 95,
  reliefBasePitches: 32,
  minimumStarterPitches: 40,
  minimumReliefPitches: 15,
  capacityBasePermille: 650,
  aptitudeBasePermille: 750,
  energyBasePermille: 650,
  conditionSwingPermille: 50,
  battingAbilityWeight: 3,
  fieldingAbilityWeight: 2,
  aptitudeWeight: 1,
  familiarityWeight: 2,
  familiarityGainMilli: 100,
  familiarityAptitudeWeightMilli: 150,
};
export type ManagementConfig = {
  [K in keyof typeof managementConfig]: K extends 'version' ? 'reboot-usage-v1' : number;
};
/** 既存condition-smooth-v1の係数を開始時に複製する。 */
export { conditionConfig } from '../condition.ts';
export type { ConditionConfig };
