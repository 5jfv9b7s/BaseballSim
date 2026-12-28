import { winterDates } from './service.ts';
import type { Career, CareerSeason } from './types.ts';

type OptionalEvent = { kind: 'camp' | 'exhibition' | 'allStar'; date: string };
const specialLabels = { camp: '春季キャンプ', exhibition: 'オープン戦', allStar: 'オールスター' };
type CalendarEntry = { label: string; date?: string | undefined };

// 行事を加えても一軍の消化試合数・FA登録日数・日次成長の母数を変更しない。
export function annualCalendar(c: Career, s: CareerSeason, extras: readonly OptionalEvent[] = []) {
  const dates = s.post?.champion && c.market ? winterDates({ ...c, season: s }) : undefined;
  const league = new Map(c.clubs.map((t) => [t.clubId, t.leagueId]));
  const inter = s.games.filter((g) => league.get(g.homeClubId) !== league.get(g.awayClubId));
  const firstGame = (stage: string) =>
    s.post?.games.find((g) => g.series?.startsWith(stage + '-'))?.date;
  const entries: CalendarEntry[] = [
    { label: '開幕', date: s.dates[0] },
    { label: '交流戦開幕', date: inter[0]?.date },
    { label: '交流戦最終戦', date: inter.at(-1)?.date },
    { label: '公式戦終了', date: s.dates[(s.post?.regularDays ?? s.dates.length) - 1] },
    { label: 'CS ファースト', date: firstGame('first') },
    { label: 'CS ファイナル', date: firstGame('final') },
    { label: '日本シリーズ', date: firstGame('japan') },
    { label: '日本一・年間表彰', date: s.post?.endedOn },
    { label: 'FA宣言期限', date: dates?.declareBy },
    { label: 'FA公示', date: dates?.notice },
    { label: 'FA交渉解禁', date: dates?.open },
    { label: 'FA交渉締切', date: dates?.close },
    { label: '契約更改期限', date: dates?.renew },
    ...extras.map((e) => ({ label: specialLabels[e.kind], date: e.date })),
  ];
  return entries.sort((a, b) => (a.date ?? '未定').localeCompare(b.date ?? '未定', 'en'));
}
