import { OfflineStatus, UpdateHint, restartApp } from './Offline.tsx';
import { Recovery } from './Recovery.tsx';
import { Training } from './Training.tsx';
import { finishDrafts, recoverFormation, remember, Snapshot, storageWarning } from './drafts.ts';
import { attachSound, soundtrack, cue } from './sound.ts';
import { feats } from '../memorial.ts';
import { playSlots, freeSlot, slotName } from '../slots.ts';
import { SystemPanel } from './SystemPanel.tsx';
import { REBOOT_VERSION } from '../types.ts';
import { CompetitionSwitch } from './CompetitionSwitch.tsx';
import { competitionView } from '../competition.ts';
import type { CareerClub, Competition } from '../types.ts';
import { PennantCalendar } from './PennantCalendar.tsx';
import { StartingStrength, startingClubs, type StartMode } from './StartingStrength.tsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LOADING_TIPS } from '../../ui/loading-tips.ts';
import { RecordsScreen } from './RecordsScreen.tsx';
import type { RebootCommand, RebootResponse, FormationDraft } from '../types.ts';
import type { GameRecord } from '../../game/types.ts';
import { FormationScreen } from './FormationScreen.tsx';
import { ManagedFormation } from './ManagedFormation.tsx';
import { formationChanges, formationDraft, validateFormation } from '../management.ts';
import { FielderLog, FielderBox } from './FielderPanel.tsx';
import { GameUsagePanel } from './GameUsagePanel.tsx';
import { PlayerDirectory } from './PlayerDirectory.tsx';
import type { PlayerInfoTab } from './PlayerPanels.tsx';
import { playerName as name } from './format.ts';
import './reboot.css';
import { HomeDashboard } from './HomeDashboard.tsx';
import { DraftRoom } from './DraftRoom.tsx';
import { OffseasonDialog } from './OffseasonDialog.tsx';
import { RankBoard, ScheduleProgress } from './ScheduleProgress.tsx';
import {
  beginAdvance,
  scheduleBoard,
  type AdvanceProgress,
  type RebootMessage,
} from '../schedule.ts';

import { FrontOffice, WinterOffice } from './FrontOffice.tsx';
import { CycleHub, EventStops, cycleLabels, latestNews } from './CycleHub.tsx';
import { springBatch, stage } from '../cycle.ts';
import { AnnualScreen } from './AnnualScreen.tsx';
import { stageName } from './TournamentPanel.tsx';
import { Preferences, SaveState } from './Preferences.tsx';
import './finish.css';
import { MainMenu, type Page } from './MainMenu.tsx';
import { Clubs, Choices, YearArrows } from './ClubControls.tsx';
import './shell.css';
import './views.css';
import './new-game.css';
import './mobile.css';
const pages: [Page, string][] = [
  ['home', 'ホーム'],
  ['schedule', '日程'],
  ['lineup', '編成'],
  ['players', '選手'],
  ['training', '育成・練習'],
  ['market', '補強'],
  ['records', '記録'],
  ['events', '年間行事'],
  ['annual', '大会・表彰'],
  ['saves', 'システム'],
];

export default function RebootApp() {
  type SwitchRequest = Extract<RebootCommand, { kind: 'new' | 'load' }>;
  const [switchTo, confirmSwitch] = useState<SwitchRequest>();
  const archives = useRef<NonNullable<RebootResponse['view']>['career']['archives']>([]);
  const worker = useRef<Worker | null>(null),
    requestNumber = useRef(0),
    currentRevision = useRef(0);
  const pending = useRef<{
    id: string;
    kind: RebootCommand['kind'];
    snapshot?: string;
    retry: boolean;
    resolve: (ok: boolean) => void;
  } | null>(null);
  const [reply, setReply] = useState<RebootResponse | null>(null),
    [busy, setBusy] = useState(false),
    [stopped, setStopped] = useState(false);
  const [error, setError] = useState(''),
    [page, setPage] = useState<Page>('home');
  const [download, setDownload] = useState<{ url: string; name: string }>();
  useEffect(
    () => () => {
      if (download) URL.revokeObjectURL(download.url);
    },
    [download],
  );
  useEffect(() => {
    if (page !== 'saves') setDownload(undefined);
  }, [page]);

  const [transfer, showTransfer] = useState<{ done: number; total: number }>();
  const [busyKind, setBusyKind] = useState<RebootCommand['kind']>('query');

  const [seed, setSeed] = useState('20261223'),
    [newClub, setNewClub] = useState('club-h');
  const [newMode, setNewMode] = useState<StartMode>('pennant');
  const [edits, setEdits] = useState<FormationDraft | null>(null);
  const [draftWarning, setDraftWarning] = useState(false);
  const [restored, setRestored] = useState(false);
  const [playerId, setPlayerId] = useState('');
  const [playerTab, setPlayerTab] = useState<PlayerInfoTab>('abilities');
  const [level, setLevel] = useState<Competition>('first');
  const [scheduleLeague, setScheduleLeague] = useState<CareerClub['leagueId']>();
  const [recordCareer, setRecordCareer] = useState(false);
  const [year, setYear] = useState<number | null>(null),
    [game, setGame] = useState<GameRecord | null>(null);
  const [seasonFlow, setSeasonFlow] = useState(false);
  const [progress, setProgress] = useState<AdvanceProgress | null>(null);
  const [pauseRequested, setPauseRequested] = useState(false);
  const [showNews, setShowNews] = useState(false);
  const [target, selectTarget] = useState<number | null>(null);
  const c = reply?.view?.career;
  const slots = playSlots(reply?.plays ?? []);
  const latest = slots.find((s) => s.slot === 'auto');
  function startOrSwitch(next: SwitchRequest) {
    if (
      latest &&
      !(next.kind === 'load' && next.slot === 'auto') &&
      !slots.some((s) => s.slot.startsWith('manual') && s.snapshotId === latest.snapshotId)
    ) {
      confirmSwitch(next);
      return;
    }
    setGame(null);
    void send(next);
  }
  const unsaved = !!reply?.view?.unsaved;
  const [restarting, setRestarting] = useState(false);
  const locked = busy || stopped || unsaved || restarting;

  // 編成画面の外でも一・二軍の下書きを保持する。保存済みの名簿とは分離する。
  const needsFormation = page === 'lineup' || !!edits;
  const savedFormation = useMemo(
    () => (c?.management && needsFormation ? formationDraft(c) : null),
    [c, needsFormation],
  );
  const formation = edits ?? savedFormation;
  const changes = useMemo(
    () => (savedFormation && edits ? formationChanges(savedFormation, edits) : null),
    [savedFormation, edits],
  );
  const formationDirty = !!changes?.dirty;
  const registrationPending = !!changes?.registration;
  const registrationSummary = changes?.registration
    ? `一軍へ ${changes.promoted.length}人・二軍へ ${changes.demoted.length}人`
    : '';
  const disabled = locked || registrationPending;
  const spring = c ? springBatch(c.season) : null;
  const targetDate =
    c && target !== null && target !== 366 && !c.season.post
      ? c.season.dates[c.season.dayIndex + target - 1]
      : undefined;
  const batchAdvance = useRef(false);
  useEffect(attachSound, []);
  useEffect(() => {
    const scene = !c ? 'title' : seasonFlow || page === 'market' ? 'event' : 'menu';
    if (busy && busyKind === 'advance' && batchAdvance.current) {
      const timer = setTimeout(() => soundtrack('schedule'), 350);
      return () => clearTimeout(timer);
    }
    soundtrack(scene);
  }, [!!c, page, seasonFlow, busy, busyKind]);
  useEffect(() => {
    if (error) cue('error');
  }, [error]);

  // 完了した操作だけを通知。日程の途中経過や再開・読込では再通知しない。
  const prior = useRef<typeof c>(undefined);
  useEffect(() => {
    const before = prior.current;
    prior.current = c;
    if (
      !before ||
      !c ||
      before.careerId !== c.careerId ||
      before.season.year !== c.season.year ||
      busyKind === 'load' ||
      busyKind === 'new'
    )
      return;
    const current = c.season,
      previous = before.season;
    if (
      (current.post?.champion && !previous.post?.champion) ||
      (current.awards?.length && !previous.awards?.length)
    )
      cue('award');
    else if (
      busyKind === 'advance' &&
      feats({
        ...current,
        games: current.games.filter((g, i) => g.result && !previous.games[i]?.result),
      }).length
    )
      cue('record');
    else if (
      c.market?.log
        .slice(before.market?.log.length ?? 0)
        .some((m) => m.to === c.controlledClubId) ||
      (busyKind === 'market' &&
        c.players.some(
          (p) =>
            p.clubId === c.controlledClubId &&
            p.deal &&
            p.deal.year !== before.players.find((v) => v.playerId === p.playerId)?.deal?.year,
        ))
    )
      cue('contract');
  }, [c]);

  const setTarget = (days: number | null) =>
    selectTarget(days === null ? null : (spring?.days ?? days));
  function editFormation(next: FormationDraft | null) {
    const changed = next && savedFormation && formationChanges(savedFormation, next).dirty;
    remember(reply?.view?.snapshotId, 'formation', changed ? next : null);
    setRestored(false);
    setEdits(next);
    setError('');
  }

  async function send(command: RebootCommand) {
    await execute(command);
  }
  async function execute(command: RebootCommand): Promise<boolean> {
    if (!worker.current || pending.current || stopped || restarting) return false;
    // 名簿の前提が変わる操作は、編成の確定か取消を待つ。
    if (
      registrationPending &&
      ['advance', 'market', 'new', 'load', 'rollover', 'draft', 'training'].includes(command.kind)
    ) {
      setError('一・二軍の変更を確定するか、変更を戻してください。');
      return false;
    }
    const id = 'reboot-request-' + ++requestNumber.current;
    setBusy(true);
    showTransfer(undefined);
    if (command.kind === 'export') setDownload(undefined);
    batchAdvance.current = command.kind === 'advance' && command.days > 1;
    setBusyKind(command.kind);
    if (command.kind === 'advance' && c) {
      setProgress(beginAdvance(competitionView(c, command.competition ?? 'first'), command.days));
      setPauseRequested(false);
    }
    setError('');
    return await new Promise<boolean>((resolve) => {
      pending.current = {
        id,
        kind: command.kind,
        snapshot: reply?.view?.snapshotId,
        retry: unsaved,
        resolve,
      };
      try {
        worker.current!.postMessage({
          ...command,
          archiveKeys: archives.current.map((s) => s.summary?.summaryRef ?? ''),
          requestId: id,
          expectedRevision: currentRevision.current,
        });
      } catch (failure) {
        pending.current = null;
        setBusy(false);
        setError(failure instanceof Error ? failure.message : '通信できませんでした。');
        resolve(false);
      }
    });
  }
  useEffect(() => {
    const instance = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' });
    worker.current = instance;
    instance.onmessage = (event: MessageEvent<RebootMessage>) => {
      const response = event.data;
      if (response.requestId !== pending.current?.id) return;
      if ('kind' in response) {
        if (response.kind === 'transfer-progress') {
          showTransfer(response);
          return;
        }
        if (pending.current?.kind === 'advance' && response.revision === currentRevision.current)
          setProgress(response.progress);
        return;
      }
      if (!Number.isSafeInteger(response.revision) || response.revision < currentRevision.current) {
        setStopped(true);
        setError('表示の状態が一致しません。再読込して保存から再開してください。');
      } else {
        currentRevision.current = response.revision;
        if (response.backup) {
          const url = URL.createObjectURL(response.backup);
          const link = document.createElement('a');
          link.href = url;
          link.download =
            'BaseballSim-' + new Date().toISOString().replace(/[:.]/g, '-') + '.pennant';
          link.click();
          setDownload({ url, name: link.download });
          delete response.backup;
        }
        if (response.view) {
          const current = response.view.career;
          if (response.reuseArchives)
            current.archives = [
              ...archives.current.slice(0, response.reuseArchives),
              ...current.archives,
            ];
          archives.current = current.archives;
        }
        setReply(response);
        setError(response.ok ? '' : (response.error ?? '処理できませんでした。'));
        const command = pending.current;
        if (response.ok && response.view && command) {
          const { snapshotId } = response.view;
          if (command.kind === 'new' || command.kind === 'load') {
            const draft = command.kind === 'load' ? recoverFormation(response.view) : null;
            setEdits(draft);
            setRestored(!!draft);
            selectSection('');
            scrolls.current = {};
            setPage(draft ? 'lineup' : 'home');
            requestAnimationFrame(() => window.scrollTo(0, 0));
          } else if (command.snapshot && snapshotId && command.snapshot !== snapshotId) {
            finishDrafts(
              command.snapshot,
              command.kind === 'save' && !command.retry ? snapshotId : undefined,
            );
          }
        }
        // 保存だけが失敗した場合も、反映済みの編成は二重に適用しない。
        if (command?.kind === 'formation' && (response.ok || response.view?.unsaved)) {
          setEdits(null);
          setRestored(false);
        }
        if (response.game) setGame(response.game);
        if (response.ok && command?.kind === 'rollover') setPage('home');
      }
      const wait = pending.current;
      pending.current = null;
      wait?.resolve(response.ok && response.revision === currentRevision.current);
      setBusy(false);
    };
    const disconnect = (reason: string) => {
      setStopped(true);
      setError('接続が停止しました。' + reason + '　自動保存から再開してください。');
      const wait = pending.current;
      pending.current = null;
      wait?.resolve(false);
      setBusy(false);
    };
    instance.onerror = (event) => disconnect(event.message || '計算処理が停止しました。');
    instance.onmessageerror = () => disconnect('処理結果を受信できませんでした。');
    void send({ kind: 'query' });
    return () => {
      instance.terminate();
      worker.current = null;
      pending.current?.resolve(false);
      pending.current = null;
    };
  }, []);
  useEffect(() => {
    if (c?.season.dayIndex === 0 && c.archives.length) setPage('home');
    setSeasonFlow(false);
    setYear(null);
    setLevel('first');
    setScheduleLeague(undefined);
  }, [c?.careerId, c?.season.year]);
  useEffect(() => {
    if (!unsaved && !busy && !formationDirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved, busy, formationDirty]);
  const club = c?.clubs.find((v) => v.clubId === c.controlledClubId);
  const leagueSwitch = {
    league: c?.pennant ? (scheduleLeague ?? club?.leagueId) : undefined,
    onLeagueChange: setScheduleLeague,
  };
  const activeYear =
    c && [...c.archives, c.season].find((s) => s.year === year) ? year! : c?.season.year;
  const schedule = c && competitionView(c, level);
  const selectedSeason =
    schedule && [...schedule.archives, schedule.season].find((s) => s.year === activeYear);
  async function applyFormation() {
    if (!c?.management || !formation || !formationDirty) return true;
    try {
      validateFormation(c, c.controlledClubId, formation);
    } catch (e) {
      setError(e instanceof Error ? e.message : '編成を確認してください。');
      return false;
    }
    return await execute({ kind: 'formation', draft: formation });
  }
  const [section, selectSection] = useState('');
  const scrolls = useRef<Partial<Record<Page, number>>>({});
  async function route(destination: Page, tab = '') {
    if (!(await navigate(destination))) return;
    selectSection(tab);
    if (destination === 'players') {
      setPlayerId('');
      setPlayerTab(tab === 'development' || tab === 'analysis' ? tab : 'abilities');
    }
    if (destination === 'saves')
      requestAnimationFrame(() => {
        const target = document.querySelector<HTMLDetailsElement>(
          '.ux-prefs details[data-panel="' + tab + '"]',
        );
        if (target) {
          target.open = true;
          target.scrollIntoView({ block: 'center' });
        }
      });
  }
  async function navigate(destination: Page, entry?: { id: string; tab: PlayerInfoTab }) {
    // 登録の変更を伴わない打順・役割だけは従来どおり退出時にまとめて保存。
    if (page !== destination && page === 'lineup' && !registrationPending) {
      if (formationDirty && !(await applyFormation())) return false;
      setEdits(null);
    }
    // 初回描画で所属先を決めるため、遷移先と対象選手を同じ更新で渡す。
    if (destination === 'players') {
      setPlayerId(entry?.id ?? '');
      setPlayerTab(entry?.tab ?? 'abilities');
    }
    if (page === destination) return true;
    setShowNews(false);
    scrolls.current[page] = window.scrollY;
    selectSection('');
    setPage(destination);
    requestAnimationFrame(() => window.scrollTo(0, scrolls.current[destination] ?? 0));
    return true;
  }
  const openPlayer = async (id: string, tab: PlayerInfoTab = 'abilities') => {
    await navigate('players', { id, tab });
  };
  const openGame = (id: string) => {
    if (!busy) void send({ kind: 'game', gameId: id });
  };
  const board = useMemo(
    () => (page === 'schedule' && c && selectedSeason ? scheduleBoard(c, selectedSeason) : null),
    [page, c, selectedSeason],
  );
  const advance = () => {
    if (c?.season.phase === 'offseason') setSeasonFlow(true);
    else if (spring) setTarget(spring.days);
    else void send({ kind: 'advance', days: 1 });
  };
  useEffect(() => {
    const warn = () => setDraftWarning(true);
    const suspend = () => {
      if (pending.current?.kind === 'advance') {
        setPauseRequested(true);
        worker.current?.postMessage({ kind: 'pause' });
      }
    };
    const visibility = () => {
      if (document.hidden) suspend();
    };
    window.addEventListener(storageWarning, warn);
    window.addEventListener('pagehide', suspend);
    document.addEventListener('freeze', suspend);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener(storageWarning, warn);
      window.removeEventListener('pagehide', suspend);
      document.removeEventListener('freeze', suspend);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);

  const pause = () => {
    setPauseRequested(true);
    worker.current?.postMessage({ kind: 'pause' });
  };
  return (
    <Recovery
      context={[REBOOT_VERSION, page, busyKind, c?.season.year, progress?.date, error]
        .filter(Boolean)
        .join(' ／ ')}
      busy={busy}
      onFailure={() => {
        if (pending.current?.kind === 'advance') pause();
      }}
      home={() => {
        setSeasonFlow(false);
        setGame(null);
        setTarget(null);
        setProgress(null);
        setPage('home');
      }}
    >
      <div
        style={{ '--club': club?.color ?? '#138c9d' } as React.CSSProperties}
        className={`r-shell${c && page === 'home' ? ' r-home-shell' : ''}`}
      >
        {!(c && page === 'home') && (
          <aside className="r-sidebar">
            <div className="r-brand">
              <span className="r-diamond" />
              PENNANT
              <br />
              <small>ペナントレース</small>
            </div>
            <MainMenu current={page} c={c} go={route} />
            {c && (
              <small>
                {club?.name}
                <br />
                {c.season.year}年度
              </small>
            )}
          </aside>
        )}
        <main className="r-main">
          {!(c && page === 'home') && (
            <header className="r-top">
              <div>
                <p className="r-kicker">球団メニュー</p>
                <h1>{pages.find(([value]) => value === page)![1]}</h1>
              </div>
              <div>
                {c ? (
                  <>
                    <strong>{c.season.year}年度</strong>
                    <span>
                      {c.season.phase === 'offseason'
                        ? 'オフシーズン'
                        : c.season.dates[c.season.dayIndex]}
                    </span>
                    <span>{club?.name}</span>
                  </>
                ) : (
                  <span>12球団・2リーグの複数年ペナント</span>
                )}
              </div>
            </header>
          )}
          {draftWarning && (
            <div className="r-error" role="alert">
              下書きを端末に残せません。閉じる前に内容を確定してください。
            </div>
          )}
          {restored && (
            <div className="ru-pending" role="status">
              前回の編成を下書きに戻しました。内容を確認してください。
            </div>
          )}
          {registrationPending && page !== 'lineup' && (
            <section className="ru-pending" aria-label="未確定の編成">
              <span>
                <b>編成未確定</b>　{registrationSummary}
              </span>
              <button onClick={() => void route('lineup')}>編成に戻る</button>
              <button disabled={locked} onClick={() => editFormation(null)}>
                変更を戻す
              </button>
              <button className="r-primary" disabled={locked} onClick={() => void applyFormation()}>
                編成を確定
              </button>
            </section>
          )}
          {error && (
            <div className="r-error" role="alert">
              {error}
              {stopped && <button onClick={() => location.reload()}>保存済みの状態から再開</button>}
            </div>
          )}
          {c?.cycle && page !== 'home' && page !== 'events' && latestNews(c) && (
            <button
              className="cy-toast"
              onClick={() =>
                void navigate('events').then((ok) => {
                  if (ok) setShowNews(true);
                })
              }
            >
              ★ {latestNews(c)}　覚醒履歴 ›
            </button>
          )}
          {c?.market?.interrupt && (
            <div className="fm-notice" role="status">
              <strong>{c.market.interrupt}</strong>
              <div>
                <button
                  disabled={disabled}
                  onClick={() => {
                    void navigate('market');
                  }}
                >
                  補強を開く
                </button>
                <button
                  disabled={disabled}
                  onClick={() => void send({ kind: 'market', action: { kind: 'ack' } })}
                >
                  確認して進行制限を解除
                </button>
              </div>
            </div>
          )}
          {c?.market && page === 'market' && (
            <Snapshot.Provider value={reply?.view?.snapshotId}>
              <FrontOffice
                initial={section}
                key={c.careerId + section}
                c={c}
                act={(action) => void send({ kind: 'market', action })}
                disabled={disabled}
              />
            </Snapshot.Provider>
          )}
          {unsaved && (
            <div className="r-error" role="alert">
              変更はメモリーに保持しています。進行をやり直さず保存だけを再試行してください。
              <button
                disabled={busy || stopped}
                onClick={() => void send({ kind: 'save', slot: 'auto' })}
              >
                保存を再試行
              </button>
              {error.includes('別タブ') && (
                <button
                  disabled={busy || stopped}
                  onClick={() => void send({ kind: 'save', slot: 'newManual' })}
                >
                  空き手動枠に退避
                </button>
              )}
            </div>
          )}
          {!reply && !busy && !stopped && <p>接続を待っています。</p>}
          {!c && page !== 'saves' && (
            <section className="r-welcome">
              <div className="r-start-intro">
                <p className="r-kicker">ペナントレース</p>
                <h2>
                  {newMode === 'pennant' ? '球団を選んで、' : '短縮日程で、'}
                  <br />
                  {newMode === 'pennant' ? '春季キャンプへ。' : '開幕へ。'}
                </h2>
                <p className="r-start-format">
                  <span>
                    {newMode === 'pennant' ? '2026年参考・架空12球団' : '短縮日程・4球団'}
                  </span>
                  <span>
                    {newMode === 'pennant' ? '各70人・一軍143試合・二軍120試合' : '各32人・6試合'}
                  </span>
                </p>
              </div>
              <div className="r-start-fields">
                <div>
                  <b>日程規模</b>
                  <Choices
                    label="日程規模"
                    value={newMode}
                    options={[
                      ['pennant', '通常'],
                      ['managed', '短縮'],
                    ]}
                    change={(v) => {
                      setNewMode(v);
                      if (!startingClubs(v).some((club) => club.clubId === newClub))
                        setNewClub('club-h');
                    }}
                  />
                </div>
                <label>
                  シード
                  <input
                    value={seed}
                    inputMode="numeric"
                    onChange={(e) => setSeed(e.target.value)}
                  />
                </label>
                <Clubs
                  label="操作する球団"
                  value={newClub}
                  clubs={startingClubs(newMode)}
                  change={setNewClub}
                />
              </div>
              <StartingStrength mode={newMode} clubId={newClub} />
              <div className="ux-start-actions">
                {latest && (
                  <button
                    className="r-primary"
                    disabled={busy || stopped}
                    onClick={() =>
                      startOrSwitch({ kind: 'load', slot: 'auto', careerId: latest.careerId })
                    }
                  >
                    続きから　{latest.label}　{latest.date.slice(5).replace('-', '/')}
                  </button>
                )}
                <button
                  className={latest ? '' : 'r-primary'}
                  disabled={
                    busy ||
                    stopped ||
                    !/^\d+$/.test(seed) ||
                    Number(seed) < 1 ||
                    Number(seed) > 0xffffffff
                  }
                  onClick={() =>
                    startOrSwitch({
                      kind: 'new',
                      seed: Number(seed),
                      controlledClubId: newClub,
                      mode: newMode,
                    })
                  }
                >
                  新しい球団史を始める
                </button>
                <button onClick={() => setPage('saves')}>保存したプレイを選ぶ</button>
              </div>
            </section>
          )}
          {c && club && page === 'home' && (
            <HomeDashboard
              key={c.careerId}
              c={c}
              club={club}
              disabled={disabled}
              busy={busy}
              onNavigate={route}
              onAdvance={advance}
              onNews={() => {
                void navigate('events').then(() => setShowNews(true));
              }}
              onAdvanceTo={setTarget}
              onOpenGame={openGame}
              onOpenPlayer={openPlayer}
            />
          )}
          {c && page === 'schedule' && selectedSeason && (
            <>
              <div className="r-heading">
                {c.season.farmGames && (
                  <CompetitionSwitch value={level} change={setLevel} label="日程の切替" />
                )}
                <YearArrows
                  value={activeYear!}
                  years={[...c.archives, c.season].map((s) => s.year)}
                  change={setYear}
                />
                {page === 'schedule' &&
                  activeYear === c.season.year &&
                  c.season.phase === 'regular' && (
                    <div className="r-actions">
                      <EventStops c={c} busy={disabled} advance={setTarget} />
                      {!spring && (
                        <>
                          {c.annual && !c.season.post && (
                            <button
                              disabled={disabled}
                              onClick={() => setTarget(c.season.dates.length - c.season.dayIndex)}
                            >
                              公式戦終了まで
                            </button>
                          )}
                          <button disabled={disabled} onClick={() => setTarget(7)}>
                            {c.season.post ? '7日進める' : '1週間進める'}
                          </button>
                          <button
                            className="r-primary"
                            disabled={disabled}
                            onClick={() => setTarget(366)}
                          >
                            {c.season.post ? '日本一決定まで' : '今季終了まで'}
                          </button>
                        </>
                      )}
                    </div>
                  )}
              </div>
              {c.annual && (
                <div className="an-call">
                  <b>
                    {c.season.post
                      ? stageName[c.season.post.stage]
                      : c.cycle
                        ? cycleLabels[stage(c.season)]
                        : '年間行事'}
                    {c.cycle && (
                      <button onClick={() => void navigate('events')}>年間行事・成績 ›</button>
                    )}
                  </b>
                  <button onClick={() => void navigate('annual')}>
                    大会表・表彰・歴代記録へ ›
                  </button>
                </div>
              )}
              {board && <RankBoard board={board} ownId={c.controlledClubId} {...leagueSwitch} />}
              {page === 'schedule' &&
                activeYear === c.season.year &&
                c.season.phase === 'offseason' && (
                  <div className="r-actions">
                    <button className="r-primary" disabled={disabled} onClick={advance}>
                      来季の準備へ進む ▶
                    </button>
                  </div>
                )}
              {c.pennant ? (
                <PennantCalendar
                  key={selectedSeason.year}
                  c={c}
                  season={selectedSeason}
                  disabled={disabled}
                  busy={busy}
                  onAdvanceTo={setTarget}
                  onOpenGame={openGame}
                />
              ) : (
                <div className="r-calendar">
                  {selectedSeason.dates.map((date, i) => {
                    const g = selectedSeason.games.find(
                        (g) =>
                          g.date === date &&
                          (g.homeClubId === c.controlledClubId ||
                            g.awayClubId === c.controlledClubId),
                      )!,
                      side = g.homeClubId === c.controlledClubId ? 'home' : 'away';
                    return (
                      <button
                        key={date}
                        data-done={!!g.result}
                        disabled={
                          busy ||
                          (!g.result &&
                            (disabled || activeYear !== c.season.year || i < c.season.dayIndex))
                        }
                        onClick={() =>
                          g.result ? openGame(g.gameId) : setTarget(i - c.season.dayIndex + 1)
                        }
                      >
                        <time>{date.slice(5)}</time>
                        <span>
                          {
                            c.clubs.find(
                              (v) => v.clubId === (side === 'home' ? g.awayClubId : g.homeClubId),
                            )!.name
                          }
                        </span>
                        <strong>
                          {g.result
                            ? g.result.winner === 'draw'
                              ? '△'
                              : g.result.winner === side
                                ? '〇'
                                : '✕'
                            : '試合前'}
                        </strong>
                        <small>{side === 'home' ? 'HOME' : 'AWAY'}</small>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
          {c?.cycle && page === 'events' && (
            <CycleHub
              c={c}
              key={c.careerId + c.season.year + stage(c.season)}
              busy={disabled}
              advance={setTarget}
              save={(action) => void send({ kind: 'camp', action })}
              openGame={openGame}
              openPlayer={(id) => void openPlayer(id, 'stats')}
              annual={() => void navigate('annual')}
              news={showNews}
            />
          )}
          {c?.annual && page === 'annual' && (
            <AnnualScreen
              initial={section}
              year={activeYear}
              key={c.careerId + '-' + c.season.year + section}
              c={c}
              busy={disabled}
              advance={setTarget}
              openPlayer={(id) => void openPlayer(id, 'stats')}
              openGame={openGame}
              winter={advance}
            />
          )}
          {c && page === 'records' && (
            <RecordsScreen
              go={route}
              key={c.careerId}
              c={c}
              period={recordCareer ? 'career' : activeYear!}
              onPeriod={(period) => {
                setRecordCareer(period === 'career');
                if (period !== 'career') setYear(period);
              }}
            />
          )}
          {c &&
            club &&
            page === 'lineup' &&
            (spring ? (
              <div className="an-call">
                <b>開幕前の編成・選手起用は自動です</b>
                <button onClick={() => void navigate('events')}>年間行事へ ›</button>
              </div>
            ) : c.management && formation ? (
              <ManagedFormation
                modeAtStart={section}
                key={c.careerId + section}
                c={c}
                club={club}
                draft={formation}
                dirty={formationDirty}
                registrationSummary={registrationSummary}
                disabled={locked}
                unsaved={unsaved}
                onChange={editFormation}
                onReset={() => editFormation(null)}
                onApply={() => void applyFormation()}
                onSchedule={() => void navigate('schedule')}
                onOpenPlayer={openPlayer}
              />
            ) : (
              <>
                <p className="rp-model-note">
                  R1保存の従来起用です。役割・登録の新版は新しい球団史から利用できます。
                </p>
                <FormationScreen
                  key={c.careerId}
                  c={c}
                  club={club}
                  disabled={disabled}
                  send={send}
                  onOpenPlayer={openPlayer}
                />
              </>
            ))}
          {c && page === 'training' && (
            <Training
              key={c.careerId}
              c={c}
              disabled={disabled}
              execute={execute}
              open={(id) => void openPlayer(id, 'development')}
            />
          )}
          {c && page === 'players' && (
            <PlayerDirectory
              key={c.careerId + section}
              c={c}
              playerId={playerId}
              initialTab={playerTab}
              onSelect={setPlayerId}
              send={send}
              disabled={disabled}
            />
          )}
          {page === 'saves' && (
            <>
              <OfflineStatus
                blocked={locked || formationDirty || !!download || !!switchTo}
                restart={async (worker) => {
                  if (
                    pending.current ||
                    locked ||
                    formationDirty ||
                    !window.confirm('保存済みの状態を維持して再起動しますか？')
                  )
                    return;
                  setRestarting(true);
                  try {
                    await restartApp(worker);
                  } catch {
                    setError('更新を完了できませんでした。再確認してください。');
                  } finally {
                    setRestarting(false);
                  }
                }}
              />
              {download && (
                <div className="file-ready" role="status">
                  <a href={download.url} download={download.name}>
                    ファイルを保存する
                  </a>
                  <span>ダウンロードが始まらない場合にタップ</span>
                  <button onClick={() => setDownload(undefined)}>閉じる</button>
                </div>
              )}
              {reply && (
                <SystemPanel
                  plays={reply.plays}
                  snapshot={reply.view?.snapshotId}
                  active={c?.careerId}
                  disabled={disabled}
                  busy={busy || stopped}
                  send={send}
                  notice={reply.notice}
                  load={(careerId, slot) => startOrSwitch({ kind: 'load', careerId, slot })}
                />
              )}
              <Preferences />
              <button
                disabled={disabled}
                onClick={() => {
                  startOrSwitch({
                    kind: 'new',
                    seed: Number(seed),
                    controlledClubId: newClub,
                    mode: newMode,
                  });
                }}
              >
                別の球団史を新しく作る
              </button>
            </>
          )}
          {restarting && (
            <div className="r-loading" role="status">
              更新しています…
            </div>
          )}
          <footer>
            {page !== 'saves' && <UpdateHint open={() => void navigate('saves')} />}
            <span>ペナントレース　{REBOOT_VERSION.replace('reboot-prototype-', '')}</span>
            {c && (
              <SaveState
                slots={reply?.plays.find((v) => v.careerId === c.careerId)?.slots ?? []}
                busy={busy}
                unsaved={unsaved || formationDirty}
                onOpen={() => void navigate('saves')}
              />
            )}
          </footer>
        </main>
        {switchTo && latest && (
          <dialog
            className="vault-prompt"
            aria-label="球団史の切り替え"
            ref={(node) => {
              if (node && !node.open) node.showModal();
            }}
            onCancel={() => confirmSwitch(undefined)}
          >
            <h2>自動セーブを残しますか？</h2>
            <p>
              {latest.label}　{latest.date}　{latest.years}年目
            </p>
            <button
              className="r-primary"
              onClick={() => {
                confirmSwitch(undefined);
                setGame(null);
                void send({ ...switchTo, protect: true });
              }}
            >
              {slotName(freeSlot(slots))} に保存して切り替え
            </button>
            <button
              onClick={() => {
                confirmSwitch(undefined);
                setGame(null);
                void send(switchTo);
              }}
            >
              残さずに切り替え
            </button>
            <button onClick={() => confirmSwitch(undefined)}>キャンセル</button>
          </dialog>
        )}
        {target !== null && (
          <div className="r-modal">
            <section role="dialog" aria-modal="true" aria-labelledby="r-target">
              <h2 id="r-target">日程を進めますか？</h2>
              <p>
                {spring ? (
                  <>
                    {spring.label}自動で進め、結果を保存します。
                    {spring.camp
                      ? '開始後は重点練習を変更できません。'
                      : '試合終了後、開幕日の試合前で止まります。'}
                  </>
                ) : (
                  <>
                    {targetDate && <strong>{targetDate.slice(5).replace('-', '/')}まで　</strong>}
                    {target === 366
                      ? c?.annual
                        ? '日本シリーズの終了まで進めます。'
                        : '今季の終了まで進めます。'
                      : `最大${target}日、指定日を含めて進めます。`}
                    {c?.season.farmGames &&
                      !c.season.post &&
                      (c.cycle
                        ? '年間行事も日程に沿って進みます。'
                        : '一軍・二軍を同時に進めます。')}
                    進行の終了・一時停止時に自動保存します。
                  </>
                )}
              </p>
              <div className="r-actions">
                <button autoFocus onClick={() => setTarget(null)}>
                  キャンセル
                </button>
                <button
                  className="r-primary"
                  onClick={() => {
                    const days = target;
                    setTarget(null);
                    void execute({
                      kind: 'advance',
                      days,
                      competition: !spring && page === 'schedule' ? level : 'first',
                    }).then((ok) => {
                      if (spring && ok && page !== 'home') {
                        setShowNews(false);
                        setPage('events');
                      }
                    });
                  }}
                >
                  進める
                </button>
              </div>
            </section>
          </div>
        )}
        {game && (
          <div className="r-modal">
            <section
              className="r-game-detail"
              role="dialog"
              aria-modal="true"
              aria-labelledby="r-game"
            >
              <div className="r-heading">
                <h2 id="r-game">
                  {game.state.gameId.includes('-AS-')
                    ? 'オールスター'
                    : game.state.gameId.includes('-EX-')
                      ? 'オープン戦'
                      : game.state.gameId.includes('-PS-japan-')
                        ? '日本シリーズ'
                        : game.state.gameId.includes('-PS-')
                          ? 'クライマックスシリーズ'
                          : game.competition === 'farm'
                            ? '二軍'
                            : '一軍'}{' '}
                  · 試合記録
                </h2>
                <button autoFocus onClick={() => setGame(null)}>
                  閉じる
                </button>
              </div>
              <p>{game.performance?.date ?? ''}　試合時点の所属・出場記録</p>
              <h3>
                {game.fixture.teams.away.name} {game.result?.score.away} − {game.result?.score.home}{' '}
                {game.fixture.teams.home.name}
              </h3>
              <div className="r-table">
                <table>
                  <thead>
                    <tr>
                      <th>球団</th>
                      {game.state.innings.away.map((_, i) => (
                        <th key={i}>{i + 1}</th>
                      ))}
                      <th>計</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(['away', 'home'] as const).map((side) => (
                      <tr key={side}>
                        <th>{game.fixture.teams[side].name}</th>
                        {game.state.innings.away.map((_, i) => (
                          <td key={i}>{game.state.innings[side][i] ?? '×'}</td>
                        ))}
                        <th>{game.result?.score[side]}</th>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {game.result?.pitching.some((p) => p.wins !== undefined) && (
                <>
                  <div className="an-tools">
                    {game.result.pitching
                      .filter((p) => p.wins || p.losses || p.saves || p.holds)
                      .map((p) => (
                        <span key={p.playerId}>
                          <b>{p.wins ? '勝' : p.losses ? '敗' : p.saves ? 'S' : 'H'}</b>{' '}
                          {name(game.fixture.players.find((q) => q.playerId === p.playerId)!)}
                        </span>
                      ))}
                  </div>
                  {game.events.some((e) => e.steal) && (
                    <details>
                      <summary>盗塁・盗塁死</summary>
                      {game.events
                        .filter((e) => e.steal)
                        .map((e) => (
                          <p key={e.eventSeq}>
                            {e.before.inning}回{e.before.half === 'top' ? '表' : '裏'}　
                            {name(
                              game.fixture.players.find((q) => q.playerId === e.steal!.playerId)!,
                            )}
                            　{e.steal!.safe ? '二盗成功' : '盗塁死'}
                          </p>
                        ))}
                    </details>
                  )}
                </>
              )}
              <FielderLog key={game.state.gameId} game={game} />
              <GameUsagePanel record={game} />
              {game.fielders ? (
                <FielderBox game={game} />
              ) : (
                <>
                  <h3>打撃記録</h3>
                  <div className="r-table">
                    <table>
                      <thead>
                        <tr>
                          <th>選手</th>
                          <th>打数</th>
                          <th>安打</th>
                          <th>本塁打</th>
                          <th>打点</th>
                        </tr>
                      </thead>
                      <tbody>
                        {game.result?.batting.map((line) => (
                          <tr key={line.playerId}>
                            <th>
                              {name(
                                game.fixture.players.find((p) => p.playerId === line.playerId)!,
                              )}
                            </th>
                            <td>{line.atBats}</td>
                            <td>{line.hits}</td>
                            <td>{line.homeRuns}</td>
                            <td>{line.runsBattedIn}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
              <p>
                投球数 {game.result?.totalPitches} ／
                過去の名前・能力・一球記録はこの試合の保存値です。
              </p>
            </section>
          </div>
        )}
        <Snapshot.Provider value={reply?.view?.snapshotId}>
          {c?.market && c.season.draft?.stage === 'ready' && seasonFlow && (
            <WinterOffice
              c={c}
              act={(action) => void send({ kind: 'market', action })}
              disabled={disabled}
              error={error}
              close={() => setSeasonFlow(false)}
            />
          )}
          {c && c.season.draft && (!c.market || c.season.draft.stage !== 'ready') && seasonFlow && (
            <DraftRoom
              c={c}
              disabled={disabled}
              error={error}
              close={() => setSeasonFlow(false)}
              act={(action) => void send({ kind: 'draft', year: c.season.year, action })}
              roll={(salaries) => void send({ kind: 'rollover', year: c.season.year, salaries })}
            />
          )}
          {c && club && !c.season.draft && c.season.phase === 'offseason' && (
            <OffseasonDialog
              key={`${c.careerId}/${c.season.year}`}
              c={c}
              club={club}
              open={seasonFlow}
              disabled={disabled}
              onClose={() => setSeasonFlow(false)}
              onOpenPlayer={(id) => {
                setSeasonFlow(false);
                void openPlayer(id);
              }}
              onConfirm={(salaries) => {
                setSeasonFlow(false);
                void send({ kind: 'rollover', year: c.season.year, salaries });
              }}
            />
          )}
        </Snapshot.Provider>
        {busy &&
          (busyKind === 'advance' && c && progress ? (
            <ScheduleProgress
              {...leagueSwitch}
              c={competitionView(c, progress.board.competition ?? 'first')}
              progress={progress}
              pauseRequested={pauseRequested}
              onPause={pause}
            />
          ) : (
            <div className="r-loading" role="status" aria-live="polite">
              <span className="r-spinner" />
              <h2>
                {busyKind === 'export'
                  ? 'バックアップ作成中'
                  : busyKind === 'import' || busyKind === 'convert'
                    ? '保存データを検査中'
                    : 'Now Loading...'}
              </h2>
              {transfer && (
                <div>
                  <progress value={transfer.done} max={transfer.total} />{' '}
                  {transfer.done.toLocaleString()} / {transfer.total.toLocaleString()}{' '}
                  {busyKind === 'export' ? 'ブロック' : '試合'}
                </div>
              )}
              <p>{LOADING_TIPS[0]}</p>
            </div>
          ))}
      </div>
    </Recovery>
  );
}
