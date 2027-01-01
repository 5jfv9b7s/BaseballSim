import { validateMatchConfig } from '../game/config.ts';
import type { Career } from './types.ts';
import { balanceRules, balanceRules925 } from '../../config/reboot/balance.ts';
/** 通常新規開始時だけ。保存のロードと年度更新では再適用しない。 */
export function enableBalance(c: Career, rules: NonNullable<Career['balance']> = balanceRules) {
  if (
    c.balance ||
    !c.draftConfig ||
    !c.market ||
    !c.annual ||
    !c.pennant ||
    !c.management ||
    c.archives.length ||
    c.season.dayIndex ||
    c.cycle
  )
    throw new Error('新規の通常日程専用です。');
  const r = structuredClone(rules);
  c.balance = r;
  Object.assign(c.management.config, r.usage);
  Object.assign(c.annual.steal, r.steal);
  c.rules = {
    ...c.rules,
    annualDeclineMilli: r.growth.annualDecline,
    growthChanceMinimum: r.growth.ambitionFloor,
    growthChanceAmbitionWeight: 1 - r.growth.ambitionFloor,
    annualBaseRevenueYen: r.finance.annualBase,
    homeGameRevenueYen: r.finance.gate,
  };
  c.pennant.config.annualGrowthBudgetMilli = r.growth.annual;
  const { highSchool, university, corporate, independent, ...generation } = r.recruits;
  Object.assign(c.draftConfig.generation, generation);
  for (const [key, value] of Object.entries({ highSchool, university, corporate, independent }))
    Object.assign(c.draftConfig.origins[key as keyof typeof c.draftConfig.origins], value);
  c.market.rules.pay.autoMax = r.finance.autoMax;
  for (const k of ['pitch', 'battedBall', 'running', 'plays'] as const)
    Object.assign(c.matchConfig[k], r[k]);
}

export function settingsFor(c: Career, farm: boolean) {
  if (!c.balance || !farm) return c.matchConfig;
  const { contactBase, threeBallAimXMm, fielderReactionBaseSeconds, airborneDragFactor } =
    c.balance.farm;
  return {
    ...c.matchConfig,
    pitch: { ...c.matchConfig.pitch, contactBase, threeBallAimXMm },
    plays:
      'pivotSeconds' in c.balance.farm
        ? { ...c.matchConfig.plays, pivotSeconds: c.balance.farm.pivotSeconds }
        : c.matchConfig.plays,
    battedBall: { ...c.matchConfig.battedBall, fielderReactionBaseSeconds, airborneDragFactor },
  };
}

export function netRevenue(c: Career, club: { cashYen: number }, gross: number) {
  const cfg = c.balance?.finance;
  if (!cfg) return gross;
  // 剰余資金のある球団では本社からの補填を減らす。既存残高を徴収しない。
  return Math.max(0, gross - Math.round(Math.max(0, club.cashYen - cfg.retained) * cfg.retention));
}

/** 既定値の改定後も保存した版と定数を用いる。欠損や未知の版を既定値で埋めない。 */
export function validateBalance(c: Career) {
  if (c.balance === undefined) return;
  function visit(expected: unknown, actual: unknown, path: string): void {
    if (typeof expected === 'object' && expected !== null) {
      if (
        typeof actual !== 'object' ||
        !actual ||
        Array.isArray(actual) !== Array.isArray(expected) ||
        (Array.isArray(expected) && Array.isArray(actual) && actual.length !== expected.length)
      )
        throw new Error('調整設定が不正です ' + path);
      for (const [k, v] of Object.entries(expected))
        visit(v, (actual as Record<string, unknown>)[k], path + '.' + k);
    } else if (typeof expected === 'number' ? !Number.isFinite(actual) : actual !== expected)
      throw new Error('未対応の調整設定です ' + path);
  }
  const model = c.balance?.version === balanceRules925.version ? balanceRules925 : balanceRules;
  visit(model, c.balance, 'balance');
  const { finance: f, errors: e, growth: g } = c.balance;
  if (
    !c.annual ||
    !c.pennant ||
    !c.market ||
    f.retention < 0 ||
    f.retention > 1 ||
    f.continuity < 0 ||
    f.continuity > 1 ||
    g.taperEndMilli <= g.taperStartMilli ||
    g.advancedRate < 0 ||
    g.advancedRate > 1 ||
    g.injuryResistanceWeight < 0 ||
    g.injuryResistanceWeight > 1 ||
    g.annual <= 0 ||
    g.annualDecline < 0 ||
    [e.first, e.farm, e.scale].some((x) => x < 0 || x > 1)
  )
    throw new Error('調整設定の範囲が不正です');
  validateMatchConfig(c.matchConfig);
  validateMatchConfig(settingsFor(c, true));
}

/** 高い水準から同じ幅を伸ばすには時間がかかる。個人の上限は別途適用する。 */
export function learningRate(c: Career, valueMilli: number) {
  const g = c.balance?.growth;
  if (!g) return 1;
  const progress = Math.min(
    1,
    Math.max(0, (valueMilli - g.taperStartMilli) / (g.taperEndMilli - g.taperStartMilli)),
  );
  return 1 - progress * (1 - g.advancedRate);
}
export function injuryFactor(c: Career, resistanceMilli: number) {
  return c.balance
    ? 1 + c.balance.growth.injuryResistanceWeight * (1 - resistanceMilli / 60000)
    : 1;
}
