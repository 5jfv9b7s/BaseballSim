import test from 'node:test';
import assert from 'node:assert/strict';
import { createCareer } from '../src/reboot/career.ts';
import {
  annualRecords,
  emptyTotals,
  performanceSeries,
  recordIndex,
  recordRows,
} from '../src/reboot/records.ts';
import {
  battingRates,
  compareMetric,
  fieldingTotals,
  metricText,
  RECORD_METRICS,
} from '../src/reboot/record-metrics.ts';
import { generationReports, usagePercent } from '../src/reboot/generations.ts';
import { playerStats } from '../src/reboot/stats.ts';
import type { BattingLine, GameResult, PitchingLine } from '../src/game/types.ts';
import type { CareerGame } from '../src/reboot/types.ts';
const make = () => createCareer('records-unit', 20261224, 'club-h');
const batting = (id: string, ab = 4, hits = 1): BattingLine => ({
  playerId: id,
  plateAppearances: ab,
  atBats: ab,
  hits,
  doubles: 0,
  triples: 0,
  homeRuns: 0,
  runs: 0,
  runsBattedIn: 0,
  walks: 0,
  hitByPitch: 0,
  strikeouts: 0,
  sacrificeFlies: 0,
  groundedIntoDoublePlays: 0,
  fieldersChoices: 0,
});
const pitching = (id: string, outs = 3, er = 0): PitchingLine => ({
  playerId: id,
  outsRecorded: outs,
  pitches: 20,
  battersFaced: 4,
  hitsAllowed: 1,
  homeRunsAllowed: 0,
  strikeouts: 1,
  walks: 1,
  hitBatters: 1,
  runsAllowed: er,
  earnedRuns: er,
});
function result(g: CareerGame, b: BattingLine[] = [], p: PitchingLine[] = []): GameResult {
  return {
    gameId: g.gameId,
    winner: 'home',
    resultRevision: 1,
    score: { home: 1, away: 0 },
    innings: { home: [1], away: [0] },
    batting: b,
    pitching: p,
    fielding: [],
    totalPitches: 0,
    completedAppearances: 0,
    contributionKey: 'records-display-fixture',
  };
}
function firstDay() {
  const c = make();
  const id = c.clubs[0]!.lineup[0]!.playerId;
  const pid = c.clubs[0]!.pitcherIds[0]!;
  for (const g of c.season.games.filter((g) => g.date === c.season.dates[0])) g.result = result(g);
  c.season.games[0]!.result = result(c.season.games[0]!, [batting(id)], [pitching(pid)]);
  c.season.dayIndex = 1;
  return { c, id, pid };
}

test('未出場を0成績で埋めず、全試合確定前の結果を合計しない', () => {
  const c = make();
  const id = c.clubs[0]!.lineup[0]!.playerId;
  c.season.games[0]!.result = result(c.season.games[0]!, [batting(id)]);
  assert.equal(recordRows(c, c.season.year).length, 128);
  assert.equal(recordRows(c, 'career').find((p) => p.playerId === id)!.totals.batting, null);
  assert.deepEqual(performanceSeries(c, id, c.season.year), []);
});
test('年度/通算は分子と分母を合算、現在の所属・引退・名前で過去を上書きしない', () => {
  const { c, id, pid } = firstDay();
  const old = structuredClone(c.season);
  old.year = 2025;
  old.seasonId = 'old-2025';
  old.games = old.games.map((g) => ({
    ...g,
    gameId: `old-${g.gameId}`,
    result: g.result ? { ...g.result, gameId: `old-${g.gameId}` } : null,
  }));
  old.games[0]!.result!.batting = [batting(id, 1, 1)];
  old.games[0]!.result!.pitching = [pitching(pid, 3, 1)];
  c.archives.push(old);
  c.season.games[0]!.result!.batting = [batting(id, 9, 1)];
  c.season.games[0]!.result!.pitching = [pitching(pid, 27, 0)];
  const player = c.players.find((p) => p.playerId === id)!;
  const oldName = old.rosterAtStart.find((p) => p.playerId === id)!.name;
  player.clubId = null;
  player.retiredOn = '2026-11-30';
  player.familyName = '変更後';
  const before = structuredClone(c);
  const totals = recordIndex(c).career.get(id)!.totals;
  assert.equal(battingRates(totals).avg, 0.2);
  assert.equal(recordRows(c, 2025).find((p) => p.playerId === id)!.name, oldName);
  assert.deepEqual(recordRows(c, 2025).find((p) => p.playerId === id)!.clubIds, [
    c.clubs[0]!.clubId,
  ]);
  const pt = recordIndex(c).career.get(pid)!.totals;
  assert.equal(RECORD_METRICS.pitching.find((m) => m.key === 'era')!.value(pt), 0.9);
  assert.equal(pt.pitching!.outsRecorded, 30);
  assert.deepEqual(
    annualRecords(c, id).map((r) => r.year),
    [2025, 2026],
  );
  assert.deepEqual(playerStats(c, id), { batting: totals.batting, pitching: null });
  assert.strictEqual(recordIndex(c), recordIndex(c));
  assert.deepEqual(c, before);
});
test('旧成績で任意項目が欠ける場合、SF・OPS・守備率を偽の0で補わない', () => {
  const { c, id } = firstDay();
  const g = c.season.games[0]!;
  g.result!.batting[0]!.walks = 1;
  const second = c.season.games.filter((g) => g.date === c.season.dates[1]);
  for (const game of second) game.result = result(game);
  const old = batting(id, 4, 2);
  delete old.sacrificeFlies;
  second[0]!.result!.batting = [old];
  g.result!.fielding = [
    {
      playerId: id,
      position: 'SS',
      gamesAtPosition: 1,
      fieldingOuts: 3,
      putouts: 1,
      assists: 1,
      doublePlayParticipations: 0,
      errors: 0,
    },
  ];
  delete second[0]!.result!.fielding;
  const totals = recordIndex(c).career.get(id)!.totals;
  assert.equal(totals.batting!.sacrificeFlies, undefined);
  assert.equal(battingRates(totals).obp, null);
  assert.equal(battingRates(totals).ops, null);
  assert.equal(battingRates(totals).avg, 3 / 8);
  assert.equal(fieldingTotals(totals)!.percentage, null);
  assert.equal(fieldingTotals(totals)!.errors, null);
});
test('率・投球回・母数0の定義、WHIPに死球を含めない', () => {
  const t = emptyTotals();
  t.batting = {
    ...batting('b', 10, 4),
    doubles: 1,
    triples: 1,
    homeRuns: 1,
    walks: 2,
    hitByPitch: 1,
    sacrificeFlies: 1,
  };
  assert.equal(battingRates(t).obp, 7 / 14);
  assert.equal(battingRates(t).slg, 1);
  assert.equal(battingRates(t).ops, 1.5);
  t.pitching = pitching('p', 4, 1);
  const ip = RECORD_METRICS.pitching.find((m) => m.key === 'ip')!;
  assert.equal(metricText(ip, t), '1.1');
  assert.equal(RECORD_METRICS.pitching.find((m) => m.key === 'whip')!.value(t), 1.5);
  t.pitching.outsRecorded = 0;
  assert.equal(RECORD_METRICS.pitching[0]!.value(t), null);
  assert.equal(RECORD_METRICS.pitching.find((m) => m.key === 'whip')!.value(t), null);
  assert.equal(metricText(RECORD_METRICS.pitching[0]!, t), '—');
  assert.equal(compareMetric(null, 0, true), 1);
  assert.equal(compareMetric(null, 0, false), 1);
});
test('登板候補0行は除外、0アウトの実登板は保持、複数位置でも守備出場は1試合', () => {
  const { c, id, pid } = firstDay();
  const zero = { ...pitching('unused', 0), pitches: 0, battersFaced: 0 };
  c.season.games[0]!.result!.pitching = [zero, pitching(pid, 0)];
  c.season.games[0]!.result!.fielding = ['SS', '2B'].map((position) => ({
    playerId: id,
    position: position as 'SS' | '2B',
    gamesAtPosition: 1,
    fieldingOuts: 3,
    putouts: 1,
    assists: 1,
    doublePlayParticipations: 0,
    errors: 0,
  }));
  const index = recordIndex(c);
  assert.equal(index.career.get('unused')!.totals.pitching, null);
  assert.equal(index.career.get(pid)!.totals.pitchingGames, 1);
  const totals = index.career.get(id)!.totals;
  assert.equal(totals.fieldingGames, 1);
  assert.equal(totals.fielding.length, 2);
  assert.equal(fieldingTotals(totals)!.outs, 6);
  assert.equal(fieldingTotals(totals)!.percentage, 1);
});
test('試合ごとの累計グラフと年度合計が一致し、表示元を変更しない', () => {
  const { c, id } = firstDay();
  for (const g of c.season.games.filter((g) => g.date === c.season.dates[1])) g.result = result(g);
  c.season.games[2]!.result!.batting = [batting(id, 6, 3)];
  const before = structuredClone(c);
  const series = performanceSeries(c, id, 2026);
  assert.deepEqual(
    series.map((p) => p.totals.batting!.hits),
    [1, 4],
  );
  assert.equal(battingRates(series.at(-1)!.totals).avg, 0.4);
  assert.deepEqual(
    series.at(-1)!.totals.batting,
    recordIndex(c).seasons.get(2026)!.rows.get(id)!.totals.batting,
  );
  assert.deepEqual(c, before);
});

test('R1の60人・管理状態なしでも同じ閲覧を利用し、保存を変換しない', () => {
  const c = createCareer('records-r1', 20261224, 'club-h', 'legacy');
  const before = structuredClone(c);
  assert.equal(recordRows(c, c.season.year).length, 60);
  assert.equal(recordRows(c, 'career').length, 60);
  assert.equal(c.management, undefined);
  assert.deepEqual(c, before);
});

test('当時の名簿にない選手は、現在の名前や所属で補完しない', () => {
  const { c, id } = firstDay();
  c.season.rosterAtStart = c.season.rosterAtStart.filter((p) => p.playerId !== id);
  const row = recordRows(c, c.season.year).find((r) => r.playerId === id)!;
  assert.equal(row.name, id);
  assert.deepEqual(row.clubIds, []);
  assert.equal(row.totals.batting!.hits, 1);
});

test('各年の開幕年齢・当時の球団・最初の名簿で分類。引退・移籍後の通算は実数を合算', () => {
  const { c, id, pid } = firstDay();
  const p = c.players.find((v) => v.playerId === id)!;
  const club = p.clubId!;
  p.profile.birthDate = '2001-04-02'; // 初年度の開幕は24歳、翌年度は25歳
  p.clubId = null;
  p.retiredOn = '2027-11-30';
  c.archives = [structuredClone(c.season)];
  const rookie = structuredClone(c.season.rosterAtStart.find((v) => v.playerId === pid)!);
  c.archives[0]!.rosterAtStart = c.archives[0]!.rosterAtStart.filter((v) => v.playerId !== pid);
  c.archives[0]!.games[0]!.result!.pitching = [];
  c.season.year = 2027;
  c.season.dates = c.season.dates.map((v) => v.replace('2026', '2027'));
  for (const g of c.season.games) g.date = g.date.replace('2026', '2027');
  const other = c.clubs[1]!.clubId;
  c.season.rosterAtStart.find((v) => v.playerId === id)!.clubId = other;
  c.season.games[0]!.result!.batting = [batting(id, 12)];
  const before = structuredClone(c);
  const { years, career } = generationReports(c, 'all');
  assert.equal(years[0]!.groups.young.pa, 4);
  assert.equal(years[1]!.groups.prime.pa, 12);
  assert.equal(career.total.players, 255);
  assert.equal(career.groups.initial.pa, 16);
  assert.deepEqual(career.groups.joined, { players: 1, pa: 0, outs: 3 });
  assert.equal(usagePercent(career.groups.young.pa, career.total.pa), 25);
  assert.equal(generationReports(c, club).career.total.pa, 4);
  assert.equal(generationReports(c, other).career.total.pa, 12);
  assert.equal(generationReports(c, rookie.clubId).career.groups.joined.outs, 3);
  assert.deepEqual(c, before);
});

test('未確定日を除外し、世代割合は分母0なら未計算、分子だけが0なら0%', () => {
  const { c } = firstDay();
  c.season.games[1]!.result = null;
  const r = generationReports(c, 'all').career;
  assert.equal(r.total.players, 128);
  assert.equal(r.total.pa, 0);
  assert.equal(r.total.outs, 0);
  assert.equal(usagePercent(r.groups.young.pa, r.total.pa), null);
  assert.equal(usagePercent(r.groups.joined.players, r.total.players), 0);
});
