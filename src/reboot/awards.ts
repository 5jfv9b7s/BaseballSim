import type { Career, CareerSeason } from './types.ts';
import { leagues, type League } from './postseason.ts';
import {
  emptyTotals,
  merge,
  recordIndex,
  seasonRecords,
  type PlayerTotals,
  type PlayerRecord,
} from './records.ts';
import { farmQuota } from '../../config/reboot/annual.ts';
import { standings } from './stats.ts';

export type Award = {
  title: string;
  league: League;
  club: string;
  id: string;
  position?: string;
  value: number;
  detail: string;
  stats: PlayerTotals;
  games: number;
  winPct: number;
};

export function gamesFor(row: PlayerRecord, games: Map<string, number>) {
  // 移籍しても規定数は二重加算しない。消化数が違えば所属した球団の最大を用いる。
  return Math.max(0, ...row.clubIds.map((id) => games.get(id) ?? 0));
}
export function qualify(c: Career, n: number, level: 'first' | 'farm' = 'first') {
  if (level === 'farm')
    return { pa: Math.round(n * farmQuota.pa), outs: Math.round(n * farmQuota.innings * 3) };
  const q = c.annual!.qualifying;
  return { pa: Math.round(n * q.pa), outs: n * q.outs };
}

export function scopedRows(c: Career, s: CareerSeason, league?: League, club?: string) {
  const rows = recordIndex(c).seasons.get(s.year)?.rows ?? seasonRecords(s).rows;
  return [...rows.values()].flatMap((row) => {
    if (!league && !club) return [row];
    const clubIds = row.clubIds.filter(
      (id) =>
        (!club || id === club) &&
        (!league || c.clubs.find((t) => t.clubId === id)?.leagueId === league),
    );
    if (!clubIds.length) return [];
    const totals = emptyTotals();
    for (const id of clubIds) merge(totals, row.byClub?.[id] ?? row.totals);
    return [{ ...row, clubIds, totals }];
  });
}
export function awardSeason(c: Career): Award[] {
  const s = c.season,
    config = c.annual!,
    rule = config.awards;
  const ranks = standings(c, s);
  const games = new Map(ranks.map((r) => [r.clubId, r.games]));
  const players = new Map(c.players.map((p) => [p.playerId, p]));
  const awards: Award[] = [];
  const prior = new Map<string, { ab: number; outs: number }>();
  for (const old of c.archives) {
    for (const row of recordIndex(c).seasons.get(old.year)!.rows.values()) {
      const n = prior.get(row.playerId) ?? { ab: 0, outs: 0 };
      n.ab += row.totals.batting?.atBats ?? 0;
      n.outs += row.totals.pitching?.outsRecorded ?? 0;
      prior.set(row.playerId, n);
    }
  }
  for (const league of leagues) {
    const pool = scopedRows(c, s, league)
      .filter((row) => row.totals.batting?.plateAppearances || row.totals.pitchingGames)
      .map((row) => {
        const stats = row.totals,
          b = stats.batting,
          p = stats.pitching,
          id = row.playerId;
        const appearances = (club: string) => {
          const t = row.byClub?.[club] ?? stats;
          return (t.batting?.plateAppearances ?? 0) + (t.pitching?.outsRecorded ?? 0);
        };
        const club = row.clubIds.slice().sort((a, b) => appearances(b) - appearances(a))[0]!;
        const winPct = ranks.find((r) => r.clubId === club)?.percentage ?? 0;
        const count = gamesFor(row, games),
          q = qualify(c, count);
        const bat = rule.batting,
          arm = rule.pitching,
          glove = rule.defense;
        const offense = b
          ? bat.hit * b.hits +
            bat.totalBase * (b.hits + b.doubles + b.triples * 2 + b.homeRuns * 3) +
            bat.walk * (b.walks + b.hitByPitch) +
            bat.run * b.runs +
            bat.rbi * b.runsBattedIn +
            bat.steal * (b.steals ?? 0) -
            bat.caught * (b.caughtStealing ?? 0) -
            bat.out * (b.atBats - b.hits)
          : 0;
        const pitching = p
          ? arm.out * p.outsRecorded -
            arm.earned * p.earnedRuns +
            arm.strikeout * p.strikeouts +
            arm.win * (p.wins ?? 0) +
            arm.save * (p.saves ?? 0) +
            arm.hold * (p.holds ?? 0)
          : 0;
        const defense = stats.fielding.map((f) => ({
          position: f.position as string,
          games: f.gamesAtPosition,
          score:
            glove.putout * f.putouts +
            glove.assist * f.assists +
            glove.double * f.doublePlayParticipations +
            glove.out * f.fieldingOuts -
            glove.error * (f.errors ?? 0),
        }));
        const field = defense.reduce((n, v) => n + v.score, 0);
        const score =
          (offense + pitching + field * rule.defenseShare) * (1 + winPct * rule.winningShare);
        const player = players.get(id)!;
        const history = prior.get(id);
        const rookie =
          player.draft.origin !== 'international' &&
          player.profile.firstProYear != null &&
          s.year - player.profile.firstProYear >= 0 &&
          s.year - player.profile.firstProYear < rule.rookieYears &&
          (history?.ab ?? 0) <= rule.rookieAtBats &&
          (history?.outs ?? 0) <= rule.rookieOuts &&
          !c.archives.some((old) => old.awards?.some((a) => a.id === id && a.title === '新人王'));
        return {
          id,
          club,
          stats,
          games: count,
          winPct,
          b,
          p,
          score,
          rookie,
          offense,
          pitching,
          defense,
          qualBat: !!b && b.plateAppearances >= q.pa,
          qualPit: !!p && p.outsRecorded >= q.outs,
        };
      });
    type Row = (typeof pool)[number];
    const pick = (
      title: string,
      metric: (r: Row) => number | null,
      detail: string,
      options: { min?: boolean; single?: boolean; position?: string; pool?: Row[] } = {},
    ) => {
      const entries = (options.pool ?? pool)
        .map((r) => ({ r, value: metric(r) }))
        .filter(
          (e): e is { r: Row; value: number } => e.value !== null && Number.isFinite(e.value),
        );
      entries.sort(
        (x, y) => (options.min ? 1 : -1) * (x.value - y.value) || x.r.id.localeCompare(y.r.id),
      );
      const best = entries[0];
      if (!best) return;
      for (const { r, value } of entries) {
        if (value !== best.value) break;
        const { id, club, stats, winPct, games } = r;
        awards.push({
          league,
          id,
          club,
          title,
          value,
          stats,
          detail,
          winPct,
          games,
          ...(options.position ? { position: options.position } : {}),
        });
        if (options.single) break;
      }
      return best.r.id;
    };
    pick('首位打者', (r) => (r.qualBat ? r.b!.hits / r.b!.atBats : null), '打率');
    pick(
      '最高出塁率',
      (r) =>
        r.qualBat ? (r.b!.hits + r.b!.walks + r.b!.hitByPitch) / r.b!.plateAppearances : null,
      '出塁率',
    );
    pick('最多安打', (r) => r.b?.hits || null, '安打');
    pick('本塁打王', (r) => r.b?.homeRuns || null, '本塁打');
    pick('打点王', (r) => r.b?.runsBattedIn || null, '打点');
    pick('盗塁王', (r) => r.b?.steals || null, '盗塁');
    pick(
      '最優秀防御率',
      (r) => (r.qualPit ? (27 * r.p!.earnedRuns) / r.p!.outsRecorded : null),
      '防御率',
      { min: true },
    );
    pick('最多勝', (r) => r.p?.wins || null, '勝利');
    pick(
      '勝率第一位',
      (r) =>
        r.p?.wins && r.p.wins >= config.qualifying.winPctWins
          ? r.p.wins / (r.p.wins + r.p.losses!)
          : null,
      '勝率',
    );
    pick('最多奪三振', (r) => r.p?.strikeouts || null, '奪三振');
    pick('最多セーブ', (r) => r.p?.saves || null, 'セーブ');
    pick(
      '最優秀中継ぎ',
      (r) =>
        r.p?.holds !== undefined && r.p.starts! < r.stats.pitchingGames
          ? r.p.holds + (r.p.reliefWins ?? 0) || null
          : null,
      'HP',
    );
    pick('MVP', (r) => r.score, '打撃・投球・守備・チーム勝率', { single: true });
    pick('新人王', (r) => (r.rookie ? r.score : null), '新人の実績・チーム勝率', { single: true });
    for (const title of ['ベストナイン', 'ゴールデングラブ']) {
      const used = new Set<string>();
      for (const position of ['P', 'C', '1B', '2B', '3B', 'SS', 'OF', 'OF', 'OF']) {
        const field = (r: Row) =>
          r.defense.filter((v) =>
            position === 'OF' ? ['LF', 'CF', 'RF'].includes(v.position) : v.position === position,
          );
        const byPosition = pool.filter((r) => !used.has(r.id) && field(r).length);
        const eligible = byPosition.filter(
          (r) =>
            field(r).reduce((n, v) => n + v.games, 0) >=
            r.games * (position === 'P' ? rule.pitcherAppearances : rule.minimumPositionShare),
        );
        const id = pick(
          title,
          (r) => {
            const score = field(r).reduce((n, v) => n + v.score, 0);
            return title === 'ゴールデングラブ'
              ? score
              : r.offense + r.pitching + score * rule.defenseShare;
          },
          title === 'ゴールデングラブ' ? '守備回・刺殺・補殺・併殺・失策' : '打撃・投球・守備',
          { position, single: true, pool: eligible.length ? eligible : byPosition },
        );
        if (id) used.add(id);
      }
      if (title === 'ベストナイン' && s.calendar && c.cycle) {
        const counts = (r: Row) =>
          Object.entries(s.calendar!.dh).reduce(
            (n, [club, rows]) =>
              n +
              (c.clubs.find((t) => t.clubId === club)?.leagueId === league ? (rows[r.id] ?? 0) : 0),
            0,
          );
        const dh = pool.filter((r) => !used.has(r.id) && counts(r) > 0);
        const eligible = dh.filter((r) => counts(r) >= r.games * c.cycle!.dhMinShare);
        const id = pick(title, (r) => r.offense, 'DH先発・打撃実績', {
          position: 'DH',
          single: true,
          pool: eligible.length ? eligible : dh,
        });
        if (id)
          awards.at(-1)!.detail =
            'DH先発' + counts(pool.find((r) => r.id === id)!) + '試合・打撃実績';
      }
    }
  }
  return awards;
}
