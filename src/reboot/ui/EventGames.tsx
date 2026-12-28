import { springBatch } from '../cycle.ts';
import { useMemo, useState } from 'react';
import type { Career, CareerGame, CareerSeason, CareerPlayer } from '../types.ts';
import { eventSeason } from '../events.ts';
import { competitionView } from '../competition.ts';
import { eventTeams, starName } from '../cycle.ts';
import { standings, battingAverage, era, innings } from '../stats.ts';
import { recordIndex, seasonRecords, type PlayerTotals, type RecordKind } from '../records.ts';
import { metricText, recordKindLabels, RECORD_METRICS } from '../record-metrics.ts';
import { playerName, positionLabels } from './format.ts';
import { team } from './TournamentPanel.tsx';
import { BurstLog, Changes } from './CampPanel.tsx';

type Props = {
  c: Career;
  s: CareerSeason;
  event: 'open' | 'stars';
  openGame: (id: string) => void;
  openPlayer: (id: string) => void;
  busy: boolean;
  advance: (days: number) => void;
};
const pos = (code: string) => positionLabels[code as keyof typeof positionLabels] ?? code;
const hasPlayed = (g: CareerGame, id: string) =>
  !!g.result &&
  (g.result.batting.some((b) => b.playerId === id) ||
    g.result.pitching.some((p) => p.playerId === id && p.pitches > 0));
function concise(t?: PlayerTotals) {
  if (t?.pitching) {
    const p = t.pitching;
    return (
      t.pitchingGames +
      '登板　' +
      innings(p) +
      '回　' +
      (p.wins ?? '—') +
      '勝　防 ' +
      era(p) +
      '　' +
      p.strikeouts +
      '奪三振'
    );
  }
  const b = t?.batting;
  return b
    ? b.plateAppearances +
        '打席　打率 ' +
        battingAverage(b) +
        '　' +
        b.hits +
        '安　' +
        b.homeRuns +
        '本　' +
        b.runsBattedIn +
        '点'
    : '出場記録なし';
}

export function lastLevel(c: Career, p: CareerPlayer) {
  const year = Number((p.releasedOn ?? p.retiredOn ?? '').slice(0, 4));
  const s = [c.season, ...c.archives].find((v) => v.year === (year || c.season.year));
  const log = year
    ? c.market?.log
        .filter(
          (x) => x.playerId === p.playerId && !x.to && x.lastLevel && x.date.startsWith(year + '-'),
        )
        .at(-1)
    : undefined;
  const level = year
    ? (log?.lastLevel ?? s?.calendar?.finalLevels?.[p.playerId])
    : (s?.calendar?.finalLevels?.[p.playerId] ?? c.management?.players[p.playerId]?.level);
  return level === 'first' ? '一軍' : level === 'farm' ? '二軍' : '未記録';
}
export function ExitStats({ c, p }: { c: Career; p: CareerPlayer }) {
  const index = recordIndex(c);
  const year = Number((p.releasedOn ?? p.retiredOn ?? '').slice(0, 4)) || c.season.year;
  const second = useMemo(() => recordIndex(competitionView(c, 'farm')), [c]);
  const lines = (a: typeof index) => a.seasons.get(year)?.rows.get(p.playerId)?.totals;
  return (
    <div className="cy-exit">
      <small>最終所属　{lastLevel(c, p)}</small>
      <details>
        <summary>{year}年 成績</summary>
        <p>一軍　{concise(lines(index))}</p>
        <p>二軍　{concise(lines(second))}</p>
        <p>一軍通算　{concise(index.career.get(p.playerId)?.totals)}</p>
        <p>二軍通算　{concise(second.career.get(p.playerId)?.totals)}</p>
      </details>
    </div>
  );
}
export function EventGames({ c, s, event, openGame, openPlayer, busy, advance }: Props) {
  const stars = event === 'stars';
  const a = s.calendar!;
  const [club, setClub] = useState(stars ? '' : c.controlledClubId);
  const [kind, setKind] = useState<RecordKind>('batting');
  const season = useMemo(() => eventSeason(s, event), [s, event]);
  const ranks = useMemo(() => (stars ? [] : standings(c, season)), [c, season, stars]);
  const names = useMemo(() => new Map(c.players.map((p) => [p.playerId, playerName(p)])), [c]);
  const name = (id: string) => (stars ? starName(id) : team(c, id).name);
  const games = season.games.filter((g) => !club || [g.homeClubId, g.awayClubId].includes(club));
  const rows = useMemo(() => [...seasonRecords(season).rows.values()], [season]);
  const entries = rows
    .flatMap((r) => {
      const id = r.playerId;
      const star = a.stars.find((x) => x.id === id);
      if (
        (stars && (!star || (club && star.team !== club))) ||
        (!stars && club && !r.clubIds.includes(club))
      )
        return [];
      const t = club && !stars && r.byClub ? r.byClub[club]! : r.totals;
      if (!(kind === 'fielding' ? t.fielding.length : t[kind])) return [];
      const weight =
        kind === 'batting'
          ? t.batting!.hits
          : kind === 'pitching'
            ? t.pitching!.outsRecorded
            : t.fieldingGames;
      return [{ id, t, weight }];
    })
    .sort((a, b) => b.weight - a.weight);
  const metrics = RECORD_METRICS[kind];
  return (
    <>
      <div className="an-tools">
        <select aria-label="対象チーム" value={club} onChange={(e) => setClub(e.target.value)}>
          <option value="">{stars ? '両リーグ' : '全球団'}</option>
          {(stars ? eventTeams : c.clubs.map((t) => t.clubId)).map((id) => (
            <option key={id} value={id}>
              {name(id)}
            </option>
          ))}
        </select>
        <b>
          {games.filter((g) => g.result).length} / {games.length} 試合終了
        </b>
        <small>公式戦の成績・タイトル・FA登録日数から除外</small>
      </div>
      {!stars && (
        <div className="cy-standings">
          {ranks.map((v, i) => (
            <button
              key={v.clubId}
              aria-pressed={v.clubId === club}
              onClick={() => setClub(v.clubId)}
              style={{ borderLeftColor: v.color }}
            >
              <span>{i + 1}</span>
              <strong>{v.name}</strong>
              <small>
                {v.wins}勝 {v.losses}敗 {v.draws}分
              </small>
              <b>{v.percentage?.toFixed(3) ?? '—'}</b>
            </button>
          ))}
        </div>
      )}
      <div className={stars ? 'cy-stars-games' : 'an-games'}>
        {games.map((g) => {
          const winner = a.mvp[g.gameId],
            future =
              !springBatch(c.season) && s === c.season && s.dates.indexOf(g.date) >= s.dayIndex;
          return (
            <article key={g.gameId}>
              <button
                disabled={busy || (!g.result && !future)}
                onClick={() =>
                  g.result ? openGame(g.gameId) : advance(s.dates.indexOf(g.date) - s.dayIndex + 1)
                }
              >
                <small>
                  {g.date.slice(5)}　
                  {g.result ? '試合詳細 ›' : future ? 'この日まで進行' : '自動進行'}
                </small>
                <strong>
                  {name(g.awayClubId).slice(0, stars ? 6 : 2)}　
                  <b>{g.result ? g.result.score.away + ' - ' + g.result.score.home : 'VS'}</b>　
                  {name(g.homeClubId).slice(0, stars ? 6 : 2)}
                </strong>
              </button>
              {winner && (
                <button className="cy-mvp" onClick={() => openPlayer(winner)}>
                  ★ MVP　{names.get(winner)} ›
                </button>
              )}
            </article>
          );
        })}
      </div>
      {stars && (
        <section>
          <h3 className="an-band">
            オールスター選出一覧 <small>今季一軍成績・守備位置で選考</small>
          </h3>
          {!a.stars.length ? (
            <p className="an-hint">{a.breakStart} の選考後に発表します。</p>
          ) : (
            <div className="cy-stars">
              {eventTeams
                .filter((t) => !club || club === t)
                .map((t) => (
                  <div key={t}>
                    <h3>{starName(t)}</h3>
                    {a.stars
                      .filter((x) => x.team === t)
                      .map((x) => (
                        <button
                          key={x.id}
                          onClick={() => openPlayer(x.id)}
                          style={{ borderLeftColor: team(c, x.club).color }}
                        >
                          <i>{pos(x.position)}</i>
                          <b>{names.get(x.id)}</b>
                          <small>{team(c, x.club).name.slice(0, 2)}</small>
                          <span>
                            {x.withdrawn ? '辞退' : x.replaces ? '代替' : '選出'}　
                            {season.games.filter((g) => hasPlayed(g, x.id)).length}試合
                          </span>
                          {x.replaces && <small>交代元　{names.get(x.replaces)}</small>}
                        </button>
                      ))}
                  </div>
                ))}
            </div>
          )}
        </section>
      )}
      <div className="an-tools">
        <h3>個人成績</h3>
        {(['batting', 'pitching', 'fielding'] as const).map((k) => (
          <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {recordKindLabels[k]}
          </button>
        ))}
      </div>
      {entries.length ? (
        <div className="an-scroll">
          <table>
            <thead>
              <tr>
                <th>選手</th>
                {metrics.map((m) => (
                  <th title={m.definition} key={m.key}>
                    {m.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {entries.map((row) => (
                <tr key={row.id}>
                  <th>
                    <button onClick={() => openPlayer(row.id)}>{names.get(row.id)} ›</button>
                  </th>
                  {metrics.map((m) => (
                    <td key={m.key}>{metricText(m, row.t)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="an-hint">試合終了後に集計します。</p>
      )}
    </>
  );
}
export function PlayerEvents({ c, p }: { c: Career; p: CareerPlayer }) {
  const years = [c.season, ...c.archives.slice().reverse()].filter((s) => s.calendar);
  const id = p.playerId;
  const stars = years.flatMap((s) => {
    const entry = s.calendar!.stars.find((e) => e.id === id);
    if (!entry) return [];
    const games = s.calendar!.games.filter((g) => g.event === 'stars' && hasPlayed(g, id));
    return [
      {
        entry,
        year: s.year,
        played: games.length,
        mvp: games.filter((g) => s.calendar!.mvp[g.gameId] === id).length,
        stats: seasonRecords(eventSeason(s, 'stars')).rows.get(id)?.totals,
      },
    ];
  });
  return (
    <section className="an-personal">
      <h3>
        オールスター　選出 {stars.length}回 ／ 出場 {stars.reduce((n, r) => n + r.played, 0)}試合
      </h3>
      {stars.map((x) => (
        <p key={x.year}>
          {x.year}年 {starName(x.entry.team)}　{x.entry.replaces ? '代替選出' : ''}
          {x.entry.withdrawn ? '辞退' : ''}　{x.mvp ? '★ MVP ' + x.mvp + '回' : ''}　
          {concise(x.stats)}
        </p>
      ))}
    </section>
  );
}
export function PlayerGrowth({ c, p }: { c: Career; p: CareerPlayer }) {
  const years = [c.season, ...c.archives.slice().reverse()];
  return (
    <section className="an-personal">
      <h3>キャンプと覚醒の履歴</h3>
      {years.map((s) => {
        const log = s.calendar?.training[p.playerId],
          list = s.calendar?.awakenings.filter((x) => x.id === p.playerId) ?? [];
        if (!log && !list.length) return null;
        return (
          <div key={s.year}>
            {list.map((x) => (
              <BurstLog key={x.kind} p={p} x={x} />
            ))}
            {log && (
              <details>
                <summary>
                  {s.year}年　春季キャンプ　練習 {log.days}日
                </summary>
                <Changes p={p} log={log} />
              </details>
            )}
          </div>
        );
      })}
    </section>
  );
}
