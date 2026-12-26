/** 通常v6の試作値。新規開始時に保存して以降のプレイでは保存内の値を使う。 */
export const farmConfig = {
  // 同一リーグ5球団×24、週5日。各カードの主催は半数ずつ。
  gamesPerOpponent: 24,
  daysPerWeek: 5,
  reliefSpots: 9,
  // 出場機会の少なさと能力の伸びしろを二軍選考にだけ加点。年齢は使わない。
  recentGames: 10,
  opportunityMilli: 16_000,
  potentialMilli: 6_000,
  targetTurns: 26,
  targetPitches: 90,
  // 昇格時の参考値。平均からの差を上限で切ってから、標本量で縮小する。
  referenceAvgMilli: 250,
  avgSpreadMilli: 100,
  referenceEraMilli: 4_000,
  eraSpreadMilli: 3_000,
  priorAtBats: 100,
  priorOuts: 90,
  promotionCapMilli: 5_000,
  // 日次成長予算に対する実戦の係数。休養・非出場の処理とは排他。
  gameGrowthBonusPermille: 250,
  fullPitchLoad: 90,
  minimumPitchLoadPermille: 200,
};
export type FarmConfig = typeof farmConfig;
