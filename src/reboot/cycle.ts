import { cycleRules } from '../../config/reboot/cycle.ts';
import { ensure } from '../engine/validation.ts';
import { dateAfter, daysBetween } from './management.ts';
import type { Career, CareerGame, CareerSeason } from './types.ts';
import type { CampPlan, TrainingDelta, Awakening } from './camp.ts';
export type Stage = 'camp' | 'open' | 'regular' | 'stars' | 'post' | 'offseason';
export type Star = {
  id: string;
  team: string;
  club: string;
  position: string;
  score: number;
  replaces?: string;
  withdrawn?: string;
};
export type Calendar = {
  start: string;
  end: string;
  opening: string;
  seasonDays: number;
  breakStart: string;
  breakEnd: string;
  games: CareerGame[];
  plans: Record<string, CampPlan>;
  training: Record<string, TrainingDelta>;
  draws: Record<string, number>;
  awakenings: Awakening[];
  stars: Star[];
  mvp: Record<string, string>;
  dh: Record<string, Record<string, number>>;
  finalLevels?: Record<string, 'first' | 'farm'>;
};
export const eventTeams = ['stars-east', 'stars-west'];
export const starName = (id: string) => (id === eventTeams[0] ? '東リーグ選抜' : '西リーグ選抜');
export function stage(s: CareerSeason, date = s.dates[s.dayIndex]): Stage {
  if (!date) return 'offseason';
  const a = s.calendar;
  if (a) {
    if (date <= a.end) return 'camp';
    if (date < a.opening) return 'open';
    if (date >= a.breakStart && date <= a.breakEnd) return 'stars';
  }
  return s.post && date > s.dates[s.post.regularDays - 1]! ? 'post' : 'regular';
}

export function startCycle(c: Career) {
  ensure(
    c.annual && c.market && !c.cycle && !c.archives.length && !c.season.dayIndex,
    '通常日程の新規開始専用です。',
  );
  c.cycle = structuredClone(cycleRules);
  addEvents(c);
}
export function addEvents(c: Career) {
  const s = c.season,
    cfg = c.cycle!,
    year = s.year + '-';
  const start = year + cfg.camp.start,
    end = year + cfg.camp.end,
    opening = s.dates[0]!;
  const seasonDays = s.dates.length;
  const breakStart = s.dates[cfg.stars.afterDays]!,
    breakEnd = dateAfter(breakStart, 3);
  for (const g of [...s.games, ...s.farmGames!])
    if (g.date >= breakStart) g.date = dateAfter(g.date, 4);
  s.dates = Array.from({ length: daysBetween(start, opening) + seasonDays + 4 }, (_, i) =>
    dateAfter(start, i),
  );
  const games: CareerGame[] = [];
  const ids = c.clubs.map((v) => v.clubId);
  for (let day = 0; day < cfg.open.games; day++) {
    const date = dateAfter(year + cfg.open.start, day + Math.floor(day / cfg.open.restEvery));
    ensure(date > end && date < opening, 'オープン戦の日程が不正です。');
    for (let j = 0; j < ids.length / 2; j++) {
      const a = ids[j]!,
        b = ids[ids.length - j - 1]!;
      const home = (day + j + s.year) % 2 === 0;
      games.push({
        gameId: s.seasonId + '-EX-' + day + '-' + j,
        event: 'open',
        date,
        homeClubId: home ? a : b,
        awayClubId: home ? b : a,
        result: null,
        recordRef: null,
      });
    }
    ids.splice(1, 0, ids.pop()!);
  }
  for (const n of [1, 2])
    games.push({
      gameId: s.seasonId + '-AS-' + n,
      event: 'stars',
      date: dateAfter(breakStart, n),
      homeClubId: eventTeams[n % 2]!,
      awayClubId: eventTeams[1 - (n % 2)]!,
      result: null,
      recordRef: null,
    });
  s.calendar = {
    start,
    end,
    opening,
    seasonDays,
    breakStart,
    breakEnd,
    games,
    plans: {},
    training: {},
    draws: {},
    awakenings: [],
    stars: [],
    mvp: {},
    dh: {},
  };
  for (const p of c.players) {
    if (!p.clubId || p.retiredOn) continue;
    const u = c.management!.players[p.playerId]!;
    // 新規生成時だけ、開幕日で初期化された調子と履歴をキャンプ開始日へ移す。
    if (u.condition.lastUpdatedOn > start) u.condition.lastUpdatedOn = start;
    const h = p.history.at(-1);
    if (h && h.year === s.year && h.date >= start) h.date = start;
    if (u.injury && u.injury.recoverOn <= start) delete u.injury;
  }
}
export function copyCalendar(a: Calendar): Calendar {
  return {
    ...a,
    games: a.games.map((g) => (g.result ? g : { ...g })),
    plans: { ...a.plans },
    training: { ...a.training },
    draws: { ...a.draws },
    awakenings: [...a.awakenings],
    stars: a.stars.map((p) => ({ ...p })),
    mvp: { ...a.mvp },
    dh: { ...a.dh },
  };
}
export function validateCycle(c: Career) {
  const s = c.season,
    a = s.calendar;
  if (!c.cycle && !a) return;
  ensure(a && c.cycle?.version === 'cycle-081-v1', '年間行事の設定が不正です。');
  ensure(
    a.start === s.dates[0] &&
      a.games.length === (c.cycle.open.games * c.clubs.length) / 2 + 2 &&
      a.games.filter((g) => g.event === 'stars').length === 2,
    '行事の日程が不正です。',
  );
  const today = s.dates[s.dayIndex];
  ensure(
    a.games.every((g) => g.event === stage(s, g.date) && !!g.result === (!today || g.date < today)),
    '行事の進行日が一致しません。',
  );
  ensure(
    [...s.games, ...s.farmGames!].every((g) => stage(s, g.date) === 'regular'),
    '行事と公式戦が重複しています。',
  );
  ensure(
    new Set(a.awakenings.map((x) => x.kind + '/' + x.id)).size === a.awakenings.length,
    '同種の覚醒が重複しています。',
  );
}

/** UIとWorkerで共通の進行境界。再開時も未消化分だけ進める。 */
export function springBatch(s: CareerSeason) {
  const a = s.calendar;
  if (!a || s.phase !== 'regular') return null;
  const phase = stage(s);
  if (phase !== 'camp' && phase !== 'open') return null;
  const camp = phase === 'camp';
  const stop = camp ? s.dates.indexOf(a.end) + 1 : s.dates.indexOf(a.opening);
  return {
    camp,
    days: stop - s.dayIndex,
    date: s.dates[stop - 1]!,
    label: camp ? 'キャンプ終了まで' : 'オープン戦終了まで',
  };
}
