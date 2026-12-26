import { pennantV5Config } from '../config/reboot/pennant.ts';
import { recordFielding } from '../src/game/fielding.ts';
import { nextRandom } from '../src/engine/rng.ts';
import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCareer, fixtureFor, playDay, validateCareer } from '../src/reboot/career.ts';
import { formationDraft, commitFormation, selectTeam } from '../src/reboot/management.ts';
import { initializeFielders, positionFactor, workload } from '../src/reboot/substitutions.ts';
import { activeFixture, applyFielderChange } from '../src/game/fielders.ts';
import { fielderDecisions } from '../src/game/fielder-ai.ts';
import { defaultTactics, type FielderCommand } from '../src/game/fielder-types.ts';
import {
  createGame,
  resolveAppearance,
  stepRecord,
  situation,
  runToCompletion,
} from '../src/game/engine.ts';
import { finalizeGame } from '../src/game/results.ts';

import { settleEarnedRuns } from '../src/game/earned-runs.ts';
import type { GameRecord, GameEvent, Runner } from '../src/game/types.ts';
import { pennantV4Config } from '../config/reboot/pennant.ts';
import { substitutionConfig } from '../config/reboot/substitutions.ts';
import { saveCareer, loadCareer, readGame, prepareGames } from '../src/reboot/storage.ts';
import { playerStats } from '../src/reboot/stats.ts';

function start() {
  const c = createCareer('fielders', 20261224, 'club-h', 'pennant', pennantV5Config);
  const g = c.season.games[0]!;
  const r = createGame(121, fixtureFor(c, g), 'game-prototype-v11', c.matchConfig, c.errorConfig);
  r.selection = {
    version: 'pregame-selection-v1',
    teams: {
      home: selectTeam(c, g.homeClubId, g.date),
      away: selectTeam(c, g.awayClubId, g.date),
    },
  };
  initializeFielders(c, r);
  return { c, r, b: r.fielders!, s: r.state };
}
const cmd = (
  outId: string,
  inId: string,
  kind: FielderCommand['kind'] = 'hit',
): FielderCommand => ({
  side: kind === 'defense' || kind === 'switch' ? 'home' : 'away',
  kind,
  outId,
  inId,
  reason: '指定',
});

test('交代は打席前の自軍ベンチから。次打者・重複・再出場・攻守・終了時の検査は元状態を変えない', () => {
  const { r, b, s } = start();
  const { order, bench } = b.teams.away;
  const previous = structuredClone(b);
  const out = order[0]!.playerId,
    sub = bench[0]!;
  const first = applyFielderChange(b, s, cmd(out, sub));
  assert.equal(first.fielders.teams.away.order[0]!.playerId, sub);
  assert.deepEqual(first.fielders.teams.away.removed, [out]);
  assert.ok(!first.fielders.teams.away.bench.includes(sub));
  assert.throws(() => applyFielderChange(first.fielders, s, cmd(sub, out)));
  for (const id of [
    out,
    order[1]!.playerId,
    b.teams.home.bench[0]!,
    r.fixture.teams.away.pitcherIds[0]!,
    'absent',
  ]) {
    assert.throws(() => applyFielderChange(b, s, cmd(out, id)));
  }
  assert.throws(() => applyFielderChange(b, s, cmd(order[1]!.playerId, sub)));
  assert.throws(() => applyFielderChange(b, s, cmd(out, sub, 'run')));
  assert.throws(() => applyFielderChange(b, s, { ...cmd(out, sub), side: 'home' }));
  for (const patch of [
    { paPitches: 1 },
    { outs: 3 },
    { phase: 'gameComplete' as const },
    { phase: 'halfComplete' as const },
  ]) {
    assert.throws(() => applyFielderChange(b, { ...s, ...patch }, cmd(out, sub)));
  }
  assert.deepEqual(b, previous);
  assert.deepEqual(order, r.fixture.teams.away.lineup);
});

test('代走は各塁で元の走者、出塁事由・イベント番号・責任投手を保持し、打順も引き継ぐ', () => {
  const { b, s } = start();
  const out = b.teams.away.order[8]!.playerId,
    sub = b.teams.away.bench[0]!;
  const runner: Runner = {
    originalRunnerId: out,
    currentRunnerId: out,
    reachedReason: 'walk',
    responsiblePitcherId: 'previous',
    reachedEventSeq: 45,
    runInstanceId: 'r1',
  };
  for (const base of [0, 1, 2]) {
    s.baseOccupants = [null, null, null];
    s.baseOccupants[base] = runner;
    const next = applyFielderChange(b, s, cmd(out, sub, 'run'));
    assert.deepEqual(next.baseOccupants[base], { ...runner, currentRunnerId: sub });
    assert.equal(next.fielders.teams.away.order[8]!.playerId, sub);
    assert.equal(next.fielders.changes[0]!.base, base + 1);
    assert.equal(s.baseOccupants[base]!.currentRunnerId, out);
  }
});

test('守備変更では打順と元能力を固定。DHとの交換禁止、移動先で再計算して往復しても減衰が累積しない', () => {
  const { b, s, r } = start();
  const t = b.teams.home;
  const [a, d] = t.order.filter((slot) => slot.position !== 'DH').map((slot) => slot.playerId) as [
    string,
    string,
  ];
  const dh = t.order.find((slot) => slot.position === 'DH')!.playerId;
  const target = t.order.find((slot) => slot.playerId === d)!.position;
  const prev = structuredClone(r.fixture);
  const range = (f: typeof b) =>
    activeFixture(r, f).players.find((p) => p.playerId === a)!.fieldingRange.valueMilli;
  const before = range(b);
  assert.throws(() => applyFielderChange(b, s, cmd(a, dh, 'switch')));
  assert.throws(() => applyFielderChange(b, s, cmd(dh, t.bench[0]!, 'defense')));
  const sw = applyFielderChange(b, s, cmd(a, d, 'switch')).fielders;
  assert.deepEqual(
    sw.teams.home.order.map((v) => v.playerId),
    t.order.map((v) => v.playerId),
  );
  assert.equal(range(sw), Math.round((b.values[a]!.range * b.values[a]!.factors[target]!) / 1000));
  assert.equal(range(applyFielderChange(sw, s, cmd(a, d, 'switch')).fielders), before);
  assert.deepEqual(prev, r.fixture);
  assert.ok(
    positionFactor(700, 60000, 120000, substitutionConfig) >
      positionFactor(700, 60000, 0, substitutionConfig),
  );
  for (let v = 0; v <= 120000; v += 200)
    assert.equal(positionFactor(700, v, 120000), 700 + Math.round((300 * v) / 120000));
});

// 固定打席を既存の走者処理に通し、継投後に代走が本塁へ到達するケースを構成。
function plate(
  r: GameRecord,
  outcome: 'walk' | 'homeRun' | 'strikeout' | 'reachedOnError',
  pitcherId: string,
) {
  const state = r.state;
  const id = r.fielders!.teams.away.order[state.lineupIndex.away]!.playerId;
  const e = {
    gameId: state.gameId,
    eventSeq: state.nextEventSeq,
    appearanceId: 'pa' + state.nextAppearanceNo,
    kind: 'pitch',
    pitch: { batterId: id, pitcherId },
    before: situation(state),
    credits: [],
    runnerActions: [],
    runDecisions: [],
    outDecisions: [],
    ...(outcome === 'reachedOnError' ? { errorEvaluation: { occurred: true } } : {}),
    rulesetVersion: 'game-rules-prototype-v11',
    simulationVersion: 'game-prototype-v11',
    battedBall: null,
  } as unknown as GameEvent;
  resolveAppearance(state, e, activeFixture(r, r.fielders!), outcome, id, pitcherId);
  e.after = situation(state);
  state.nextEventSeq++;
  r.events.push(e);
  return e;
}

for (const reached of ['walk', 'reachedOnError'] as const)
  test('継投前の' + reached + 'に代走。生還は代走、失点は前投手、失策出塁は非自責', () => {
    const { r, b, s } = start();
    const [first, second] = r.fixture.teams.home.pitcherIds;
    const runner = b.teams.away.order[0]!.playerId,
      sub = b.teams.away.bench[0]!;
    plate(r, reached, first!);
    const next = applyFielderChange(b, s, cmd(runner, sub, 'run'));
    r.fielders = next.fielders;
    s.baseOccupants = next.baseOccupants;
    const e = plate(r, 'homeRun', second!);
    s.phase = 'gameComplete';
    settleEarnedRuns(r);
    const run = e.runDecisions.find((v) => v.playerId === sub)!;
    assert.equal(run.responsiblePitcherId, first);
    assert.equal(run.earnedForPitcher, reached === 'walk');
    assert.equal(run.earnedForTeam, reached === 'walk');
    assert.ok(e.credits.some((v) => v.playerId === sub && v.metricCode === 'runs'));
    assert.equal(
      e.credits.filter((v) => v.playerId === first && v.metricCode === 'earnedRuns').length,
      reached === 'walk' ? 1 : 0,
    );
    assert.equal(
      e.credits.filter((v) => v.playerId === second && v.metricCode === 'earnedRuns').length,
      1,
    );
    assert.equal(s.score.away, 2);
    assert.equal(s.lineupIndex.away, 2);
  });

test('相手の左右・回・方針・自動休養・残り人数で代打の判断を変更', () => {
  const { b, s } = start();
  const team = b.teams.away;
  const out = team.order.findIndex((v) => v.position === 'DH');
  s.lineupIndex.away = out;
  const target = team.bench[0]!;
  for (const v of Object.values(b.values)) {
    v.hit = { L: 50000, R: 50000 };
    v.rest = false;
  }
  b.values[target]!.hit.L += 6000;
  s.inning = 6;
  const calls = (arm: 'L' | 'R') => fielderDecisions(b, s, arm).filter((m) => m.kind === 'hit');
  assert.equal(calls('L').length, 0);
  b.tactics.away.hit = 'active';
  assert.equal(calls('L')[0]!.inId, target);
  assert.equal(calls('R').length, 0);
  s.inning = 7;
  b.tactics.away.hit = 'cautious';
  assert.equal(calls('L').length, 0);
  b.tactics.away.hit = 'normal';
  assert.equal(calls('L').length, 1);
  b.values[target]!.rest = true;
  assert.equal(calls('L').length, 0);
  b.values[target]!.rest = false;
  team.bench = team.bench.slice(0, 2);
  assert.equal(calls('L').length, 0);
});

test('試合を通じて代打・守備固めを反映。打席・守備アウトと初期オーダーを検算し、途中状態からも一致', () => {
  const { b, r, s } = start();
  const hitter = b.teams.away.bench[0]!,
    defender = b.teams.home.bench[0]!;
  const initial = structuredClone(r.fixture.teams);
  const batting = applyFielderChange(b, s, cmd(b.teams.away.order[0]!.playerId, hitter)).fielders;
  const catcher = b.teams.home.order.find((v) => v.position === 'C')!.playerId;
  r.fielders = applyFielderChange(batting, s, cmd(catcher, defender, 'defense')).fielders;
  stepRecord(r);
  assert.equal(r.events[0]!.pitch!.batterId, hitter);
  assert.ok(
    r.events[0]!.defensiveAlignment!.some((v) => v.playerId === defender && v.position === 'C'),
  );
  const again = structuredClone(r);
  for (const game of [r, again]) {
    runToCompletion(game);
    finalizeGame(game);
  }
  assert.deepEqual(again.result, r.result);
  assert.deepEqual(r.fixture.teams, initial);
  const res = r.result!;
  const line = res.batting.find((p) => p.playerId === hitter)!;
  assert.ok(line.plateAppearances > 1);
  assert.equal(line.pinchAppearances, 1);
  const first = r.events.find((v) => v.pitch?.batterId === hitter && v.outcome)!;
  assert.equal(line.pinchHits, Number(first.credits.some((v) => v.metricCode === 'hits')));
  assert.equal(line.pinchAtBats, Number(first.credits.some((v) => v.metricCode === 'atBats')));
  assert.equal(res.batting.find((v) => v.playerId === defender)!.defensiveEntries, 1);
  assert.equal(
    res.fielding!.reduce((s, l) => s + l.fieldingOuts, 0),
    9 * res.pitching.reduce((s, l) => s + l.outsRecorded, 0),
  );
  assert.equal(res.batting.filter((v) => v.starts).length, 18);
});

test('編成の采配方針を保存し、終日の交代記録・打席ゼロの途中出場も再読込と通算で維持する', async () => {
  const c = createCareer('tactics-career', 20261224, 'club-h', 'pennant', pennantV5Config);
  const d = formationDraft(c);
  assert.deepEqual(d.tactics, defaultTactics);
  d.tactics = { hit: 'active', run: 'cautious', defense: 'active' };
  const edited = commitFormation(c, d);
  const { career, blocks } = await playDay(edited);
  const saved = await saveCareer(career, await prepareGames(career.careerId, blocks), 0, 'auto');
  const resumed = (await loadCareer(career.careerId, 'auto')).career;
  assert.deepEqual(formationDraft(resumed).tactics, d.tactics);
  assert.deepEqual(saved.career, resumed);
  const lines = blocks.flatMap((b) => b.record.result!.batting);
  const bench = lines.filter((b) => b.substitutions);
  assert.ok(bench.some((b) => b.plateAppearances === 0));
  for (const b of bench) assert.deepEqual(playerStats(resumed, b.playerId, 2026).batting, b);
  const changed = blocks.find((b) => b.record.fielders!.changes.length)!;
  const game = await readGame(resumed, changed.gameId);
  assert.deepEqual(game.fielders, changed.record.fielders);
  assert.deepEqual(game.result, changed.record.result);
  const available = blocks.flatMap((b) =>
    Object.values(b.record.fielders!.teams).flatMap((t) => t.bench),
  );
  assert.ok(available.length);
  assert.ok(!lines.some((b) => available.includes(b.playerId)));
});

test('途中の守備位置ごとに習熟度を分け、出場量に応じて負荷を計算する', async () => {
  const { c } = start();
  const next = await playDay(c);
  const rec = next.blocks.find((b) =>
    b.record.fielders!.changes.some((m) => m.kind === 'defense'),
  )!.record;
  const sub = rec.fielders!.changes.find((m) => m.kind === 'defense')!;
  const line = rec.result!.fielding!.find(
    (f) => f.playerId === sub.inId && f.position === sub.position,
  )!;
  assert.ok(line.fieldingOuts > 0 && line.fieldingOuts < 27);
  const before = c.players.find((p) => p.playerId === line.playerId)!;
  const skill = before.development.positionSkills[line.position];
  const expected = Math.min(
    skill.familiarity.ceilingMilli,
    skill.familiarity.valueMilli +
      Math.round(
        ((c.management!.config.familiarityGainMilli +
          Math.round(
            (c.management!.config.familiarityAptitudeWeightMilli * skill.aptitudeMilli) / 120000,
          )) *
          line.fieldingOuts) /
          substitutionConfig.regulationOuts,
      ),
  );
  assert.equal(
    next.career.players.find((v) => v.playerId === line.playerId)!.development.positionSkills[
      line.position
    ].familiarity.valueMilli,
    expected,
  );
  const loads = workload(next.blocks);
  assert.ok(loads.get(line.playerId)! > 0 && loads.get(line.playerId)! < 1000);
  const never = rec.fielders!.teams[sub.side].bench;
  assert.ok(never.every((id) => !loads.has(id)));
});

test('通常v4の旧保存を再開しても試合モデル・名簿・未集計の起用指標を変更しない', async () => {
  const c = createCareer('v4-compatibility', 20261224, 'club-h', 'pennant', pennantV5Config);
  c.pennant!.config = structuredClone(pennantV4Config);
  for (const plan of Object.values(c.management!.clubs)) delete plan.tactics;
  const saved = await saveCareer(c, [], 0, 'auto');
  const loaded = await loadCareer(saved.career.careerId, 'auto');
  assert.equal(loaded.career.pennant!.config.version, 'reboot-pennant-v4');
  assert.equal(formationDraft(loaded.career).tactics, undefined);
  const { blocks } = await playDay(loaded.career);
  for (const { record: r } of blocks) {
    assert.equal(r.state.simulationVersion, 'game-prototype-v11');
    assert.equal(r.fielders, undefined);
    assert.equal(r.fixture.teams.away.reserveIds, undefined);
    assert.equal(r.result!.batting.length, 18);
    assert.ok(r.result!.batting.every((b) => b.pinchHits === undefined));
  }
});

test('破損した采配設定と交代係数を拒否する', () => {
  const { c } = start();
  const d = formationDraft(c);
  delete d.tactics;
  assert.throws(() => commitFormation(c, d), /方針/);
  const cfg = c.pennant!.config;
  assert.ok(cfg.version === 'reboot-pennant-v5');
  cfg.substitutions.regulationOuts = 0;
  assert.throws(() => validateCareer(c), /基準守備アウト/);
});

test('代走と守備固めの方針は独立し、同点の守備側は控えを温存する', () => {
  const { b, s } = start();
  const offense = b.teams.away,
    defense = b.teams.home;
  const run = offense.bench[0]!,
    glove = defense.bench[0]!;
  for (const v of Object.values(b.values)) {
    v.rest = false;
    v.hit = { L: 50000, R: 50000 };
    v.running = 50000;
    v.defense = {
      C: 50000,
      SS: 50000,
      '1B': 50000,
      '2B': 50000,
      '3B': 50000,
      LF: 50000,
      CF: 50000,
      RF: 50000,
    };
  }
  b.values[run]!.running = 80000;
  b.values[glove]!.defense.C = 94000;
  s.inning = 6;
  s.score.home = 1;
  const runner = offense.order[8]!.playerId;
  s.baseOccupants[0] = {
    originalRunnerId: runner,
    currentRunnerId: runner,
    runInstanceId: 'r',
    responsiblePitcherId: 'p',
    reachedEventSeq: 5,
    reachedReason: 'single',
  };
  assert.equal(fielderDecisions(b, s, 'R').length, 0);
  b.tactics.away.run = 'active';
  assert.equal(fielderDecisions(b, s, 'R')[0]!.inId, run);
  s.score.home = 2;
  assert.equal(fielderDecisions(b, s, 'R').length, 0);
  s.baseOccupants[0] = null;
  b.tactics.home.defense = 'active';
  assert.equal(fielderDecisions(b, s, 'R')[0]!.inId, glove);
  s.score.home = 0;
  assert.equal(fielderDecisions(b, s, 'R').length, 0);
  s.score.home = 4;
  assert.equal(fielderDecisions(b, s, 'R').length, 0);
});

test('代走の生還は元の出塁だけに集計し、次の自分の打席の得点を混ぜない', () => {
  const { r, b, s } = start();
  const pitcher = r.fixture.teams.home.pitcherIds[0]!;
  const sub = b.teams.away.bench[0]!;
  plate(r, 'walk', pitcher);
  const next = applyFielderChange(b, s, cmd(b.teams.away.order[0]!.playerId, sub, 'run'));
  r.fielders = next.fielders;
  s.baseOccupants = next.baseOccupants;
  plate(r, 'homeRun', pitcher);
  for (let i = 2; i <= 9; i++) plate(r, 'homeRun', pitcher);
  // 固定結果だけの一回表。投球数と守備配置を通常の集計器へ渡す。
  for (const e of r.events) {
    recordFielding(e, activeFixture(r, r.fielders));
    e.credits.push({
      category: 'pitching',
      creditId: 'pitch' + e.eventSeq,
      playerId: pitcher,
      clubId: r.fixture.teams.home.clubId,
      metricCode: 'pitches',
      amount: 1,
      ruleRef: e.rulesetVersion,
      sourceEventSeq: e.eventSeq,
    });
  }
  r.state.totalPitches = r.events.length;
  r.state.phase = 'gameComplete';
  const line = finalizeGame(r).batting.find((l) => l.playerId === sub)!;
  assert.equal(line.runs, 2);
  assert.equal(line.pinchRunnerRuns, 1);
  assert.equal(line.pinchRuns, 1);
  assert.equal(line.plateAppearances, 1);
  assert.equal(line.homeRuns, 1);
});

test('同じ出場負荷を消耗と傷病に使用し、未出場の控えを抽選に含めない', async () => {
  const { c } = start();
  c.pennant!.config.injuryBaseChance = 1;
  c.pennant!.config.injuryFatigueChance = 0;
  const { career, blocks } = await playDay(c);
  const loads = workload(blocks);
  const unused = blocks.flatMap(({ record }) =>
    Object.values(record.fielders!.teams).flatMap((t) => t.bench),
  );
  assert.ok(unused.length);
  for (const id of unused) assert.equal(career.management!.players[id]!.injury, undefined);
  let rng = c.pennant!.healthRng;
  let partial = 0;
  for (const p of c.players) {
    const exposure = loads.get(p.playerId);
    if (!exposure) continue;
    const draw = nextRandom(rng);
    const injury = draw.value < exposure / 1000;
    rng = injury ? nextRandom(draw.state).state : draw.state;
    assert.equal(!!career.management!.players[p.playerId]!.injury, injury);
    if (exposure < 1000) {
      partial++;
      const fatigue = Math.max(
        0,
        p.fatigueMilli +
          Math.floor(Math.round((13500 * exposure) / 1000) / 3) -
          c.rules.dailyFatigueRecoveryMilli,
      );
      assert.equal(career.players.find((v) => v.playerId === p.playerId)!.fatigueMilli, fatigue);
    }
  }
  assert.ok(partial > 0);
  assert.deepEqual(career.pennant!.healthRng, rng);
});
