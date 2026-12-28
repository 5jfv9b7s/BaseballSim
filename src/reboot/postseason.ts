import { ensure } from '../engine/validation.ts';
import type { Career, CareerGame, CareerSeason } from './types.ts';
import { standings } from './stats.ts';
import { dateAfter } from './management.ts';
import { annualRules } from '../../config/reboot/annual.ts';

export type League = 'east' | 'west';
export const leagues: League[] = ['east', 'west'];
export type Stage = 'first' | 'final' | 'japan';
export interface Series {
  stage: Stage;
  league?: League;
  high: string;
  low: string;
  advantage: number;
  limit: number;
  target: number;
  winner?: string;
}
export interface Tournament {
  regularDays: number;
  league: Record<League, string[]>;
  interleague: ReturnType<typeof standings>;
  stage: Stage;
  series: Series[];
  games: CareerGame[];
  champion?: string;
  endedOn?: string;
}
export const seriesKey = (s: Series) => s.stage + '-' + (s.league ?? 'all');
export const seriesGames = (post: Tournament, s: Series) =>
  post.games.filter((g) => g.series === seriesKey(s));
export function tally(post: Tournament, s: Series) {
  let high = s.advantage,
    low = 0,
    draws = 0;
  for (const g of seriesGames(post, s)) {
    if (!g.result) continue;
    if (g.result.winner === 'draw') draws++;
    else if ((g.result.winner === 'home' ? g.homeClubId : g.awayClubId) === s.high) high++;
    else low++;
  }
  return { high, low, draws, played: high + low + draws - s.advantage };
}
export function verdict(s: Series, t: ReturnType<typeof tally>) {
  if (t.low >= s.target) return s.low;
  if (t.high >= s.target || (s.stage !== 'japan' && t.high >= t.low + s.limit - t.played))
    return s.high;
  if (s.stage !== 'japan' && t.played >= s.limit) return s.low;
}
export function makeSeries(
  stage: Stage,
  high: string,
  low: string,
  league?: League,
  rules = annualRules.postseason,
): Series {
  const limit = stage === 'first' ? rules.firstGames : stage === 'final' ? rules.finalGames : 7;
  return {
    stage,
    ...(league ? { league } : {}),
    high,
    low,
    limit,
    advantage: stage === 'final' ? rules.advantage : 0,
    target: stage === 'first' ? 2 : rules.seriesWins,
  };
}
export const japanHome = (n: number) =>
  n <= 2 || (n >= 6 && n <= 8) || (n >= 11 && (n - 11) % 4 < 2);
export const japanTravel = (n: number) => [3, 6, 9].includes(n) || (n >= 11 && n % 2 === 1);

/** 同率順位を確定。旧年度では保存した順位を使い、開幕年の最終同率だけ球団ID順。 */
export function table(c: Career, season: CareerSeason, league: League | 'inter') {
  const same = (id: string) => c.clubs.find((t) => t.clubId === id)!.leagueId;
  const inter = league === 'inter';
  const games = season.games.filter(
    (g) => g.result && (!inter || same(g.homeClubId) !== same(g.awayClubId)),
  );
  const rows = standings(c, { ...season, games }).filter((r) => inter || r.leagueId === league);
  const previous = c.archives.find((s) => s.year === season.year - 1)?.post;
  const order = inter ? previous?.interleague.map((t) => t.clubId) : previous?.league[league];
  const pct = (id: string, match: (opponent: string) => boolean) => {
    let w = 0,
      l = 0;
    for (const g of games) {
      const side = g.homeClubId === id ? 'home' : g.awayClubId === id ? 'away' : null;
      if (
        !side ||
        g.result!.winner === 'draw' ||
        !match(side === 'home' ? g.awayClubId : g.homeClubId)
      )
        continue;
      if (side === g.result!.winner) w++;
      else l++;
    }
    return w + l ? w / (w + l) : 0;
  };
  const tied = (r: (typeof rows)[number]) =>
    rows.filter((q) => q.percentage === r.percentage && q.wins === r.wins);
  const secondary = (r: (typeof rows)[number]) => {
    const ids = tied(r).map((v) => v.clubId);
    const direct = pct(r.clubId, (id) => ids.includes(id));
    return [
      inter && ids.length > 2 ? 0 : direct,
      inter ? r.runsFor - r.runsAgainst : pct(r.clubId, (id) => same(id) === league),
      -(order?.indexOf(r.clubId) ?? 0),
    ];
  };
  const ranks = new Map(rows.map((r) => [r, secondary(r)]));
  return rows.sort((a, b) => {
    const x = ranks.get(a)!,
      y = ranks.get(b)!;
    return (
      (b.percentage ?? -1) - (a.percentage ?? -1) ||
      b.wins - a.wins ||
      y[0]! - x[0]! ||
      y[1]! - x[1]! ||
      y[2]! - x[2]! ||
      a.clubId.localeCompare(b.clubId)
    );
  });
}

function schedule(s: CareerSeason, rest: number) {
  const post = s.post!;
  for (let i = 0; i <= rest; i++) s.dates.push(dateAfter(s.dates.at(-1)!, 1));
  for (const series of post.series.filter((x) => x.stage === post.stage && !x.winner)) {
    const t = tally(post, series),
      n = t.played + 1;
    const home = series.stage !== 'japan' || japanHome(n);
    const key = seriesKey(series);
    const rule =
      series.stage === 'japan'
        ? n >= 8
          ? 'decisive'
          : undefined
        : t.high >= t.low + series.limit - n
          ? 'csDrawAdvances'
          : undefined;
    post.games.push({
      gameId: s.seasonId + '-PS-' + key + '-' + n,
      date: s.dates.at(-1)!,
      series: key,
      homeClubId: home ? series.high : series.low,
      awayClubId: home ? series.low : series.high,
      recordRef: null,
      result: null,
      ...(rule ? { extraRule: rule } : {}),
    });
  }
}

/** 毎日、次の対戦カードが確定した分だけ追加。敗退した自球団に依存しない。 */
export function progressTournament(c: Career) {
  const s = c.season,
    cfg = c.annual!.postseason;
  const post = s.post;
  if (!post) {
    const league = {
      east: table(c, s, 'east').map((t) => t.clubId),
      west: table(c, s, 'west').map((t) => t.clubId),
    };
    s.post = {
      regularDays: s.dates.length,
      league,
      interleague: table(c, s, 'inter'),
      stage: 'first',
      series: leagues.map((l) => makeSeries('first', league[l][1]!, league[l][2]!, l, cfg)),
      games: [],
    };
    schedule(s, cfg.firstGap);
    return;
  }
  const current = post.series.filter((q) => q.stage === post.stage);
  for (const series of current) {
    const won = verdict(series, tally(post, series));
    if (won) series.winner = won;
  }
  if (current.some((q) => !q.winner)) {
    schedule(s, post.stage === 'japan' && japanTravel(tally(post, current[0]!).played + 1) ? 1 : 0);
  } else if (post.stage === 'first') {
    post.stage = 'final';
    for (const q of current)
      post.series.push(makeSeries('final', post.league[q.league!][0]!, q.winner!, q.league, cfg));
    schedule(s, cfg.finalGap);
  } else if (post.stage === 'final') {
    post.stage = 'japan';
    const home = s.year % 2 === 0 ? 0 : 1;
    post.series.push(
      makeSeries('japan', current[home]!.winner!, current[1 - home]!.winner!, undefined, cfg),
    );
    schedule(s, cfg.seriesGap);
  } else {
    post.champion = current[0]!.winner!;
    post.endedOn = s.dates.at(-1)!;
  }
}
export function validateTournament(s: CareerSeason) {
  const p = s.post;
  if (!p) return;
  ensure(
    p.regularDays > 0 && s.games.every((g) => g.result) && s.farmGames?.every((g) => g.result),
    '未完了の日程から大会を開始できません。',
  );
  ensure((s.phase === 'offseason') === !!p.champion, '大会の終了状態が一致しません。');
  for (const q of p.series) {
    const rows = seriesGames(p, q);
    ensure(
      q.high !== q.low &&
        rows.every(
          (g) =>
            [q.high, q.low].includes(g.homeClubId) &&
            [q.high, q.low].includes(g.awayClubId) &&
            g.homeClubId !== g.awayClubId &&
            g.date > s.dates[p.regularDays - 1]!,
        ),
      '対戦カードが一致しません。',
    );
    ensure(verdict(q, tally(p, q)) === q.winner, 'シリーズ勝者が一致しません。');
  }
  if (p.champion)
    ensure(
      p.series.at(-1)?.winner === p.champion && p.endedOn === p.games.at(-1)?.date,
      '日本一の記録が不正です。',
    );
}
