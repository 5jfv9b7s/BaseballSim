/** 新規の通常日程にだけ固定する引退・残留交渉の試作係数。 */
export const retirementRules = {
  version: 'retirement-v2' as const,
  years: 3,
  minYears: 2,
  youngUntil: 25,
  seriousDays: 90,
  repeatedDays: 60,
  youngInjury: 0.1,
  youngDecline: 0.1,
  minorInjury: 0.2,
  baseStay: 0.62,
  activeBonus: 0.25,
  riskPenalty: 0.55,
  minStay: 0.05,
  maxStay: 0.9,
  cpuActive: 0.55,
};
