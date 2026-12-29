import { Crest } from './ClubControls.tsx';
import { useState } from 'react';
import type { Career, CareerSeason } from '../types.ts';
import './pennant-calendar.css';

/** 通常日程は月単位に表示。対戦は自球団だけ、休養日も日付進行の対象にする。 */
export function PennantCalendar({
  c,
  season,
  disabled,
  busy,
  onAdvanceTo,
  onOpenGame,
}: {
  c: Career;
  season: CareerSeason;
  disabled: boolean;
  busy: boolean;
  onAdvanceTo: (days: number) => void;
  onOpenGame: (id: string) => void;
}) {
  const [choice, setChoice] = useState<string | null>(null);
  const months = [...new Set(season.dates.map((d) => d.slice(0, 7)))];
  const today =
    season.year === c.season.year
      ? (c.season.dates[c.season.dayIndex] ?? c.season.dates.at(-1)!)
      : season.dates[0]!;
  const month = choice ?? today.slice(0, 7),
    index = months.indexOf(month);
  const [year, m] = month.split('-').map(Number) as [number, number];
  const first = new Date(`${month}-01T00:00:00Z`);
  const offset = (first.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const firstTeam = season.farmGames !== season.games;
  const ownGames = [
    ...season.games,
    ...(firstTeam ? [...(season.calendar?.games ?? []), ...(season.post?.games ?? [])] : []),
  ].filter(
    (g) =>
      g.event === 'stars' ||
      g.homeClubId === c.controlledClubId ||
      g.awayClubId === c.controlledClubId,
  );
  return (
    <section className="rc-calendar" aria-label="自球団の月間日程">
      <div className="rc-month">
        <button
          aria-label="前月"
          disabled={index <= 0}
          onClick={() => setChoice(months[index - 1]!)}
        >
          ‹
        </button>
        <label>
          表示月
          <select
            aria-label="日程の表示月"
            value={month}
            onChange={(e) => setChoice(e.target.value)}
          >
            {months.map((v) => (
              <option key={v} value={v}>
                {Number(v.slice(0, 4))}年{Number(v.slice(5))}月
              </option>
            ))}
          </select>
        </label>
        <button
          aria-label="翌月"
          disabled={index >= months.length - 1}
          onClick={() => setChoice(months[index + 1]!)}
        >
          ›
        </button>
        <button onClick={() => setChoice(null)}>現在日</button>
      </div>
      <div className="rc-days">
        {['月', '火', '水', '木', '金', '土', '日'].map((d) => (
          <span className="rc-weekday" key={d}>
            {d}
          </span>
        ))}
        {Array.from({ length: offset }, (_, i) => (
          <span className="rc-blank" key={`blank-${i}`} aria-hidden="true" />
        ))}
        {Array.from({ length: days }, (_, i) => {
          const date = `${month}-${String(i + 1).padStart(2, '0')}`;
          const day = season.dates.indexOf(date),
            game = ownGames.find((g) => g.date === date);
          const stars = game?.event === 'stars';
          const own = stars
            ? 'stars-' + c.clubs.find((t) => t.clubId === c.controlledClubId)!.leagueId
            : c.controlledClubId;
          const side = game?.homeClubId === own ? 'home' : 'away';
          const camp =
            season.calendar && date >= season.calendar.start && date <= season.calendar.end;
          const label = camp
            ? '春季キャンプ'
            : date === season.calendar?.breakStart
              ? '球宴選考'
              : day >= 0
                ? '休養日'
                : '日程外';
          const opponent = stars
            ? { name: '球宴' }
            : game
              ? c.clubs.find(
                  (v) => v.clubId === (side === 'home' ? game.awayClubId : game.homeClubId),
                )!
              : null;
          const done =
            !!game?.result || (day >= 0 && (season.phase === 'offseason' || day < season.dayIndex));
          const symbol = game?.result
            ? game.result.winner === 'draw'
              ? '△'
              : game.result.winner === side
                ? '〇'
                : '✕'
            : null;
          const canAdvance = day >= 0 && !done && c.season.year === season.year && !disabled;
          return (
            <button
              key={date}
              disabled={busy || (!game?.result && !canAdvance)}
              data-done={done}
              data-today={date === today}
              aria-label={`${date} ${opponent?.name ?? label} ${symbol ?? ''}`}
              onClick={() =>
                game?.result ? onOpenGame(game.gameId) : onAdvanceTo(day - c.season.dayIndex + 1)
              }
            >
              <time dateTime={date}>{i + 1}</time>
              <span title={opponent?.name}>
                {opponent && 'clubId' in opponent ? (
                  <Crest club={opponent} />
                ) : (
                  (opponent?.name.slice(0, 2) ?? (day >= 0 ? label.slice(0, 2) : '—'))
                )}
              </span>
              <strong>{symbol ?? (game ? '－' : '')}</strong>
              <small>
                {game?.event === 'open'
                  ? 'ＯＰ'
                  : stars
                    ? '選抜'
                    : camp
                      ? '練習'
                      : game
                        ? side === 'home'
                          ? '主催'
                          : '遠征'
                        : ''}
              </small>
            </button>
          );
        })}
      </div>
      <p className="rp-model-note">
        〇 勝利 · ✕ 敗戦 · △
        引分　未完了の日付はその日を含めて進行、結果がある日は試合詳細を開きます。
      </p>
    </section>
  );
}
