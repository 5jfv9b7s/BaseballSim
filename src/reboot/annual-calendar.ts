import { springBatch } from './cycle.ts';
import { winterDates } from './service.ts';
import type { Career, CareerSeason } from './types.ts';

type OptionalEvent = { kind: 'camp' | 'exhibition' | 'allStar'; date: string };
const specialLabels = { camp: '春季キャンプ', exhibition: 'オープン戦', allStar: 'オールスター' };
type CalendarEntry = { label: string; date?: string | undefined };

function interleagueDates(c: Career, s: CareerSeason) {
  const league = new Map(c.clubs.map((t) => [t.clubId, t.leagueId]));
  const inter = s.games.filter((g) => league.get(g.homeClubId) !== league.get(g.awayClubId));
  return { first: inter[0]?.date, last: inter.at(-1)?.date };
}

export function scheduleStops(c: Career) {
  const s = c.season;
  if (s.phase !== 'regular' || s.post) return [];
  const spring = springBatch(s);
  if (spring) return [spring];

  const stops: { label: string; date: string; days: number }[] = [];
  const add = (label: string, endIndex: number) => {
    const date = s.dates[endIndex];
    if (date && endIndex >= s.dayIndex) {
      stops.push({ label, date, days: endIndex - s.dayIndex + 1 });
    }
  };

  // 進行は指定日を含む。初戦は残し、最終戦は消化して止める。
  const { first, last } = interleagueDates(c, s);
  if (first) add('交流戦前', s.dates.indexOf(first) - 1);
  if (last) add('交流戦後', s.dates.indexOf(last));

  if (s.calendar) {
    const stars = s.calendar.games.filter((g) => g.event === 'stars');
    add('球宴選考日まで', s.dates.indexOf(s.calendar.breakStart));
    add('球宴第1戦まで', s.dates.indexOf(stars[0]!.date));
    add('球宴終了まで', s.dates.indexOf(stars[1]!.date));
  }
  return stops;
}

// 行事を加えても一軍の消化試合数・FA登録日数・日次成長の母数を変更しない。
export function annualCalendar(c: Career, s: CareerSeason, extras: readonly OptionalEvent[] = []) {
  const dates = s.post?.champion && c.market ? winterDates({ ...c, season: s }) : undefined;
  const inter = interleagueDates(c, s);
  const firstGame = (stage: string) =>
    s.post?.games.find((g) => g.series?.startsWith(stage + '-'))?.date;
  const entries: CalendarEntry[] = [
    ...(s.calendar
      ? [
          { label: '春季キャンプ開始', date: s.calendar.start },
          { label: 'キャンプ終了', date: s.calendar.end },
          { label: 'オープン戦開幕', date: s.calendar.games[0]?.date },
          {
            label: 'オープン戦最終戦',
            date: s.calendar.games.filter((x) => x.event === 'open').at(-1)?.date,
          },
          { label: '球宴選考', date: s.calendar.breakStart },
          ...s.calendar.games
            .filter((x) => x.event === 'stars')
            .map((g, i) => ({ label: 'オールスター第' + (i + 1) + '戦', date: g.date })),
        ]
      : []),
    { label: '開幕', date: s.calendar?.opening ?? s.dates[0] },
    { label: '交流戦開幕', date: inter.first },
    { label: '交流戦最終戦', date: inter.last },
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
