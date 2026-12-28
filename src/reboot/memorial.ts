import type { Career, CareerSeason } from './types.ts';
import { recordIndex, type PlayerTotals } from './records.ts';
import { scopedRows } from './awards.ts';
import type { League } from './postseason.ts';

export const streaks = [
  '連続試合安打',
  '連続無安打',
  '連続出塁',
  '連続試合本塁打',
  '連勝',
  '連敗',
  '連続無失点',
] as const;
type Streak = (typeof streaks)[number];
type Run = { start: string; value: number };
export interface Mark extends Run {
  id: string;
  club: string;
  date: string;
  gameId: string;
  kind: string;
  group: '連続' | '1試合' | '達成';
}
export type Memory = { marks: Mark[]; carry: Record<string, Partial<Record<Streak, Run>>> };

// 公式戦進行中も直近の達成を表示。年度確定時と同じ条件で判定する。
export function feats(s: CareerSeason) {
  if (s.memory) return s.memory.marks.filter((m) => m.group === '達成');
  const marks: { id: string; date: string; kind: string; gameId: string }[] = [];
  for (const g of s.games) {
    if (!g.result) continue;
    const add = (id: string, kind: string) =>
      marks.push({ id, kind, date: g.date, gameId: g.gameId });
    for (const b of g.result.batting) {
      if (b.hits > b.doubles + b.triples + b.homeRuns && b.doubles && b.triples && b.homeRuns)
        add(b.playerId, 'サイクル安打');
    }
    for (const p of g.result.pitching) {
      if (p.noHitters) add(p.playerId, 'ノーヒットノーラン');
      if (p.perfectGames) add(p.playerId, '完全試合');
    }
  }
  return marks;
}
export const totals = (t: PlayerTotals) => ({
  安打: t.batting?.hits,
  本塁打: t.batting?.homeRuns,
  打点: t.batting?.runsBattedIn,
  盗塁: t.batting?.steals,
  得点: t.batting?.runs,
  二塁打: t.batting?.doubles,
  三塁打: t.batting?.triples,
  勝利: t.pitching?.wins,
  奪三振: t.pitching?.strikeouts,
  セーブ: t.pitching?.saves,
  ホールド: t.pitching?.holds,
  完投: t.pitching?.completeGames,
  完封: t.pitching?.shutouts,
});

/** 連続記録は選手IDで年度をまたぐ。球団は達成日所属。試合の原記録を複製せず索引だけを保存。 */
export function memorial(c: Career, s: CareerSeason): Memory {
  if (s.memory) return s.memory;
  const carry: Memory['carry'] = structuredClone(
    c.archives.find((a) => a.year === s.year - 1)?.memory?.carry ?? {},
  );
  const clubById = new Map(s.rosterAtStart.map((p) => [p.playerId, p.clubId]));
  const marks: Mark[] = [],
    leaders = new Map<string, Mark[]>();
  let i = 0;
  const moves = s.transfers ?? [];
  const milestones = feats(s);
  let next = 0;
  for (const g of s.games) {
    if (!g.result) continue;
    while (moves[i] && moves[i]!.date <= g.date) {
      const x = moves[i++]!;
      if (x.to) clubById.set(x.playerId, x.to);
      else clubById.delete(x.playerId);
    }
    const track = (id: string) => {
      const club = clubById.get(id)!;
      const state = (carry[id] ??= {});
      const save = (group: Mark['group'], kind: string, value = 1, start = g.date) => {
        if (!value) return;
        const mark = { group, id, club, kind, value, start, date: g.date, gameId: g.gameId };
        if (group === '達成') {
          marks.push(mark);
          return;
        }
        const key = club + '/' + group + '/' + kind;
        const best = leaders.get(key);
        if (!best || best[0]!.value < value) leaders.set(key, [mark]);
        else if (value === best[0]!.value && best.at(-1)!.gameId !== g.gameId) best.push(mark);
        else if (value === best[0]!.value && best.at(-1)!.id !== id) best.push(mark);
      };
      const update = (kind: Streak, amount: number) => {
        if (!amount) {
          delete state[kind];
          return;
        }
        const run = (state[kind] ??= { start: g.date, value: 0 });
        run.value += amount;
        save('連続', kind, run.value, run.start);
      };
      return { save, update };
    };
    while (milestones[next]?.gameId === g.gameId) {
      const m = milestones[next++]!;
      track(m.id).save('達成', m.kind);
    }
    for (const b of g.result.batting) {
      if (!b.plateAppearances) continue;
      const { save, update } = track(b.playerId);
      save('1試合', '安打', b.hits);
      save('1試合', '本塁打', b.homeRuns);
      save('1試合', '打点', b.runsBattedIn);
      save('1試合', '盗塁', b.steals ?? 0);

      if (b.atBats || b.sacrificeFlies) {
        update('連続試合安打', Number(!!b.hits));
        update('連続無安打', Number(!b.hits));
      }
      update('連続出塁', Number(!!(b.hits + b.walks + b.hitByPitch)));
      update('連続試合本塁打', Number(!!b.homeRuns));
    }
    for (const p of g.result.pitching) {
      if (!p.pitches) continue;
      const { save, update } = track(p.playerId);
      if (p.wins || p.losses) {
        update('連勝', p.wins ?? 0);
        update('連敗', p.losses ?? 0);
      }
      if (p.runsAllowed) {
        if (p.beforeRunOuts) update('連続無失点', p.beforeRunOuts);
        update('連続無失点', 0);
        if (p.longestClean) save('連続', '連続無失点', p.longestClean);
        if (p.afterRunOuts) update('連続無失点', p.afterRunOuts);
      } else if (p.outsRecorded) update('連続無失点', p.outsRecorded);
      save('1試合', '奪三振', p.strikeouts);
    }
  }
  return { marks: [...marks, ...[...leaders.values()].flat()], carry };
}

export function hallClass(c: Career) {
  const cfg = c.annual!.hall;
  const rows = recordIndex(c).career;
  const list = [...c.archives, c.season].flatMap((s) => s.awards ?? []);
  const inducted: { id: string; year: number; reasons: string[] }[] = [];
  for (const p of c.players) {
    if (!p.retiredOn) continue;
    const t = rows.get(p.playerId)?.totals;
    if (!t) continue;
    const a = t.pitching,
      b = t.batting;
    const stats: [string, number, number][] = [
      ['安打', b?.hits ?? 0, cfg.hits],
      ['本塁打', b?.homeRuns ?? 0, cfg.homeRuns],
      ['盗塁', b?.steals ?? 0, cfg.steals],
      ['勝', a?.wins ?? 0, cfg.wins],
      ['奪三振', a?.strikeouts ?? 0, cfg.strikeouts],
      ['セーブ', a?.saves ?? 0, cfg.saves],
      ['セーブ＋ホールド', (a?.saves ?? 0) + (a?.holds ?? 0), cfg.relief],
      ['MVP', list.filter((v) => v.title === 'MVP' && v.id === p.playerId).length, cfg.mvp],
    ];
    const reasons = stats.filter(([, n, limit]) => n >= limit).map(([key, n]) => key + ' ' + n);
    if (reasons.length)
      inducted.push({ id: p.playerId, year: Number(p.retiredOn.slice(0, 4)), reasons });
  }
  return inducted;
}

export function leaders(
  c: Career,
  seasons: CareerSeason[],
  career: boolean,
  metric: keyof ReturnType<typeof totals>,
  league?: League,
  club?: string,
) {
  const map = new Map<string, { id: string; year: number; value: number; clubIds: string[] }>();
  for (const s of seasons)
    for (const row of scopedRows(c, s, league, club)) {
      const value = totals(row.totals)[metric];
      if (!value) continue;
      const key = row.playerId + (career ? '' : '/' + s.year);
      const r = map.get(key) ?? { id: row.playerId, year: s.year, value: 0, clubIds: [] };
      r.value += value;
      for (const id of row.clubIds) if (!r.clubIds.includes(id)) r.clubIds.push(id);
      map.set(key, r);
    }
  return [...map.values()].sort((a, b) => b.value - a.value);
}
