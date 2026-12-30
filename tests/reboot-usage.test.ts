import { playerStats } from '../src/reboot/stats.ts';
import type { GameResult } from '../src/game/types.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCareer,
  fixtureFor,
  validateCareer,
  closeSeason,
  careerDate,
} from '../src/reboot/career.ts';
import {
  formationChanges,
  formationDraft,
  commitFormation,
  selectTeam,
  advanceUsageConditions,
} from '../src/reboot/management.ts';
import { createGame } from '../src/game/engine.ts';
import { usageReliefDecision } from '../src/game/pitcher-usage.ts';
const make = () => createCareer('usage-unit', 20261224, 'club-h');

test('R2は元の能力・個別持ち球・適性を保持した32人、R1は60人のまま', () => {
  const c = make(),
    legacy = createCareer('legacy', 20261224, 'club-h', 'legacy');
  assert.equal(c.players.length, 128);
  assert.equal(legacy.players.length, 60);
  for (const p of legacy.players) {
    const next = c.players.find((v) => v.playerId === p.playerId)!;
    assert.deepEqual(next.abilities, p.abilities);
    assert.deepEqual(next.development, p.development);
    assert.deepEqual(next.pitches, p.pitches);
  }
  for (const club of c.clubs)
    assert.equal(c.players.filter((p) => p.clubId === club.clubId).length, 32);
  validateCareer(c);
});
test('一・二軍の下書きは確定前の名簿・履歴を変えず、同人数の交換も検出する', () => {
  const c = make();
  const saved = formationDraft(c);
  const draft = structuredClone(saved);
  const before = structuredClone(c.management);
  const down = draft.firstIds.pop()!;
  const up = c.players.find(
    (p) => p.clubId === c.controlledClubId && !saved.firstIds.includes(p.playerId),
  )!.playerId;
  draft.firstIds.push(up);

  assert.deepEqual(formationChanges(saved, draft), {
    promoted: [up],
    demoted: [down],
    registration: true,
    dirty: true,
  });
  draft.firstIds.pop();
  draft.firstIds.unshift(down);
  assert.equal(formationChanges(saved, draft).dirty, false);
  draft.rotation.reverse();
  assert.equal(formationChanges(saved, draft).registration, false);
  assert.equal(formationChanges(saved, draft).dirty, true);
  assert.deepEqual(c.management, before);
});

test('編成の往復移動は抹消を発生させず、最終差分だけ10日の待機を記録', () => {
  const c = make(),
    d = formationDraft(c),
    id = d.firstIds.find(
      (id) => !d.lineup.some((s) => s.playerId === id) && !c.clubs[1]!.pitcherIds.includes(id),
    )!;
  const original = [...d.firstIds];
  d.firstIds = d.firstIds.filter((v) => v !== id);
  d.firstIds.push(id);
  const same = commitFormation(c, d);
  assert.deepEqual(same.management!.registrationLog, []);
  d.firstIds = original.filter((v) => v !== id);
  const down = commitFormation(c, d);
  assert.equal(down.management!.players[id]!.eligibleOn, '2026-04-11');
  const up = formationDraft(down);
  up.firstIds.push(id);
  assert.throws(() => commitFormation(down, up), /再登録/);
  down.management!.players[id]!.eligibleOn = '2026-04-01';
  assert.equal(commitFormation(down, up).management!.players[id]!.level, 'first');
  assert.equal(c.management!.players[id]!.level, 'first');
});
test('枠超過・固定違反・他球団・役割重複は確定前に拒否', () => {
  const c = make(),
    d = formationDraft(c);
  d.firstIds = c.players.filter((p) => p.clubId === c.controlledClubId).map((p) => p.playerId);
  assert.throws(() => commitFormation(c, d), /31/);
  const d2 = formationDraft(c);
  d2.pins[d2.firstIds[0]!] = 'farm';
  assert.throws(() => commitFormation(c, d2), /二軍固定/);
  const d3 = formationDraft(c);
  d3.relief[0]!.playerId = d3.rotation[0]!;
  assert.throws(() => commitFormation(c, d3), /重複/);
});
test('順番の変更が次の先発へ反映し、当日起用は理想オーダーを上書きしない', () => {
  const c = make(),
    d = formationDraft(c);
  d.rotation.reverse();
  const edited = commitFormation(c, d);
  assert.equal(selectTeam(edited, c.controlledClubId, '2026-04-01').starterId, d.rotation[0]);
  const id = d.lineup[0]!.playerId,
    p = edited.players.find((v) => v.playerId === id)!;
  p.energyMilli = 10000;
  const before = structuredClone(edited.clubs[1]!.lineup),
    selection = selectTeam(edited, c.controlledClubId, '2026-04-01');
  assert.notEqual(selection.lineup[0]!.playerId, id);
  assert.match(selection.changes[0]!.reason, /体力/);
  assert.deepEqual(edited.clubs[1]!.lineup, before);
  edited.management!.clubs[c.controlledClubId]!.autoRest = false;
  assert.equal(selectTeam(edited, c.controlledClubId, '2026-04-01').lineup[0]!.playerId, id);
});
test('休養・二軍を当日投手から外し、適性とスタミナは球数目安へ独立して作用', () => {
  const c = make(),
    club = c.clubs[1]!,
    s = selectTeam(c, club.clubId, '2026-04-01');
  assert.ok(s.excluded.some((v) => v.reason.includes('ローテーション')));
  assert.ok(!s.benchIds.includes(club.pitcherIds.at(-1)!));
  const p = c.players.find((p) => p.playerId === s.starterId)!,
    base = structuredClone(p.abilities),
    before = s.pitchLimits[p.playerId]!;
  p.development.pitchingAptitudes.starterMilli = 0;
  assert.ok(selectTeam(c, club.clubId, '2026-04-01').pitchLimits[p.playerId]! <= before);
  assert.deepEqual(p.abilities, base);
});
test('8回のセットアッパー・9回の抑えへ回頭で切替。未登録・既登板者は使わない', () => {
  const c = make(),
    fixture = fixtureFor(c, c.season.games[0]!),
    g = createGame(123, fixture, 'game-prototype-v11', c.matchConfig, c.errorConfig);
  const side = 'home',
    plan = c.management!.clubs[fixture.teams.home.clubId]!;
  g.state.inning = 8;
  g.state.half = 'top';
  g.state.score = { home: 2, away: 1 };
  g.state.outs = 0;
  g.state.paPitches = 0;
  const setup = plan.relief.find((r) => r.role === 'setup')!.playerId,
    closer = plan.relief.find((r) => r.role === 'closer')!.playerId;
  assert.equal(usageReliefDecision(g.state, fixture, side, 30, 80)?.selectedId, setup);
  g.state.inning = 9;
  assert.equal(usageReliefDecision(g.state, fixture, side, 30, 80)?.selectedId, closer);
  g.state.usageHalf!.home = '9:top';
  assert.equal(usageReliefDecision(g.state, fixture, side, 30, 80), undefined);
  g.state.usageHalf!.home = '8:top';
  g.state.usedPitcherIds!.home.push(closer);
  assert.notEqual(usageReliefDecision(g.state, fixture, side, 30, 80)?.selectedId, closer);
});
test('調子は個人ストリームで再現でき、能力と成長用乱数を消費しない', () => {
  const c = make(),
    copy = structuredClone(c),
    rng = structuredClone(c.rng),
    abilities = structuredClone(c.players[0]!.abilities);
  advanceUsageConditions(c, '2026-05-01');
  advanceUsageConditions(copy, '2026-05-01');
  assert.deepEqual(c.management!.players, copy.management!.players);
  assert.deepEqual(c.rng, rng);
  assert.deepEqual(c.players[0]!.abilities, abilities);
  assert.ok(Object.values(c.management!.players).some((p) => p.condition.conditionMilli !== 50000));
});

test('未登板の0行を出場成績にせず、オフ移行でも調子の日付を世界に合わせる', () => {
  const c = make();
  // 年度境界だけの合成データ。実試合の完走確認は別のブラウザー検証で行う。
  for (const g of c.season.games)
    g.result = {
      gameId: g.gameId,
      resultRevision: 1,
      winner: 'draw',
      score: { home: 0, away: 0 },
      innings: { home: [0], away: [0] },
      batting: [],
      pitching: [],
      totalPitches: 0,
      completedAppearances: 0,
      contributionKey: 'usage-boundary-only',
    } satisfies GameResult;
  const id = c.clubs[0]!.pitcherIds[0]!;
  c.season.games[0]!.result!.pitching = [
    {
      playerId: id,
      pitches: 0,
      battersFaced: 0,
      outsRecorded: 0,
      hitsAllowed: 0,
      homeRunsAllowed: 0,
      strikeouts: 0,
      walks: 0,
      hitBatters: 0,
      runsAllowed: 0,
      earnedRuns: 0,
    },
  ];
  assert.equal(playerStats(c, id).pitching, null);
  c.season.dayIndex = c.season.dates.length;
  closeSeason(c);
  assert.ok(
    Object.values(c.management!.players).every((u) => u.condition.lastUpdatedOn === careerDate(c)),
  );
  validateCareer(c);
});

test('控えも消耗している場合は二軍を緊急登録せず、続行理由を残す', () => {
  const c = make();
  for (const p of c.players.filter((p) => p.clubId === c.controlledClubId)) p.energyMilli = 0;
  const s = selectTeam(c, c.controlledClubId, '2026-04-01');
  assert.equal(s.changes.length, 0);
  assert.equal(s.notices!.length, 9);
  assert.ok(s.lineup.every((v) => c.management!.players[v.playerId]!.level === 'first'));
  assert.match(s.starterReason, /全員が休養基準未達/);
});
