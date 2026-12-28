import type { Career, CareerSeason, Competition } from './types.ts';

export function allGames(s: CareerSeason) {
  return s.farmGames
    ? [...s.games, ...s.farmGames, ...(s.calendar?.games ?? []), ...(s.post?.games ?? [])]
    : s.games;
}

// 読み取り専用の表示用。両軍の年度・通算を同じ集計関数で別々に計算する。
const farmViews = new WeakMap<Career, Career>();
export function competitionView(c: Career, level: Competition): Career {
  if (level === 'first' || !c.season.farmGames) return c;
  const cached = farmViews.get(c);
  if (cached) return cached;
  const project = (s: CareerSeason) => ({ ...s, games: s.farmGames ?? [] });
  const view = { ...c, season: project(c.season), archives: c.archives.map(project) };
  farmViews.set(c, view);
  return view;
}
