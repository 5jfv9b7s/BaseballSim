/** 0.9.2 試作。勝ち継投の前日球数と回頭時の交代判断。 */
export const reliefLoad = {
  version: 'relief-load-092-v1' as const,
  previousMaxPitches: 22,
  consecutiveMaxDays: 2,
  repeatLimitPercent: 82,
  shortOuting: 8,
  spareArms: 2,
  closeMargin: 3,
};
