import { trackDay, finishTracking } from './tracking.ts';
import { checkIndividuality, signature, practice } from './individuality.ts';
import { netRevenue, settingsFor, validateBalance, learningRate } from './balance.ts';
import { addEvents, stage, copyCalendar, validateCycle } from './cycle.ts';
import { trainCamp, seasonAwakenings } from './camp.ts';
import { eventContext, selectStars, recordCalendarGame } from './events.ts';
import { awardSeason } from './awards.ts';
import { memorial } from './memorial.ts';
import { progressTournament, validateTournament } from './postseason.ts';
import { trySteal } from './official.ts';
import { resetMarket, onDate, closeMarketDay } from './market.ts';
import { registrationDay } from './service.ts';
import { validateMarket } from './transfers.ts';
import { honor } from './winter.ts';
import {
  initializeFielders,
  positionFactor,
  validateSubstitutionConfig,
  workload,
} from './substitutions.ts';
import { retirementRules } from '../../config/reboot/retirement.ts';
import { draftConfig } from '../../config/reboot/draft.ts';
import { startOffseason } from './draft.ts';
import { applyDraft, validateDraft } from './draft-roster.ts';
import { allGames } from './competition.ts';
import { checkAppearances, pitchLoad } from './farm.ts';
import { farmConfig } from '../../config/reboot/farm.ts';
import {
  usesSelection,
  usesSubstitutions,
  type PennantConfig,
} from '../../config/reboot/pennant.ts';
import { ageOn } from './age.ts';
import { preparePennantDay, finishPennantDay } from './pennant-management.ts';
import { initialPennantData } from '../data/reboot/roster.ts';
import {
  pennantConfig,
  pennantRules,
  usesAnnualGrowth,
  usesFielderWorkload,
} from '../../config/reboot/pennant.ts';
import { pennantSchedule } from './pennant-schedule.ts';
import {
  injured,
  initializeManagement,
  selectTeam,
  attachUsageFixture,
  recordUsage,
  advanceUsageConditions,
  validateManagement,
  dateAfter,
  usagePlayer,
} from './management.ts';
import { createGame, stepRecord } from '../game/engine.ts';
import { finalizeGame } from '../game/results.ts';
import { createMatchConfig } from '../game/config.ts';
import { createErrorConfig } from '../game/error-config.ts';
import { createPitchProfileConfig } from '../data/pitch-types/profiles.ts';
import { nextRandom } from '../engine/rng.ts';
import { ensure, integer } from '../engine/validation.ts';
import { scheduledSeed } from '../world/identity.ts';
import { COMMON_ABILITIES, type CommonAbilityCode } from '../players/abilities.ts';
import { prototypeRules } from '../../config/reboot/prototype.ts';
import { performanceConfig } from '../../config/performance.ts';
import { initialData } from './data.ts';
import type { Career, CareerPlayer, CareerSeason, CareerGame, GameBlock } from './types.ts';
import type { GameFixture, GamePlayer } from '../game/types.ts';

export const fullName = (p: Pick<CareerPlayer, 'familyName' | 'givenName'>) =>
  p.familyName + ' ' + p.givenName;
export { ageOn } from './age.ts';
export function careerDate(c: Career): string {
  return c.season.phase === 'offseason'
    ? `${c.season.year}-11-30`
    : c.season.dates[c.season.dayIndex]!;
}
function random(c: Career, stream: 'development' | 'generation' = 'development'): number {
  const next = nextRandom(stream === 'generation' ? c.generationRng : c.rng);
  if (stream === 'generation') c.generationRng = next.state;
  else c.rng = next.state;
  return next.value;
}
export function abilitySnapshot(p: CareerPlayer): Record<CommonAbilityCode, number> {
  return Object.fromEntries(
    Object.entries(p.abilities).map(([key, a]) => [key, a.valueMilli]),
  ) as Record<CommonAbilityCode, number>;
}
function history(
  p: CareerPlayer,
  year: number,
  date: string,
  reason: CareerPlayer['history'][number]['reason'],
) {
  p.history.push({ year, date, reason, abilities: abilitySnapshot(p) });
}
function season(c: Career, year: number): CareerSeason {
  const ids = c.clubs.map((club) => club.clubId),
    fixed = ids[0]!,
    rotation = ids.slice(1);
  const games: CareerGame[] = [],
    dates: string[] = [];
  for (let cycle = 0; cycle < c.rules.rounds; cycle++) {
    for (let round = 0; round < ids.length - 1; round++) {
      const order = [fixed, ...rotation];
      const date = new Date(`${year}-${c.rules.startMonthDay}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + dates.length);
      const day = date.toISOString().slice(0, 10);
      dates.push(day);
      for (let pair = 0; pair < order.length / 2; pair++) {
        const a = order[pair]!,
          b = order[order.length - pair - 1]!;
        games.push({
          gameId: `reboot-S${year}-D${dates.length}-G${pair + 1}`,
          date: day,
          homeClubId: cycle % 2 ? b : a,
          awayClubId: cycle % 2 ? a : b,
          result: null,
          recordRef: null,
        });
      }
      rotation.unshift(rotation.pop()!);
    }
  }
  let farmGames: CareerGame[] | undefined;
  if (c.pennant) {
    const normal = pennantSchedule(c, year);
    farmGames = normal.farmGames;
    games.splice(0, games.length, ...normal.games);
    dates.splice(0, dates.length, ...normal.dates);
  }
  return {
    seasonId: `reboot-S${year}`,
    year,
    phase: 'regular',
    dayIndex: 0,
    dates,
    games,
    ...(farmGames ? { farmGames } : {}),
    rosterAtStart: c.players
      .filter((p) => p.clubId && !p.retiredOn)
      .map((p) => ({
        playerId: p.playerId,
        clubId: p.clubId!,
        name: fullName(p),
        salaryYen: p.contracts.find((v) => v.year === year)!.salaryYen,
      })),
    retiringIds: [],
    recruits: [],
  };
}
export function createCareer(
  careerId: string,
  seed: number,
  controlledClubId: string,
  mode: 'managed' | 'legacy' | 'pennant' = 'managed',
  config: PennantConfig = pennantConfig,
  enableDraft = true,
  roster?: ReturnType<typeof import('../data/reboot/initial-2026/index.ts').assessedRoster>,
): Career {
  integer(seed, 1, 0xffffffff, 'seed');
  const data =
    mode === 'pennant' ? (roster ?? initialPennantData()) : initialData(mode === 'managed');
  ensure(
    data.clubs.some((club) => club.clubId === controlledClubId),
    '操作球団がありません。',
  );
  const c: Career = {
    format: 'reboot-career-v1',
    careerId,
    seed,
    controlledClubId,
    rules: structuredClone(mode === 'pennant' ? pennantRules : prototypeRules),
    matchConfig: createMatchConfig(),
    errorConfig: createErrorConfig(),
    performanceConfig: structuredClone(performanceConfig),
    pitchProfiles: roster?.pitchProfiles ?? createPitchProfileConfig(),
    rng: {
      streamId: `${careerId}:development`,
      algorithmVersion: 'xorshift32-v1',
      fullState: { word: seed },
      drawCount: 0,
    },
    generationRng: {
      streamId: `${careerId}:generation`,
      algorithmVersion: 'xorshift32-v1',
      fullState: { word: scheduledSeed(seed, 'generation') },
      drawCount: 0,
    },
    players: data.players,
    clubs: data.clubs,
    season: null as unknown as CareerSeason,
    archives: [],
    transactions: [],
  };
  if (mode === 'pennant')
    c.pennant = {
      config: structuredClone(config),
      healthRng: {
        streamId: `${careerId}:health`,
        algorithmVersion: 'xorshift32-v1',
        fullState: { word: scheduledSeed(seed, 'health') },
        drawCount: 0,
      },
      injuries: [],
    };
  if (enableDraft && c.pennant?.config.version === 'reboot-pennant-v6') {
    c.draftConfig = structuredClone(draftConfig);
    c.retirementRules = structuredClone(retirementRules);
  }
  c.season = season(c, c.rules.startYear);
  if (mode !== 'legacy') initializeManagement(c);
  for (const p of c.players) history(p, c.season.year, careerDate(c), 'initial');
  for (const club of c.clubs) {
    c.transactions.push({
      year: c.season.year,
      clubId: club.clubId,
      kind: 'initial',
      amountYen: club.cashYen,
    });
    paySalaries(c, club.clubId);
  }
  validateCareer(c);
  return c;
}
function paySalaries(c: Career, clubId: string) {
  const club = c.clubs.find((v) => v.clubId === clubId)!;
  const amount = c.players
    .filter((p) => p.clubId === clubId && !p.retiredOn)
    .reduce((sum, p) => sum + p.contracts.find((v) => v.year === c.season.year)!.salaryYen, 0);
  integer(amount, 0, Number.MAX_SAFE_INTEGER, '給与合計');
  ensure(
    club.cashYen >= amount,
    `${club.name}の更新条件が資金を超えています。年俸を見直してください。`,
  );
  club.cashYen -= amount;
  c.transactions.push({ year: c.season.year, clubId, kind: 'payroll', amountYen: -amount });
}
export function asGamePlayer(p: CareerPlayer): GamePlayer {
  const a = p.abilities;
  return {
    playerId: p.playerId,
    familyName: p.familyName,
    givenName: p.givenName,
    throwingHand: p.throwingHand,
    battingHand: p.battingHand,
    swingAggressionMilli: p.swingAggressionMilli,
    batting: {
      contactVsRight: a['batting.contactVsRight'],
      contactVsLeft: a['batting.contactVsLeft'],
      plateDiscipline: a['batting.plateDiscipline'],
    },
    powerVsRight: a['batting.powerVsRight'],
    powerVsLeft: a['batting.powerVsLeft'],
    runningSpeed: a['running.speed'],
    fieldingRange: a['fielding.range'],
    armStrength: a['fielding.armStrength'],
    fielding: { catching: a['fielding.catching'] },
  };
}
function matchSelection(c: Career, scheduled: CareerGame) {
  if (!c.management) return undefined;
  return {
    away: selectTeam(c, scheduled.awayClubId, scheduled.date, scheduled.competition),
    home: selectTeam(c, scheduled.homeClubId, scheduled.date, scheduled.competition),
  };
}
export function fixtureFor(
  c: Career,
  scheduled: CareerGame,
  selections = matchSelection(c, scheduled),
): GameFixture {
  const teams = Object.fromEntries(
    (['home', 'away'] as const).map((side) => {
      const club = c.clubs.find(
        (v) => v.clubId === (side === 'home' ? scheduled.homeClubId : scheduled.awayClubId),
      )!;
      const selection = selections?.[side];
      const pitcherIds = selection
        ? [
            selection.starterId,
            ...Object.keys(selection.pitchLimits).filter((id) => id !== selection.starterId),
          ]
        : [...club.pitcherIds];
      // R1保存だけ従来の日替わり順。R2は登録・役割から選んだ名簿を渡す。
      const n = selection ? 0 : c.season.dayIndex % pitcherIds.length;
      pitcherIds.push(...pitcherIds.splice(0, n));
      return [
        side,
        {
          side,
          ...(usesSubstitutions(c.pennant?.config) && selection
            ? {
                reserveIds: selection.benchIds.filter(
                  (id) =>
                    !club.pitcherIds.includes(id) &&
                    !selection.lineup.some((s) => s.playerId === id),
                ),
              }
            : {}),
          clubId: club.clubId,
          name: club.name,
          ...(selection?.dh && { dh: { ...selection.dh } }),
          lineup: structuredClone(selection?.lineup ?? club.lineup),
          pitcherIds,
        },
      ];
    }),
  ) as GameFixture['teams'];
  const roster = Object.values(teams).flatMap((t) => [
    ...t.lineup.map((v) => v.playerId),
    ...t.pitcherIds.filter((id) => !t.lineup.some((s) => s.playerId === id)),
    ...(t.reserveIds ?? []),
  ]);
  const players = roster.map((id) => {
    const p = c.players.find((v) => v.playerId === id);
    ensure(p && !p.retiredOn, '出場選手が不在です。');
    return p;
  });
  const fixture: GameFixture = {
    initialDatasetVersion: 'game-fixture-v2',
    teams,
    ...(c.individuality
      ? { individuality: c.individuality, farmGame: scheduled.competition === 'farm' }
      : {}),
    ...(c.balance ? { fieldModel: c.balance.field } : {}),
    players: players.map((p) =>
      c.balance
        ? {
            ...asGamePlayer(p),
            ...(c.individuality ? { tendency: signature(p, c.individuality) } : {}),
            throwingMilli: p.abilities['fielding.throwing'].valueMilli,
            baserunningMilli: p.abilities['running.baserunning'].valueMilli,
          }
        : asGamePlayer(p),
    ),
    pitches: players.flatMap((p) => p.pitches),
    pitchProfiles: c.pitchProfiles,
    clubs: Object.values(teams).map((t) => ({
      clubId: t.clubId,
      name: t.name,
      playerIds: [
        ...t.lineup.map((v) => v.playerId),
        ...t.pitcherIds.filter((id) => !t.lineup.some((s) => s.playerId === id)),
        ...(t.reserveIds ?? []),
      ],
    })),
  };
  if (c.pennant) {
    fixture.positionExperience = { version: 'position-experience-v1', players: {} };
    fixture.players = structuredClone(fixture.players);
    for (const player of fixture.players) {
      const source = players.find((p) => p.playerId === player.playerId)!;
      if (Object.values(teams).some((t) => t.reserveIds?.includes(player.playerId))) continue;
      const position =
        Object.values(teams)
          .flatMap((t) => t.lineup)
          .find((s) => s.playerId === player.playerId)?.position ?? 'P';
      if (
        position === 'DH' &&
        !Object.values(teams).some((t) => t.pitcherIds.includes(player.playerId))
      )
        continue;
      const skill = source.development.positionSkills[position === 'DH' ? 'P' : position];
      const floor = c.pennant.config.positionExperienceFloorPermille;
      const factor = positionFactor(
        floor,
        skill.familiarity.valueMilli,
        skill.aptitudeMilli,
        usesSubstitutions(c.pennant.config) ? c.pennant.config.substitutions : undefined,
      );
      fixture.positionExperience.players[player.playerId] = {
        position: position === 'DH' ? 'P' : position,
        baseRangeMilli: player.fieldingRange.valueMilli,
        baseCatchingMilli: player.fielding!.catching.valueMilli,
        aptitudeMilli: skill.aptitudeMilli,
        familiarityMilli: skill.familiarity.valueMilli,
        factorPermille: factor,
      };
      player.fieldingRange.valueMilli = Math.round(
        (player.fieldingRange.valueMilli * factor) / 1000,
      );
      player.fielding!.catching.valueMilli = Math.round(
        (player.fielding!.catching.valueMilli * factor) / 1000,
      );
    }
  }
  if (selections) attachUsageFixture(c, fixture, selections, scheduled.competition);
  return fixture;
}
export async function playGame(
  c: Career,
  scheduled: CareerGame,
  yieldNow = async () => {},
): Promise<GameBlock> {
  ensure(
    scheduled.competition !== 'farm' ||
      (c.pennant?.config.version === 'reboot-pennant-v6' &&
        c.season.farmGames?.some(
          (g) => g.gameId === scheduled.gameId && g.date === scheduled.date,
        )),
    '二軍の試合日程が一致しません。',
  );
  ensure(!scheduled.result, '終了した試合を再実行できません。');
  const special = scheduled.event ? eventContext(c, scheduled) : undefined;
  const selections = special?.selection ?? matchSelection(c, scheduled);
  const context = special?.context ?? c;
  const record = createGame(
    scheduledSeed(c.seed, scheduled.gameId),
    fixtureFor(context, scheduled, selections),
    'game-prototype-v11',
    settingsFor(c, scheduled.competition === 'farm'),
    c.balance
      ? {
          ...c.errorConfig,
          baseProbability:
            scheduled.competition === 'farm' ? c.balance.errors.farm : c.balance.errors.first,
          inabilityProbability: c.balance.errors.scale,
        }
      : c.errorConfig,
  );
  if (scheduled.extraRule) record.state.extraRule = scheduled.extraRule;
  if (scheduled.competition) record.competition = scheduled.competition;
  if (selections) record.selection = { version: 'pregame-selection-v1', teams: selections };
  record.state.gameId = scheduled.gameId;
  record.state.rng.streamId = `${scheduled.gameId}:attempt:1`;
  record.performance = {
    version: 'pregame-performance-v1',
    date: scheduled.date,
    gameId: scheduled.gameId,
    config: structuredClone(c.performanceConfig),
    players: Object.fromEntries(
      record.fixture.players.map((p) => {
        const current = c.players.find((v) => v.playerId === p.playerId)!;
        return [
          p.playerId,
          {
            conditionMilli: c.management?.players[p.playerId]?.condition.conditionMilli ?? 50000,
            energyMilli: current.energyMilli,
            fatigueMilli: current.fatigueMilli,
          },
        ];
      }),
    ),
  };
  initializeFielders(context, record);
  while (record.state.phase !== 'gameComplete' && record.state.phase !== 'aborted') {
    ensure(
      record.events.length < c.rules.maxGameEvents,
      '試合の処理上限に達しました。結果には集計していません。',
    );
    stepRecord(record);
    if (c.annual) trySteal(c, record);
    if (record.events.length % 100 === 0) await yieldNow();
  }
  ensure(
    record.state.phase === 'gameComplete',
    '試合が異常停止しました。結果には集計していません。',
  );
  finalizeGame(record, !!c.annual);
  return { gameId: scheduled.gameId, record };
}
export function growDaily(
  c: Career,
  date: string,
  blocks: GameBlock[],
  loads: ReadonlyMap<string, number>,
) {
  const annual = usesAnnualGrowth(c.pennant?.config);
  const mode = stage(c.season, date);
  const days = c.season.calendar?.seasonDays ?? c.season.dates.length;
  const dailyBudget = annual
    ? (c.pennant!.config.annualGrowthBudgetMilli * (1 - (c.cycle?.camp.share ?? 0))) / days
    : c.rules.dailyGrowthMilli;
  const pitches = new Map(
    blocks.flatMap((b) => b.record.result!.pitching.map((p) => [p.playerId, p.pitches] as const)),
  );
  for (const p of c.players.filter((p) => !p.retiredOn && p.clubId)) {
    const baseUse =
      usesFielderWorkload(c.pennant?.config) && !p.pitches.length
        ? c.pennant.config.batterEnergyUseMilli
        : c.rules.energyUseMilli;
    const used =
      mode === 'camp'
        ? Math.round(
            (c.cycle!.camp.cost * (loads.get(p.playerId) ?? 0)) / (1000 * c.cycle!.camp.load),
          )
        : loads.has(p.playerId)
          ? Math.round((baseUse * (loads.get(p.playerId) ?? 1000)) / 1000) +
            (pitches.get(p.playerId) ?? 0) * c.rules.pitchEnergyUseMilli
          : 0;
    p.energyMilli = Math.max(
      0,
      Math.min(
        100000,
        p.energyMilli -
          used +
          Math.round(
            c.rules.dailyRecoveryMilli *
              (0.5 + p.abilities['physical.recovery'].valueMilli / 120000),
          ),
      ),
    );
    p.fatigueMilli = Math.max(
      0,
      Math.min(100000, p.fatigueMilli + Math.floor(used / 3) - c.rules.dailyFatigueRecoveryMilli),
    );
    const farm = c.pennant?.config.version === 'reboot-pennant-v6' ? c.pennant.config.farm : null;
    if (mode !== 'regular' || p.training === 'rest' || (farm && injured(c, p.playerId, date)))
      continue;
    // 出場した日は実戦量で日次予算を調整し、練習分の再抽選はしない。
    const growth =
      dailyBudget *
      (1 + (farm ? ((loads.get(p.playerId) ?? 0) * farm.gameGrowthBonusPermille) / 1_000_000 : 0));
    const opportunity =
      c.rules.growthChanceMinimum +
      (c.rules.growthChanceAmbitionWeight * p.development.growthProfile.ambitionMilli) / 120000;
    if (random(c) >= opportunity) continue;
    const age = ageOn(p, date),
      talent = p.development.growthProfile.talentMilli / 120000;
    for (const [code, ability] of Object.entries(p.abilities)) {
      const group =
        code.startsWith('physical.') || code === 'running.speed' || code === 'fielding.armStrength'
          ? 'physical'
          : code.includes('Discipline') ||
              code.includes('positioning') ||
              code.startsWith('catching.')
            ? 'judgment'
            : 'technique';
      if (age > p.growthPeaks[group]) continue;
      const focused = code.startsWith(p.training === 'pitching' ? 'pitching.' : p.training + '.');
      const g = c.balance?.growth;
      const remaining = p.growthPeaks[group] - age;
      const curve = !g
        ? 1
        : remaining >= g.earlyYears
          ? g.earlyFactor
          : remaining < g.lateYears
            ? g.lateFactor
            : 1;
      const gain = Math.round(
        growth *
          (0.5 + talent) *
          (focused ? 1.5 : 0.5) *
          curve *
          learningRate(c, ability.valueMilli),
      );
      ability.valueMilli = Math.min(ability.ceilingMilli, ability.valueMilli + gain);
    }
    if (c.individuality) practice(c, p, talent, p.development.growthProfile.ambitionMilli / 120000);
    if (p.training === 'pitching' && (!annual || age <= p.growthPeaks.technique))
      for (const pitch of p.pitches) {
        const gain = growth * (0.5 + talent) * (annual ? 1.5 : 1);
        pitch.control.valueMilli = Math.min(
          pitch.control.ceilingMilli,
          pitch.control.valueMilli + Math.round(gain * learningRate(c, pitch.control.valueMilli)),
        );
        pitch.repeatability.valueMilli = Math.min(
          pitch.repeatability.ceilingMilli,
          pitch.repeatability.valueMilli +
            Math.round(gain * learningRate(c, pitch.repeatability.valueMilli)),
        );
      }
  }
}

/** 何世代でも保存内の初期名簿まで辿る。引退時の衰えや新人補正を累積させない。 */
function initialBatterAbilities(c: Career, old: CareerPlayer) {
  let source = old;
  const seen = new Set<string>();
  while (source.draft.origin === 'prototype-replacement') {
    ensure(!seen.has(source.playerId), '新人の参照元が循環しています。');
    seen.add(source.playerId);
    const previous = c.players.find((p) => p.playerId === source.draft.templateId);
    ensure(previous && !previous.pitches.length, '新人野手の参照元が不明です。');
    source = previous;
  }
  const initial = source.history.find((h) => h.reason === 'initial');
  ensure(initial, '新人野手の基準となる開幕能力がありません。');
  return initial.abilities;
}

function replacement(c: Career, old: CareerPlayer, serial: number): CareerPlayer {
  const p = structuredClone(old),
    year = c.season.year + 1;
  const id = `reboot-rookie-${year}-${old.clubId}-${serial}`;
  p.playerId = id;
  p.familyName = ['春野', '夏川', '秋山', '冬木', '白石', '朝日'][
    Math.floor(random(c, 'generation') * 6)
  ]!;
  p.givenName = ['悠真', '蒼', '樹', '湊', '陽介', '蓮'][Math.floor(random(c, 'generation') * 6)]!;
  p.profile = {
    ...p.profile,
    playerId: id,
    birthDate: `${year - c.rules.rookieAge}-01-01`,
    careerStage: 'active',
    background: 'highSchool',
    firstProYear: year,
    generationBatchId: `reboot-rookies-${year}`,
  };
  const cfg = c.pennant?.config;
  const batter =
    usesFielderWorkload(cfg) && !p.pitches.length
      ? { initial: initialBatterAbilities(c, old), gap: cfg.rookieBatterGapMilli }
      : null;
  // 旧保存・投手と同じ順序と回数で生成用乱数だけを消費する。
  for (const code of Object.keys(p.abilities) as CommonAbilityCode[]) {
    const a = p.abilities[code];
    const base = batter ? batter.initial[code] - batter.gap : 50000;
    const variation = Math.round((random(c, 'generation') * 2 - 1) * c.rules.rookieVariationMilli);
    a.valueMilli = Math.max(0, Math.min(a.ceilingMilli, base + variation));
  }
  for (const [position, skill] of Object.entries(p.development.positionSkills)) {
    skill.familiarity.valueMilli = Math.min(
      skill.familiarity.ceilingMilli,
      (position === p.profile.primaryPosition ? 30000 : 5000) +
        Math.floor(random(c, 'generation') * 15000),
    );
  }
  p.pitches = p.pitches.map((pitch, i) => ({
    ...pitch,
    playerId: id,
    pitchId: `${id}-pitch-${i + 1}`,
    control: {
      ...pitch.control,
      valueMilli: Math.min(
        pitch.control.ceilingMilli,
        48000 + Math.floor(random(c, 'generation') * 14000),
      ),
    },
    repeatability: {
      ...pitch.repeatability,
      valueMilli: Math.min(
        pitch.repeatability.ceilingMilli,
        48000 + Math.floor(random(c, 'generation') * 14000),
      ),
    },
  }));
  p.energyMilli = 100000;
  p.fatigueMilli = 0;
  p.retiredOn = null;
  if (usesAnnualGrowth(c.pennant?.config)) p.training = p.pitches.length ? 'pitching' : 'batting';
  p.growthPeaks = {
    physical: 25 + Math.floor(random(c, 'generation') * 7),
    technique: 29 + Math.floor(random(c, 'generation') * 7),
    judgment: 32 + Math.floor(random(c, 'generation') * 7),
  };
  p.draft = { year, round: serial, origin: 'prototype-replacement', templateId: old.playerId };
  p.memberships = [{ clubId: old.clubId!, fromYear: year, untilYear: null }];
  p.contracts = [
    { year, clubId: old.clubId!, salaryYen: c.rules.salaryYen, origin: 'prototype-rookie' },
  ];
  p.history = [];
  history(p, year, `${year}-${c.rules.startMonthDay}`, 'joined');
  return p;
}
/** 日次の候補はコピーで作り、当日の全球場が正常終了した後だけ返す。 */
export async function playDay(
  current: Career,
  yieldNow?: () => Promise<void>,
  timing?: { gameMs: number },
): Promise<{ career: Career; blocks: GameBlock[] }> {
  ensure(current.season.phase === 'regular', 'シーズン終了です。年度更新の確認へ進んでください。');
  // 確定済みの過年度・試合結果は不変。毎日すべての原集計を複製しない。
  const c: Career = {
    ...current,
    players: current.players.map((p) =>
      p.retiredOn || (p.releasedOn && !current.market)
        ? p
        : {
            ...p,
            ...(current.market
              ? {
                  memberships: structuredClone(p.memberships),
                  contracts: [...p.contracts],
                  profile: { ...p.profile },
                  ...(p.service ? { service: { ...p.service } } : {}),
                }
              : {}),
            abilities: structuredClone(p.abilities),
            development: structuredClone(p.development),
            pitches: structuredClone(p.pitches),
            history: [...p.history],
          },
    ),
    ...(current.market
      ? {
          market: {
            ...current.market,
            overseas: current.market.overseas.map((p) => ({
              ...p,
              profile: { ...p.profile },
              memberships: [],
              contracts: [],
              history: [],
            })),
            flags: { ...current.market.flags },
            attempts: [...current.market.attempts],
            history: [...current.market.history],
            log: [...current.market.log],
          },
        }
      : {}),
    clubs: structuredClone(current.clubs),
    ...(current.management
      ? {
          management: {
            ...current.management,
            players: Object.fromEntries(
              Object.entries(current.management.players).map(([id, u]) => [id, { ...u }]),
            ),
            clubs: structuredClone(current.management.clubs),
            registrationLog: [...current.management.registrationLog],
          },
        }
      : {}),
    ...(current.pennant
      ? { pennant: { ...current.pennant, injuries: [...current.pennant.injuries] } }
      : {}),
    season: {
      ...current.season,
      ...(current.season.calendar ? { calendar: copyCalendar(current.season.calendar) } : {}),
      ...(current.annual ? { dates: [...current.season.dates] } : {}),
      ...(current.season.post
        ? {
            post: {
              ...current.season.post,
              series: structuredClone(current.season.post.series),
              games: current.season.post.games.map((g) => (g.result ? g : { ...g })),
            },
          }
        : {}),
      ...(current.market ? { transfers: [...(current.season.transfers ?? [])] } : {}),
      games: current.season.games.map((g) => (g.result ? g : { ...g })),
      ...(current.season.farmGames
        ? { farmGames: current.season.farmGames.map((g) => (g.result ? g : { ...g })) }
        : {}),
    },
    archives: [...current.archives],
    transactions: [...current.transactions],
  };
  const date = careerDate(c),
    blocks: GameBlock[] = [];
  const mode = stage(c.season, date);
  if (mode === 'regular' || mode === 'post') preparePennantDay(c);
  if (c.market && mode === 'regular') registrationDay(c);
  if (c.cycle && mode === 'regular') seasonAwakenings(c, date);
  if (mode === 'stars' && date !== c.season.calendar!.breakEnd) selectStars(c);
  for (const game of allGames(c.season).filter((g) => g.date === date)) {
    const start = timing ? performance.now() : 0;
    const block = await playGame(c, game, yieldNow);
    if (timing) timing.gameMs += performance.now() - start;
    game.result = structuredClone(block.record.result!);
    if (c.cycle) recordCalendarGame(c, game, block);
    blocks.push(block);
  }
  if (mode === 'regular' && c.annual) trackDay(c, blocks);
  const loads = workload(blocks);
  if (mode === 'camp') trainCamp(c, loads);
  if (c.pennant?.config.version === 'reboot-pennant-v6') {
    if (mode === 'stars' || mode === 'open') {
      const used = new Set<string>();
      for (const b of blocks)
        for (const t of Object.values(b.record.fixture.clubs))
          for (const id of t.playerIds) {
            ensure(
              !used.has(id) && !injured(c, id, date),
              '行事で重複出場または負傷中の出場があります。',
            );
            used.add(id);
          }
    } else checkAppearances(c, blocks);
    for (const { record } of blocks) {
      for (const id of Object.values(record.state.usedPitcherIds!).flat())
        loads.set(
          id,
          (c.flex && record.result!.batting.some((b) => b.playerId === id)
            ? (loads.get(id) ?? 0)
            : 0) + pitchLoad(record.state.pitcherPitchCounts[id] ?? 0, c.pennant.config.farm),
        );
    }
  }
  if (c.management)
    for (const b of blocks) recordUsage(c, b.record, mode === 'open' || mode === 'stars');
  growDaily(c, date, blocks, loads);
  finishPennantDay(c, date, blocks, loads);
  if (c.management) advanceUsageConditions(c, dateAfter(date, 1));
  if (c.market && !c.season.post) closeMarketDay(c);
  c.season.dayIndex++;
  if (!c.season.post) onDate(c);
  if (c.season.dayIndex === c.season.dates.length) {
    if (c.annual) progressTournament(c);
    if (!c.annual || c.season.post?.champion) closeSeason(c);
  }
  validateCareer(c);
  return { career: c, blocks };
}
/** 完了した通常・短縮日程を一度だけ年次確定する。原記録は削除しない。 */
export function closeSeason(c: Career): void {
  ensure(
    (!c.annual || !!c.season.post?.champion) &&
      c.season.phase === 'regular' &&
      c.season.dayIndex === c.season.dates.length &&
      allGames(c.season).every((g) => g.result),
    '年度確定の前提が一致しません。',
  );
  finishTracking(c);
  const date = c.season.dates.at(-1)!;
  c.season.phase = 'offseason';
  // 明示的なオフ移行日（11/30）まで、個人の調子だけ暦日で進める。
  if (c.management) advanceUsageConditions(c, careerDate(c));
  for (const p of c.players.filter((p) => !p.retiredOn && p.clubId))
    history(p, c.season.year, date, 'seasonEnd');
  if (!c.draftConfig) {
    c.season.retiringIds = c.players
      .filter(
        (p) =>
          !p.retiredOn &&
          p.clubId &&
          ageOn(p, `${c.season.year + 1}-${c.rules.startMonthDay}`) >= c.rules.retireAtAge,
      )
      .map((p) => p.playerId);
    c.season.recruits = c.season.retiringIds.map((id, i) =>
      replacement(
        c,
        c.players.find((p) => p.playerId === id)!,
        i + 1,
      ),
    );
  } else {
    if (c.annual) {
      if (c.season.calendar)
        c.season.calendar.finalLevels = Object.fromEntries(
          Object.entries(c.management!.players).map(([id, u]) => [id, u.level]),
        );
      c.season.awards = awardSeason(c);
      c.season.memory = memorial(c, c.season);
    }
    startOffseason(c);
  }
  for (const club of c.clubs) {
    const gross =
      c.rules.annualBaseRevenueYen +
      c.season.games.filter((g) => g.homeClubId === club.clubId).length *
        c.rules.homeGameRevenueYen;
    const amount = netRevenue(c, club, gross);
    club.cashYen += amount;
    c.transactions.push({
      year: c.season.year,
      clubId: club.clubId,
      kind: 'income',
      amountYen: amount,
    });
  }
}
export function rollover(current: Career, year: number, salaries: Record<string, number>): Career {
  ensure(
    current.season.year === year && current.season.phase === 'offseason',
    '年度の状態が変わっています。',
  );
  const { season: old, archives, ...body } = current;
  const c: Career = { ...structuredClone(body), season: old, archives: [...archives] };
  ensure(
    allGames(old).every((g) => g.result),
    '未終了の試合があります。',
  );
  const renew = c.players.filter(
    (p) =>
      p.clubId === c.controlledClubId &&
      !p.retiredOn &&
      !old.retiringIds.includes(p.playerId) &&
      !old.draft?.releases.includes(p.playerId),
  );
  ensure(
    c.market
      ? !!old.winter?.done
      : Object.keys(salaries).length === renew.length &&
          renew.every((p) => Object.hasOwn(salaries, p.playerId)),
    '更新対象全員の年俸を確認してください。',
  );
  for (const value of Object.values(salaries))
    integer(value, 0, Number.MAX_SAFE_INTEGER, '更新年俸');
  c.archives.push(old);
  if (c.draftConfig) applyDraft(c);
  else
    for (const [i, id] of old.retiringIds.entries()) {
      const p = c.players.find((p) => p.playerId === id)!,
        next = old.recruits[i]!;
      p.retiredOn = `${year}-11-30`;
      p.profile.careerStage = 'retired';
      p.memberships.at(-1)!.untilYear = year;
      p.clubId = null;
      const club = c.clubs.find((v) => v.clubId === next.clubId)!;
      club.lineup = club.lineup.map((slot) =>
        slot.playerId === id ? { ...slot, playerId: next.playerId } : slot,
      );
      club.pitcherIds = club.pitcherIds.map((v) => (v === id ? next.playerId : v));
      c.players.push(structuredClone(next));
      if (c.management) {
        const m = c.management,
          u = m.players[id]!,
          plan = m.clubs[club.clubId]!;
        m.players[next.playerId] = usagePlayer(
          c,
          next,
          `${year + 1}-${c.rules.startMonthDay}`,
          u.level === 'first',
        );
        // 固定は選手IDに対する指定。新人へ引退者の個人指定を自動移植しない。
        if (!usesAnnualGrowth(c.pennant?.config)) m.players[next.playerId]!.pin = u.pin;
        u.level = 'farm';
        plan.rotation = plan.rotation.map((v) => (v === id ? next.playerId : v));
        plan.relief = plan.relief.map((v) =>
          v.playerId === id ? { ...v, playerId: next.playerId } : v,
        );
      }
    }
  for (const p of c.players.filter((p) => p.clubId && !p.retiredOn)) {
    if (c.draftConfig && p.draft.origin === 'draft' && p.draft.year === year) {
      history(p, year + 1, `${year + 1}-${c.rules.startMonthDay}`, 'joined');
      continue;
    }
    if (c.market) honor(c, p, year + 1);
    else if (!p.contracts.some((v) => v.year === year + 1))
      p.contracts.push({
        year: year + 1,
        clubId: p.clubId!,
        salaryYen:
          p.clubId === c.controlledClubId ? salaries[p.playerId]! : p.contracts.at(-1)!.salaryYen,
        origin: 'prototype-renewal',
      });
    const age = ageOn(p, `${year + 1}-${c.rules.startMonthDay}`);
    for (const [code, a] of Object.entries(p.abilities)) {
      const group =
        code.startsWith('physical.') || code === 'running.speed' || code === 'fielding.armStrength'
          ? 'physical'
          : code.includes('Discipline') ||
              code.includes('positioning') ||
              code.startsWith('catching.')
            ? 'judgment'
            : 'technique';
      const beyond = Math.max(0, age - p.growthPeaks[group]);
      a.valueMilli = Math.max(
        0,
        a.valueMilli -
          Math.round(
            c.rules.annualDeclineMilli * Math.min(2, beyond / 5) * (c.balance?.growth[group] ?? 1),
          ),
      );
    }
    if (usesAnnualGrowth(c.pennant?.config)) {
      const decline = Math.round(
        c.rules.annualDeclineMilli *
          Math.min(2, Math.max(0, age - p.growthPeaks.technique) / 5) *
          (c.balance?.growth.technique ?? 1),
      );
      for (const pitch of p.pitches)
        for (const ability of [pitch.control, pitch.repeatability])
          ability.valueMilli = Math.max(0, ability.valueMilli - decline);
    }
    p.energyMilli = 100000;
    p.fatigueMilli = 0;
    history(p, year + 1, `${year + 1}-${c.rules.startMonthDay}`, 'aging');
  }
  c.season = season(c, year + 1);
  if (c.cycle) addEvents(c);
  if (c.market) resetMarket(c);
  if (c.management && usesSelection(c.pennant?.config))
    for (const u of Object.values(c.management.players)) delete u.formWindow;
  if (c.management) advanceUsageConditions(c, c.season.dates[0]!);
  for (const club of c.clubs) paySalaries(c, club.clubId);
  validateCareer(c);
  return c;
}
export function changeLineup(current: Career, slot: number, playerId: string): Career {
  ensure(current.season.phase === 'regular', '編成の変更は開幕後に行ってください。');
  integer(slot, 0, 8, '打順');
  const c = structuredClone(current),
    club = c.clubs.find((v) => v.clubId === c.controlledClubId)!;
  const p = c.players.find((v) => v.playerId === playerId);
  ensure(
    p && p.clubId === club.clubId && !p.retiredOn && !club.pitcherIds.includes(playerId),
    '配置可能な自球団野手を選んでください。',
  );
  const existing = club.lineup.findIndex((v) => v.playerId === playerId),
    previous = club.lineup[slot]!.playerId;
  club.lineup[slot]!.playerId = playerId;
  if (existing >= 0 && existing !== slot) club.lineup[existing]!.playerId = previous;
  validateCareer(c);
  return c;
}
export function validateCareer(c: Career): void {
  validateBalance(c);
  checkIndividuality(c);
  if (c.annual) validateTournament(c.season);
  validateCycle(c);
  ensure(
    c?.format === 'reboot-career-v1' &&
      ['reboot-rules-v1', 'reboot-rules-v2'].includes(c.rules?.version),
    '未対応の新版セーブです。旧版セーブは読み込めません。',
  );
  integer(c.seed, 1, 0xffffffff, 'seed');
  ensure(
    (c.pennant ? c.clubs.length === 12 : c.clubs.length === 4) &&
      new Set(c.players.map((p) => p.playerId)).size === c.players.length,
    '球団・選手の参照が不正です。',
  );
  if (c.pennant) {
    ensure(
      c.rules.version === 'reboot-rules-v2' &&
        [
          'reboot-pennant-v1',
          'reboot-pennant-v2',
          'reboot-pennant-v3',
          'reboot-pennant-v4',
          'reboot-pennant-v5',
          'reboot-pennant-v6',
        ].includes(c.pennant.config.version) &&
        c.management,
      '通常日程の設定が不足しています。',
    );
    for (const [key, value] of Object.entries(c.pennant.config)) {
      if (
        key === 'version' ||
        (key === 'substitutions' && usesSubstitutions(c.pennant.config)) ||
        (key === 'farm' && c.pennant.config.version === 'reboot-pennant-v6')
      )
        continue;
      if (key === 'injuryBaseChance' || key === 'injuryFatigueChance')
        ensure(
          typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1,
          '怪我の確率が不正です。',
        );
      else integer(value as number, 0, 120000, key);
    }
    const cfg = c.pennant.config;
    if (usesSubstitutions(cfg)) validateSubstitutionConfig(cfg.substitutions);
    if (cfg.version === 'reboot-pennant-v6') {
      ensure(cfg.farm, '二軍の設定がありません。');
      for (const key of Object.keys(farmConfig) as (keyof typeof farmConfig)[])
        integer(
          cfg.farm[key],
          [
            'opportunityMilli',
            'potentialMilli',
            'promotionCapMilli',
            'gameGrowthBonusPermille',
          ].includes(key)
            ? 0
            : 1,
          key.endsWith('Permille') ? 1000 : 120000,
          key,
        );
      for (const s of [...c.archives, c.season]) {
        ensure(
          s.farmGames?.length === cfg.farm.gamesPerOpponent * 30 &&
            s.farmGames.every((g) => g.competition === 'farm') &&
            s.games.every((g) => g.competition !== 'farm'),
          '一軍・二軍の日程が不正です。',
        );
      }
    } else ensure(!c.season.farmGames, '旧モデルでは二軍戦を行えません。');
    if (usesSelection(cfg)) {
      integer(cfg.reviewDays, 1, 365, '登録見直し間隔');
      integer(cfg.slumpWindowDays, 7, 166, '調子の観測期間');
      integer(cfg.slumpDays, 1, cfg.slumpWindowDays, '不調日数');
      for (const key of [
        'registrationMarginMilli',
        'slumpThresholdMilli',
        'slumpPenaltyMilli',
        'dailyEnergyMilli',
        'dailyFatigueMilli',
        'dailyConditionMilli',
        'minimumPositionMilli',
        'pitchQualityWeight',
        'pitchDepthWeight',
      ] as const)
        integer(cfg[key], 0, 120000, key);
    }
    if (usesFielderWorkload(cfg)) {
      integer(cfg.batterEnergyUseMilli, 0, 100000, '野手出場負荷');
      integer(cfg.rookieBatterGapMilli, 0, 120000, '新人野手の能力差');
      integer(cfg.reservePracticeMilli, 0, 120000, '控え野手の基礎練習');
    }
    integer(c.pennant.config.positionExperienceFloorPermille, 0, 1000, '習熟補正の下限');
    ensure(
      c.pennant.config.injuryMaximumDays >= c.pennant.config.injuryMinimumDays,
      '怪我の期間が不正です。',
    );
    ensure(new Set(c.clubs.map((v) => v.clubId)).size === 12, '球団IDが重複しています。');
    for (const id of ['east', 'west'])
      ensure(c.clubs.filter((v) => v.leagueId === id).length === 6, '各リーグ6球団が必要です。');
  }
  for (const p of c.players) {
    ensure(
      Object.keys(p.abilities).length === Object.keys(COMMON_ABILITIES).length,
      '共通22能力が必要です。',
    );
    for (const code of Object.keys(COMMON_ABILITIES) as CommonAbilityCode[]) {
      const a = p.abilities[code];
      ensure(a, '能力が不足しています。');
      integer(a.valueMilli, 0, 120000, code);
      integer(a.ceilingMilli, a.valueMilli, 120000, '能力上限');
    }
    integer(p.energyMilli, 0, 100000, '体力');
    integer(p.fatigueMilli, 0, 100000, '疲労');
  }
  for (const club of c.clubs) {
    integer(club.cashYen, 0, Number.MAX_SAFE_INTEGER, '現金');
    const ids = [...club.lineup.map((v) => v.playerId), ...club.pitcherIds];
    ensure(
      club.lineup.length === 9 &&
        new Set(club.lineup.map((v) => v.position)).size === 9 &&
        (c.flex
          ? new Set(club.lineup.map((v) => v.playerId)).size === 9 &&
            new Set(club.pitcherIds).size === club.pitcherIds.length
          : new Set(ids).size === ids.length),
      '打順・投手が重複しています。',
    );
    ensure(
      ids.every((id) =>
        c.players.some((p) => p.playerId === id && p.clubId === club.clubId && !p.retiredOn),
      ),
      '編成に在籍しない選手がいます。',
    );
  }
  ensure(
    c.archives.every((s) => s.year < c.season.year && allGames(s).every((g) => g.result)),
    '過年度が未確定です。',
  );
  ensure(
    new Set([...c.archives, c.season].flatMap((s) => allGames(s).map((g) => g.gameId))).size ===
      [...c.archives, c.season].reduce((n, s) => n + allGames(s).length, 0),
    '試合IDが重複しています。',
  );
  validateDraft(c);
  validateMarket(c);
  validateManagement(c);
}
