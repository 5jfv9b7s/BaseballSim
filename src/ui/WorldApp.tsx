import { WorldViewReceiver } from '../world/view-transport.ts';
import { SaveSlotSummary } from './SaveSlots.tsx';
import type {
  TradeInspectionProposal,
  TradeInspectionReport,
} from '../recruitment/trade-inspection-types.ts';
import type { WorkspaceRequest } from '../world/workspace.ts';
import type { CampDraft } from '../world/camp-types.ts';
import { createTrainingDraft, trainingChanges } from '../world/training.ts';
import type { TrainingDraft } from '../world/training-types.ts';
import { leagueStandings } from '../world/league-standings.ts';
import { gameStadium } from '../world/league-structure.ts';
import type { NewPlayOptions } from '../world/league-structure-types.ts';
import { ProgressEstimate } from './ProgressEstimate.tsx';
import { nextCalendarAction } from '../world/calendar-progress.ts';
import {
  createFormationDraft,
  formationChanged,
  type FormationDraft,
} from '../world/formation-draft.ts';
import type { MainPage } from './MainScreen.tsx';
import {
  createProgressTarget,
  progressLabel,
  reachedProgressTarget,
  type ProgressTarget,
} from '../world/period-progress.ts';
import type { HomeRunRecordEntry } from '../world/memorial.ts';
import { BackupPanel, SavedPlayPicker } from './BackupPanel.tsx';
import { MAX_PACKAGE_BYTES } from '../world/backup-zip.ts';
import type { StoredPlay, WorldSlotKind } from '../world/storage.ts';
import type { StorageInspection } from '../world/storage-inspection.ts';
import { allWorldSquads } from '../world/squads.ts';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { LoadingOverlay, LoadingScreen } from './LoadingScreen.tsx';
import type { WorldAction, WorldCommand, WorldView } from '../world/controller.ts';
import type { WorldWorkerMessage, WorldWorkerResponse } from '../world-worker.ts';
import { paintBeforeWork } from './paint-before-work.ts';
import { TitleScreen } from './TitleScreen.tsx';
import './world.css';

// 閲覧した画面だけを読み込む。編集中の状態は従来どおりWorldAppが保持する。
const TrainingEditor = lazy(() =>
  import('./TrainingEditor.tsx').then((m) => ({ default: m.TrainingEditor })),
);
const LeagueStandingsPanel = lazy(() =>
  import('./LeagueStandingsPanel.tsx').then((m) => ({ default: m.LeagueStandingsPanel })),
);
const SeasonSummaryPanel = lazy(() =>
  import('./SeasonSummaryPanel.tsx').then((m) => ({ default: m.SeasonSummaryPanel })),
);
const NewPlayClubPreview = lazy(() =>
  import('./NewPlayClubPreview.tsx').then((m) => ({ default: m.NewPlayClubPreview })),
);
const FormationEditor = lazy(() =>
  import('./FormationEditor.tsx').then((m) => ({ default: m.FormationEditor })),
);
const MemorialPanel = lazy(() =>
  import('./MemorialPanel.tsx').then((m) => ({ default: m.MemorialPanel })),
);
const StorageInspectionPanel = lazy(() =>
  import('./StorageInspectionPanel.tsx').then((m) => ({ default: m.StorageInspectionPanel })),
);
const BullpenPanel = lazy(() =>
  import('./BullpenPanel.tsx').then((m) => ({ default: m.BullpenPanel })),
);
const ReliefPolicyEditor = lazy(() =>
  import('./ReliefPolicyEditor.tsx').then((m) => ({ default: m.ReliefPolicyEditor })),
);
const FielderRestEditor = lazy(() =>
  import('./FielderRestEditor.tsx').then((m) => ({ default: m.FielderRestEditor })),
);
const PerformanceRoster = lazy(() =>
  import('./PerformanceRoster.tsx').then((m) => ({ default: m.PerformanceRoster })),
);
const ConditionRoster = lazy(() =>
  import('./ConditionRoster.tsx').then((m) => ({ default: m.ConditionRoster })),
);
const RestPolicyEditor = lazy(() =>
  import('./RestPolicyEditor.tsx').then((m) => ({ default: m.RestPolicyEditor })),
);
const PhysicalRoster = lazy(() =>
  import('./PhysicalRoster.tsx').then((m) => ({ default: m.PhysicalRoster })),
);
const FarmRoster = lazy(() => import('./FarmRoster.tsx').then((m) => ({ default: m.FarmRoster })));
const SeasonCalendar = lazy(() =>
  import('./SeasonCalendar.tsx').then((m) => ({ default: m.SeasonCalendar })),
);
const RegistrationEditor = lazy(() =>
  import('./RegistrationEditor.tsx').then((m) => ({ default: m.RegistrationEditor })),
);
const ClubEditor = lazy(() => import('./ClubEditor.tsx').then((m) => ({ default: m.ClubEditor })));
const SeasonLeaderboard = lazy(() =>
  import('./SeasonLeaderboard.tsx').then((m) => ({ default: m.SeasonLeaderboard })),
);
const WorldStats = lazy(() => import('./WorldStats.tsx').then((m) => ({ default: m.WorldStats })));
const MainScreen = lazy(() => import('./MainScreen.tsx').then((m) => ({ default: m.MainScreen })));

export function WorldApp({
  development = false,
  visible = true,
  onOpenTools,
}: {
  development?: boolean;
  visible?: boolean;
  onOpenTools: () => void;
}) {
  const [campDraft, setCampDraftState] = useState<CampDraft>({});
  const campDraftRef = useRef<CampDraft>({});
  const campBase = useRef<CampDraft>({});
  const savingCampId = useRef<string | null>(null);
  function setCampDraft(next: CampDraft) {
    campDraftRef.current = next;
    setCampDraftState(next);
  }
  function campFromView(current: WorldView): CampDraft {
    return Object.fromEntries(
      (current.camp?.periods ?? []).map((p) => [p.campId, createTrainingDraft(p.plans)]),
    );
  }
  const [training, setTraining] = useState<TrainingDraft | null>(null);
  const trainingBase = useRef<TrainingDraft | null>(null);
  const trainingDestination = useRef<MainPage | 'tools' | null>(null);
  const [formation, setFormation] = useState<FormationDraft | null>(null);
  const formationBase = useRef<FormationDraft | null>(null);
  const formationDestination = useRef<MainPage | 'tools' | null>(null);
  const [selectedPlayer, setSelectedPlayer] = useState('');
  const [page, setPage] = useState<MainPage>('home');
  const [showTitle, setShowTitle] = useState(!development);
  const [hasOpenedPlay, setHasOpenedPlay] = useState(development);
  const openingFromTitle = useRef(false);
  const [newPlayOptions, setNewPlayOptions] = useState<NewPlayOptions | null>(null);
  const [plays, setPlays] = useState<StoredPlay[]>([]);
  const [playListError, setPlayListError] = useState(false);
  const [importedId, setImportedId] = useState('');
  const [view, setView] = useState<WorldView | null>(null);
  const [inspection, setInspection] = useState<StorageInspection | null>(null);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);
  const [calendar, setCalendar] = useState<'short' | 'annual'>('short');
  const [targetDate, setTargetDate] = useState('');
  const progressTarget = useRef<ProgressTarget | null>(null);
  const progressStop = useRef<'complete' | 'paused' | 'error' | null>(null);
  const progressFailure = useRef('');
  const failedProgressSave = useRef(false);
  const [progressSaveFailed, setProgressSaveFailed] = useState(false);

  function markProgressSaveFailed(value: boolean) {
    failedProgressSave.current = value;
    setProgressSaveFailed(value);
  }
  const [seed, setSeed] = useState('20260924');
  const [controlledSquadId, setControlledSquadId] = useState('');
  const [editorEpoch, setEditorEpoch] = useState(0);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [selectedDate, setSelectedDate] = useState('');
  const [selectedGame, setSelectedGame] = useState('');
  const resultsRef = useRef<HTMLElement>(null);
  const [scope, setScope] = useState<'firstRegular' | 'farmRegular'>('firstRegular');
  const worker = useRef<Worker | null>(null);
  const latest = useRef<WorldView | null>(null);
  const pending = useRef(false);
  const auto = useRef(false);
  const lastAction = useRef<
    | WorldAction['kind']
    | 'inspectStorage'
    | 'inspectTrade'
    | 'exportSnapshot'
    | 'importSnapshot'
    | 'openPlay'
    | 'query'
    | null
  >(null);

  const pendingInspection = useRef<{
    requestId: string;
    resolve: (report: TradeInspectionReport) => void;
    reject: (error: Error) => void;
  } | null>(null);

  async function postRequest(request: WorkspaceRequest, transfer: Transferable[] = []) {
    const instance = worker.current;
    if (!instance) return;
    try {
      if (request.kind !== 'advance' && request.kind !== 'advanceBatch' && !auto.current)
        await paintBeforeWork();
      if (worker.current !== instance || !pending.current) return;
      instance.postMessage(request, transfer);
    } catch {
      if (worker.current !== instance) return;
      pending.current = false;
      auto.current = false;
      setBusy(false);
      setRunning(false);
      pendingInspection.current?.reject(new Error('要求を送信できませんでした。'));
      pendingInspection.current = null;
      if (request.kind === 'saveProgress') markProgressSaveFailed(true);
      setError('要求を送信できませんでした。作業状態と保存の状態を確認してください。');
    }
  }

  function inspectTrade(proposal: TradeInspectionProposal): Promise<TradeInspectionReport> {
    const current = latest.current;
    if (!worker.current || !current || pending.current || auto.current)
      return Promise.reject(new Error('進行・保存の完了後に確認してください。'));
    const requestId = crypto.randomUUID();
    pending.current = true;
    lastAction.current = 'inspectTrade';
    setBusy(true);
    setError('');
    setMessage('');
    return new Promise((resolve, reject) => {
      pendingInspection.current = { requestId, resolve, reject };
      void postRequest({
        kind: 'inspectTrade',
        requestId,
        localWorldId: current.localWorldId,
        worldId: current.worldId,
        expectedStateRevision: current.revision,
        proposal,
      });
    });
  }

  function send(action: WorldAction) {
    if (!worker.current || !latest.current || pending.current) return;
    pending.current = true;
    lastAction.current = action.kind;
    setInspection(null);
    setBusy(true);
    setError('');
    setMessage('');
    void postRequest({
      ...action,
      commandId: crypto.randomUUID(),
      localWorldId: latest.current.localWorldId,
      expectedStateRevision: latest.current.revision,
    } satisfies WorldCommand);
  }

  function finishNavigation(destination: MainPage | 'tools') {
    setTraining(null);
    trainingBase.current = null;
    setCampDraft({});
    campBase.current = {};
    savingCampId.current = null;
    setFormation(null);
    formationBase.current = null;
    setSelectedPlayer('');
    if (destination === 'tools') onOpenTools();
    else {
      if (destination === 'formation') beginFormation();
      if (destination === 'training') beginTraining();
      if (destination === 'today') {
        setScope('firstRegular');
        setSelectedDate(latest.current?.currentDate ?? '');
        setSelectedGame('');
      }
      setPage(destination);
    }
  }

  function beginFormation() {
    if (!latest.current || pending.current || auto.current || !latest.current.canEditManagement)
      return;
    const draft = createFormationDraft(latest.current);
    formationBase.current = draft;
    setFormation(draft ? structuredClone(draft) : null);
  }

  function beginTraining() {
    const current = latest.current;
    if (!current?.training || pending.current || auto.current) return;
    const draft = createTrainingDraft(current.training.plans);
    trainingBase.current = draft;
    setTraining(structuredClone(draft));
    campBase.current = campFromView(current);
    setCampDraft(structuredClone(campBase.current));
  }

  function saveTraining(destination?: MainPage | 'tools') {
    const current = latest.current;
    if (!current?.training || !training || !trainingBase.current || pending.current || auto.current)
      return;
    const updates = trainingChanges(trainingBase.current, training);
    if (!updates.length) {
      if (destination) saveCamp(undefined, destination);
      return;
    }
    trainingDestination.current = destination ?? null;
    send({ kind: 'setTrainingPlans', squadId: current.training.squadId, updates });
  }

  function saveCamp(campId?: string, destination?: MainPage | 'tools') {
    const current = latest.current;
    if (!current?.camp || pending.current || auto.current) {
      if (destination && !pending.current && !auto.current) finishNavigation(destination);
      return;
    }
    const dirtyId = Object.keys(campBase.current).find(
      (id) =>
        (!campId || id === campId) &&
        trainingChanges(campBase.current[id]!, campDraftRef.current[id]!).length,
    );
    if (!dirtyId) {
      if (destination) {
        trainingDestination.current = null;
        finishNavigation(destination);
      }
      return;
    }
    savingCampId.current = dirtyId;
    trainingDestination.current = destination ?? null;
    send({
      kind: 'setCampPlans',
      campId: dirtyId,
      squadId: current.camp.squadId,
      updates: trainingChanges(campBase.current[dirtyId]!, campDraftRef.current[dirtyId]!),
    });
  }

  function openRecordGame(entry: Pick<HomeRunRecordEntry, 'achievedOn' | 'gameId'>) {
    setSelectedDate(entry.achievedOn);
    setSelectedGame(entry.gameId);
    if (!development) setPage('results');
    requestAnimationFrame(() => {
      resultsRef.current?.focus();
      resultsRef.current?.scrollIntoView({ block: 'start' });
    });
  }

  function navigate(destination: MainPage | 'tools') {
    if (formationDestination.current || trainingDestination.current) return;
    if (
      page === 'training' &&
      destination !== 'training' &&
      training &&
      trainingBase.current &&
      trainingChanges(trainingBase.current, training).length
    ) {
      saveTraining(destination);
      return;
    }
    if (
      page === 'training' &&
      destination !== 'training' &&
      Object.keys(campBase.current).some(
        (id) => trainingChanges(campBase.current[id]!, campDraftRef.current[id]!).length,
      )
    ) {
      saveCamp(undefined, destination);
      return;
    }
    if (
      page === 'formation' &&
      destination !== 'formation' &&
      formation &&
      formationBase.current &&
      formationChanged(formationBase.current, formation)
    ) {
      if (pending.current || auto.current) return;
      formationDestination.current = destination;
      send({ kind: 'setFormation', ...formation });
      return;
    }
    if (destination === 'training') {
      if (page !== 'training') beginTraining();
      setPage(destination);
    } else if (destination === 'formation') {
      if (page !== 'formation') beginFormation();
      setPage(destination);
    } else finishNavigation(destination);
  }

  function inspectStorage() {
    if (!worker.current || pending.current || auto.current) return;
    pending.current = true;
    lastAction.current = 'inspectStorage';
    setBusy(true);
    setError('');
    setMessage('');
    setInspection(null);
    void postRequest({ kind: 'inspectStorage' });
  }

  function beginFileAction(kind: 'exportSnapshot' | 'importSnapshot' | 'openPlay' | 'query') {
    if (!worker.current || !latest.current || pending.current || auto.current) return null;
    pending.current = true;
    lastAction.current = kind;
    setBusy(true);
    setError('');
    setMessage('');
    setInspection(null);
    return {
      localWorldId: latest.current.localWorldId,
      expectedStateRevision: latest.current.revision,
    };
  }

  function exportFile(slot: WorldSlotKind) {
    const context = beginFileAction('exportSnapshot');
    if (context) void postRequest({ kind: 'exportSnapshot', slot, ...context });
  }

  async function importFile(file: File) {
    const context = beginFileAction('importSnapshot');
    if (!context) return;
    try {
      if (file.size > MAX_PACKAGE_BYTES)
        throw new Error('保存ファイルが容量上限（66MiB）を超えています');
      const bytes = new Uint8Array(await file.arrayBuffer());
      void postRequest(
        { kind: 'importSnapshot', bytes, requestId: crypto.randomUUID(), ...context },
        [bytes.buffer],
      );
    } catch (error) {
      pending.current = false;
      setBusy(false);
      setError(error instanceof Error ? error.message : '保存ファイルを読み取れませんでした');
    }
  }

  function openPlay(targetLocalWorldId: string, slot: WorldSlotKind) {
    const context = beginFileAction('openPlay');
    if (context) {
      openingFromTitle.current = !development && showTitle;
      void postRequest({ kind: 'openPlay', targetLocalWorldId, slot, ...context });
    }
  }

  function refreshPlays() {
    if (beginFileAction('query')) void postRequest({ kind: 'query' });
  }

  function continueDay() {
    const current = latest.current;
    const target = progressTarget.current;
    if (!current || !target || !auto.current || pending.current) return;
    if (!progressStop.current && reachedProgressTarget(current.currentDate, target))
      progressStop.current = 'complete';
    const action = nextCalendarAction(current, target, progressStop.current !== null);
    if (action) send(action);
    else finishProgress(false);
  }

  function finishProgress(saved: boolean) {
    const target = progressTarget.current;
    const reason = progressStop.current ?? 'complete';
    auto.current = false;
    setRunning(false);
    markProgressSaveFailed(false);
    if (reason === 'complete') {
      progressTarget.current = null;
      setMessage(
        (target
          ? target.date +
            (target.boundary === 'beforeGames'
              ? 'の試合前で停止しました。'
              : 'の終了まで進めて停止しました。')
          : '日程進行を終了しました。') +
          (saved ? '進行結果を自動保存しました。' : '未保存の変更はありません。'),
      );
    } else {
      setMessage(
        (reason === 'paused' ? '一時停止しました。' : '処理を停止しました。') +
          (saved ? '途中の状態を自動保存しました。' : '未保存の変更はありません。'),
      );
    }
    if (reason === 'error') {
      progressTarget.current = null;
      setError(progressFailure.current);
    }
    progressStop.current = null;
  }

  function pauseProgress() {
    if (!auto.current || progressStop.current) return;
    // 実行中の要求を終えてから保存。次の球・日付を開始しない。
    progressStop.current = 'paused';
    continueDay();
  }

  useEffect(() => {
    const warnUnsaved = (event: BeforeUnloadEvent) => {
      if (
        auto.current ||
        pending.current ||
        (latest.current?.unsavedChanges && latest.current.revision > 0)
      ) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warnUnsaved);
    return () => window.removeEventListener('beforeunload', warnUnsaved);
  }, []);

  useEffect(() => {
    const instance = new Worker(new URL('../world-worker.ts', import.meta.url), { type: 'module' });
    worker.current = instance;
    const receiver = new WorldViewReceiver();
    let refreshingView = false;
    let refreshWasProgress = false;
    instance.onmessage = ({ data: message }: MessageEvent<WorldWorkerMessage>) => {
      if (worker.current !== instance) return;
      let data: WorldWorkerResponse;
      try {
        data = { ...message, view: receiver.read(message.view) };
      } catch {
        // 基準が欠けた表示を混ぜない。最新表示だけを再取得し、ゲーム指示は再送しない。
        refreshWasProgress ||= auto.current || lastAction.current === 'saveProgress';
        auto.current = false;
        pending.current = false;
        setRunning(false);
        setBusy(false);
        pendingInspection.current?.reject(
          new Error('表示を更新できませんでした。再確認してください。'),
        );
        pendingInspection.current = null;
        setError('表示を更新できなかったため、進行を停止しました。');
        if (!refreshingView) {
          refreshingView = true;
          pending.current = true;
          lastAction.current = 'query';
          setBusy(true);
          void postRequest({ kind: 'query' });
        }
        return;
      }
      if (refreshingView) {
        refreshingView = false;
        if (refreshWasProgress && data.view.unsavedChanges) {
          const target = progressTarget.current;
          progressStop.current =
            target && reachedProgressTarget(data.view.currentDate, target) ? 'complete' : 'paused';
          if (target) {
            // 取得し直した状態を保存して停止する。試合・日次更新は追加実行しない。
            auto.current = true;
            setRunning(true);
          } else markProgressSaveFailed(true);
        } else {
          progressTarget.current = null;
          markProgressSaveFailed(false);
        }
        refreshWasProgress = false;
        setMessage('最新の表示を取得しました。進行は停止しています。');
      }
      const completedAction = lastAction.current;
      pending.current = false;
      setBusy(false);
      latest.current = data.view;
      setView(data.view);
      setNewPlayOptions(data.newPlayOptions);
      setPlays(data.plays ?? []);
      if (completedAction === 'inspectTrade') {
        const waiting = pendingInspection.current;
        pendingInspection.current = null;
        lastAction.current = null;
        const report = data.tradeInspection;
        if (!data.ok) waiting?.reject(new Error(data.error));
        else if (
          report &&
          report.requestId === waiting?.requestId &&
          report.localWorldId === data.view.localWorldId &&
          report.worldId === data.view.worldId &&
          report.stateRevision === data.view.revision
        )
          waiting?.resolve(report);
        else
          waiting?.reject(new Error('確認結果と現在のプレイが一致しません。再確認してください。'));
      }
      if (!data.ok) {
        openingFromTitle.current = false;
        trainingDestination.current = null;
        formationDestination.current = null;
        setError(data.error);
        if (completedAction === 'saveProgress') {
          // 世界は進行済み。日次更新を戻したり再適用したりせず、保存だけを再試行する。
          auto.current = false;
          setRunning(false);
          markProgressSaveFailed(true);
        } else if (auto.current) {
          progressStop.current = 'error';
          progressFailure.current = data.error;
          continueDay();
        } else {
          progressTarget.current = null;
          auto.current = false;
          setRunning(false);
        }
        return;
      }
      setPlayListError(Boolean(data.playListError));
      if (data.playListError) setError(data.playListError);
      if (data.backup) {
        try {
          const url = URL.createObjectURL(
            new Blob([new Uint8Array(data.backup.bytes)], { type: 'application/zip' }),
          );
          const link = document.createElement('a');
          link.href = url;
          link.download = data.backup.name;
          document.body.append(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          setMessage('保存済みの時点をファイルへ書き出しました。');
        } catch {
          setError('保存ファイルをダウンロードできませんでした。');
        }
      }
      if (data.importedLocalWorldId) {
        setImportedId(data.importedLocalWorldId);
        setMessage(
          '別プレイとして取り込みました。現在の作業は保持しています。「保存したプレイを再開」から開けます。',
        );
      }
      if (data.inspection) {
        setInspection(data.inspection);
        setMessage('保存容量を確認しました。データは削除していません。');
      }
      if (completedAction === 'completeDay') {
        setSelectedDate((selected) => (selected >= data.view.currentDate ? selected : ''));
        setSelectedGame('');
        // 期間進行中の応答は未保存。完了メッセージは最後の保存成功時だけ出す。
        if (!auto.current)
          setMessage(
            data.view.lastCompletedDate + 'の全結果を反映し、翌日の状態を自動保存しました。',
          );
      }
      if (completedAction === 'saveProgress') finishProgress(true);
      if (
        completedAction === 'setClubPlan' ||
        completedAction === 'setGameStarter' ||
        completedAction === 'setGameLineup' ||
        completedAction === 'setRegistrations' ||
        completedAction === 'setRosterPolicy' ||
        completedAction === 'setRestPolicy' ||
        completedAction === 'setFielderRestPolicy' ||
        completedAction === 'setReliefPolicy' ||
        completedAction === 'setGameBench'
      )
        setMessage('編成を確定し、自動保存しました。');
      if (completedAction === 'setTrainingPlans') {
        const destination = trainingDestination.current;
        trainingDestination.current = null;
        const saved = data.view.training ? createTrainingDraft(data.view.training.plans) : null;
        trainingBase.current = saved;
        setTraining(saved ? structuredClone(saved) : null);
        setMessage('練習設定をまとめて確定し、自動保存しました。');
        if (destination) saveCamp(undefined, destination);
      }
      if (completedAction === 'setCampPlans') {
        const id = savingCampId.current;
        const destination = trainingDestination.current;
        savingCampId.current = null;
        trainingDestination.current = null;
        if (id) {
          const saved = campFromView(data.view)[id]!;
          campBase.current = { ...campBase.current, [id]: saved };
          setCampDraft({ ...campDraftRef.current, [id]: structuredClone(saved) });
        }
        setMessage('キャンプ設定を確定し、自動保存しました。');
        if (destination) saveCamp(undefined, destination);
      }
      if (completedAction === 'setFormation') {
        const destination = formationDestination.current;
        formationDestination.current = null;
        setMessage('編成の変更をまとめて確定し、自動保存しました。');
        if (destination) finishNavigation(destination);
      }
      if (completedAction === 'save') setMessage('世界全体を手動保存しました。');
      if (completedAction === 'load' || completedAction === 'openPlay') {
        markProgressSaveFailed(false);
        progressStop.current = null;
        progressFailure.current = '';
        setHasOpenedPlay(true);
        setShowTitle(false);
        if (openingFromTitle.current) setPage('home');
        openingFromTitle.current = false;
        progressTarget.current = null;
        setSelectedPlayer('');
        setTraining(null);
        trainingBase.current = null;
        campBase.current = {};
        setCampDraft({});
        savingCampId.current = null;
        trainingDestination.current = null;
        setFormation(null);
        formationBase.current = null;
        setScope('firstRegular');
        setEditorEpoch((value) => value + 1);
        setControlledSquadId(data.view.management?.controlledSquadId ?? '');
        auto.current = false;
        setRunning(false);
        setSelectedDate('');
        setSelectedGame('');
        setSeed(String(data.view.seed));
        setTargetDate('');
        setMessage('保存した世界を読み込みました。進行は停止しています。');
      }
      if (completedAction === 'new') {
        markProgressSaveFailed(false);
        progressStop.current = null;
        progressFailure.current = '';
        setHasOpenedPlay(true);
        setShowTitle(false);
        progressTarget.current = null;
        auto.current = false;
        setRunning(false);
        setSelectedPlayer('');
        setTraining(null);
        trainingBase.current = null;
        campBase.current = {};
        setCampDraft({});
        savingCampId.current = null;
        trainingDestination.current = null;
        setFormation(null);
        formationBase.current = null;
        setScope('firstRegular');
        setEditorEpoch((value) => value + 1);
        setSelectedDate('');
        setSelectedGame('');
        setTargetDate('');
        setImportedId('');
        setPage('home');
        setMessage('新しい日程を準備しました。別プレイとして初回保存が完了しました。');
      }
      if (data.view.phase === 'aborted' && completedAction !== 'saveProgress') {
        const failure =
          '試合が異常停止しました。未完了の結果を順位へ加算せず、日付進行を停止しています。';
        setError(failure);
        if (auto.current) {
          progressStop.current = 'error';
          progressFailure.current = failure;
        }
      }
      if (auto.current) continueDay();
    };
    instance.onerror = () => {
      pendingInspection.current?.reject(new Error('Workerで確認を完了できませんでした。'));
      pendingInspection.current = null;
      openingFromTitle.current = false;
      trainingDestination.current = null;
      formationDestination.current = null;
      progressTarget.current = null;
      markProgressSaveFailed(false);
      pending.current = false;
      auto.current = false;
      setBusy(false);
      setRunning(false);
      setError(
        '日次Workerでエラーが発生しました。進行中の未保存分は復元できません。再読み込み後、最後に保存した世界を読み込んでください。',
      );
    };
    pending.current = true;
    lastAction.current = 'query';
    setBusy(true);
    void postRequest({ kind: 'query', responseFormat: 'shared' });
    return () => {
      auto.current = false;
      pendingInspection.current?.reject(new Error('画面を閉じたため確認を終了しました。'));
      pendingInspection.current = null;
      instance.terminate();
      worker.current = null;
    };
  }, []);

  function startProgress(date: string, boundary: ProgressTarget['boundary']) {
    const current = latest.current;
    if (!current || pending.current || auto.current || failedProgressSave.current) return;
    try {
      progressTarget.current = createProgressTarget(
        current.currentDate,
        current.definitions.endDate,
        date,
        boundary,
      );
    } catch (error) {
      setError(error instanceof Error ? error.message : '進行先の日付を確認してください。');
      return;
    }
    progressStop.current = null;
    progressFailure.current = '';
    auto.current = true;
    setRunning(true);
    continueDay();
  }

  const setup = newPlayOptions?.[calendar];
  const setupClub =
    setup?.clubs.find((c) => c.squadId === controlledSquadId) ??
    setup?.clubs.find((c) => c.squadId === view?.management?.controlledSquadId) ??
    setup?.clubs[0];
  const squadName = (squadId: string) =>
    (view
      ? allWorldSquads(view.definitions).find((squad) => squad.squadId === squadId)?.team.name
      : null) ?? squadId;
  const storageAction = [
    'new',
    'save',
    'saveProgress',
    'load',
    'openPlay',
    'exportSnapshot',
    'importSnapshot',
    'inspectStorage',
    'query',
  ].includes(lastAction.current ?? '');
  const loadingOverlay = (
    <LoadingOverlay active={visible && !error && !running && (busy || !view)} />
  );
  const notice = busy ? '' : message;
  const notification = (running || notice || progressSaveFailed) && (
    <>
      <p role="status">
        {running && (
          <span>
            {progressTarget.current && progressLabel(progressTarget.current)}進行中
            <br />
          </span>
        )}
        {notice}
      </p>
      {progressSaveFailed && (
        <button
          className="secondary"
          disabled={busy || running}
          onClick={() => send({ kind: 'saveProgress' })}
        >
          進行結果の保存を再試行
        </button>
      )}
    </>
  );

  const resumeNotice =
    view?.revision === 0 && view.unsavedChanges && view.slots.storageRevision > 0
      ? '以前の保存があります。「世界の保存」から読み込むか、新規プレイを作成してください。'
      : '';
  const disabled = !view || busy || running;
  const canRun =
    !resumeNotice &&
    !progressSaveFailed &&
    (view?.phase === 'playing' || view?.phase === 'readyToComplete');
  const pausedTarget = !running && canRun ? progressTarget.current : null;
  const resultDate = selectedDate || view?.lastCompletedDate || view?.currentDate || '';
  const displayScope = view?.farm ? scope : 'firstRegular';
  const controlledClubId = view?.definitions.squads.find(
    (s) => s.squadId === view.management?.controlledSquadId,
  )?.team.clubId;
  const displayOwnSquadId =
    displayScope === 'farmRegular'
      ? view?.definitions.farm?.squads.find((s) => s.team.clubId === controlledClubId)?.squadId
      : view?.management?.controlledSquadId;

  const displayStats = displayScope === 'farmRegular' ? view?.farm?.stats : view?.stats;
  const displaySummary = displayScope === 'farmRegular' ? view?.farm?.summary : view?.seasonSummary;
  const games =
    view?.games.filter((game) => game.date === resultDate && game.statScope === displayScope) ?? [];
  const completedGames = games.filter((game) => game.result);
  const pickedGame =
    completedGames.find((game) => game.gameId === selectedGame) ?? completedGames[0];
  const result = pickedGame?.result;
  const dates = useMemo(
    () =>
      view
        ? [
            ...new Set([
              ...view.completedDates,
              ...view.definitions.schedule.map((game) => game.date),
              view.currentDate,
              ...(selectedDate ? [selectedDate] : []),
            ]),
          ].sort()
        : [],
    [view, selectedDate],
  );

  const needsTraining = development || (!showTitle && page === 'training');
  const trainingViewDraft = useMemo(
    () =>
      needsTraining && view?.training
        ? (training ?? createTrainingDraft(view.training.plans))
        : null,
    [needsTraining, view?.training, training],
  );
  const normalTrainingPending =
    !!training &&
    !!trainingBase.current &&
    trainingChanges(trainingBase.current, training).length > 0;
  const trainingPending =
    normalTrainingPending ||
    Object.keys(campBase.current).some(
      (id) => trainingChanges(campBase.current[id]!, campDraft[id]!).length > 0,
    );
  const needsFormation = development || (!showTitle && page === 'formation');
  const formationView = useMemo(
    () => (needsFormation && view ? (formation ?? createFormationDraft(view)) : null),
    [needsFormation, view, formation],
  );
  const formationPending =
    !!formation && !!formationBase.current && formationChanged(formationBase.current, formation);
  const seventh = view
    ? new Date(Date.parse(view.currentDate + 'T00:00:00Z') + 6 * 86400000)
        .toISOString()
        .slice(0, 10)
    : '';
  const weekEnd = view && seventh > view.definitions.endDate ? view.definitions.endDate : seventh;

  const panels = {
    get training() {
      return view && trainingViewDraft ? (
        <TrainingEditor
          key={view.localWorldId + editorEpoch}
          view={view}
          draft={trainingViewDraft}
          changed={normalTrainingPending}
          locked={!training || disabled || !view.canEditManagement}
          camp={
            view.camp && Object.keys(campDraft).length
              ? {
                  draft: campDraft,
                  base: campBase.current,
                  onChange: setCampDraft,
                  onSave: (id) => saveCamp(id),
                  onReset: (id) => {
                    setCampDraft({
                      ...campDraftRef.current,
                      [id]: structuredClone(campBase.current[id]!),
                    });
                    setError('');
                  },
                }
              : undefined
          }
          onChange={setTraining}
          onSave={() => saveTraining()}
          onReset={() => {
            setTraining(structuredClone(trainingBase.current));
            setError('');
          }}
          onSelectPlayer={setSelectedPlayer}
        />
      ) : (
        <section className="panel">
          <p>
            この保存には練習設定の記録がありません。既存プレイを残し、新規プレイで通常練習と成長履歴を利用できます。
          </p>
        </section>
      );
    },
    get formation() {
      return view && formationView ? (
        <>
          {!formation && view.canEditManagement && (
            <button disabled={disabled} onClick={beginFormation}>
              編成の編集を開始
            </button>
          )}
          <FormationEditor
            key={view.localWorldId + editorEpoch}
            view={view}
            draft={formationView}
            changed={formationPending}
            locked={!formation || disabled || !view.canEditManagement}
            onChange={setFormation}
            onReset={() => {
              setFormation(structuredClone(formationBase.current));
              setError('');
            }}
            onSelectPlayer={setSelectedPlayer}
          />
        </>
      ) : (
        <p>このプレイは編成編集に対応していません。</p>
      );
    },
    get progress() {
      return (
        <>
          <section className="panel" aria-label="日次進行" id="world-progress">
            <h2>
              現在日：<time data-testid="world-date">{view?.currentDate ?? '準備中'}</time>
            </h2>
            <ol className="day-steps" aria-label="今日の進行段階">
              <li
                aria-current={
                  view?.phase === 'playing' &&
                  view.dayPlan.cursor === 0 &&
                  !view.games.some(
                    (game) => game.date === view.currentDate && game.status !== 'scheduled',
                  )
                    ? 'step'
                    : undefined
                }
              >
                1. 試合前
              </li>
              <li
                aria-current={
                  view?.phase === 'playing' &&
                  (view.dayPlan.cursor > 0 ||
                    view.games.some(
                      (game) => game.date === view.currentDate && game.status !== 'scheduled',
                    ))
                    ? 'step'
                    : undefined
                }
              >
                2. 自動試合
              </li>
              <li
                aria-current={
                  view?.phase === 'readyToComplete' || view?.phase === 'scheduleComplete'
                    ? 'step'
                    : undefined
                }
              >
                3. 結果・日次確定
              </li>
            </ol>
            <section
              className="workflow-group workflow-primary"
              aria-labelledby="advance-day-heading"
            >
              <h3 id="advance-day-heading">今日を進める</h3>
              <p className="action-hint" id="advance-day-hint">
                {running
                  ? '自動進行中です。一時停止すると、実行中の処理が終わり次第、途中の状態を保存して止まります。'
                  : busy
                    ? '処理が終わるまでお待ちください。'
                    : !view
                      ? '試合情報を読み込み中です。'
                      : resumeNotice
                        ? resumeNotice
                        : progressSaveFailed
                          ? '進行結果は未保存です。「進行結果の保存を再試行」から保存してください。'
                          : view.phase === 'aborted'
                            ? '試合が異常停止しています。エラーを確認し、保存した時点からの再開をご検討ください。'
                            : !canRun
                              ? '今季の日程は終了しています。成績メニューで記録を確認できます。'
                              : '今日の一軍・二軍の全試合を終え、日次確定と自動保存まで行います。'}
              </p>
              <div className="world-controls">
                <button
                  aria-describedby="advance-day-hint"
                  disabled={disabled || !canRun}
                  onClick={() => {
                    startProgress(view!.currentDate, 'afterDay');
                  }}
                >
                  1日を自動進行
                </button>
                <button
                  className={running ? 'stop-action' : 'secondary'}
                  aria-describedby="advance-day-hint"
                  disabled={!running}
                  onClick={pauseProgress}
                >
                  日次進行を一時停止
                </button>
                {pausedTarget && (
                  <button
                    className="secondary"
                    disabled={disabled}
                    onClick={() => startProgress(pausedTarget.date, pausedTarget.boundary)}
                  >
                    期間進行を再開
                  </button>
                )}
              </div>
              {!running && <p className="hint">一時停止は、自動進行を始めると使えます。</p>}
            </section>
            <p>
              {view?.phase === 'scheduleComplete'
                ? '試作日程をすべて完了しました。'
                : `本日の試合：${view?.dayPlan.cursor ?? 0} / ${view?.dayPlan.gameIds.length ?? 0} 完了`}
            </p>
            {view?.farm &&
              !view.games.some(
                (game) => game.date === view.currentDate && game.statScope === 'firstRegular',
              ) && <p>一軍は今日は試合がありません。二軍の予定も含めて日次確定します。</p>}
            {view?.dayPlan.gameIds.map((gameId) => {
              const game = view.games.find((item) => item.gameId === gameId)!;
              return (
                <p key={gameId}>
                  {game.display?.teams.away ?? squadName(game.awaySquadId)}{' '}
                  {game.score ? `${game.score.away} − ${game.score.home}` : '対'}{' '}
                  {game.display?.teams.home ?? squadName(game.homeSquadId)} ・{' '}
                  {game.status === 'scheduled'
                    ? '試合前'
                    : game.status === 'completed'
                      ? '終了'
                      : game.status === 'aborted'
                        ? '異常停止'
                        : `進行中（${game.totalPitches}球）`}
                </p>
              );
            })}
            {view?.phase === 'readyToComplete' && view.dayPlan.gameIds.length === 0 && (
              <p>今日は試合がありません。日次確定と自動保存を行います。</p>
            )}
            <section className="workflow-group" aria-labelledby="advance-period-heading">
              <h3 id="advance-period-heading">まとめて進める</h3>
              <p className="action-hint" id="advance-period-hint">
                日付を選ぶだけでは進行しません。「指定日の終了まで進行」で開始します。
                選んだ当日の全試合・日次確定・自動保存まで行います。
              </p>
              <details className="workflow-disclosure">
                <summary>日付を入力して進める</summary>
                <div className="world-controls">
                  <label>
                    進める最終日（当日を含む）{' '}
                    <input
                      type="date"
                      value={targetDate || view?.currentDate || ''}
                      min={view?.currentDate}
                      max={view?.definitions.endDate}
                      disabled={disabled || !canRun}
                      onChange={(event) => setTargetDate(event.target.value)}
                    />
                  </label>
                  <button
                    className="secondary"
                    aria-describedby="advance-period-hint advance-day-hint"
                    disabled={disabled || !canRun}
                    onClick={() => startProgress(targetDate || view!.currentDate, 'afterDay')}
                  >
                    指定日の終了まで進行
                  </button>
                </div>
                {view && <ProgressEstimate view={view} date={targetDate || view.currentDate} />}
              </details>
              <div className="period-shortcuts">
                <div>
                  <button
                    className="secondary"
                    disabled={disabled || !canRun}
                    onClick={() => {
                      startProgress(weekEnd, 'afterDay');
                    }}
                  >
                    1週間を進行
                  </button>
                  {view && <ProgressEstimate view={view} date={weekEnd} />}
                </div>
                <div>
                  <button
                    className="secondary"
                    disabled={disabled || !canRun}
                    onClick={() => startProgress(view!.definitions.endDate, 'afterDay')}
                  >
                    シーズン終了まで進行
                  </button>
                  {view && <ProgressEstimate view={view} date={view.definitions.endDate} />}
                </div>
              </div>
            </section>
            <details className="workflow-disclosure" open={view?.phase === 'readyToComplete'}>
              <summary>日次確定が止まったとき</summary>
              <p className="hint" id="retry-day-hint">
                全試合が終わり、日次確定を待っているときに使えます。保存に失敗した場合は、エラーの原因を解消してから再試行してください。
              </p>
              <div className="world-controls">
                <button
                  className="secondary"
                  disabled={disabled || progressSaveFailed || view?.phase !== 'readyToComplete'}
                  aria-describedby="retry-day-hint"
                  onClick={() => send({ kind: 'completeDay', date: view!.currentDate })}
                >
                  日次確定を再試行
                </button>
              </div>
            </details>
            {pausedTarget && <p>一時停止中：{progressLabel(pausedTarget)}進行する予定です。</p>}
            <p className="hint">
              どの進行方法でも指定日を含みます。対象日の全試合と日次確定が終わると、翌日の試合前で止まります。
              途中の日ごとの保存は省き、進行終了・一時停止時にまとめて自動保存します。保存失敗時は保存だけを再試行できます。
            </p>
            {development && !storageAction && notification}
            {development && error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            {development && view?.storageError && <p className="error">{view.storageError}</p>}
          </section>
        </>
      );
    },
    get competition() {
      return (
        <>
          {view?.farm && (
            <section className="panel" aria-label="大会の表示">
              <label>
                表示する大会{' '}
                <select
                  value={scope}
                  onChange={(event) => {
                    setScope(event.target.value as typeof scope);
                    setSelectedGame('');
                  }}
                >
                  <option value="firstRegular">一軍公式戦</option>
                  <option value="farmRegular">二軍公式戦</option>
                </select>
              </label>
              <p className="hint">
                カレンダー・順位・結果・累計成績を切り替えます。日次進行は両方の全試合を処理します。
              </p>
            </section>
          )}
        </>
      );
    },
    get calendar() {
      return (
        <>
          {view && (
            <SeasonCalendar
              key={view.worldId + view.definitions.seasonId + editorEpoch}
              view={view}
              scope={displayScope}
              selectedDate={selectedDate}
              canAdvance={!disabled && canRun}
              onOpenGame={(date, gameId) => {
                setSelectedDate(date);
                setSelectedGame(gameId);
                if (!development) navigate('results');
                else
                  requestAnimationFrame(() => {
                    resultsRef.current?.focus();
                    resultsRef.current?.scrollIntoView({ block: 'start' });
                  });
              }}
              onToday={() => {
                if (!development) navigate('today');
                else document.getElementById('world-progress')?.scrollIntoView({ block: 'start' });
              }}
              onAdvanceTo={(date) => {
                setTargetDate(date);
                startProgress(date, 'afterDay');
              }}
              onSelect={(date) => {
                setSelectedDate(date);
                setSelectedGame('');
              }}
            />
          )}
        </>
      );
    },
    get summary() {
      return (
        displaySummary && (
          <SeasonSummaryPanel
            summary={displaySummary}
            squadName={squadName}
            ownSquadId={displayOwnSquadId}
            view={view!}
            onSelectPlayer={setSelectedPlayer}
            onOpenStats={() => navigate('stats')}
            onOpenMemorial={() => navigate('memorial')}
            onSelectGame={openRecordGame}
            onHome={() => navigate('home')}
          />
        )
      );
    },
    get management() {
      return (
        <>
          {view?.management ? (
            <ClubEditor
              key={JSON.stringify([view.worldId, view.management.controlledSquadId, editorEpoch])}
              view={view}
              management={view.management}
              disabled={disabled}
              send={send}
            />
          ) : (
            view && (
              <section className="panel">
                <p>
                  旧v0.2の世界です。従来の日次進行を利用できます。編成操作は新しい日程で利用してください。
                </p>
              </section>
            )
          )}

          {view?.registration && (
            <RegistrationEditor
              key={JSON.stringify([
                'registration',
                view.worldId,
                view.management?.controlledSquadId,
                editorEpoch,
              ])}
              view={view}
              disabled={disabled}
              send={send}
            />
          )}

          {view?.bullpen && <BullpenPanel view={view} />}

          {view?.relief && (
            <ReliefPolicyEditor
              key={JSON.stringify(['relief', view.worldId, editorEpoch])}
              view={view}
              disabled={disabled}
              send={send}
            />
          )}
          {view?.fielderRestPolicy && (
            <FielderRestEditor
              key={JSON.stringify(['fielder-rest', view.worldId, editorEpoch])}
              view={view}
              disabled={disabled}
              send={send}
            />
          )}
          {view?.restPolicy && (
            <RestPolicyEditor
              key={JSON.stringify(['rest', view.worldId, editorEpoch])}
              view={view}
              disabled={disabled}
              send={send}
            />
          )}
          {view?.performance && <PerformanceRoster view={view} />}
          {view?.condition && <ConditionRoster view={view} />}
          {view?.physical && <PhysicalRoster view={view} />}
          {view?.farm && <FarmRoster view={view} />}
        </>
      );
    },
    get standings() {
      return (
        view && (
          <LeagueStandingsPanel
            key={JSON.stringify([view.worldId, displayScope])}
            groups={leagueStandings(
              view.definitions,
              displayScope === 'farmRegular' ? view.farm!.stats : view.stats,
              displayScope,
            )}
            squadName={squadName}
            ownSquadId={displayOwnSquadId}
            confirmedThrough={view.lastCompletedDate}
          />
        )
      );
    },
    get memorial() {
      return (
        <>
          {view && view.memorial[displayScope] && (
            <MemorialPanel
              hitStreaks={view.hitStreaks[displayScope]!}
              hitlessStreaks={view.hitlessStreaks[displayScope]!}
              referenceHonors={view.referenceHonors[displayScope]}
              onSelectPlayer={setSelectedPlayer}
              ownClubId={controlledClubId}
              record={view.memorial[displayScope]}
              seasonYear={view.definitions.startDate.slice(0, 4)}
              ownRecord={
                controlledClubId
                  ? (view.clubMemorial[displayScope]?.[controlledClubId] ?? null)
                  : null
              }
              ownSquadId={displayOwnSquadId}
              onSelectGame={openRecordGame}
            />
          )}
        </>
      );
    },
    get results() {
      return (
        <>
          <section className="panel" aria-label="日別の試合結果" ref={resultsRef} tabIndex={-1}>
            <h2>日別の試合結果</h2>
            <label>
              結果の日付{' '}
              <select
                value={resultDate}
                onChange={(event) => {
                  setSelectedDate(event.target.value);
                  setSelectedGame('');
                }}
              >
                {dates.map((date) => (
                  <option key={date} value={date}>
                    {date}
                  </option>
                ))}
              </select>
            </label>
            <p>表示している結果：{resultDate}</p>
            {games.length === 0 && <p>この日の試合はありません。</p>}
            {games.map((game) => (
              <p key={game.gameId}>
                {game.display?.teams.away ?? squadName(game.awaySquadId)}{' '}
                {game.result ? `${game.result.score.away} − ${game.result.score.home}` : '対'}{' '}
                {game.display?.teams.home ?? squadName(game.homeSquadId)} ・{' '}
                {game.result
                  ? game.result.winner === 'draw'
                    ? '引き分け'
                    : `${game.display!.teams[game.result.winner]}の勝利`
                  : '未確定'}
              </p>
            ))}
            {completedGames.length > 0 && (
              <label>
                詳細を表示する試合{' '}
                <select
                  value={pickedGame!.gameId}
                  onChange={(event) => setSelectedGame(event.target.value)}
                >
                  {completedGames.map((game) => (
                    <option key={game.gameId} value={game.gameId}>
                      {game.display!.teams.away} 対 {game.display!.teams.home}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {result && view && pickedGame && (
              <>
                <p>
                  開催球場：
                  {gameStadium(view.definitions, pickedGame.gameId)?.displayName ?? '記録なし'}
                </p>
                <div className="world-table">
                  <table aria-label="日次のイニング別スコア">
                    <thead>
                      <tr>
                        <th>球団</th>
                        {result.innings.away.map((_, index) => (
                          <th key={index}>{index + 1}</th>
                        ))}
                        <th>計</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(['away', 'home'] as const).map((side) => (
                        <tr key={side}>
                          <th>{pickedGame.display!.teams[side]}</th>
                          {result.innings[side].map((score, index) => (
                            <td key={index}>{score ?? '×'}</td>
                          ))}
                          <td>{result.score[side]}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <details>
                  <summary>この試合の個人成績</summary>
                  <WorldStats lines={result} displayPlayers={pickedGame.display!.players} />
                </details>
              </>
            )}
          </section>
        </>
      );
    },
    get stats() {
      return (
        <>
          <section className="panel" aria-label="累計個人成績">
            <h2>累計個人成績</h2>
            <details open={!development}>
              <summary>打撃・投手・守備の累計を開く</summary>
              {view && displayStats && (
                <>
                  <SeasonLeaderboard
                    key={view.worldId}
                    stats={displaySummary?.stats ?? displayStats}
                    definitions={view.definitions}
                    scope={displayScope}
                    onSelectPlayer={development ? undefined : setSelectedPlayer}
                    currentDate={view.currentDate}
                    completedOn={displaySummary?.completedOn}
                    controlledSquadId={view.management?.controlledSquadId}
                  />
                  <details>
                    <summary>並べ替え前の全項目一覧</summary>
                    <WorldStats
                      lines={displaySummary?.stats ?? displayStats}
                      definitions={view.definitions}
                    />
                  </details>
                </>
              )}
            </details>
          </section>
        </>
      );
    },
    get storage() {
      return (
        <>
          <section className="panel" aria-label="世界の保存">
            <h2>世界の保存</h2>
            {!development && (
              <button className="secondary" disabled={disabled} onClick={() => setShowTitle(true)}>
                タイトル画面へ
              </button>
            )}
            {development && storageAction && notification}
            <section
              className="workflow-group workflow-primary save-current-slot"
              aria-labelledby="save-current-heading"
            >
              <h3 id="save-current-heading">現在の作業を保存</h3>
              <div className="current-save-date">
                <span>手動保存枠 01</span>
                <strong>{view?.currentDate ?? '読み込み中'}</strong>
                <span>現在のゲーム内日付</span>
              </div>
              <p className="save-state" data-unsaved={view?.unsavedChanges}>
                {!view
                  ? '保存状態を読み込み中です。'
                  : view.unsavedChanges
                    ? '作業状態には未保存の変更があります。'
                    : '現在の作業状態は保存済みです。'}
              </p>
              <div className="world-controls">
                <button
                  disabled={disabled || Boolean(resumeNotice)}
                  aria-describedby="manual-save-hint"
                  onClick={() => send({ kind: 'save' })}
                >
                  世界を手動保存
                </button>
              </div>
              <p className="action-hint" id="manual-save-hint">
                {resumeNotice
                  ? resumeNotice
                  : running || busy
                    ? '処理が終わるか、進行を一時停止してから保存できます。'
                    : '現在の状態で手動保存枠を更新します。自動保存の枠はそのまま残ります。'}
              </p>
            </section>

            {view && (
              <SavedPlayPicker
                view={view}
                plays={plays}
                importedId={importedId}
                disabled={disabled}
                openPlay={openPlay}
                refresh={refreshPlays}
              />
            )}

            <section className="workflow-group" aria-labelledby="restore-heading">
              <h3 id="restore-heading">このプレイの保存時点に戻る</h3>
              <p className="hint" id="restore-hint">
                読み込むと、現在の作業を選んだ保存時点に戻します。残したい変更は先に手動保存してください。
                {(running || busy) && ' 処理が終わるか、進行を一時停止してから読み込めます。'}
              </p>
              <div className="save-slot-grid">
                {(
                  [
                    ['manual', '手動保存を読み込む', '自分で保存した時点'],
                    ['auto', '自動保存を読み込む', '最新の自動保存時点'],
                    ['previousAuto', '直前の自動保存を読み込む', 'ひとつ前の自動保存時点'],
                  ] as const
                ).map(([slot, label, description]) => (
                  <div
                    className="save-slot restore-slot-card"
                    data-empty={!view?.slots[slot]}
                    key={slot}
                  >
                    <SaveSlotSummary slot={slot} point={view?.slots[slot]} />
                    <p className="slot-read-hint" id={`slot-${slot}-hint`}>
                      {view?.slots[slot] ? description : '保存がないため、まだ読み込めません。'}
                    </p>
                    <button
                      className="secondary"
                      disabled={disabled || !view?.slots[slot]}
                      aria-describedby={`restore-hint slot-${slot}-hint`}
                      onClick={() => send({ kind: 'load', slot })}
                    >
                      {label}
                    </button>
                  </div>
                ))}
              </div>
            </section>

            {view && (
              <BackupPanel
                view={view}
                disabled={disabled}
                exportFile={exportFile}
                importFile={importFile}
              />
            )}
            <StorageInspectionPanel
              report={inspection}
              disabled={disabled}
              inspect={inspectStorage}
            />
            <p className="hint">
              ブラウザのサイトデータを削除すると保存も消えます。保管用にはファイルのバックアップをご利用ください。
            </p>
          </section>
        </>
      );
    },
    get setup() {
      return (
        <>
          <details className="panel" open={!development && showTitle ? true : undefined}>
            <summary>新規日程・担当球団と試作の範囲</summary>
            <label>
              新規プレイの日程
              <select
                value={calendar}
                disabled={disabled}
                onChange={(event) => setCalendar(event.target.value as 'short' | 'annual')}
              >
                <option value="short">短期確認（4日・一軍6試合＋二軍4試合）</option>
                <option value="annual">年間リーグ（一軍72試合・二軍36試合／球団）</option>
              </select>
            </label>
            <label>
              新規プレイの担当球団
              <select
                value={setupClub?.squadId ?? ''}
                disabled={disabled}
                onChange={(event) => setControlledSquadId(event.target.value)}
              >
                {setup?.clubs.map((squad) => (
                  <option key={squad.squadId} value={squad.squadId}>
                    {squad.displayName}
                  </option>
                ))}
              </select>
            </label>
            <NewPlayClubPreview calendar={setup} club={setupClub} />
            <label>
              世界seed{' '}
              <input
                value={seed}
                onChange={(event) => setSeed(event.target.value)}
                inputMode="numeric"
                disabled={disabled}
              />
            </label>
            <button
              disabled={disabled || !setupClub || (!!view?.unsavedChanges && view.revision > 0)}
              onClick={() => {
                if (
                  !/^\d+$/.test(seed) ||
                  !Number.isSafeInteger(Number(seed)) ||
                  Number(seed) < 1 ||
                  Number(seed) > 0xffffffff
                ) {
                  setError('seedは1～4294967295の整数を入力してください。');
                  return;
                }
                send({
                  kind: 'new',
                  calendar,
                  seed: Number(seed),
                  controlledSquadId: setupClub?.squadId,
                });
              }}
            >
              新しい日程を準備
            </button>
            {view?.unsavedChanges && view.revision > 0 && (
              <div>
                <p>未保存の変更があります。新規作成の前に現在の作業を保存してください。</p>
                <button disabled={disabled} onClick={() => send({ kind: 'save' })}>
                  現在の作業を手動保存
                </button>
              </div>
            )}
            <p>
              既存の保存を保持し、独立したプレイを作成します。初回保存に成功するとホームを開きます。
            </p>
            <details>
              <summary>試作モデルの対応範囲</summary>
              <p>
                短期確認と年間リーグを選べます。年間は架空4球団・3月27日〜9月30日。一軍144試合、二軍72試合（9月15日まで）の暫定構成です。日程構成は暫定仕様です。
              </p>
              <p>
                係数は未校正で、選手・球団は検証用の架空データです。新規プレイでは一軍登録・抹消と当日のベンチ指定を利用できます。二軍は同じエンジンで自動進行します。通常練習・キャンプ・実戦経験・年齢変化・ルーキー覚醒による育成は未校正の試作です。能力・状態評価による自動昇降格、試合中の代打/交代・怪我・契約・翌年度更新は未対応です。新規プレイでは体力・疲労の日次回復、試合開始時の状態による能力補正、投手の休養方針を使用します。
              </p>
            </details>
          </details>
        </>
      );
    },
  };

  if (!development && showTitle)
    return (
      <>
        {loadingOverlay}
        <TitleScreen
          plays={plays}
          playListUnavailable={playListError}
          loading={!view}
          disabled={disabled}
          error={[error, view?.storageError].filter(Boolean).join(' ')}
          notice={notification}
          importedId={importedId}
          picker={
            view && (
              <SavedPlayPicker
                view={view}
                plays={plays}
                importedId={importedId}
                disabled={disabled}
                showCurrent={hasOpenedPlay}
                openPlay={openPlay}
                refresh={refreshPlays}
              />
            )
          }
          setup={panels.setup}
          onImport={importFile}
          onRefresh={refreshPlays}
          onReturnToGame={hasOpenedPlay ? () => setShowTitle(false) : undefined}
        />
      </>
    );

  if (!development)
    return (
      <>
        {loadingOverlay}
        <Suspense fallback={<LoadingScreen />}>
          <MainScreen
            onInspectTrade={inspectTrade}
            view={view}
            selectedPlayer={selectedPlayer}
            onSelectPlayer={setSelectedPlayer}
            page={page}
            onNavigate={navigate}
            panels={panels}
            busy={busy}
            running={running}
            error={error || view?.storageError || resumeNotice}
            notice={notification}
            hasSavedPlays={plays.length > 0}
            formationPending={formationPending}
            trainingPending={trainingPending}
            onPause={pauseProgress}
            onToday={() => navigate('today')}
            onOpenTools={() => navigate('tools')}
          />
        </Suspense>
      </>
    );

  return (
    <>
      {loadingOverlay}
      <Suspense fallback={<LoadingScreen />}>
        <main className="game-page world-page">
          <header>
            <div className="eyebrow">BASEBALL SIMULATOR / v1.0へ向けた球団運営</div>
            <span className="badge">{view?.definitions.name ?? '架空4球団・日次進行'}</span>
            <h1>シーズンを、日々の積み重ねで。</h1>
            <p>全試合の結果を成績と順位へ反映し、翌日へ進めます。</p>
          </header>

          {resumeNotice && <p role="alert">{resumeNotice}</p>}
          {panels.progress}
          {panels.competition}
          {panels.calendar}
          {panels.summary}
          {panels.management}
          {panels.standings}
          {panels.memorial}
          {panels.results}
          {panels.stats}
          {panels.storage}
          {panels.setup}
        </main>
      </Suspense>
    </>
  );
}
