/** 2025年を基準にした大会設定と、ゲーム独自の選考・走塁モデル。各球団史の開始時に固定。 */
export const annualRules = {
  version: 'annual-2025-v1',
  postseason: {
    firstGames: 3,
    finalGames: 6,
    advantage: 1,
    seriesWins: 4,
    firstGap: 2,
    finalGap: 1,
    seriesGap: 3,
  },
  steal: {
    attempt: 0.025,
    speedWeight: 0.02,
    success: 0.69,
    runner: 0.003,
    arm: 0.002,
    quick: 0.0015,
    min: 0.2,
    max: 0.93,
  },
  qualifying: { pa: 3.1, outs: 3, winPctWins: 13 },
  awards: {
    rookieYears: 5,
    rookieAtBats: 60,
    rookieOuts: 90,
    batting: {
      hit: 1,
      totalBase: 0.55,
      walk: 0.65,
      run: 0.35,
      rbi: 0.6,
      steal: 0.4,
      caught: 0.8,
      out: 0.33,
    },
    pitching: { out: 0.47, earned: 2.6, strikeout: 0.32, win: 3, save: 2.4, hold: 1.5 },
    defense: { putout: 0.2, assist: 0.7, double: 0.45, error: 4, out: 0.035 },
    winningShare: 0.22,
    defenseShare: 0.12,
    minimumPositionShare: 0.45,
    pitcherAppearances: 0.15,
  },
  hall: {
    hits: 2000,
    homeRuns: 400,
    steals: 500,
    wins: 200,
    strikeouts: 2500,
    saves: 250,
    relief: 400,
    mvp: 3,
  },
};
// 二軍は個人成績一覧の絞り込み専用。年間表彰と試合抽選には使わない。
export const farmQuota = { pa: 2.7, innings: 0.8 };

export type AnnualRules = typeof annualRules;
