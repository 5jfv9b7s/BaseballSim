import type { PlayerTotals, RecordKind } from './records.ts';

export interface RecordMetric {
  key: string;
  label: string;
  definition: string;
  unit: string;
  decimals?: number;
  innings?: boolean;
  ascending?: boolean;
  value: (totals: PlayerTotals) => number | null;
}
const ratio = (n: number, d: number) => (d > 0 ? n / d : null);
export function battingRates(t: PlayerTotals) {
  const b = t.batting;
  if (!b) return { avg: null, obp: null, slg: null, ops: null, iso: null };
  const avg = ratio(b.hits, b.atBats);
  const obp =
    b.sacrificeFlies === undefined
      ? null
      : ratio(
          b.hits + b.walks + b.hitByPitch,
          b.atBats + b.walks + b.hitByPitch + b.sacrificeFlies,
        );
  const slg = ratio(b.hits + b.doubles + 2 * b.triples + 3 * b.homeRuns, b.atBats);
  return {
    avg,
    obp,
    slg,
    ops: obp === null || slg === null ? null : obp + slg,
    iso: avg === null || slg === null ? null : slg - avg,
  };
}
export function fieldingTotals(t: PlayerTotals) {
  if (!t.fielding.length) return null;
  const sum = (key: 'fieldingOuts' | 'putouts' | 'assists' | 'doublePlayParticipations') =>
    t.fielding.reduce((n, row) => n + row[key], 0);
  const errors =
    t.fieldingIncomplete || t.fielding.some((r) => r.errors === undefined)
      ? null
      : t.fielding.reduce((n, r) => n + r.errors!, 0);
  const putouts = sum('putouts'),
    assists = sum('assists');
  const chances = errors === null ? null : putouts + assists + errors;
  return {
    outs: sum('fieldingOuts'),
    putouts,
    assists,
    errors,
    chances,
    doublePlays: sum('doublePlayParticipations'),
    percentage: chances === null ? null : ratio(putouts + assists, chances),
  };
}
const b =
  (key: keyof NonNullable<PlayerTotals['batting']>) =>
  (t: PlayerTotals): number | null => {
    const value = t.batting?.[key];
    return typeof value === 'number' ? value : null;
  };
const p =
  (key: keyof NonNullable<PlayerTotals['pitching']>) =>
  (t: PlayerTotals): number | null => {
    const value = t.pitching?.[key];
    return typeof value === 'number' ? value : null;
  };
export const RECORD_METRICS: Record<RecordKind, RecordMetric[]> = {
  batting: [
    {
      key: 'avg',
      label: '打率',
      unit: '率',
      decimals: 3,
      definition: '安打 ÷ 打数',
      value: (t) => battingRates(t).avg,
    },
    {
      key: 'pa',
      label: '打席',
      unit: '打席',
      definition: '記録された打席数',
      value: b('plateAppearances'),
    },
    {
      key: 'ab',
      label: '打数',
      unit: '打数',
      definition: '打席から四死球・犠飛等を除く打数',
      value: b('atBats'),
    },
    {
      key: 'hits',
      label: '安打',
      unit: '本',
      definition: '単打・二塁打・三塁打・本塁打の合計',
      value: b('hits'),
    },
    { key: 'steals', label: '盗塁', unit: '個', definition: '二盗成功', value: b('steals') },
    {
      key: 'caught',
      label: '盗塁死',
      unit: '回',
      definition: '二盗を試みてアウト',
      value: b('caughtStealing'),
    },
    { key: 'doubles', label: '二塁打', unit: '本', definition: '二塁打数', value: b('doubles') },
    { key: 'triples', label: '三塁打', unit: '本', definition: '三塁打数', value: b('triples') },
    { key: 'hr', label: '本塁打', unit: '本', definition: '本塁打数', value: b('homeRuns') },
    {
      key: 'rbi',
      label: '打点',
      unit: '点',
      definition: 'エンジンが打者に帰属させた打点',
      value: b('runsBattedIn'),
    },
    { key: 'runs', label: '得点', unit: '点', definition: '本人の得点数', value: b('runs') },
    {
      key: 'bb',
      label: '四球',
      unit: '個',
      definition: '四球数。敬遠の内訳は未取得',
      value: b('walks'),
    },
    { key: 'hbp', label: '死球', unit: '個', definition: '死球数', value: b('hitByPitch') },
    {
      key: 'so',
      label: '三振',
      unit: '個',
      ascending: true,
      definition: '三振数',
      value: b('strikeouts'),
    },
    {
      key: 'sf',
      label: '犠飛',
      unit: '本',
      definition: '犠飛数。記録のない旧モデルを0で補わない',
      value: b('sacrificeFlies'),
    },
    {
      key: 'gidp',
      label: '併殺打',
      unit: '本',
      ascending: true,
      definition: 'ゴロ併殺打数',
      value: b('groundedIntoDoublePlays'),
    },
    {
      key: 'fc',
      label: '野選',
      unit: '件',
      definition: '野手選択として記録された打席数',
      value: b('fieldersChoices'),
    },
    {
      key: 'obp',
      label: '出塁率',
      unit: '率',
      decimals: 3,
      definition: '(安打＋四球＋死球) ÷ (打数＋四球＋死球＋犠飛)',
      value: (t) => battingRates(t).obp,
    },
    {
      key: 'slg',
      label: '長打率',
      unit: '率',
      decimals: 3,
      definition: '(安打＋二塁打＋2×三塁打＋3×本塁打) ÷ 打数',
      value: (t) => battingRates(t).slg,
    },
    {
      key: 'ops',
      label: 'OPS',
      unit: '率',
      decimals: 3,
      definition: '出塁率＋長打率。いずれか未取得なら算出しない',
      value: (t) => battingRates(t).ops,
    },
    {
      key: 'iso',
      label: 'ISO',
      unit: '率',
      decimals: 3,
      definition: '長打率−打率',
      value: (t) => battingRates(t).iso,
    },
    {
      key: 'starts',
      label: '先発出場',
      unit: '試合',
      definition: '試合開始時の野手オーダーに入った試合数（通常v5以降）',
      value: b('starts'),
    },
    {
      key: 'substitutions',
      label: '途中出場',
      unit: '試合',
      definition: '代打・代走・守備固めとして出場した試合数',
      value: b('substitutions'),
    },
    {
      key: 'ph',
      label: '代打',
      unit: '打席',
      definition: '代打として起用された打席。次の打席以降は通常の打撃に集計',
      value: b('pinchAppearances'),
    },
    {
      key: 'phAB',
      label: '代打打数',
      unit: '打数',
      definition: '代打で記録した打数',
      value: b('pinchAtBats'),
    },
    {
      key: 'phH',
      label: '代打安打',
      unit: '本',
      definition: '代打で記録した安打',
      value: b('pinchHits'),
    },
    {
      key: 'phAvg',
      label: '代打打率',
      unit: '率',
      decimals: 3,
      definition: '代打安打 ÷ 代打打数',
      value: (t) => ratio(t.batting?.pinchHits ?? 0, t.batting?.pinchAtBats ?? 0),
    },
    {
      key: 'phRbi',
      label: '代打打点',
      unit: '点',
      definition: '代打で記録した打点',
      value: b('pinchRbi'),
    },
    {
      key: 'pr',
      label: '代走',
      unit: '試合',
      definition: '代走として起用された試合数',
      value: b('pinchRuns'),
    },
    {
      key: 'prR',
      label: '代走得点',
      unit: '点',
      definition: '代走が交代で引き継いだ出塁で生還した回数',
      value: b('pinchRunnerRuns'),
    },
    {
      key: 'defense',
      label: '守備固め',
      unit: '試合',
      definition: '守備固めによる出場。出場中の守備変更は除外',
      value: b('defensiveEntries'),
    },
  ],
  pitching: [
    {
      key: 'era',
      label: '防御率',
      unit: '自責点/9回',
      decimals: 2,
      ascending: true,
      definition: '自責点 × 27 ÷ 投球アウト数',
      value: (t) =>
        t.pitching ? ratio(t.pitching.earnedRuns * 27, t.pitching.outsRecorded) : null,
    },
    {
      key: 'wins',
      label: '勝',
      unit: '勝',
      definition: '勝利投手',
      value: p('wins'),
    },
    { key: 'losses', label: '敗', unit: '敗', definition: '敗戦投手', value: p('losses') },
    { key: 'saves', label: 'S', unit: '個', definition: 'セーブ', value: p('saves') },
    { key: 'holds', label: 'H', unit: '個', definition: 'ホールド', value: p('holds') },
    {
      key: 'hp',
      label: 'HP',
      unit: '点',
      definition: 'ホールド＋救援勝利',
      value: (t) =>
        t.pitching?.holds === undefined ? null : t.pitching.holds + (t.pitching.reliefWins ?? 0),
    },
    { key: 'pstarts', label: '先発', unit: '試合', definition: '先発登板', value: p('starts') },
    {
      key: 'cg',
      label: '完投',
      unit: '試合',
      definition: '一人で試合終了まで投球',
      value: p('completeGames'),
    },
    {
      key: 'shutouts',
      label: '完封',
      unit: '試合',
      definition: '完投での無失点勝利',
      value: p('shutouts'),
    },
    {
      key: 'appearances',
      label: '登板',
      unit: '試合',
      definition: '実投球・対戦打者・アウトのある試合数。候補の0行は含めない',
      value: (t) => (t.pitching ? t.pitchingGames : null),
    },
    {
      key: 'ip',
      label: '投球回',
      unit: '回',
      innings: true,
      definition: 'アウト数 ÷ 3。表の.1/.2は1/3回・2/3回',
      value: p('outsRecorded'),
    },
    {
      key: 'pitches',
      label: '投球数',
      unit: '球',
      definition: '記録された投球数',
      value: p('pitches'),
    },
    {
      key: 'bf',
      label: '対戦打者',
      unit: '人',
      definition: '完了した打席の対戦打者数',
      value: p('battersFaced'),
    },
    {
      key: 'hitsAllowed',
      label: '被安打',
      unit: '本',
      ascending: true,
      definition: '被安打数',
      value: p('hitsAllowed'),
    },
    {
      key: 'hrAllowed',
      label: '被本塁打',
      unit: '本',
      ascending: true,
      definition: '被本塁打数',
      value: p('homeRunsAllowed'),
    },
    {
      key: 'strikeouts',
      label: '奪三振',
      unit: '個',
      definition: '奪三振数',
      value: p('strikeouts'),
    },
    {
      key: 'walks',
      label: '与四球',
      unit: '個',
      ascending: true,
      definition: '与四球数',
      value: p('walks'),
    },
    {
      key: 'hitBatters',
      label: '与死球',
      unit: '個',
      ascending: true,
      definition: '与死球数',
      value: p('hitBatters'),
    },
    {
      key: 'runsAllowed',
      label: '失点',
      unit: '点',
      ascending: true,
      definition: '本人に帰属する失点',
      value: p('runsAllowed'),
    },
    {
      key: 'earnedRuns',
      label: '自責点',
      unit: '点',
      ascending: true,
      definition: '既存の自責点復元モデルで計上された自責点',
      value: p('earnedRuns'),
    },
    {
      key: 'whip',
      label: 'WHIP',
      unit: '走者/回',
      decimals: 2,
      ascending: true,
      definition: '(与四球＋被安打) × 3 ÷ 投球アウト数。与死球は含めない',
      value: (t) =>
        t.pitching
          ? ratio((t.pitching.walks + t.pitching.hitsAllowed) * 3, t.pitching.outsRecorded)
          : null,
    },
    {
      key: 'k9',
      label: '奪三振率',
      unit: '個/9回',
      decimals: 2,
      definition: '奪三振 × 27 ÷ 投球アウト数',
      value: (t) =>
        t.pitching ? ratio(t.pitching.strikeouts * 27, t.pitching.outsRecorded) : null,
    },
  ],
  fielding: [
    {
      key: 'fieldingGames',
      label: '守備出場',
      unit: '試合',
      definition: '守備記録のある試合数。1試合で複数位置を守っても1',
      value: (t) => (t.fielding.length ? t.fieldingGames : null),
    },
    {
      key: 'fieldingOuts',
      label: '守備回',
      unit: '回',
      innings: true,
      definition: '守備中に取ったチームのアウト数。本人の刺殺とは別',
      value: (t) => fieldingTotals(t)?.outs ?? null,
    },
    {
      key: 'putouts',
      label: '刺殺',
      unit: '件',
      definition: '本人が成立させたアウト数',
      value: (t) => fieldingTotals(t)?.putouts ?? null,
    },
    {
      key: 'assists',
      label: '補殺',
      unit: '件',
      definition: 'アウトへ寄与した送球の記録数',
      value: (t) => fieldingTotals(t)?.assists ?? null,
    },
    {
      key: 'errors',
      label: '失策*',
      unit: '件',
      ascending: true,
      definition: '記録範囲：ゴロ捕球失策のみ。送球失策等は未実装',
      value: (t) => fieldingTotals(t)?.errors ?? null,
    },
    {
      key: 'chances',
      label: '守備機会*',
      unit: '件',
      definition: '記録済みの刺殺＋補殺＋失策。未記録の失策がある場合は算出しない',
      value: (t) => fieldingTotals(t)?.chances ?? null,
    },
    {
      key: 'dp',
      label: '併殺参加',
      unit: '件',
      definition: '併殺に刺殺・補殺で参加した記録数',
      value: (t) => fieldingTotals(t)?.doublePlays ?? null,
    },
    {
      key: 'fpct',
      label: '守備率*',
      unit: '率',
      decimals: 3,
      definition: '(刺殺＋補殺) ÷ (刺殺＋補殺＋失策)。実装済み記録の範囲に限定',
      value: (t) => fieldingTotals(t)?.percentage ?? null,
    },
  ],
};
export const recordKindLabels: Record<RecordKind, string> = {
  batting: '打撃',
  pitching: '投手',
  fielding: '守備',
};
export const inningsText = (outs: number) => `${Math.floor(outs / 3)}.${outs % 3}`;
export function metricText(metric: RecordMetric, totals: PlayerTotals): string {
  const n = metric.value(totals);
  if (n === null) return '—';
  if (metric.innings) return inningsText(n);
  return metric.decimals === undefined ? n.toLocaleString('ja-JP') : n.toFixed(metric.decimals);
}
export function compareMetric(a: number | null, b: number | null, ascending: boolean) {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return ascending ? a - b : b - a;
}
