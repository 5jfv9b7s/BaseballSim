import { simulateProfilePitch } from '../engine/pitch-profile.ts';
import { createIndividualPitchFixture } from '../data/datasets/individual-pitches.ts';
import {
  validateBullpenFixture,
  initialBullpen,
  prepareBullpen,
  finishBullpenEvent,
} from './bullpen.ts';
import type { BullpenAction } from './bullpen-types.ts';
import { validatePitcherUsage, usageReliefDecision } from './pitcher-usage.ts';
import { validateReliefFixture } from './relief.ts';
import { performanceFixture } from './performance.ts';
import { createErrorConfig, validateErrorConfig, type ErrorConfig } from './error-config.ts';
import { createErrorFixture } from './fixture-v2.ts';
import { evaluateFieldingError } from './fielding-error.ts';
import { recordFielding } from './fielding.ts';
import { createMatchConfig, validateMatchConfig, type MatchConfig } from './config.ts';
import { simulateConfiguredPitch } from '../engine/pitch-configured.ts';
import { generateConfiguredBattedBall } from './batted-ball-configured.ts';
import { evaluateInPlayV2 } from './in-play-v2.ts';
import { evaluateInPlay } from './in-play.ts';
import { simulatePitchV4 } from '../engine/pitch-v4.ts';
import { simulatePitchV3 } from '../engine/pitch-v3.ts';
import { simulatePitchV2 } from '../engine/pitch-v2.ts';
import type { Fixture, PrototypeState } from '../engine/types.ts';
import { simulatePitch } from '../engine/pitch.ts';
import { MODEL as PITCH_MODEL } from '../engine/model.ts';
import { ensure, integer, validateFixture, validateRng } from '../engine/validation.ts';
import { generateBattedBall } from './batted-ball.ts';
import { afterPlay } from './designated.ts';
import { activeFixture } from './fielders.ts';
import { automaticChanges } from './fielder-ai.ts';
import { createGameFixture } from './fixture.ts';
import { GAME_MODEL as m } from './model.ts';
import {
  gameModel,
  usesMatchConfig,
  usesErrors,
  usesFieldersChoice,
  usesFielding,
  type GameModelVersion,
} from './model-registry.ts';
import { hitDestinations } from './running.ts';
import type {
  AppearanceOutcome,
  GameEvent,
  GameFixture,
  GameRecord,
  GameState,
  Runner,
  Situation,
  TeamSide,
} from './types.ts';

export const offenseSide = (state: Situation): TeamSide => (state.half === 'top' ? 'away' : 'home');
export const defenseSide = (state: Situation): TeamSide => (state.half === 'top' ? 'home' : 'away');
export function situation(state: GameState): Situation {
  return structuredClone({
    inning: state.inning,
    half: state.half,
    outs: state.outs,
    count: state.count,
    score: state.score,
    baseOccupants: state.baseOccupants,
  });
}

export function validateGameFixture(fixture: GameFixture): void {
  const field = fixture.fieldModel;
  if (field !== undefined) {
    ensure(
      field?.version === 'field-091-v1' &&
        [
          field.transferSpreadSeconds,
          field.tripleLeadSeconds,
          field.doubleMarginSeconds,
          field.relaySeconds,
          field.outfieldDepth,
          field.readSpreadSeconds,
        ].every((v) => Number.isFinite(v) && v >= 0),
      '未対応の送球・進塁設定です',
    );
    for (const p of fixture.players) {
      integer(p.throwingMilli!, 0, 120000, '送球');
      integer(p.baserunningMilli!, 0, 120000, '走塁');
    }
  }
  validateReliefFixture(fixture);
  validatePitcherUsage(fixture);
  validateBullpenFixture(fixture);
  ensure(
    [m.datasetVersion, 'game-fixture-v2'].includes(fixture.initialDatasetVersion),
    '未対応の試合データ版です',
  );
  for (const side of ['away', 'home'] as const) {
    const team = fixture.teams[side];
    ensure(
      team.side === side &&
        team.lineup.length === 9 &&
        (fixture.initialDatasetVersion === 'game-fixture-v2'
          ? team.pitcherIds.length >= 1
          : team.pitcherIds.length === 3),
      '打順9人と投手が必要です（旧名簿は投手3人）',
    );
    const positions = new Set(team.lineup.map((p) => p.position));
    ensure(
      positions.size === 9 &&
        ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'].every((p) =>
          positions.has(p as never),
        ),
      '守備位置が不正です',
    );
    const paired = team.dh?.mode === 'none' || team.dh?.mode === 'dual';
    if (paired)
      ensure(
        team.lineup.find((s) => s.position === 'DH')?.playerId === team.pitcherIds[0],
        '先発投手の打順がありません',
      );
    const roster = [
      ...team.lineup.map((p) => p.playerId),
      ...team.pitcherIds.slice(paired ? 1 : 0),
      ...(team.reserveIds ?? []),
    ];
    ensure(new Set(roster).size === roster.length, '名簿が重複しています');
    const club = fixture.clubs.find((c) => c.clubId === team.clubId);
    ensure(
      club &&
        roster.length === club.playerIds.length &&
        roster.every((id) => club.playerIds.includes(id)),
      '球団の名簿参照が不正です',
    );
    ensure(typeof team.name === 'string' && team.name.trim().length > 0, '球団名が必要です');
    ensure(club.name === team.name, '球団名とチーム名が一致しません');
    for (const pitcherId of team.pitcherIds) {
      validateFixture({
        ...fixture,
        matchup: {
          pitcherId,
          catcherId: team.lineup.find((p) => p.position === 'C')!.playerId,
          batterId: fixture.teams[side === 'home' ? 'away' : 'home'].lineup[0]!.playerId,
        },
      });
    }
  }
  for (const player of fixture.players) {
    for (const a of [
      player.powerVsRight,
      player.powerVsLeft,
      player.runningSpeed,
      player.fieldingRange,
      player.armStrength,
      ...(fixture.initialDatasetVersion === 'game-fixture-v2' ? [player.fielding?.catching] : []),
    ]) {
      ensure(a, '捕球能力が不足しています');
      integer(a.valueMilli, 0, 120000, '試合能力');
      integer(a.ceilingMilli, a.valueMilli, 120000, '試合能力上限');
    }
  }
}

export function createGame(
  seed = 20260923,
  fixture: GameFixture | undefined = undefined,
  // 呼出側の旧fixtureを維持するため既定はv10。新規UI/世界は版を明示する。
  version: GameModelVersion = 'game-prototype-v10',
  config?: MatchConfig,
  errorConfig?: ErrorConfig,
): GameRecord {
  const model = gameModel(version);
  fixture ??=
    version === 'game-prototype-v11'
      ? createIndividualPitchFixture()
      : usesErrors(version)
        ? createErrorFixture()
        : createGameFixture();
  ensure(
    version === 'game-prototype-v11'
      ? !!fixture.pitchProfiles
      : fixture.pitchProfiles === undefined,
    '球種特性と試合モデル版が一致しません',
  );
  ensure(
    fixture.initialDatasetVersion === model.datasetVersion,
    'モデルと初期データ版が一致しません',
  );
  if (usesErrors(version)) {
    errorConfig ??= createErrorConfig();
    validateErrorConfig(errorConfig);
  } else ensure(errorConfig === undefined, '旧モデルに失策設定は指定できません');
  if (usesMatchConfig(version)) {
    config ??= createMatchConfig();
    validateMatchConfig(config);
  } else ensure(config === undefined, '旧モデルに設定を指定することはできません');
  ensure(
    !fixture.reliefPolicy || usesErrors(version),
    '条件付き救援は対応する試合モデルで使用してください',
  );
  integer(seed, 1, 0xffffffff, 'seed');
  validateGameFixture(fixture);
  const gameId = `game-${seed}`;
  const state: GameState = {
    gameId,
    ...(usesErrors(version) ? { errorConfig: structuredClone(errorConfig!) } : {}),
    ...(usesMatchConfig(version) ? { config: structuredClone(config!) } : {}),
    ...(version === 'game-prototype-v1' ? {} : { simulationVersion: version }),
    phase: 'readyForPitch',
    inning: 1,
    half: 'top',
    outs: 0,
    score: { home: 0, away: 0 },
    count: { balls: 0, strikes: 0 },
    baseOccupants: [null, null, null],
    nextEventSeq: 1,
    nextAppearanceNo: 1,
    appearanceStartSeq: 1,
    paPitches: 0,
    totalPitches: 0,
    lineupIndex: { home: 0, away: 0 },
    ...(fixture.reliefPolicy
      ? {
          usedPitcherIds: {
            home: [fixture.teams.home.pitcherIds[0]!],
            away: [fixture.teams.away.pitcherIds[0]!],
          },
        }
      : {}),
    ...(fixture.bullpenPolicy ? { bullpen: initialBullpen(fixture) } : {}),
    pitcherIndex: { home: 0, away: 0 },
    ...(fixture.pitcherUsage ? { usageHalf: { home: '', away: '' } } : {}),
    pitcherPitchCounts: Object.fromEntries(
      [...fixture.teams.home.pitcherIds, ...fixture.teams.away.pitcherIds].map((id) => [id, 0]),
    ),
    innings: { away: [0], home: [null] },
    rng: {
      streamId: `${gameId}:attempt:1`,
      algorithmVersion: 'xorshift32-v1',
      fullState: { word: seed },
      drawCount: 0,
    },
    endReason: null,
  };
  return {
    kind: `running-${version}`,
    seed,
    fixture: structuredClone(fixture),
    state,
    events: [],
    result: null,
  };
}

function emptyEvent(state: GameState, kind: GameEvent['kind']): GameEvent {
  const m = gameModel(state.simulationVersion);
  return {
    gameId: state.gameId,
    attemptNo: 1,
    eventSeq: state.nextEventSeq,
    kind,
    before: situation(state),
    after: situation(state),
    appearanceId: kind === 'pitch' ? `${state.gameId}:appearance:${state.nextAppearanceNo}` : null,
    pitch: null,
    battedBall: null,
    outcome: null,
    runnerActions: [],
    outDecisions: [],
    runDecisions: [],
    substitution: null,
    credits: [],
    rngAfter: structuredClone(state.rng),
    simulationVersion: m.version,
    rulesetVersion: m.rulesetVersion,
  };
}

function addCredit(
  event: GameEvent,
  fixture: GameFixture,
  playerId: string,
  category: 'batting' | 'pitching',
  metricCode: string,
  amount = 1,
): void {
  if (amount === 0) return;
  const club = fixture.clubs.find((c) => c.playerIds.includes(playerId));
  ensure(club, '成績の所属参照が不正です');
  event.credits.push({
    creditId: `${event.gameId}:credit:${event.eventSeq}:${event.credits.length + 1}`,
    playerId,
    clubId: club.clubId,
    category,
    metricCode,
    amount,
    sourceEventSeq: event.eventSeq,
    ruleRef: event.rulesetVersion,
  });
}

/** 採用した結果の走者解決。固定入力テストでも同じ処理を使う。 */
export function resolveAppearance(
  state: GameState,
  event: GameEvent,
  fixture: GameFixture,
  inputOutcome: AppearanceOutcome,
  batterId: string,
  pitcherId: string,
): void {
  const offense = offenseSide(state);
  let outcome = inputOutcome;
  const evaluation =
    inputOutcome === 'battedOut'
      ? usesFieldersChoice(state.simulationVersion)
        ? evaluateInPlayV2(state, fixture, event.battedBall, event.pitch)
        : evaluateInPlay(state, fixture, event.battedBall, event.pitch)
      : undefined;
  if (evaluation) event.fieldingEvaluation = evaluation;
  const doublePlay = evaluation?.play === 'doublePlay' && evaluation.completed;
  const fieldersChoice = evaluation?.resolution === 'fieldersChoice';
  if (fieldersChoice) outcome = 'fieldersChoice';
  if (evaluation?.play === 'tagUp' && evaluation.completed) outcome = 'sacrificeFly';
  ensure(
    inputOutcome !== 'sacrificeFly' &&
      inputOutcome !== 'fieldersChoice' &&
      (inputOutcome !== 'reachedOnError' || event.errorEvaluation?.occurred === true),
    '犠飛・野手選択は捕球と走者到達の判定から生成します',
  );
  let hitBases =
    ({ single: 1, double: 2, triple: 3, homeRun: 4 } as Record<string, number>)[outcome] ?? 0;

  let destinations =
    hitBases > 0 ? hitDestinations(state, fixture, hitBases, event.battedBall) : [0, 0, 0];

  // 本塁打以外のサヨナラは決勝走者が必要とした塁数を上限にする。
  if (hitBases > 0 && hitBases < 4 && offense === 'home' && state.inning >= m.regulationInnings) {
    let score = state.score.home;
    for (let i = 2; i >= 0; i--) {
      if (state.baseOccupants[i] && destinations[i]! >= 4 && ++score > state.score.away) {
        hitBases = Math.min(hitBases, 3 - i);
        outcome = (['single', 'double', 'triple'] as const)[hitBases - 1]!;
        if (
          state.simulationVersion !== undefined &&
          state.simulationVersion !== 'game-prototype-v1'
        ) {
          // 決勝走者より後ろの走者を重複しない塁で止め、余分な得点を付けない。
          let vacant = 3;
          for (let j = i - 1; j >= 0; j--) {
            if (!state.baseOccupants[j]) continue;
            destinations[j] = Math.min(destinations[j]!, vacant);
            vacant = destinations[j]! - 1;
          }
        } else destinations = hitDestinations(state, fixture, hitBases, event.battedBall);
        break;
      }
    }
  }
  event.outcome = outcome;
  const newRunner: Runner = {
    runInstanceId: `${state.gameId}:runner:${state.nextAppearanceNo}`,
    originalRunnerId: batterId,
    currentRunnerId: batterId,
    // 二塁フォースで入れ替わる走者の失点責任を引き継ぐ（OBR 9.16(g)）。
    responsiblePitcherId: fieldersChoice ? state.baseOccupants[0]!.responsiblePitcherId : pitcherId,
    reachedEventSeq: event.eventSeq,
    reachedReason: outcome,
  };
  const move = (runner: Runner, from: 'batter' | 1 | 2 | 3, to: 1 | 2 | 3 | 'home') => {
    event.runnerActions.push({
      runInstanceId: runner.runInstanceId,
      runnerId: runner.currentRunnerId,
      from,
      to,
      responsiblePitcherId: runner.responsiblePitcherId,
      reason: outcome,
      orderInPlay:
        event.runnerActions.length +
        1 +
        (usesMatchConfig(state.simulationVersion) ? event.outDecisions.length : 0),
    });
    if (to === 'home') {
      state.score[offense]++;
      const runs = state.innings[offense][state.inning - 1];
      ensure(typeof runs === 'number', '開始していないイニングへの得点です');
      state.innings[offense][state.inning - 1] = runs + 1;
      event.runDecisions.push({
        runInstanceId: runner.runInstanceId,
        playerId: runner.currentRunnerId,
        responsiblePitcherId: runner.responsiblePitcherId,
        earned: usesErrors(state.simulationVersion) ? null : true,
        ...(usesErrors(state.simulationVersion)
          ? { earnedForPitcher: null, earnedForTeam: null }
          : {}),
      });
      addCredit(event, fixture, runner.currentRunnerId, 'batting', 'runs');
      addCredit(event, fixture, runner.responsiblePitcherId, 'pitching', 'runsAllowed');
      // v1〜v9は失策・捕逸を生成しない規則。v10は終了時に再構成して確定する。
      if (!usesErrors(state.simulationVersion))
        addCredit(event, fixture, runner.responsiblePitcherId, 'pitching', 'earnedRuns');
    } else state.baseOccupants[to - 1] = runner;
  };

  // 走者アウトは現投手の投球アウト。失点責任の引継ぎとは分けて記録する。
  const retireFirstRunner = () => {
    const runner = state.baseOccupants[0]!;
    state.baseOccupants[0] = null;
    state.outs++;
    event.outDecisions.push({
      playerId: runner.currentRunnerId,
      runInstanceId: runner.runInstanceId,
      creditedPitcherId: pitcherId,
      kind: 'forceOut',
      atBase: 2,
      orderInPlay: 1,
      countsTowardInning: true,
    });
    addCredit(event, fixture, pitcherId, 'pitching', 'outsRecorded');
  };

  if (fieldersChoice) {
    retireFirstRunner();
    move(newRunner, 'batter', 1);
    addCredit(event, fixture, batterId, 'batting', 'fieldersChoices');
  } else if (outcome === 'walk' || outcome === 'hitByPitch' || outcome === 'reachedOnError') {
    let forced = 0;
    while (forced < 3 && state.baseOccupants[forced]) forced++;
    for (let i = forced - 1; i >= 0; i--) {
      const runner = state.baseOccupants[i]!;
      state.baseOccupants[i] = null;
      move(runner, (i + 1) as 1 | 2 | 3, i === 2 ? 'home' : ((i + 2) as 2 | 3));
    }
    move(newRunner, 'batter', 1);
  } else if (hitBases > 0) {
    const previous = [...state.baseOccupants];
    state.baseOccupants = [null, null, null];
    for (let i = 2; i >= 0; i--) {
      const runner = previous[i];
      if (runner)
        move(
          runner,
          (i + 1) as 1 | 2 | 3,
          destinations[i]! >= 4 ? 'home' : (destinations[i] as 1 | 2 | 3),
        );
    }
    move(newRunner, 'batter', hitBases === 4 ? 'home' : (hitBases as 1 | 2 | 3));
  } else {
    if (doublePlay) {
      retireFirstRunner();
      addCredit(event, fixture, batterId, 'batting', 'groundedIntoDoublePlays');
    }
    state.outs++;
    const kind = outcome === 'strikeout' ? 'strikeout' : 'battedOut';
    event.outDecisions.push({
      playerId: batterId,
      creditedPitcherId: pitcherId,
      kind,
      ...(doublePlay
        ? { atBase: 1 as const, orderInPlay: 2 }
        : outcome === 'sacrificeFly'
          ? { orderInPlay: 1 }
          : {}),
      countsTowardInning: true,
    });
    addCredit(event, fixture, pitcherId, 'pitching', 'outsRecorded');
    if (outcome === 'sacrificeFly') {
      const runner = state.baseOccupants[2]!;
      state.baseOccupants[2] = null;
      move(runner, 3, 'home');
      addCredit(event, fixture, batterId, 'batting', 'sacrificeFlies');
    }
  }

  addCredit(event, fixture, batterId, 'batting', 'plateAppearances');
  addCredit(event, fixture, pitcherId, 'pitching', 'battersFaced');
  if (outcome !== 'walk' && outcome !== 'hitByPitch' && outcome !== 'sacrificeFly')
    addCredit(event, fixture, batterId, 'batting', 'atBats');
  if (hitBases > 0) {
    addCredit(event, fixture, batterId, 'batting', 'hits');
    addCredit(event, fixture, pitcherId, 'pitching', 'hitsAllowed');
    if (hitBases >= 2)
      addCredit(
        event,
        fixture,
        batterId,
        'batting',
        ({ 2: 'doubles', 3: 'triples', 4: 'homeRuns' } as Record<number, string>)[hitBases]!,
      );
    if (hitBases === 4) addCredit(event, fixture, pitcherId, 'pitching', 'homeRunsAllowed');
  }
  if (outcome === 'strikeout') {
    addCredit(event, fixture, batterId, 'batting', 'strikeouts');
    addCredit(event, fixture, pitcherId, 'pitching', 'strikeouts');
  }
  if (outcome === 'walk') {
    addCredit(event, fixture, batterId, 'batting', 'walks');
    addCredit(event, fixture, pitcherId, 'pitching', 'walks');
  }
  if (outcome === 'hitByPitch') {
    addCredit(event, fixture, batterId, 'batting', 'hitByPitch');
    addCredit(event, fixture, pitcherId, 'pitching', 'hitBatters');
  }
  if (outcome !== 'reachedOnError')
    addCredit(event, fixture, batterId, 'batting', 'runsBattedIn', event.runDecisions.length);
  state.lineupIndex[offense] = (state.lineupIndex[offense] + 1) % 9;
  state.nextAppearanceNo++;
  state.appearanceStartSeq = state.nextEventSeq + 1;
  state.paPitches = 0;
  state.count = { balls: 0, strikes: 0 };
  if (
    offense === 'home' &&
    state.inning >= m.regulationInnings &&
    state.score.home > state.score.away
  ) {
    state.phase = 'gameComplete';
    state.endReason = 'walkOff';
  } else if (
    state.extraRule === 'csDrawAdvances' &&
    offense === 'home' &&
    state.inning >= m.maximumInnings &&
    state.score.home === state.score.away
  ) {
    state.phase = 'gameComplete';
    state.endReason = 'draw';
  } else if (state.outs === 3) state.phase = 'halfComplete';
}

export function advanceGameEvent(
  input: GameState,
  fixture: GameFixture,
  beforePitch?: (state: GameState, pitcherId: string) => GameFixture,
): { state: GameState; event: GameEvent } {
  ensure(
    input.phase !== 'gameComplete' && input.phase !== 'aborted',
    '終了した試合は進められません',
  );
  validateRng(input.rng);
  const state = structuredClone(input);
  const offense = offenseSide(state);
  const defense = defenseSide(state);
  let event: GameEvent;
  let bullpenActions: BullpenAction[] = [];

  if (state.phase === 'halfComplete') {
    event = emptyEvent(state, 'halfEnd');
    if (
      state.inning >= m.regulationInnings &&
      (state.half === 'top'
        ? state.score.home > state.score.away ||
          (state.extraRule === 'csDrawAdvances' &&
            state.inning >= m.maximumInnings &&
            state.score.home === state.score.away)
        : state.score.home !== state.score.away ||
          (state.extraRule !== 'decisive' && state.inning >= m.maximumInnings))
    ) {
      state.phase = 'gameComplete';
      state.endReason = state.score.home === state.score.away ? 'draw' : 'regulation';
    } else {
      state.outs = 0;
      state.baseOccupants = [null, null, null];
      state.count = { balls: 0, strikes: 0 };
      state.paPitches = 0;
      state.phase = 'readyForPitch';
      if (state.half === 'top') {
        state.half = 'bottom';
        state.innings.home[state.inning - 1] = 0;
      } else {
        state.half = 'top';
        state.inning++;
        state.innings.away.push(0);
        state.innings.home.push(null);
      }
      state.appearanceStartSeq = state.nextEventSeq + 1;
    }
  } else if (state.totalPitches >= m.maxGamePitches || state.paPitches >= m.maxAppearancePitches) {
    event = emptyEvent(state, 'aborted');
    state.phase = 'aborted';
    state.endReason = 'pitchLimit';
  } else {
    const team = fixture.teams[defense];
    const pitcherId = team.pitcherIds[state.pitcherIndex[defense]]!;
    const pitchCount = state.pitcherPitchCounts[pitcherId]!;
    const threshold =
      fixture.pitcherUsage?.limits[pitcherId] ??
      (state.pitcherIndex[defense] === 0 ? m.starterPitchLimit : m.relieverPitchLimit);
    bullpenActions = prepareBullpen(state, fixture, defense, threshold);
    const reliefDecision = usageReliefDecision(state, fixture, defense, pitchCount, threshold);
    const nextIndex = fixture.reliefPolicy
      ? reliefDecision?.selectedId
        ? team.pitcherIds.indexOf(reliefDecision.selectedId)
        : -1
      : state.pitcherIndex[defense] + 1;
    if (
      state.paPitches === 0 &&
      (pitchCount >= threshold ||
        (!!fixture.pitcherUsage?.roleHandover && !!reliefDecision?.selectedId)) &&
      nextIndex >= 0 &&
      nextIndex < team.pitcherIds.length
    ) {
      event = emptyEvent(state, 'substitution');
      state.pitcherIndex[defense] = nextIndex;
      state.usedPitcherIds?.[defense].push(team.pitcherIds[nextIndex]!);
      event.substitution = {
        side: defense,
        outPlayerId: pitcherId,
        inPlayerId: team.pitcherIds[state.pitcherIndex[defense]]!,
      };
      state.appearanceStartSeq = state.nextEventSeq + 1;
    } else {
      // 実際に登板する投手が決まってから、打席の最初の一球だけ交代を判断。
      if (beforePitch && state.paPitches === 0) fixture = beforePitch(state, pitcherId);
      event = emptyEvent(state, 'pitch');
      const batterId = fixture.teams[offense].lineup[state.lineupIndex[offense]]!.playerId;
      const pitchFixture: Fixture = {
        ...fixture,
        matchup: {
          pitcherId,
          batterId,
          catcherId: fixture.teams[defense].lineup.find((p) => p.position === 'C')!.playerId,
        },
      };
      const pitchState: PrototypeState = {
        kind: 'pitch-lab-v1',
        gameId: state.gameId,
        attemptNo: 1,
        activeAppearanceId: event.appearanceId!,
        phase: 'readyForPitch',
        count: state.count,
        nextEventSeq: state.nextEventSeq,
        rng: state.rng,
        simulationVersion: PITCH_MODEL.version,
        rulesetVersion: PITCH_MODEL.rulesetVersion,
        initialDatasetVersion: fixture.initialDatasetVersion,
      };
      const {
        kind: _kind,
        simulationVersion: _version,
        rulesetVersion: _rules,
        ...context
      } = pitchState;
      const commandId = `${state.gameId}:pitch:${state.nextEventSeq}`;
      const step =
        state.simulationVersion === 'game-prototype-v11'
          ? simulateProfilePitch(
              context,
              pitchFixture,
              commandId,
              state.config!.pitch,
              fixture.individuality,
              state,
            )
          : usesMatchConfig(state.simulationVersion)
            ? simulateConfiguredPitch(context, pitchFixture, commandId, state.config!.pitch)
            : state.simulationVersion === 'game-prototype-v6'
              ? simulatePitchV4(context, pitchFixture, commandId)
              : state.simulationVersion === 'game-prototype-v4' ||
                  state.simulationVersion === 'game-prototype-v5'
                ? simulatePitchV3(context, pitchFixture, commandId)
                : state.simulationVersion === 'game-prototype-v3'
                  ? simulatePitchV2(context, pitchFixture, commandId)
                  : simulatePitch(pitchState, pitchFixture, commandId);
      if ('decision' in step) event.pitchDecision = step.decision;
      event.pitch = step.event.pitch;
      state.rng = step.state.rng;
      state.totalPitches++;
      state.paPitches++;
      state.pitcherPitchCounts[pitcherId] = pitchCount + 1;
      addCredit(event, fixture, pitcherId, 'pitching', 'pitches');
      const pitch = event.pitch;
      const bodyX = pitch.battingSide === 'R' ? -410 : 410;
      const hbp = event.pitchDecision
        ? event.pitchDecision.hitByPitch
        : pitch.action === 'take' &&
          Math.abs(pitch.actualLocation.xMm - bodyX) <= 75 &&
          pitch.actualLocation.zMm >= 400 &&
          pitch.actualLocation.zMm <= 1500;
      if (hbp) {
        pitch.ruling = 'hitByPitch';
        resolveAppearance(state, event, fixture, 'hitByPitch', batterId, pitcherId);
      } else if (
        step.event.stopReason === 'walkPending' ||
        step.event.stopReason === 'strikeoutPending'
      ) {
        resolveAppearance(
          state,
          event,
          fixture,
          step.event.stopReason === 'walkPending' ? 'walk' : 'strikeout',
          batterId,
          pitcherId,
        );
      } else if (step.event.stopReason === 'inPlayPending') {
        const generated = usesMatchConfig(state.simulationVersion)
          ? generateConfiguredBattedBall(
              step.event.pitch,
              fixture,
              defense,
              state.rng,
              state.config!,
            )
          : generateBattedBall(
              step.event.pitch,
              fixture,
              defense,
              state.rng,
              gameModel(state.simulationVersion).version,
            );
        state.rng = generated.rng;
        event.battedBall = generated.ball;
        let outcome: AppearanceOutcome = (
          ['battedOut', 'single', 'double', 'triple', 'homeRun'] as const
        )[generated.ball.projectedBases]!;
        if (usesErrors(state.simulationVersion) && outcome === 'battedOut') {
          const error = evaluateFieldingError(state, fixture, generated.ball, event.pitch);
          if (error) {
            event.errorEvaluation = error.evaluation;
            state.rng = error.rng;
            if (error.evaluation.occurred) outcome = 'reachedOnError';
          }
        }
        resolveAppearance(state, event, fixture, outcome, batterId, pitcherId);
      } else state.count = step.state.count;
    }
    if (reliefDecision) event.reliefDecision = reliefDecision;
  }

  if (state.usageHalf && (event.kind === 'pitch' || event.kind === 'substitution'))
    state.usageHalf[defense] = `${state.inning}:${state.half}`;
  finishBullpenEvent(state, fixture, event, defense, bullpenActions);

  if (usesFielding(state.simulationVersion) && event.pitch) recordFielding(event, fixture);

  state.nextEventSeq++;
  event.after = situation(state);
  event.rngAfter = structuredClone(state.rng);
  return { state, event };
}

export function stepRecord(record: GameRecord): void {
  // 正本所有者内のみで使用。1イベントの計算・検査が成功してからまとめて反映する。
  let fielders = record.fielders;
  const fixture = fielders ? activeFixture(record, fielders) : performanceFixture(record);
  const next = advanceGameEvent(
    record.state,
    fixture,
    fielders
      ? (state, id) => {
          const hand = fixture.players.find((p) => p.playerId === id)!.throwingHand;
          fielders = automaticChanges(record, state, hand);
          return activeFixture(record, fielders);
        }
      : undefined,
  );
  if (fielders) record.fielders = afterPlay(fielders, record.state, next.event);
  record.state = next.state;
  record.events.push(next.event);
}

export function runToCompletion(record: GameRecord): void {
  while (record.state.phase !== 'gameComplete' && record.state.phase !== 'aborted')
    stepRecord(record);
}
