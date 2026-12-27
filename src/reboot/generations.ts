import { ageOn } from './age.ts';
import { recordIndex } from './records.ts';
import type { Career } from './types.ts';

export const cohortLabels = {
  young: '24歳以下',
  prime: '25〜29歳',
  veteran: '30〜34歳',
  senior: '35歳以上',
  unknownAge: '年齢未記録',
  initial: '初年度の選手',
  joined: '翌年以降の加入',
  unknownOrigin: '加入時期未記録',
} as const;
export type Cohort = keyof typeof cohortLabels;
export const ageGroups: Cohort[] = ['young', 'prime', 'veteran', 'senior', 'unknownAge'];
export const entryGroups: Cohort[] = ['initial', 'joined', 'unknownOrigin'];

const blank = () => ({ players: 0, pa: 0, outs: 0 });
export type UsageCounts = ReturnType<typeof blank>;
function emptyReport() {
  return {
    total: blank(),
    groups: Object.fromEntries(Object.keys(cohortLabels).map((key) => [key, blank()])) as Record<
      Cohort,
      UsageCounts
    >,
  };
}
function add(to: UsageCounts, counts: UsageCounts) {
  to.players += counts.players;
  to.pa += counts.pa;
  to.outs += counts.outs;
}
function byAge(age: number): Cohort {
  if (!Number.isInteger(age) || age < 0) return 'unknownAge';
  if (age < 25) return 'young';
  if (age < 30) return 'prime';
  return age < 35 ? 'veteran' : 'senior';
}
export function usagePercent(n: number, total: number) {
  return total ? (n / total) * 100 : null;
}

/** 各年度の開幕時点で分類し、確定試合の実数を加算する。通算の人数は延べ人数。 */
export function generationReports(c: Career, clubId: string) {
  const seasons = [...c.archives, c.season].sort((a, b) => a.year - b.year);
  const first = seasons.find((s) => s.year === c.rules.startYear);
  const initial = new Set(first?.rosterAtStart.map((r) => r.playerId));
  const index = recordIndex(c);
  const players = new Map(c.players.map((p) => [p.playerId, p]));
  const career = emptyReport();
  const years = seasons.map((season) => {
    const annual = emptyReport();
    const date = season.dates[0] ?? `${season.year}-${c.rules.startMonthDay}`;
    const members = new Set(season.rosterAtStart.map((r) => r.playerId));
    for (const row of index.seasons.get(season.year)!.rows.values()) {
      if (clubId !== 'all' && !row.clubIds.includes(clubId)) continue;
      const p = players.get(row.playerId);
      const age = p && p.profile.birthDate ? byAge(ageOn(p, date)) : 'unknownAge';
      const member = members.has(row.playerId) || !!row.byClub;
      const split = clubId === 'all' ? row.totals : (row.byClub?.[clubId] ?? row.totals);
      const entry: Cohort =
        !first || !member ? 'unknownOrigin' : initial.has(row.playerId) ? 'initial' : 'joined';
      const counts = {
        players: Number(member),
        pa: split.batting?.plateAppearances ?? 0,
        outs: split.pitching?.outsRecorded ?? 0,
      };
      for (const report of [annual, career]) {
        add(report.total, counts);
        add(report.groups[age], counts);
        add(report.groups[entry], counts);
      }
    }
    return { year: season.year, ...annual };
  });
  return { years, career };
}
