import { WorldViewSender, type WorldViewFrame } from './view-transport.ts';
import type { ReportWorkProgress } from './work-progress.ts';
import { CompletedProjectionCache } from './completed-projection-cache.ts';
import { inspectWorldTrade } from './trade-inspection.ts';
import type { TradeInspectionRequest } from '../recruitment/trade-inspection-types.ts';
import { campView } from './camp.ts';
import { seasonGrowthReport } from './season-growth.ts';
import { growthView } from './growth-view.ts';
import { trainingView } from './training.ts';
import { applyFormation } from './formation.ts';
import type { FormationAction } from './formation-draft.ts';
import { playerStatuses } from './player-status.ts';
import { consecutiveGameHits } from './hit-streaks.ts';
import { consecutiveHitlessAtBats, type HitlessRecords } from './hitless-streaks.ts';
import { selectSeasonHonors } from './awards.ts';
import { AWARDS_RULES } from '../../config/awards.ts';
import type { WorldHonors } from './awards-types.ts';
import type { HitStreakRecords } from './hit-streaks.ts';
import { singleGameHomeRunRecords } from './memorial.ts';
import type { HomeRunRecord } from './memorial.ts';
import { gameDisplay } from './game-display.ts';
import { bullpenView } from './bullpen.ts';
import { reliefView } from './relief.ts';
import { performanceView } from './performance.ts';
import { conditionView } from './condition.ts';
import { physicalView } from './physical.ts';
import { gameScope } from './squads.ts';
import { rosterPolicyView } from './roster-policy.ts';
import { registrationPreview, registrationView } from './registration.ts';
import { applyManagement, canEditManagement } from './management.ts';
import { ensure, id, integer } from '../engine/validation.ts';
import { canonicalJson } from '../storage/canonical.ts';
import { advanceWorld, completeDay, createPitchLearningWorld, worldPhase } from './engine.ts';
import { leagueStandings } from './league-standings.ts';
import { standings, statsForScope } from './stats.ts';
import {
  emptyWorldSlots,
  type WorldSlots,
  type WorldSlotKind,
  type WorldStorageAdapter,
} from './storage.ts';
import type { GameRecord, GameResult } from '../game/types.ts';
import type { WorldRecord, WorldPhase, ManagementAction, ClubManagement } from './types.ts';

export type WorldAction =
  | ManagementAction
  | FormationAction
  | { kind: 'new'; seed: number; controlledSquadId?: string; calendar?: 'short' | 'annual' }
  | { kind: 'advance'; count: number }
  | { kind: 'advanceBatch'; count: number; batches: number }
  | { kind: 'completeDay'; date: string; save?: 'defer' }
  | { kind: 'saveProgress' }
  | { kind: 'save' }
  | { kind: 'load'; slot: WorldSlotKind };

export type WorldCommand = WorldAction & {
  commandId: string;
  localWorldId: string;
  expectedStateRevision: number;
};

export interface WorldView {
  camp: ReturnType<typeof campView>;
  seasonGrowth: Record<'firstRegular' | 'farmRegular', ReturnType<typeof seasonGrowthReport>>;
  growth: ReturnType<typeof growthView>;
  training: ReturnType<typeof trainingView>;
  playerStatuses: ReturnType<typeof playerStatuses>;
  localWorldId: string;
  memorial: {
    firstRegular: HomeRunRecord;
    farmRegular: HomeRunRecord | null;
  };
  clubMemorial: {
    firstRegular: Record<string, HomeRunRecord>;
    farmRegular: Record<string, HomeRunRecord> | null;
  };
  referenceHonors: WorldHonors;
  hitlessStreaks: { firstRegular: HitlessRecords; farmRegular: HitlessRecords | null };
  hitStreaks: {
    firstRegular: HitStreakRecords;
    farmRegular: HitStreakRecords | null;
  };
  bullpen: ReturnType<typeof bullpenView> | null;
  relief: ReturnType<typeof reliefView> | null;
  fielderRestPolicy: {
    rules: import('./fielder-rest-types.ts').FielderRestRules;
    policyRevision: number;
  } | null;
  performance: ReturnType<typeof performanceView> | null;
  condition: ReturnType<typeof conditionView> | null;
  restPolicy: {
    teamRestPolicy: import('./rest-types.ts').RestRules;
    policyRevision: number;
    individualRest: import('./rest-types.ts').IndividualRest[];
  } | null;
  physical: ReturnType<typeof physicalView> | null;
  revision: number;
  worldId: string;
  modelVersion: WorldRecord['version'];
  management: ClubManagement | null;
  seasonSummary: import('./types.ts').SeasonSummary | null;
  gameLineups: Record<string, import('./types.ts').IdealLineup> | null;
  rosterPolicy: ReturnType<typeof rosterPolicyView> | null;
  registration: ReturnType<typeof registrationView> | null;
  registrationPreview: ReturnType<typeof registrationPreview>;
  farm: {
    stats: WorldRecord['stats'];
    standings: ReturnType<typeof standings>;
    summary: import('./types.ts').SeasonSummary | null;
    preview: ReturnType<typeof registrationPreview>;
  } | null;
  canEditManagement: boolean;
  seed: number;
  definitions: WorldRecord['definitions'];
  currentDate: string;
  lastCompletedDate: string | null;
  completedDates: string[];
  dayPlan: WorldRecord['dayPlan'];
  phase: WorldPhase;
  games: {
    gameId: string;
    statScope: import('./types.ts').StatKey['statScope'];
    date: string;
    awaySquadId: string;
    homeSquadId: string;
    status: 'scheduled' | 'playing' | 'completed' | 'aborted';
    score: { away: number; home: number } | null;
    totalPitches: number;
    result: GameResult | null;
    display: ReturnType<typeof gameDisplay> | null;
    lineups: Record<'away' | 'home', import('../game/types.ts').Team['lineup']> | null;
    startingPitchers: { away: string; home: string } | null;
  }[];
  stats: WorldRecord['stats'];
  standings: ReturnType<typeof standings>;
  slots: WorldSlots;
  storageError: string | null;
  unsavedChanges: boolean;
}

export type WorldContext = Pick<
  WorldView,
  'localWorldId' | 'revision' | 'slots' | 'unsavedChanges'
>;

/** Workerが直列実行する正本。期間進行中は未保存を明示し、停止時にまとめて保存する。 */
export class WorldController {
  private world: WorldRecord;
  private readonly viewSender = new WorldViewSender();
  private revision = 0;
  private slots = emptyWorldSlots();
  private storageError: string | null = null;
  private unsavedChanges = true;
  private processed = new Map<string, string>();
  // 長期間の進行で過去の全画面を保持しない。古い再送には現在の正本を返す。
  private recentResponses = new Map<string, WorldView>();
  private storage: WorldStorageAdapter;

  // 読取結果だけを共有する。query/dispatchの返却値から正本へ書き戻せない。
  private projection?: {
    world: WorldRecord;
    revision: number;
    slots: WorldSlots;
    storageError: string | null;
    unsavedChanges: boolean;
    view: WorldView;
  };
  private readonly displays = new WeakMap<GameRecord, ReturnType<typeof gameDisplay>>();
  private readonly completedRecords = new CompletedProjectionCache((world) => ({
    first: singleGameHomeRunRecords(world),
    farm: world.definitions.farm ? singleGameHomeRunRecords(world, 'farmRegular') : null,
    hitlessStreaks: {
      firstRegular: consecutiveHitlessAtBats(world),
      farmRegular: world.definitions.farm ? consecutiveHitlessAtBats(world, 'farmRegular') : null,
    },
    hitStreaks: {
      firstRegular: consecutiveGameHits(world),
      farmRegular: world.definitions.farm ? consecutiveGameHits(world, 'farmRegular') : null,
    },
  }));

  private readonly localWorldId: string;

  constructor(
    storage: WorldStorageAdapter,
    localWorldId = 'v02-local',
    initialRevision = 0,
    initialWorld?: WorldRecord,
  ) {
    integer(initialRevision, 0, Number.MAX_SAFE_INTEGER - 2, '開始状態版');
    this.world = initialWorld ?? createPitchLearningWorld();
    this.revision = initialRevision;
    this.storage = storage;
    this.localWorldId = localWorldId;
  }

  /** DBへの初回保存が成功した候補だけを、Workerの正本にする。 */
  static fromCommitted(
    storage: WorldStorageAdapter,
    localWorldId: string,
    revision: number,
    world: WorldRecord,
    slots: WorldSlots,
  ): WorldController {
    const controller = new WorldController(storage, localWorldId, revision, world);
    controller.slots = slots;
    controller.unsavedChanges = false;
    return controller;
  }

  /** 読込結果だけで所有者を作る。仮の初期世界・破棄する表示・枠一覧の再読込を作らない。 */
  static async openSaved(
    storage: WorldStorageAdapter,
    localWorldId: string,
    initialRevision: number,
    slot: WorldSlotKind,
    report?: ReportWorkProgress,
  ): Promise<WorldController> {
    integer(initialRevision, 0, Number.MAX_SAFE_INTEGER - 2, '開始状態版');
    ensure(['auto', 'previousAuto', 'manual'].includes(slot), '保存枠が不正です');
    const loaded = await storage.load(slot, report);
    const controller = WorldController.fromCommitted(
      storage,
      localWorldId,
      initialRevision,
      loaded.world,
      loaded.slots,
    );
    // 従来のload指示と同じ状態版へ進める。検査/復元はstorage.loadが全て行う。
    controller.revision++;
    return controller;
  }

  async initializeStorage(): Promise<void> {
    try {
      this.slots = await this.storage.listSlots();
    } catch {
      this.storageError = '保存先を開けません。日次完了には自動保存の成功が必要です。';
    }
  }

  async initialize(): Promise<WorldView> {
    await this.initializeStorage();
    return this.query();
  }

  /** 読取でもプレイ・世界・状態版を照合し、切替前の提案を混ぜない。 */
  inspectTrade(request: TradeInspectionRequest) {
    id(request.requestId);
    integer(request.expectedStateRevision, 0, Number.MAX_SAFE_INTEGER - 2, '状態版');
    ensure(
      request.localWorldId === this.localWorldId &&
        request.worldId === this.world.worldId &&
        request.expectedStateRevision === this.revision,
      '古いプレイ状態への確認要求です',
    );
    return inspectWorldTrade(
      this.world,
      {
        requestId: request.requestId,
        localWorldId: this.localWorldId,
        stateRevision: this.revision,
      },
      request.proposal,
    );
  }

  /** 切替・版の照合だけなら、世界全体の表示を生成・複製しない。 */
  context(): WorldContext {
    return {
      localWorldId: this.localWorldId,
      revision: this.revision,
      slots: structuredClone(this.slots),
      unsavedChanges: this.unsavedChanges,
    };
  }

  query(): WorldView {
    return structuredClone(this.projectView());
  }

  /** Worker向けの全表示。queryは共有基準を作り直せる読取要求。 */
  queryFrame(): WorldViewFrame {
    return this.viewSender.encode(this.projectView(), true);
  }

  private display(game: GameRecord) {
    const cached = this.displays.get(game);
    if (cached) return cached;
    const display = gameDisplay(game);
    this.displays.set(game, display);
    return display;
  }

  private projectView(): WorldView {
    const world = this.world;
    const previous = this.projection;
    if (
      previous?.world === world &&
      previous.revision === this.revision &&
      previous.slots === this.slots &&
      previous.storageError === this.storageError &&
      previous.unsavedChanges === this.unsavedChanges
    )
      return previous.view;
    const controlledClub =
      world.version !== 'world-prototype-v1'
        ? world.definitions.squads.find(
            (squad) => squad.squadId === world.management.controlledSquadId,
          )?.team.clubId
        : undefined;
    const controlledFarm = world.definitions.farm?.squads.find(
      (squad) => squad.team.clubId === controlledClub,
    );
    const records = this.completedRecords.read(world);
    const firstRecords = records.first;
    const farmRecords = records.farm;
    const view: WorldView = {
      growth: growthView(world),
      training: trainingView(world),
      camp: campView(world),
      playerStatuses: playerStatuses(world),
      localWorldId: this.localWorldId,
      memorial: {
        firstRegular: firstRecords.overall,
        farmRegular: farmRecords?.overall ?? null,
      },
      clubMemorial: {
        firstRegular: firstRecords.byClub,
        farmRegular: farmRecords?.byClub ?? null,
      },
      referenceHonors: {
        firstRegular:
          'seasonSummary' in world && world.seasonSummary?.version === 'season-summary-v2'
            ? selectSeasonHonors(world, world.seasonSummary, AWARDS_RULES)
            : null,
        farmRegular:
          'farmSummary' in world && world.farmSummary?.version === 'season-summary-v2'
            ? selectSeasonHonors(world, world.farmSummary, AWARDS_RULES)
            : null,
      },
      hitlessStreaks: records.hitlessStreaks,
      hitStreaks: records.hitStreaks,
      bullpen:
        world.version === 'world-prototype-v14' ||
        world.version === 'world-prototype-v15' ||
        world.version === 'world-prototype-v16' ||
        world.version === 'world-prototype-v17' ||
        world.version === 'world-prototype-v18' ||
        world.version === 'world-prototype-v19' ||
        world.version === 'world-prototype-v20' ||
        world.version === 'world-prototype-v21'
          ? bullpenView(world)
          : null,
      relief: 'reliefControl' in world ? reliefView(world) : null,
      fielderRestPolicy:
        'fielderRest' in world
          ? world.fielderRest.teamPolicies[world.management.controlledSquadId]!
          : null,
      performance:
        world.version === 'world-prototype-v11' ||
        world.version === 'world-prototype-v12' ||
        world.version === 'world-prototype-v13' ||
        world.version === 'world-prototype-v14' ||
        world.version === 'world-prototype-v15' ||
        world.version === 'world-prototype-v16' ||
        world.version === 'world-prototype-v17' ||
        world.version === 'world-prototype-v18' ||
        world.version === 'world-prototype-v19' ||
        world.version === 'world-prototype-v20' ||
        world.version === 'world-prototype-v21'
          ? performanceView(world)
          : null,
      condition: 'condition' in world ? conditionView(world) : null,
      restPolicy:
        'restControl' in world
          ? {
              ...world.restControl.teamPolicies[world.management.controlledSquadId]!,
              ...world.restControl.pitcherUsagePlans[world.management.controlledSquadId]!,
            }
          : null,
      physical: 'physical' in world ? physicalView(world) : null,
      revision: this.revision,
      worldId: world.worldId,
      modelVersion: world.version,
      management: world.version !== 'world-prototype-v1' ? world.management : null,
      seasonSummary: 'seasonSummary' in world ? world.seasonSummary : null,
      seasonGrowth: {
        firstRegular: seasonGrowthReport(world, 'firstRegular'),
        farmRegular: seasonGrowthReport(world, 'farmRegular'),
      },
      gameLineups: 'gameLineups' in world ? world.gameLineups : null,
      rosterPolicy: 'rosterControl' in world ? rosterPolicyView(world) : null,
      registration: 'registration' in world ? registrationView(world) : null,
      registrationPreview: 'registration' in world ? registrationPreview(world) : null,
      farm:
        'farmSummary' in world
          ? {
              stats: statsForScope(world.stats, 'farmRegular'),
              standings: leagueStandings(world.definitions, world.stats, 'farmRegular').flatMap(
                (l) => l.clubs,
              ),
              summary: world.farmSummary,
              preview: controlledFarm ? registrationPreview(world, controlledFarm.squadId) : null,
            }
          : null,
      canEditManagement: canEditManagement(world),
      seed: world.seed,
      definitions: world.definitions,
      currentDate: world.currentDate,
      lastCompletedDate: world.lastCompletedDate,
      completedDates: world.completedDates,
      dayPlan: world.dayPlan,
      phase: worldPhase(world),
      games: world.definitions.schedule.map((scheduled) => {
        const game = world.games[scheduled.gameId];
        return {
          ...scheduled,
          statScope: gameScope(world.definitions, scheduled),
          status: !game
            ? 'scheduled'
            : game.result
              ? 'completed'
              : game.state.phase === 'aborted'
                ? 'aborted'
                : 'playing',
          score: game?.state.score ?? null,
          totalPitches: game?.state.totalPitches ?? 0,
          result: game?.result ?? null,
          display: game?.result ? this.display(game) : null,
          lineups: game
            ? { away: game.fixture.teams.away.lineup, home: game.fixture.teams.home.lineup }
            : null,
          startingPitchers: game
            ? {
                away: game.fixture.teams.away.pitcherIds[0]!,
                home: game.fixture.teams.home.pitcherIds[0]!,
              }
            : null,
        };
      }),
      stats: statsForScope(world.stats, 'firstRegular'),
      standings: leagueStandings(world.definitions, world.stats).flatMap((l) => l.clubs),
      slots: this.slots,
      storageError: this.storageError,
      unsavedChanges: this.unsavedChanges,
    };
    this.projection = {
      world,
      revision: this.revision,
      slots: this.slots,
      storageError: this.storageError,
      unsavedChanges: this.unsavedChanges,
      view,
    };
    return view;
  }

  async dispatch(command: WorldCommand, report?: ReportWorkProgress): Promise<WorldView> {
    return structuredClone(await this.apply(command, report));
  }

  async dispatchFrame(command: WorldCommand, report?: ReportWorkProgress): Promise<WorldViewFrame> {
    return this.viewSender.encode(await this.apply(command, report), command.kind === 'load');
  }

  private async apply(command: WorldCommand, report?: ReportWorkProgress): Promise<WorldView> {
    id(command.commandId);
    ensure(command.localWorldId === this.localWorldId, '対象のローカル世界が異なります');
    integer(command.expectedStateRevision, 0, Number.MAX_SAFE_INTEGER - 1, '状態版');
    ensure(
      [
        'advance',
        'advanceBatch',
        'completeDay',
        'saveProgress',
        'save',
        'load',
        'setTrainingPlans',
        'setCampPlans',
        'setFormation',
        'setClubPlan',
        'setGameStarter',
        'setGameLineup',
        'setRegistrations',
        'setGameBench',
        'setRosterPolicy',
        'setRestPolicy',
        'setFielderRestPolicy',
        'setReliefPolicy',
      ].includes(command.kind),
      '未対応の世界指示です',
    );
    if (command.kind === 'advance' || command.kind === 'advanceBatch')
      integer(command.count, 1, 25, '進行イベント数');
    if (command.kind === 'advanceBatch') integer(command.batches, 1, 4, '進行まとめ数');
    if (command.kind === 'completeDay') {
      ensure(typeof command.date === 'string', '完了日が不正です');
      ensure(command.save === undefined || command.save === 'defer', '日次の保存方法が不正です');
    }
    if (command.kind === 'load')
      ensure(['auto', 'previousAuto', 'manual'].includes(command.slot), '保存枠が不正です');
    const fingerprint = canonicalJson(command);
    const prior = this.processed.get(command.commandId);
    if (prior) {
      ensure(prior === fingerprint, '同じ指示IDの内容が異なります');
      const response = this.recentResponses.get(command.commandId);
      return response ?? this.projectView();
    }
    ensure(command.expectedStateRevision === this.revision, '古い世界状態への指示です');
    ensure(this.processed.size < 10000, '指示上限です。手動保存して再読み込みしてください');

    if (
      command.kind === 'setTrainingPlans' ||
      command.kind === 'setCampPlans' ||
      command.kind === 'setFormation' ||
      command.kind === 'setClubPlan' ||
      command.kind === 'setGameStarter' ||
      command.kind === 'setGameLineup' ||
      command.kind === 'setRegistrations' ||
      command.kind === 'setGameBench' ||
      command.kind === 'setRosterPolicy' ||
      command.kind === 'setRestPolicy' ||
      command.kind === 'setFielderRestPolicy' ||
      command.kind === 'setReliefPolicy'
    ) {
      const {
        commandId,
        expectedStateRevision: _revision,
        localWorldId: _worldId,
        ...action
      } = command;
      const next =
        action.kind === 'setFormation'
          ? applyFormation(this.world, commandId, action)
          : applyManagement(this.world, commandId, action);
      if (next !== this.world) {
        try {
          const slots = await this.storage.save(
            next,
            this.revision + 1,
            'action',
            this.slots.storageRevision,
          );
          this.world = next;
          this.slots = slots;
          this.unsavedChanges = false;
          this.storageError = null;
        } catch (error) {
          this.storageError =
            command.kind === 'setTrainingPlans' || command.kind === 'setCampPlans'
              ? '練習設定の自動保存に失敗しました。変更はまだ適用していません。'
              : '編成の自動保存に失敗しました。変更はまだ適用していません。';
          throw error;
        }
      }
    }
    if (command.kind === 'advance' || command.kind === 'advanceBatch') {
      const batches = command.kind === 'advanceBatch' ? command.batches : 1;
      const cursor = this.world.dayPlan.cursor;
      let next = this.world;
      // 同じ25イベント単位を最大4回。負荷・登録等の反映順序も従来どおり。
      // 試合の終了で必ず応答し、次の試合や日次保存まで続けて処理しない。
      for (let batch = 0; batch < batches; batch++) {
        next = advanceWorld(next, command.count);
        if (next.dayPlan.cursor !== cursor || worldPhase(next) !== 'playing') break;
      }
      // 途中の計算失敗では、要求前の正本・状態版・処理済みIDを保持する。
      this.world = next;
      this.unsavedChanges = true;
    }
    if (command.kind === 'completeDay') {
      const next = completeDay(this.world, command.date);
      if (command.save === 'defer') {
        // 日次更新・二重適用防止は共通。期間進行中だけDBへの確定を後回しにする。
        this.world = next;
        this.unsavedChanges = true;
      } else {
        try {
          const slots = await this.storage.save(
            next,
            this.revision + 1,
            'auto',
            this.slots.storageRevision,
          );
          this.world = next;
          this.slots = slots;
          this.unsavedChanges = false;
          this.storageError = null;
        } catch (error) {
          this.storageError =
            '自動保存に失敗しました。当日の結果を保持しています。「日次確定を再試行」で保存を再試行できます。';
          throw error;
        }
      }
    }
    if (command.kind === 'saveProgress') {
      try {
        // 一時停止は試合途中にも到達する。手動枠を使わず現在の安全な指示境界を保存する。
        this.slots = await this.storage.save(
          this.world,
          this.revision + 1,
          'progress',
          this.slots.storageRevision,
        );
        this.unsavedChanges = false;
        this.storageError = null;
      } catch (error) {
        this.storageError =
          '進行結果の自動保存に失敗しました。作業状態と以前の保存は保持しています。「進行結果の保存を再試行」で保存だけをやり直せます。';
        throw error;
      }
    }
    if (command.kind === 'save') {
      try {
        this.slots = await this.storage.save(
          this.world,
          this.revision + 1,
          'manual',
          this.slots.storageRevision,
        );
        this.unsavedChanges = false;
        this.storageError = null;
      } catch (error) {
        this.storageError = '手動保存に失敗しました。作業状態と以前の保存は保持しています。';
        throw error;
      }
    }
    if (command.kind === 'load') {
      const loaded = await this.storage.load(command.slot, report);
      this.world = loaded.world;
      this.slots = loaded.slots;
      this.unsavedChanges = false;
      this.storageError = null;
    }
    this.revision++;
    const view = this.projectView();
    this.processed.set(command.commandId, fingerprint);
    this.recentResponses.set(command.commandId, view);
    if (this.recentResponses.size > 16)
      this.recentResponses.delete(this.recentResponses.keys().next().value!);
    return view;
  }
}
