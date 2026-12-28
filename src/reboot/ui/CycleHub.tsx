import { useState } from 'react';
import type { Career, CareerSeason } from '../types.ts';
import { playerName } from './format.ts';
import { daysBetween } from '../management.ts';
import { springBatch, stage, starName } from '../cycle.ts';
import { annualCalendar } from '../annual-calendar.ts';
import { campRoster, growthTotal, type CampAction } from '../camp.ts';
import { CampPanel, BurstLog, burstLabel, points } from './CampPanel.tsx';
import { EventGames } from './EventGames.tsx';
import './cycle.css';
export const cycleLabels = {
  camp: '春季キャンプ',
  open: 'オープン戦',
  stars: 'オールスター',
  regular: '公式戦',
  post: 'ポストシーズン',
  offseason: 'オフシーズン',
};
const labels = {
  camp: cycleLabels.camp,
  open: cycleLabels.open,
  stars: cycleLabels.stars,
};
type Mode = keyof typeof labels;
type Shared = { c: Career; busy: boolean; advance: (days: number) => void };
const md = (d: string) => d.slice(5).replace('-', '/');
export function latestNews(c: Career) {
  const x = c.season.calendar?.awakenings.filter((v) => v.club === c.controlledClubId).at(-1);
  const today = c.season.dates[c.season.dayIndex];
  // 大会情報や達成記録を古い通知で隠さない。全件は年度別に閲覧できる。
  return x && today && daysBetween(x.date, today) <= 7
    ? burstLabel[x.kind] + '　' + playerName(c.players.find((p) => p.playerId === x.id)!)
    : '';
}
function stops(s: CareerSeason) {
  const a = s.calendar!;
  const spring = springBatch(s);
  if (spring) return [spring];
  const stars = a.games.filter((g) => g.event === 'stars');
  return [
    { label: '球宴選考日まで', date: a.breakStart },
    { label: '球宴第1戦まで', date: stars[0]!.date },
    { label: '球宴終了まで', date: stars[1]!.date },
  ]
    .map((v) => ({ ...v, days: s.dates.indexOf(v.date) - s.dayIndex + 1 }))
    .filter((v) => v.days > 0);
}
export function EventStops({
  c,
  busy,
  advance,
}: {
  c: Career;
  busy: boolean;
  advance: (days: number) => void;
}) {
  const targets = stops(c.season);
  return targets.length ? (
    <div className="an-tools cy-stops">
      {targets.slice(0, 3).map((t) => (
        <button key={t.label} disabled={busy} onClick={() => advance(t.days)}>
          {t.label} <small>{md(t.date)}</small>
        </button>
      ))}
    </div>
  ) : null;
}
export function HomeEvent({
  c,
  busy,
  advance,
  next,
  show,
}: Shared & { next: () => void; show: () => void }) {
  const s = c.season,
    a = s.calendar!,
    phase = stage(s);
  const stop = stops(s)[0];
  const club = c.controlledClubId;
  const players = campRoster(s, club);
  const training = Object.entries(a.training).filter(([id]) => players.has(id));
  const camp = phase === 'camp',
    stars = phase === 'stars';
  const games = a.games.filter((g) =>
    stars ? g.event === 'stars' : g.event === 'open' && [g.homeClubId, g.awayClubId].includes(club),
  );
  const today = games.find((g) => g.date === s.dates[s.dayIndex]);
  const name = (id: string) => (stars ? starName(id) : c.clubs.find((t) => t.clubId === id)!.name);
  const total = training.reduce((n, [, v]) => n + growthTotal(v.changes), 0);
  const title = camp
    ? s.dayIndex === 0
      ? 'キャンプ開始前'
      : 'キャンプ再開'
    : today
      ? name(today.awayClubId) + '　対　' + name(today.homeClubId)
      : stars
        ? s.dates[s.dayIndex] === a.breakStart
          ? '選抜発表日'
          : '休養日'
        : 'オープン戦　全試合自動';
  return (
    <div className="cy-hero">
      <small>
        {camp ? 'SPRING CAMP' : stars ? 'ALL-STAR GAMES' : 'EXHIBITION'}　／　
        {camp
          ? md(a.start) + ' – ' + md(a.end)
          : games.filter((g) => g.result).length + ' / ' + games.length + ' 試合終了'}
      </small>
      <h3>{title}</h3>
      <p>
        {camp
          ? '自球団 ' + players.size + '選手　成長合計 ' + points(total)
          : stars
            ? '自球団から ' +
              a.stars.filter((x) => x.club === club && !x.withdrawn).length +
              '名選出'
            : '公式戦開幕　' + md(a.opening)}
      </p>
      <button className="rh-play" disabled={busy} onClick={next}>
        {!stars ? stop?.label : today ? '今日の試合へ' : '次の日へ'} ▶
      </button>
      <div>
        <button className="rh-edit" onClick={show}>
          {camp ? '重点練習を設定' : stars ? '選出・試合結果' : '順位・個人成績'} ›
        </button>
        {stars && stop && stop.days > 1 && (
          <button className="rh-edit" disabled={busy} onClick={() => advance(stop.days)}>
            {stop.label} ›
          </button>
        )}
      </div>
    </div>
  );
}

export function HomeTimeline({ c, show, advance, busy }: Shared & { show: () => void }) {
  const s = c.season,
    a = s.calendar!,
    date = s.dates[s.dayIndex]!;
  const spring = springBatch(s);
  const rows = annualCalendar(c, s)
    .filter((x) => x.date && x.date >= date)
    .slice(0, 5);
  return (
    <div className="cy-time">
      {rows.map((x, i) => (
        <button
          key={x.label}
          disabled={busy || !!spring}
          data-next={i === 0}
          onClick={() => advance(s.dates.indexOf(x.date!) - s.dayIndex + 1)}
        >
          <time>{md(x.date!)}</time>
          <strong>{x.label}</strong>
          {!spring && <small>進行 ›</small>}
        </button>
      ))}
      <button onClick={show}>
        <b>年間行事</b>
        <span>
          成長爆発・覚醒 {a.awakenings.filter((x) => x.club === c.controlledClubId).length}件
        </span>{' '}
        ›
      </button>
    </div>
  );
}

export function CycleHub({
  c,
  busy,
  advance,
  save,
  openGame,
  openPlayer,
  annual,
  news,
}: Shared & {
  save: (a: CampAction) => void;
  openGame: (id: string) => void;
  openPlayer: (id: string) => void;
  annual: () => void;
  news: boolean;
}) {
  const phase = stage(c.season);
  const [mode, setMode] = useState<Mode>(
    phase === 'camp' || phase === 'open'
      ? 'camp'
      : c.season.dates[c.season.dayIndex] === c.season.calendar!.opening
        ? 'open'
        : 'stars',
  );
  const [year, setYear] = useState(c.season.year);
  const [own, setOwn] = useState(true);
  const all = [c.season, ...c.archives.slice().reverse()].filter((s) => s.calendar);
  const s = all.find((x) => x.year === year) ?? c.season;
  const a = s.calendar!;
  const list = a.awakenings.filter((x) => !own || x.club === c.controlledClubId);
  const live = s === c.season && s.phase === 'regular';
  return (
    <section className="an-main cy-hub">
      <nav className="an-tabs" aria-label="年間行事の切替">
        {(Object.keys(labels) as Mode[]).map((k) => (
          <button key={k} aria-pressed={k === mode} onClick={() => setMode(k)}>
            {labels[k]}
          </button>
        ))}
        <button onClick={annual}>大会・表彰 ›</button>
      </nav>
      <div className="an-tools">
        <select
          aria-label="行事の年度"
          value={year}
          onChange={(e) => setYear(Number(e.target.value))}
        >
          {all.map((x) => (
            <option key={x.year} value={x.year}>
              {x.year} 年度
            </option>
          ))}
        </select>
        <b>{live ? cycleLabels[phase] : '今季終了'}</b>
        {live && <EventStops c={c} busy={busy} advance={advance} />}
      </div>
      {!!a.awakenings.length && (
        <details className="an-personal" open={news || undefined}>
          <summary>
            成長爆発・覚醒　自球団{' '}
            {a.awakenings.filter((x) => x.club === c.controlledClubId).length}件
          </summary>
          <>
            <div className="an-tools">
              <button aria-pressed={own} onClick={() => setOwn(true)}>
                自球団
              </button>
              <button aria-pressed={!own} onClick={() => setOwn(false)}>
                全球団
              </button>
              <b>{list.length}件</b>
            </div>
            <div className="cy-news">
              {list
                .slice()
                .reverse()
                .map((x) => {
                  const p = c.players.find((p) => p.playerId === x.id)!,
                    club = c.clubs.find((t) => t.clubId === x.club)!;
                  return (
                    <article key={x.id + x.kind}>
                      <button
                        style={{ borderLeftColor: club.color }}
                        onClick={() => openPlayer(x.id)}
                      >
                        {playerName(p)}　<small>{club.name} ›</small>
                      </button>
                      <BurstLog p={p} x={x} />
                    </article>
                  );
                })}
            </div>
            {!list.length && <p className="an-hint">発生した覚醒はありません。</p>}
          </>
        </details>
      )}
      {mode === 'camp' ? (
        <CampPanel c={c} s={s} busy={busy} save={save} openPlayer={openPlayer} />
      ) : (
        <EventGames
          key={year + mode}
          event={mode}
          c={c}
          s={s}
          busy={busy}
          advance={advance}
          openGame={openGame}
          openPlayer={openPlayer}
        />
      )}
      <h3 className="an-band">年間スケジュール</h3>
      <div className="an-dates">
        {annualCalendar(c, s).map((e) => (
          <span key={e.label}>
            <small>{e.label}</small>
            <b>{e.date ? md(e.date) : '未定'}</b>
          </span>
        ))}
      </div>
    </section>
  );
}
