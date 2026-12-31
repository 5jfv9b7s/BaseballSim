import { springBatch } from '../cycle.ts';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { Career } from '../types.ts';
import type { AdvanceProgress, ScheduleBoard } from '../schedule.ts';
import { leagueLabels } from '../../data/reboot/clubs.ts';
import { chartLabels } from './chart-labels.ts';
import { Choices } from './ClubControls.tsx';
import { TeamMark } from './Standings.tsx';
import './schedule-progress.css';

const shortDate = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;
const fullDate = (date: string) =>
  new Date(date + 'T00:00:00Z').toLocaleDateString('ja-JP', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    timeZone: 'UTC',
  });
const dashes = ['', '10 4', '3 4', '12 3 3 3'];

type League = keyof typeof leagueLabels;
type LeagueSwitch = {
  league: League | undefined;
  onLeagueChange: (id: League) => void;
};

export function RankBoard({
  league,
  onLeagueChange,
  board,
  ownId,
  showHistory = true,
}: LeagueSwitch & {
  board: ScheduleBoard;
  ownId: string;
  showHistory?: boolean;
}) {
  const [selected, setSelected] = useState(ownId);

  const { history } = board;
  const rows = board.rows.filter((r) => !league || r.leagueId === league);
  const clubs = [...rows].sort((a, b) => a.clubId.localeCompare(b.clubId));
  const plot = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(720);
  const [height, setHeight] = useState(300);
  useEffect(() => {
    if (!plot.current) return;
    const resize = new ResizeObserver(([entry]) => {
      setWidth(Math.max(250, Math.round(entry!.contentRect.width)));
      setHeight(Math.max(180, Math.round(entry!.contentRect.height)));
    });
    resize.observe(plot.current);
    return () => resize.disconnect();
  }, []);
  const left = 32,
    right = 28,
    top = 65,
    bottom = 34;
  const x = (index: number) =>
    history.length < 2
      ? width - right
      : left + (index * (width - left - right)) / (history.length - 1);
  const y = (rank: number) =>
    top + ((rank - 1) * (height - top - bottom)) / Math.max(1, rows.length - 1);
  const labels = chartLabels(history.length, width - left - right);
  return (
    <section className="rs-board" aria-label="順位推移と現在順位">
      <div className="rs-board-heading">
        <h2>順位推移</h2>
        {league && (
          <Choices
            label="順位を表示するリーグ"
            value={league}
            options={[
              ['east', leagueLabels.east],
              ['west', leagueLabels.west],
            ]}
            change={onLeagueChange}
          />
        )}
        <span>
          {board.confirmedDate
            ? `${shortDate(history[0]!.date)} — ${shortDate(board.confirmedDate)} 確定`
            : '開幕前'}
        </span>
      </div>
      <div className="rs-board-main">
        <div className="rs-chart">
          <svg
            ref={plot}
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={`${board.year}年度・直近30日以内の確定した順位推移。同じ勝率は同順位。`}
          >
            {rows.map((_, index) => (
              <g key={index} className="rs-guide">
                <text x="7" y={y(index + 1) + 5}>
                  {index + 1}
                </text>
                <line x1={left} x2={width - right} y1={y(index + 1)} y2={y(index + 1)} />
              </g>
            ))}
            {history.map((point, index) =>
              labels.has(index) ? (
                <text
                  key={point.date}
                  className="rs-date-label"
                  x={x(index)}
                  y="26"
                  textAnchor={
                    index === 0 && history.length > 1
                      ? 'start'
                      : index === history.length - 1
                        ? 'end'
                        : 'middle'
                  }
                >
                  {shortDate(point.date)}
                </text>
              ) : null,
            )}
            {[
              ...clubs.filter((club) => club.clubId !== selected),
              ...clubs.filter((club) => club.clubId === selected),
            ].map((club) => {
              let connected = false;
              const path = history
                .map((point, index) => {
                  const rank = point.ranks.find((r) => r.clubId === club.clubId)?.rank;
                  if (rank == null) {
                    connected = false;
                    return '';
                  }
                  const part = `${connected ? 'L' : 'M'} ${x(index)} ${y(rank)}`;
                  connected = true;
                  return part;
                })
                .join(' ');
              const last = history.at(-1)?.ranks.find((r) => r.clubId === club.clubId)?.rank;
              return (
                <g
                  key={club.clubId}
                  className="rs-line"
                  data-selected={club.clubId === selected}
                  style={{ '--line-color': club.color } as CSSProperties}
                >
                  <path className="rs-line-shadow" d={path} />
                  <path
                    d={path}
                    strokeDasharray={
                      dashes[clubs.findIndex((v) => v.clubId === club.clubId) % dashes.length]
                    }
                  />
                  {last != null && (
                    <circle
                      cx={x(history.length - 1)}
                      cy={y(last)}
                      r={club.clubId === selected ? 5 : 3}
                    >
                      <title>
                        {club.name}：{last}位
                      </title>
                    </circle>
                  )}
                </g>
              );
            })}
            {!history.length && (
              <text className="rs-chart-empty" x={width / 2} y={height / 2} textAnchor="middle">
                確定した試合から表示します
              </text>
            )}
          </svg>
          <div className="rs-legend" role="group" aria-label="グラフで強調する球団">
            {clubs.map((club, index) => (
              <button
                key={club.clubId}
                aria-pressed={selected === club.clubId}
                onClick={() => setSelected(club.clubId)}
              >
                <svg width="24" height="8" aria-hidden="true">
                  <line
                    x1="0"
                    x2="24"
                    y1="4"
                    y2="4"
                    stroke={club.color}
                    strokeWidth="3"
                    strokeDasharray={dashes[index % dashes.length]}
                  />
                </svg>
                {club.name.slice(0, 2)}
                {club.clubId === ownId && <small>自</small>}
              </button>
            ))}
          </div>
        </div>
        <div className="rs-standings">
          <table>
            <caption>
              {board.competition === 'farm' ? '二軍' : '一軍'}順位 <small>首位とのゲーム差</small>
            </caption>
            <thead>
              <tr>
                <th>順位</th>
                <th>球団 / 勝敗分</th>
                <th>差</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.clubId} data-own={row.clubId === ownId}>
                  <td className="rs-rank">{row.rank ?? '—'}</td>
                  <th scope="row">
                    <TeamMark club={row} />
                    <span>
                      {row.name}
                      <small>
                        {row.wins}勝 {row.losses}敗 {row.draws}分
                        {row.clubId === ownId && ' · 自球団'}
                      </small>
                    </span>
                  </th>
                  <td>
                    {row.gamesBehind === null || row.gamesBehind === 0
                      ? '—'
                      : row.gamesBehind.toFixed(1)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="rs-board-foot">
        <span>一日の全試合終了時に更新 · 同じ勝率は同順位</span>
        <span>最新の確定日を右端に表示</span>
      </div>
      {showHistory && !!history.length && (
        <details className="rs-history">
          <summary>日別順位を表で見る</summary>
          <div className="r-table">
            <table>
              <caption>{board.year}年度・直近30日以内</caption>
              <thead>
                <tr>
                  <th>日付</th>
                  {clubs.map((club) => (
                    <th key={club.clubId}>{club.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {history.map((point) => (
                  <tr key={point.date}>
                    <th>{shortDate(point.date)}</th>
                    {clubs.map((club) => (
                      <td key={club.clubId}>
                        {point.ranks.find((r) => r.clubId === club.clubId)?.rank ?? '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}

export function ScheduleProgress({
  league,
  onLeagueChange,
  c,
  progress,
  pauseRequested,
  onPause,
}: LeagueSwitch & {
  c: Career;
  progress: AdvanceProgress;
  pauseRequested: boolean;
  onPause: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const [delayed, warn] = useState(false);
  useEffect(() => {
    warn(false);
    const timer = setTimeout(() => warn(true), 45000);
    return () => clearTimeout(timer);
  }, [progress]);
  const own = progress.board.rows.find((r) => r.clubId === c.controlledClubId)!;
  const stars = progress.matches.some((g) => g.homeClubId.startsWith('stars-'));
  const asId = stars ? 'stars-' + own.leagueId : own.clubId;
  const match = progress.matches.find((g) => g.homeClubId === asId || g.awayClubId === asId);
  const ownSide = match?.homeClubId === asId ? 'home' : 'away';
  const result = match?.result;
  const outcome = result
    ? result.winner === 'draw'
      ? '△'
      : result.winner === ownSide
        ? '〇'
        : '✕'
    : null;
  const remaining =
    c.season.games.filter((g) => g.homeClubId === own.clubId || g.awayClubId === own.clubId)
      .length - own.games;
  const batch = springBatch(c.season);
  const stopping = !!batch || pauseRequested || progress.stage === 'saving';
  return (
    <dialog
      ref={dialog}
      className="rs-progress"
      aria-labelledby="rs-progress-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!stopping) onPause();
      }}
    >
      <div className="rs-progress-top">
        <h1 id="rs-progress-title">日程進行</h1>
        {batch ? (
          <strong>{batch.label} 自動進行</strong>
        ) : (
          <button disabled={stopping} onClick={onPause}>
            {progress.stage === 'saving'
              ? '進行結果を保存中'
              : pauseRequested
                ? '当日終了後に停止します'
                : '当日終了後に一時停止'}
          </button>
        )}
      </div>
      {delayed && (
        <div role="alert" className="r-error">
          応答を待っています。再読込すると未保存分は失われます。
          <button onClick={() => location.reload()}>再読込して保存から復旧</button>
        </div>
      )}
      <div className="rs-progress-date">
        <time dateTime={progress.date}>{fullDate(progress.date)}</time>
        <span role="status">
          {progress.stage === 'saving'
            ? '進行結果を保存しています'
            : pauseRequested
              ? '当日の試合終了を待っています'
              : `${shortDate(progress.targetDate)}まで進行中`}
        </span>
      </div>
      <RankBoard
        league={league}
        onLeagueChange={onLeagueChange}
        board={progress.board}
        ownId={own.clubId}
        showHistory={false}
      />
      <div className="rs-progress-bottom">
        <section className="rs-skip-count" aria-label="進行状況">
          <span>日程進行</span>
          <strong>
            {progress.completedDays}
            <small> / {progress.totalDays} 日 完了</small>
          </strong>
          <progress
            aria-label="確定した進行日数"
            value={progress.completedDays}
            max={Math.max(1, progress.totalDays)}
          />
          <dl>
            <div>
              <dt>貯金</dt>
              <dd>
                {own.wins - own.losses > 0 ? '+' : ''}
                {own.wins - own.losses}
              </dd>
            </div>
            <div>
              <dt>自球団の残り試合</dt>
              <dd>{remaining}</dd>
            </div>
          </dl>
        </section>
        <section className="rs-today" aria-label="本日のカード">
          <h2>{result ? '本日の結果' : '本日のカード'}</h2>
          {match ? (
            <>
              <div className="rs-match-teams">
                {(['away', 'home'] as const).map((side) => {
                  const id = side === 'home' ? match.homeClubId : match.awayClubId;
                  const club = stars
                    ? {
                        ...c.clubs[0]!,
                        clubId: id,
                        name: id === 'stars-east' ? '東選抜' : '西選抜',
                        color: id === 'stars-east' ? '#147797' : '#974629',
                      }
                    : c.clubs.find((v) => v.clubId === id)!;
                  return (
                    <div key={side}>
                      <TeamMark club={club} />
                      <b>{club.name}</b>
                      <small>
                        {side === 'home' ? 'HOME' : 'VISITOR'}
                        {club.clubId === own.clubId && ' · 自球団'}
                      </small>
                    </div>
                  );
                })}
                <strong className="rs-score">
                  {result ? `${result.score.away} — ${result.score.home}` : 'VS'}
                </strong>
              </div>
            </>
          ) : (
            <p>
              {c.season.calendar && progress.date <= c.season.calendar.end
                ? '春季キャンプ'
                : '今日は試合がありません'}
            </p>
          )}
        </section>
        <section className="rs-result" aria-label="自球団の状況">
          <span>{stars ? 'オールスター' : own.name}</span>
          <strong>{outcome ?? (progress.stage === 'saving' ? '終了' : '進行中')}</strong>
          <p>
            {result
              ? result.winner === 'draw'
                ? '引き分け'
                : result.winner === ownSide
                  ? '勝利'
                  : '敗戦'
              : '当日の結果を待っています'}
          </p>
          <small>
            {own.wins}勝 {own.losses}敗 {own.draws}分
          </small>
        </section>
      </div>
    </dialog>
  );
}
