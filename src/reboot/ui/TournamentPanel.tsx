import { useMemo, useState } from 'react';
import type { Career, CareerSeason } from '../types.ts';
import {
  seriesKey,
  tally,
  seriesGames,
  leagues,
  table,
  type Stage,
  type Series,
} from '../postseason.ts';
import { seasonRecords, type RecordKind } from '../records.ts';
import { RECORD_METRICS, metricText, recordKindLabels } from '../record-metrics.ts';
import { annualCalendar } from '../annual-calendar.ts';
import './annual.css';

export const stageName = { first: 'CS ファースト', final: 'CS ファイナル', japan: '日本シリーズ' };
export const lg = { east: '東', west: '西' };
export const team = (c: Career, id: string) => c.clubs.find((t) => t.clubId === id)!;
type Props = {
  c: Career;
  s: CareerSeason;
  busy: boolean;
  advance: (days: number) => void;
  openGame: (id: string) => void;
  openPlayer: (id: string) => void;
  winter: () => void;
};

export function SeriesStats({
  c,
  s,
  series,
  openPlayer,
}: Pick<Props, 'c' | 's' | 'openPlayer'> & { series: Series }) {
  const [kind, setKind] = useState<RecordKind>('batting');
  const [filter, setFilter] = useState('');
  const games = seriesGames(s.post!, series);
  const rows = useMemo(() => {
    const { summary, ...season } = s;
    return Array.from(
      seasonRecords({ ...season, games: seriesGames(s.post!, series) }).rows.values(),
    );
  }, [s, series]);
  const metrics = RECORD_METRICS[kind];
  // 球団の所属リストは重複排除される。出戻り・オフの移籍があるため対戦時の成績から所属を読む。
  const teamOf = (r: (typeof rows)[number]) =>
    r.clubIds.find((id) => {
      const t = r.byClub?.[id] ?? r.totals;
      return t.batting || t.pitching || t.fielding.length;
    })!;
  const active = rows
    .filter(
      (r) =>
        (!filter || teamOf(r) === filter) &&
        (kind === 'fielding' ? r.totals.fielding.length : !!r.totals[kind]),
    )
    .sort((a, b) =>
      kind === 'pitching'
        ? (b.totals.pitching?.outsRecorded ?? 0) - (a.totals.pitching?.outsRecorded ?? 0)
        : (b.totals.batting?.hits ?? 0) - (a.totals.batting?.hits ?? 0),
    );
  return (
    <section className="an-series">
      <div className="an-tools">
        <h3>シリーズ個人成績</h3>
        {(['batting', 'pitching', 'fielding'] as const).map((k) => (
          <button key={k} aria-pressed={k === kind} onClick={() => setKind(k)}>
            {recordKindLabels[k]}
          </button>
        ))}
        <select
          aria-label="シリーズの球団"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="">両球団</option>
          {[series.high, series.low].map((id) => (
            <option key={id} value={id}>
              {team(c, id).name}
            </option>
          ))}
        </select>
      </div>
      {games.some((g) => g.result) ? (
        <div className="an-scroll">
          <table>
            <thead>
              <tr>
                <th>選手</th>
                <th>球団</th>
                {metrics.map((m) => (
                  <th key={m.key} title={m.definition}>
                    {m.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {active.map((r) => (
                <tr key={r.playerId}>
                  <th>
                    <button onClick={() => openPlayer(r.playerId)}>{r.name}</button>
                  </th>
                  <td>{team(c, teamOf(r)).name}</td>
                  {metrics.map((m) => (
                    <td key={m.key}>{metricText(m, r.totals)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="an-hint">第1戦の終了後に成績を表示します。</p>
      )}
    </section>
  );
}

export function TournamentPanel({ c, s, busy, advance, openGame, openPlayer, winter }: Props) {
  const post = s.post;
  const [chosen, set] = useState('');
  const current = s === c.season;
  const date = s.dates[s.dayIndex];
  const live = post && !post.champion;
  const upcoming = post?.games.find((g) => !g.result);
  const latest =
    post?.series.find(
      (q) => !q.winner && (q.high === c.controlledClubId || q.low === c.controlledClubId),
    ) ??
    post?.series.find((q) => !q.winner) ??
    post?.series.at(-1);
  const selected = post?.series.find((q) => seriesKey(q) === chosen) ?? latest;
  const gap = upcoming ? s.dates.indexOf(upcoming.date) - s.dayIndex + 1 : 1;
  const label = post?.champion
    ? '日本一　' + team(c, post.champion).name
    : post
      ? stageName[post.stage]
      : 'リーグ上位3球団が出場';
  const seed = (level: Stage, i: number) => {
    const ids = table(c, s, leagues[i]!)
      .slice(0, 3)
      .map((row) => row.clubId);
    return level === 'japan'
      ? ['東 CS勝者', '西 CS勝者']
      : level === 'first'
        ? ids.slice(1).map((id) => team(c, id).name)
        : [team(c, ids[0]!).name, 'ファースト勝者'];
  };
  function match(stage: Stage, i: number) {
    const series = post?.series.find(
      (q) => q.stage === stage && (stage === 'japan' || q.league === leagues[i]),
    );
    const scores = post && series ? tally(post, series) : null;
    const key = series ? seriesKey(series) : '';
    const names = series ? [team(c, series.high).name, team(c, series.low).name] : seed(stage, i);
    return (
      <button
        type="button"
        className="an-pair"
        key={i}
        disabled={!series}
        aria-pressed={!!series && series === selected}
        onClick={() => set(key)}
      >
        <small>
          {stage === 'japan' ? '日本一決定戦' : lg[leagues[i]!] + 'リーグ'}　
          {series?.winner ? '決着' : scores ? scores.played + '試合終了' : post ? '未決定' : '暫定'}
        </small>
        {names.map((name, j) => {
          const id = series && (j ? series.low : series.high);
          return (
            <span className="an-team" key={j} data-win={!!id && series?.winner === id}>
              <i style={{ background: id ? team(c, id).color : undefined }} />
              <b>
                {name}
                {stage === 'final' && !j && <em>＋1</em>}
              </b>
              <strong>{scores ? (j ? scores.low : scores.high) : '―'}</strong>
            </span>
          );
        })}
      </button>
    );
  }
  return (
    <section className="an-tournament">
      <div className="an-hero">
        <div>
          <small>POSTSEASON　／　{s.year}</small>
          <h2>{label}</h2>
          <span>
            {live && date
              ? date + '　' + (upcoming?.date === date ? '試合日' : '移動・休養日')
              : post?.endedOn
                ? post.endedOn + '　全日程終了'
                : '公式戦終了後に組み合わせを確定'}
          </span>
        </div>
        {current && live && (
          <div className="an-tools">
            <button className="an-primary" disabled={busy} onClick={() => advance(gap)}>
              次の試合まで進む ▶
            </button>
            <button disabled={busy} onClick={() => advance(366)}>
              日本一決定まで
            </button>
          </div>
        )}
        {current && post?.champion && (
          <button className="an-primary" disabled={busy} onClick={winter}>
            来季の準備へ進む ▶
          </button>
        )}
      </div>
      <div className="an-tree">
        {(['first', 'final', 'japan'] as const).map((stage, i) => (
          <section key={stage} className={'an-column an-' + stage}>
            <h3>
              <span>0{i + 1}</span> {stageName[stage]}
              <small>{['2勝先取', '4勝先取・＋1込', '4勝先取'][i]}</small>
            </h3>
            <div>
              {match(stage, 0)}
              {i < 2 && match(stage, 1)}
            </div>
          </section>
        ))}
      </div>
      {post && selected ? (
        <>
          <div className="an-scores">
            <div className="an-tools">
              <h3>
                {selected.league ? lg[selected.league] + 'リーグ　' : ''}
                {stageName[selected.stage]}
              </h3>
              <span>
                {tally(post, selected).draws}分　
                {selected.stage === 'japan' ? '第8戦以降は延長無制限' : '同勝数なら上位球団が進出'}
              </span>
              <button disabled={selected === latest} onClick={() => set('')}>
                最新の対戦へ
              </button>
            </div>
            <div className="an-games">
              {seriesGames(post, selected).map((g, i) => (
                <button
                  key={g.gameId}
                  disabled={busy || !g.result}
                  onClick={() => openGame(g.gameId)}
                >
                  <span>
                    第{i + 1}戦　{g.date.slice(5).replace('-', '/')}
                  </span>
                  <b>
                    {team(c, g.awayClubId).name.slice(0, 2)}{' '}
                    <strong>
                      {g.result ? g.result.score.away + ' - ' + g.result.score.home : 'VS'}
                    </strong>{' '}
                    {team(c, g.homeClubId).name.slice(0, 2)}
                  </b>
                  <small>{g.result ? '試合詳細 ›' : '開催予定'}</small>
                </button>
              ))}
            </div>
          </div>
          <SeriesStats
            key={seriesKey(selected)}
            c={c}
            s={s}
            series={selected}
            openPlayer={openPlayer}
          />
        </>
      ) : (
        <p className="an-hint">
          現在の順位を使った対戦予想です。ファーストとファイナルは上位球団の本拠地で開催します。
        </p>
      )}
    </section>
  );
}
export function AnnualDates({ c, s }: { c: Career; s: CareerSeason }) {
  const rows = annualCalendar(c, s);
  return (
    <div className="an-dates">
      {rows.map(({ label, date }) => (
        <span key={label + date}>
          <small>{label}</small>
          <b>{date?.slice(5).replace('-', '/') ?? '未定'}</b>
        </span>
      ))}
    </div>
  );
}
