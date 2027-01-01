import 'fake-indexeddb/auto';
import { assessment } from '../src/reboot/transfers.ts';
import { recordIndex } from '../src/reboot/records.ts';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { annualRules } from '../config/reboot/annual.ts';
import { balanceRules, balanceRules925 } from '../config/reboot/balance.ts';
import { createCareer, playDay, validateCareer } from '../src/reboot/career.ts';
import {
  enableBalance,
  netRevenue,
  settingsFor,
  learningRate,
  injuryFactor,
} from '../src/reboot/balance.ts';
import { newMarket } from '../src/reboot/market.ts';
import { saveCareer, loadCareer, prepareGames, readGame } from '../src/reboot/storage.ts';
import { validateGameFixture } from '../src/game/engine.ts';
import { AnalysisCache } from '../src/reboot/analysis-cache.ts';
import { summary, queryFor } from '../src/reboot/analysis.ts';
function sample(id: string) {
  const c = newMarket(createCareer(id, 911, 'club-h', 'pennant'));
  c.annual = structuredClone(annualRules);
  return c;
}

test('調整版は新規開始時に一度だけ固定する。旧保存と短縮日程は据え置く', async () => {
  const old = sample('legacy-91');
  const c = sample('tuned-91');
  enableBalance(c);
  assert.equal(old.balance, undefined);
  assert.equal(settingsFor(old, true), old.matchConfig);
  assert.notEqual(c.balance, balanceRules);
  assert.notEqual(c.balance?.field, balanceRules.field);
  assert.equal(settingsFor(c, true).pitch.contactBase, balanceRules.farm.contactBase);
  assert.equal(settingsFor(c, false).pitch.contactBase, balanceRules.pitch.contactBase);
  assert.throws(() => enableBalance(c));
  assert.throws(() => enableBalance(createCareer('short91', 12, 'club-h')));
  const legacy = await playDay(old);
  assert.throws(() => enableBalance(legacy.career));
  assert.ok(legacy.blocks.every((b) => !b.record.fixture.fieldModel));
  assert.equal(netRevenue(old, { cashYen: 800000000 }, 100), 100);
  const invalid = structuredClone(c);
  Object.assign(invalid.balance!.field, { version: 'unrecognized' });
  assert.throws(() => validateCareer(invalid), /調整設定/);
  invalid.balance = structuredClone(c.balance);
  invalid.balance!.finance.retention = Number.NaN;
  assert.throws(() => validateCareer(invalid), /調整設定/);
});

test('年次収入は余裕資金に応じて逓減し、残高を直接引き落とさない', () => {
  const c = sample('revenue91');
  enableBalance(c);
  const f = c.balance!.finance;
  const income = (cashYen: number) => netRevenue(c, { cashYen }, f.annualBase);
  assert.equal(income(0), f.annualBase);
  assert.equal(income(f.retained), f.annualBase);
  assert.ok(income(2 * f.retained) < income(f.retained));
  assert.equal(income(20 * f.retained), 0);
  assert.equal(income(2 * f.retained) % 1, 0);
});

for (const rules of [balanceRules, balanceRules925]) {
  test(`${rules.version} の原記録と再開後の試合は一軍・二軍とも圧縮保存前と一致する`, async () => {
    const c = sample('resume-' + rules.version);
    enableBalance(c, rules);
    assert.deepEqual(c.balance, rules);
    assert.notEqual(c.balance, rules);
    assert.equal(c.rules.annualDeclineMilli, rules.growth.annualDecline);
    assert.equal(c.draftConfig!.origins.highSchool.ready, rules.recruits.highSchool.ready);
    assert.equal(c.management!.config.starterBasePitches, rules.usage.starterBasePitches);
    assert.equal(c.matchConfig.plays.transferSeconds, rules.plays.transferSeconds);
    const farm = settingsFor(c, true);
    const expectedPivot =
      'pivotSeconds' in rules.farm ? rules.farm.pivotSeconds : rules.plays.pivotSeconds;
    assert.equal(farm.plays.pivotSeconds, expectedPivot);
    assert.equal(settingsFor(c, false).plays.pivotSeconds, rules.plays.pivotSeconds);
    assert.equal(settingsFor(c, true).battedBall.airborneDragFactor, rules.farm.airborneDragFactor);
    assert.throws(() => enableBalance(c, balanceRules925));
    const next = await playDay(c);
    const prepared = await prepareGames(c.careerId, next.blocks, c);
    await saveCareer(next.career, prepared, 0, 'auto');
    const restored = (await loadCareer(c.careerId, 'auto', true)).career;
    assert.deepEqual(restored.balance, c.balance);
    const cache = new AnalysisCache();
    for (const level of ['first', 'farm'] as const) {
      const r = next.blocks.find(
        (b) => (b.record.competition === 'farm') === (level === 'farm'),
      )!.record;
      assert.deepEqual(r.fixture.fieldModel, c.balance!.field);
      assert.deepEqual(r.state.config, settingsFor(c, level === 'farm'));
      assert.deepEqual(await readGame(restored, r.state.gameId), r);
      const invalid = structuredClone(r.fixture);
      delete invalid.players[0]!.throwingMilli;
      assert.throws(() => validateGameFixture(invalid));
      const b = r.result!.batting.find((b) => b.atBats > 0)!;
      const stats = await cache.load(queryFor(restored, b.playerId, restored.season.year, level));
      assert.ok(stats);
      const a = summary(stats.games.flatMap((x) => x.pitches.filter((p) => p.role === 'bat')));
      assert.equal(a.ab, b.atBats);
      assert.equal(a.h, b.hits);
    }
    const before = await playDay(next.career);
    const after = await playDay(restored);
    assert.ok(before.blocks.length);
    assert.deepEqual(after.blocks, before.blocks);
  });
}

test('0.9.2.5は版を識別し、旧設定の定数を新規値で埋めない', () => {
  const c = sample('legacy925');
  enableBalance(c);
  assert.equal(c.balance!.version, 'balance-091-v1');
  assert.equal(c.balance!.plays.transferSeconds, 0.365);
  assert.equal(c.balance!.recruits.highSchool.ready, -6600);
  assert.equal(c.balance!.growth.annualDecline, 1060);
  const unknown = structuredClone(c);
  Object.assign(unknown.balance!, { version: 'balance-future' });
  assert.throws(() => validateCareer(unknown), /未対応/);
  const missing = structuredClone(c);
  Reflect.deleteProperty(missing.balance!.pitch, 'contactBase');
  assert.throws(() => validateCareer(missing), /未対応/);
});

test('同じ伸びしろでも熟練するほど上昇は緩やか。耐性は実戦の負傷リスクだけに作用する', () => {
  const c = sample('gain91');
  assert.equal(learningRate(c, 97000), 1);
  assert.equal(injuryFactor(c, 90000), 1);
  enableBalance(c);
  assert.equal(learningRate(c, 40000), 1);
  assert.ok(learningRate(c, 66000) < learningRate(c, 55000));
  assert.ok(learningRate(c, 94000) < learningRate(c, 66000));
  assert.ok(learningRate(c, 120000) > 0);
  assert.equal(injuryFactor(c, 60000), 1);
  assert.ok(injuryFactor(c, 40000) > injuryFactor(c, 80000));
});

test('査定の年齢要素は実力分だけに作用し、実績と救援の役割も年俸に反映する', async () => {
  const c = sample('salary91');
  enableBalance(c);
  const next = (await playDay(c)).career;
  const index = recordIndex(next).seasons.get(next.season.year)!;
  const t = [...index.rows.values()].find((r) => (r.totals.pitching?.outsRecorded ?? 0) > 0)!;
  const pitcher = next.players.find((v) => v.playerId === t.playerId)!;
  const a = t.totals.pitching!;
  pitcher.profile.birthDate = '1998-01-01';
  const base = assessment(next, pitcher);
  const holds = a.holds ?? 0;
  a.holds = holds + 30;
  const setup = assessment(next, pitcher);
  assert.ok(setup.recommended > base.recommended);
  a.holds = holds;
  a.saves = (a.saves ?? 0) + 30;
  const closer = assessment(next, pitcher);
  assert.ok(closer.recommended > setup.recommended);
  pitcher.profile.birthDate = '1985-01-01';
  assert.ok(assessment(next, pitcher).recommended <= closer.recommended);
  assert.equal(assessment(next, pitcher).old, base.old);
  const b = [...index.rows.values()].find((r) => (r.totals.batting?.atBats ?? 0) > 0)!;
  const batter = next.players.find((v) => v.playerId === b.playerId)!;
  const start = assessment(next, batter).recommended;
  const hit = b.totals.batting!;
  hit.atBats += 200;
  hit.plateAppearances += 200;
  hit.hits += 60;
  hit.homeRuns += 20;
  hit.runs += 25;
  hit.runsBattedIn += 45;
  assert.ok(assessment(next, batter).recommended > start);
});
