import { useEffect, useMemo, useRef, useState } from 'react';
import { LOADING_TIPS } from '../../ui/loading-tips.ts';
import { battingAverage, era, playerStats } from '../stats.ts';
import type { RebootCommand, RebootResponse, SaveSlot } from '../types.ts';
import type { GameRecord } from '../../game/types.ts';
import { PlayerDetail } from './PlayerDetail.tsx';
import { TeamMark, Standings } from './Standings.tsx';
import { playerName as name, money } from './format.ts';
import './reboot.css';

type Page = 'home' | 'schedule' | 'lineup' | 'players' | 'records' | 'offseason' | 'saves';
const pages: [Page, string][] = [
  ['home', 'ホーム'],
  ['schedule', '日程'],
  ['lineup', '編成'],
  ['players', '選手'],
  ['records', '年度記録'],
  ['offseason', 'オフ'],
  ['saves', 'セーブ'],
];
const clubOptions = [
  ['club-a', '星原フォックス'],
  ['club-h', '青凪ハーバーズ'],
  ['kohaku', '湖白スワンズ'],
  ['asagiri', '朝霧フォックス'],
];
const slotLabels = { auto: '自動保存', previousAuto: '直前の自動保存', manual: '手動保存' };
export default function RebootApp() {
  const worker = useRef<Worker | null>(null),
    requestNumber = useRef(0),
    currentRevision = useRef(0);
  const pending = useRef<{ id: string; kind: RebootCommand['kind']; resolve: () => void } | null>(
    null,
  );
  const [reply, setReply] = useState<RebootResponse | null>(null),
    [busy, setBusy] = useState(false),
    [stopped, setStopped] = useState(false);
  const [busyKind, setBusyKind] = useState<RebootCommand['kind']>('query');
  const [error, setError] = useState(''),
    [page, setPage] = useState<Page>('home');
  const [seed, setSeed] = useState('20261223'),
    [newClub, setNewClub] = useState('club-h');
  const [playerId, setPlayerId] = useState(''),
    [search, setSearch] = useState(''),
    [includeRetired, setIncludeRetired] = useState(false);
  const [year, setYear] = useState<number | null>(null),
    [game, setGame] = useState<GameRecord | null>(null);
  const [salaries, setSalaries] = useState<Record<string, string>>({}),
    [ack, setAck] = useState(false);
  const [target, setTarget] = useState<number | null>(null),
    [dragged, setDragged] = useState('');
  const c = reply?.view?.career,
    unsaved = !!reply?.view?.unsaved,
    disabled = busy || stopped || unsaved;
  async function send(command: RebootCommand) {
    if (!worker.current || pending.current || stopped) return;
    const id = 'reboot-request-' + ++requestNumber.current;
    setBusy(true);
    setBusyKind(command.kind);
    setError('');
    await new Promise<void>((resolve) => {
      pending.current = { id, kind: command.kind, resolve };
      try {
        worker.current!.postMessage({
          ...command,
          requestId: id,
          expectedRevision: currentRevision.current,
        });
      } catch (failure) {
        pending.current = null;
        setBusy(false);
        setError(failure instanceof Error ? failure.message : '通信できませんでした。');
        resolve();
      }
    });
  }
  useEffect(() => {
    const instance = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' });
    worker.current = instance;
    instance.onmessage = (event: MessageEvent<RebootResponse>) => {
      const response = event.data;
      if (response.requestId !== pending.current?.id) return;
      if (!Number.isSafeInteger(response.revision) || response.revision < currentRevision.current) {
        setStopped(true);
        setError('表示の状態が一致しません。再読込して保存から再開してください。');
      } else {
        currentRevision.current = response.revision;
        setReply(response);
        setError(response.ok ? '' : (response.error ?? '処理できませんでした。'));
        if (response.game) setGame(response.game);
        if (response.ok && pending.current?.kind === 'rollover') setPage('home');
      }
      const wait = pending.current;
      pending.current = null;
      wait?.resolve();
      setBusy(false);
    };
    instance.onerror = () => {
      setStopped(true);
      setError('接続が停止しました。再読込して保存から再開してください。');
      const wait = pending.current;
      pending.current = null;
      wait?.resolve();
      setBusy(false);
    };
    void send({ kind: 'query' });
    return () => {
      instance.terminate();
      worker.current = null;
      pending.current?.resolve();
      pending.current = null;
    };
  }, []);
  useEffect(() => {
    setSalaries({});
    setAck(false);
    setYear(null);
  }, [c?.careerId, c?.season.year]);
  useEffect(() => {
    if (!unsaved && !busy) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved, busy]);
  const club = c?.clubs.find((v) => v.clubId === c.controlledClubId);
  const activeYear =
    c && [...c.archives, c.season].find((s) => s.year === year) ? year! : c?.season.year;
  const selectedSeason = c && [...c.archives, c.season].find((s) => s.year === activeYear);
  const players = useMemo(
    () =>
      c?.players.filter(
        (p) => (includeRetired || !p.retiredOn) && (name(p) + p.playerId).includes(search),
      ) ?? [],
    [c, includeRetired, search],
  );
  const player =
    players.find((p) => p.playerId === playerId) ??
    players.find((p) => p.clubId === c?.controlledClubId) ??
    players[0];
  const openPlayer = (id: string) => {
    setSearch('');
    if (c?.players.find((p) => p.playerId === id)?.retiredOn) setIncludeRetired(true);
    setPlayerId(id);
    setPage('players');
  };
  const openGame = (id: string) => {
    if (!busy) void send({ kind: 'game', gameId: id });
  };
  const renew =
    c?.players.filter(
      (p) =>
        p.clubId === c.controlledClubId &&
        !p.retiredOn &&
        !c.season.retiringIds.includes(p.playerId),
    ) ?? [];
  const contractSalaries = Object.fromEntries(
    renew.map((p) => [p.playerId, salaries[p.playerId] ?? String(p.contracts.at(-1)!.salaryYen)]),
  );
  const salariesValid = Object.values(contractSalaries).every(
    (value) => /^(0|[1-9][0-9]*)$/.test(value) && Number.isSafeInteger(Number(value)),
  );
  return (
    <div className="r-shell">
      <aside className="r-sidebar">
        <div className="r-brand">
          <span className="r-diamond" />
          PENNANT
          <br />
          <small>BASEBALL SIM / REBOOT R1</small>
        </div>
        <nav aria-label="メインメニュー">
          {pages.map(([value, label]) => (
            <button
              key={value}
              onClick={() => setPage(value)}
              aria-current={page === value ? 'page' : undefined}
            >
              {label}
            </button>
          ))}
        </nav>
        <p>
          短いシーズンから、
          <br />
          長い球団史へ。
        </p>
        <small>
          独立した試作環境
          <br />
          旧版0.73.0の保存とは別です
        </small>
      </aside>
      <main className="r-main">
        <header className="r-top">
          <div>
            <p className="r-kicker">PENNANT PROTOTYPE</p>
            <h1>{pages.find(([value]) => value === page)![1]}</h1>
          </div>
          <div>
            {c ? (
              <>
                <strong>{c.season.year} SEASON</strong>
                <span>
                  {c.season.phase === 'offseason'
                    ? 'オフシーズン'
                    : c.season.dates[c.season.dayIndex]}
                </span>
                <span>{club?.name}</span>
              </>
            ) : (
              <span>4球団・各6試合の複数年試作</span>
            )}
          </div>
        </header>
        {error && (
          <div className="r-error" role="alert">
            {error}
          </div>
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
          </div>
        )}
        {!reply && !busy && !stopped && <p>接続を待っています。</p>}
        {!c && page !== 'saves' && (
          <section className="r-welcome">
            <p className="r-kicker">A NEW CHAPTER</p>
            <h2>
              あなたの球団の、
              <br />
              次の一年を。
            </h2>
            <p>
              編成を変え、若手を育て、年度を越えて記録を振り返る。
              <br />
              まずは架空4球団の小さなペナントから。
            </p>
            <div className="r-start-fields">
              <label>
                操作する球団
                <select value={newClub} onChange={(e) => setNewClub(e.target.value)}>
                  {clubOptions.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                シード
                <input value={seed} inputMode="numeric" onChange={(e) => setSeed(e.target.value)} />
              </label>
            </div>
            <button
              className="r-primary"
              disabled={
                busy ||
                stopped ||
                !/^\d+$/.test(seed) ||
                Number(seed) < 1 ||
                Number(seed) > 0xffffffff
              }
              onClick={() =>
                void send({ kind: 'new', seed: Number(seed), controlledClubId: newClub })
              }
            >
              新しい球団史を始める
            </button>
            <button onClick={() => setPage('saves')}>保存したプレイを選ぶ</button>
          </section>
        )}
        {c && club && page === 'home' && (
          <>
            <section className="r-match">
              <div className="r-heading">
                <span className="r-kicker">
                  {c.season.phase === 'regular' ? 'TODAY’S GAME' : 'SEASON COMPLETE'}
                </span>
                <span>
                  {c.season.phase === 'regular'
                    ? c.season.dates[c.season.dayIndex]
                    : `${c.season.year}年度`}
                </span>
              </div>
              {c.season.phase === 'regular' ? (
                (() => {
                  const today = c.season.games.find(
                    (g) =>
                      g.date === c.season.dates[c.season.dayIndex] &&
                      (g.homeClubId === club.clubId || g.awayClubId === club.clubId),
                  )!;
                  const home = c.clubs.find((v) => v.clubId === today.homeClubId)!,
                    away = c.clubs.find((v) => v.clubId === today.awayClubId)!;
                  return (
                    <>
                      <div className="r-matchup">
                        <div>
                          <TeamMark club={away} />
                          <h2>{away.name}</h2>
                          <small>AWAY</small>
                        </div>
                        <b>VS</b>
                        <div>
                          <TeamMark club={home} />
                          <h2>{home.name}</h2>
                          <small>HOME</small>
                        </div>
                      </div>
                      <button
                        className="r-primary"
                        disabled={disabled}
                        onClick={() => void send({ kind: 'advance', days: 1 })}
                      >
                        今日を進める <span>全2試合</span>
                      </button>
                    </>
                  );
                })()
              ) : (
                <>
                  <h2>シーズンの記録を、次の世代へ。</h2>
                  <p>引退予定と更新条件を確認し、翌年の日程を始めます。</p>
                  <button className="r-primary" onClick={() => setPage('offseason')}>
                    オフシーズンへ
                  </button>
                </>
              )}
            </section>
            <div className="r-summary">
              <div>
                <span>球団資金</span>
                <b>{money(club.cashYen)}</b>
              </div>
              <div>
                <span>今季の試合</span>
                <b>
                  {
                    c.season.games.filter(
                      (g) =>
                        g.result && (g.homeClubId === club.clubId || g.awayClubId === club.clubId),
                    ).length
                  }{' '}
                  / 6
                </b>
              </div>
              <div>
                <span>残した年度</span>
                <b>{c.archives.length} 年</b>
              </div>
            </div>
            <h2 className="r-section-title">LEAGUE / 順位</h2>
            <Standings c={c} year={c.season.year} />
            <div className="r-heading">
              <h2 className="r-section-title">RECENT / 直近の試合</h2>
              <button onClick={() => setPage('schedule')}>日程を見る</button>
            </div>
            <div className="r-recent">
              {c.season.games
                .filter(
                  (g) => g.result && (g.homeClubId === club.clubId || g.awayClubId === club.clubId),
                )
                .slice(-3)
                .map((g) => {
                  const own = g.homeClubId === club.clubId ? 'home' : 'away';
                  return (
                    <button
                      key={g.gameId}
                      disabled={busy || !g.recordRef}
                      onClick={() => openGame(g.gameId)}
                    >
                      <small>{g.date}</small>
                      <b>
                        {g.result!.winner === 'draw' ? '△' : g.result!.winner === own ? '〇' : '✕'}
                        　{g.result!.score.away} − {g.result!.score.home}
                      </b>
                      <span>
                        {
                          c.clubs.find(
                            (v) => v.clubId === (own === 'home' ? g.awayClubId : g.homeClubId),
                          )!.name
                        }
                      </span>
                    </button>
                  );
                })}
            </div>
          </>
        )}
        {c && (page === 'schedule' || page === 'records') && selectedSeason && (
          <>
            <div className="r-heading">
              <label>
                表示年度
                <select value={activeYear} onChange={(e) => setYear(Number(e.target.value))}>
                  {[...c.archives, c.season].map((s) => (
                    <option key={s.year} value={s.year}>
                      {s.year}年度
                    </option>
                  ))}
                </select>
              </label>
              {page === 'schedule' &&
                activeYear === c.season.year &&
                c.season.phase === 'regular' && (
                  <div className="r-actions">
                    <button disabled={disabled} onClick={() => setTarget(7)}>
                      1週間進める
                    </button>
                    <button
                      className="r-primary"
                      disabled={disabled}
                      onClick={() => setTarget(366)}
                    >
                      今季終了まで
                    </button>
                  </div>
                )}
            </div>
            <Standings c={c} year={activeYear!} />
            {page === 'schedule' ? (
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
            ) : (
              <>
                <h3>年度のメンバー</h3>
                <div className="r-table">
                  <table>
                    <thead>
                      <tr>
                        <th>選手</th>
                        <th>所属</th>
                        <th>打率</th>
                        <th>本塁打</th>
                        <th>防御率</th>
                        <th>現在</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedSeason.rosterAtStart.map((entry) => {
                        const stats = playerStats(c, entry.playerId, activeYear!),
                          p = c.players.find((v) => v.playerId === entry.playerId)!;
                        return (
                          <tr key={entry.playerId}>
                            <th>
                              <button onClick={() => openPlayer(entry.playerId)}>
                                {entry.name}
                              </button>
                            </th>
                            <td>{c.clubs.find((v) => v.clubId === entry.clubId)?.name}</td>
                            <td>{battingAverage(stats.batting)}</td>
                            <td>{stats.batting?.homeRuns ?? '—'}</td>
                            <td>{era(stats.pitching)}</td>
                            <td>{p.retiredOn ? '引退' : '現役'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}
        {c && club && page === 'lineup' && (
          <>
            <p>
              選手をドラッグして入れ替えます。選択欄でも同じ操作ができます。守備位置はこの試作の枠に固定です。
            </p>
            <div className="r-lineup">
              {club.lineup.map((slot, i) => (
                <div
                  key={i}
                  draggable={!disabled}
                  onDragStart={() => setDragged(slot.playerId)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragged && !disabled)
                      void send({ kind: 'lineup', slot: i, playerId: dragged });
                    setDragged('');
                  }}
                >
                  <b>{i + 1}</b>
                  <span>{slot.position}</span>
                  <label>
                    <span className="r-sr-only">{i + 1}番の選手</span>
                    <select
                      disabled={disabled}
                      value={slot.playerId}
                      aria-label={`${i + 1}番の選手`}
                      onChange={(e) =>
                        void send({ kind: 'lineup', slot: i, playerId: e.target.value })
                      }
                    >
                      {c.players
                        .filter(
                          (p) =>
                            p.clubId === club.clubId &&
                            !p.retiredOn &&
                            !club.pitcherIds.includes(p.playerId),
                        )
                        .map((p) => (
                          <option key={p.playerId} value={p.playerId}>
                            {name(p)} / {p.profile.primaryPosition}
                          </option>
                        ))}
                    </select>
                  </label>
                  <button onClick={() => openPlayer(slot.playerId)}>詳細</button>
                </div>
              ))}
            </div>
            <h3>投手ローテーション</h3>
            <div className="r-roster">
              {club.pitcherIds.map((id) => {
                const p = c.players.find((v) => v.playerId === id)!;
                return (
                  <button key={id} onClick={() => openPlayer(id)}>
                    <b>{name(p)}</b>
                    <span>{p.pitches.length}球種</span>
                    <small>先発を日替わりで交替</small>
                  </button>
                );
              })}
            </div>
            <p>一軍二軍登録・当日ベンチ・救援の詳細指定：工事中</p>
          </>
        )}
        {c && page === 'players' && (
          <>
            <div className="r-heading">
              <label>
                選手検索
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="名前・選手ID"
                />
              </label>
              <label className="r-check">
                <input
                  type="checkbox"
                  checked={includeRetired}
                  onChange={(e) => setIncludeRetired(e.target.checked)}
                />
                引退選手も表示
              </label>
            </div>
            <div className="r-directory">
              <div className="r-player-list">
                {players.map((p) => (
                  <button
                    key={p.playerId}
                    aria-pressed={p.playerId === player?.playerId}
                    onClick={() => setPlayerId(p.playerId)}
                  >
                    <small>
                      {p.profile.primaryPosition} /{' '}
                      {p.retiredOn ? '引退' : c.clubs.find((v) => v.clubId === p.clubId)?.name}
                    </small>
                    <b>{name(p)}</b>
                    <span>{p.profile.birthDate.slice(0, 4)}年生</span>
                  </button>
                ))}
              </div>
              {player && <PlayerDetail c={c} p={player} send={send} disabled={disabled} />}
            </div>
          </>
        )}
        {c && club && page === 'offseason' && (
          <>
            {c.season.phase !== 'offseason' ? (
              <section className="r-empty">
                <h2>次の世代への準備は、シーズン終了後に。</h2>
                <p>今季の試合を終えると、契約更新・引退予定・新人補充を確認できます。</p>
                <button onClick={() => setPage('schedule')}>日程へ</button>
              </section>
            ) : (
              <>
                <h2>
                  {c.season.year} → {c.season.year + 1}
                </h2>
                <p>
                  試作では38歳以上が引退し、引退した人数・役割に合わせて架空の新人を補充します。自由契約・FA・ドラフト競争は工事中です。
                </p>
                <h3>引退と新人補充</h3>
                <div className="r-roster">
                  {c.season.retiringIds
                    .filter(
                      (id) => c.players.find((p) => p.playerId === id)!.clubId === club.clubId,
                    )
                    .map((id) => {
                      const p = c.players.find((v) => v.playerId === id)!,
                        index = c.season.retiringIds.indexOf(id),
                        n = c.season.recruits[index]!;
                      return (
                        <div key={id}>
                          <button onClick={() => openPlayer(id)}>{name(p)} / 引退予定</button>
                          <b>→ {name(n)}</b>
                          <small>
                            {n.profile.primaryPosition} / 18歳 / {money(n.contracts[0]!.salaryYen)}
                          </small>
                        </div>
                      );
                    })}
                </div>
                <h3>自球団の契約更新</h3>
                <p>
                  初期表示は今季と同じ年俸です。変更した条件を確認して翌年へ進みます。選手側の受諾交渉は工事中です。
                </p>
                <div className="r-table">
                  <table>
                    <thead>
                      <tr>
                        <th>選手</th>
                        <th>今季</th>
                        <th>来季（円）</th>
                      </tr>
                    </thead>
                    <tbody>
                      {renew.map((p) => (
                        <tr key={p.playerId}>
                          <th>{name(p)}</th>
                          <td>{money(p.contracts.at(-1)!.salaryYen)}</td>
                          <td>
                            <label>
                              <span className="r-sr-only">{name(p)}の来季年俸</span>
                              <input
                                inputMode="numeric"
                                disabled={disabled}
                                value={contractSalaries[p.playerId]}
                                onChange={(e) => {
                                  setSalaries((old) => ({ ...old, [p.playerId]: e.target.value }));
                                  setAck(false);
                                }}
                              />
                            </label>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p>
                  更新給与：
                  {salariesValid
                    ? money(Object.values(contractSalaries).reduce((n, v) => n + Number(v), 0))
                    : '整数を入力してください'}{' '}
                  ＋ 新人給与 ／ 現金：{money(club.cashYen)}
                </p>
                <label className="r-check">
                  <input
                    type="checkbox"
                    checked={ack}
                    disabled={disabled || !salariesValid}
                    onChange={(e) => setAck(e.target.checked)}
                  />
                  引退・補充・更新条件を確認しました
                </label>
                <button
                  className="r-primary"
                  disabled={disabled || !ack || !salariesValid}
                  onClick={() =>
                    void send({
                      kind: 'rollover',
                      year: c.season.year,
                      salaries: Object.fromEntries(
                        Object.entries(contractSalaries).map(([id, v]) => [id, Number(v)]),
                      ),
                    })
                  }
                >
                  条件を確定して{c.season.year + 1}年度へ
                </button>
              </>
            )}
          </>
        )}
        {page === 'saves' && (
          <>
            <div className="r-heading">
              <h2>保存した球団史</h2>
              {c && (
                <button
                  disabled={busy || stopped}
                  onClick={() => void send({ kind: 'save', slot: 'manual' })}
                >
                  現在のプレイを手動保存
                </button>
              )}
            </div>
            {reply?.plays.length === 0 && <p>新版の保存はまだありません。</p>}
            <div className="r-saves">
              {reply?.plays.map((play) => (
                <section key={play.careerId}>
                  <h3>{play.label}</h3>
                  <small>{play.careerId === c?.careerId ? '現在のプレイ' : '保存済みプレイ'}</small>
                  <div>
                    {(['manual', 'auto', 'previousAuto'] as SaveSlot[]).map((slot) => {
                      const s = play.slots.find((v) => v.slot === slot);
                      return (
                        <button
                          key={slot}
                          disabled={!s || disabled}
                          onClick={() => {
                            if (
                              window.confirm(
                                `${slotLabels[slot]}を読み込みます。現在の画面をこの保存へ切り替えますか？`,
                              )
                            ) {
                              setGame(null);
                              void send({ kind: 'load', careerId: play.careerId, slot });
                            }
                          }}
                        >
                          <span>{slotLabels[slot]}</span>
                          <b>{s ? `${s.year}年度 / ${s.date}` : '空き'}</b>
                          <small>
                            {s
                              ? new Date(s.savedAt).toLocaleString('ja-JP')
                              : 'まだ保存していません'}
                          </small>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
            <button
              disabled={disabled}
              onClick={() => {
                if (c) {
                  if (!window.confirm('保存済みの球団史を残して新しいプレイを作成しますか？'))
                    return;
                }
                void send({ kind: 'new', seed: Number(seed), controlledClubId: newClub });
                setPage('home');
              }}
            >
              別の球団史を新しく作る
            </button>
          </>
        )}
        <footer>
          REBOOT R1 · 未校正の架空データ・短縮日程です。二軍・PS・正式表彰・本格的な交渉は工事中。
        </footer>
      </main>
      {target !== null && (
        <div className="r-modal">
          <section role="dialog" aria-modal="true" aria-labelledby="r-target">
            <h2 id="r-target">日程を進めますか？</h2>
            <p>
              {target === 366
                ? '今季の終了まで進めます。'
                : `最大${target}日、指定日を含めて進めます。`}
              進行の終了・一時停止時に自動保存します。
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
                  void send({ kind: 'advance', days });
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
              <h2 id="r-game">試合記録</h2>
              <button autoFocus onClick={() => setGame(null)}>
                閉じる
              </button>
            </div>
            <p>{game.state.gameId}</p>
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
                        {name(game.fixture.players.find((p) => p.playerId === line.playerId)!)}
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
            <p>
              投球数 {game.result?.totalPitches} ／
              過去の名前・能力・一球記録はこの試合の保存値です。
            </p>
          </section>
        </div>
      )}
      {busy && (
        <div className="r-loading" role="status" aria-live="polite">
          <span className="r-spinner" />
          <h2>Now Loading...</h2>
          <p>{LOADING_TIPS[0]}</p>
          {busyKind === 'advance' && (
            <button onClick={() => worker.current?.postMessage({ kind: 'pause' })}>
              当日終了後に一時停止
            </button>
          )}
        </div>
      )}
    </div>
  );
}
