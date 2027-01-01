import { report } from '../advanced.ts';
import { measureText } from './Advanced.tsx';
import { useMemo, useState } from 'react';
import type { Career, CareerPlayer, CareerSeason } from '../types.ts';
import { COMMON_ABILITIES, type CommonAbilityCode } from '../../players/abilities.ts';
import { ageOn } from '../age.ts';
import { emptyTotals, merge, type PlayerTotals } from '../records.ts';
import { seasons, lines, selection, ratio, type Period, type Scope } from '../analysis.ts';
import { Table, Bars, fmt, avg, pct, type Cell } from './AnalysisCharts.tsx';
import { clubName } from './PitchPanel.tsx';
import { playerName, positionLabels } from './format.ts';

type Props = { c: Career; period: Period; level: Scope; p: CareerPlayer };
const value = (n: number | null) => (n == null ? '—' : Number(n.toFixed(3)));
const start = (s: CareerSeason) => s.calendar?.opening ?? s.dates[0]!;
const rate = (t?: PlayerTotals) => (t?.batting ? ratio(t.batting.hits, t.batting.atBats) : null);
const era = (t?: PlayerTotals) =>
  t?.pitching ? ratio(27 * t.pitching.earnedRuns, t.pitching.outsRecorded) : null;
const salary = (p: CareerPlayer, y: number) => {
  const d = p.contracts.filter((x) => x.year === y).at(-1);
  return d ? d.salaryYen / 10000 : null;
};
const ability = (s: CareerSeason, p: CareerPlayer, k: CommonAbilityCode, live: CareerSeason) => {
  const h = p.history.filter((x) => x.year === s.year).at(-1);
  if (s === live && (h || p.clubId)) return p.abilities[k].valueMilli / 1000;
  return h ? h.abilities[k] / 1000 : null;
};
const leagueRows = (ss: CareerSeason[], level: Scope, clubs: string[]) => {
  const totals = new Map<string, PlayerTotals>();
  for (const s of ss)
    for (const [id, r] of lines(s, level).rows) {
      const team = level === 'stars' ? s.calendar?.stars.find((x) => x.id === id)?.club : null;
      const ids = team ? [team] : r.clubIds;
      const t = totals.get(id) ?? emptyTotals();
      for (const club of ids)
        if (clubs.includes(club)) {
          merge(t, r.byClub?.[club] ?? r.totals);
          totals.set(id, t);
          if (!r.byClub) break;
        }
    }
  return totals;
};
function metrics(t?: PlayerTotals): Cell[] {
  const b = t?.batting,
    p = t?.pitching;
  return [
    avg(rate(t)),
    b?.atBats,
    b?.hits,
    b?.homeRuns,
    b?.runsBattedIn,
    b?.steals,
    fmt(era(t)),
    p?.outsRecorded,
    p?.strikeouts,
    p?.walks,
    p?.wins,
    p?.saves,
  ];
}
const head = [
  '打率',
  '打数',
  '安打',
  '本',
  '打点',
  '盗塁',
  '防御率',
  '投球アウト',
  '奪三振',
  '四球（投）',
  '勝',
  'S',
];
export function Comparison({ c, p, period, level }: Props) {
  const extra = level === 'first' || level === 'farm' ? report(c, period, level) : null;
  const advanced = extra ? ['WAR', 'wRC+', 'FIP', 'BsR', 'OAA相当'] : [];
  const [peers, setPeers] = useState<string[]>([]);
  const [query, search] = useState('');
  const [metric, change] = useState(p.pitches.length ? '防御率' : '打率');
  const [code, select] = useState<CommonAbilityCode>(
    p.pitches.length ? 'pitching.quickDelivery' : 'batting.contactVsRight',
  );
  const [age, setAge] = useState(0);
  const [league, setLeague] = useState(
    c.clubs.find((x) => x.clubId === (p.clubId ?? p.memberships.at(-1)?.clubId))?.leagueId ?? 'all',
  );
  const selected = [
    p,
    ...peers
      .filter((id) => id !== p.playerId)
      .flatMap((id) => c.players.filter((x) => x.playerId === id)),
  ];
  const all = seasons(c, 'career');
  const ss = seasons(c, period);
  const everyone = useMemo(
    () =>
      leagueRows(
        ss,
        level,
        c.clubs.map((x) => x.clubId),
      ),
    [c, period, level],
  );
  const pool = useMemo(
    () =>
      leagueRows(
        ss,
        level,
        c.clubs.filter((x) => league === 'all' || x.leagueId === league).map((x) => x.clubId),
      ),
    [c, period, level, league],
  );
  const get = (t?: PlayerTotals) =>
    metric === '防御率'
      ? era(t)
      : metric === '打率'
        ? rate(t)
        : metric === '本塁打'
          ? (t?.batting?.homeRuns ?? null)
          : (t?.pitching?.strikeouts ?? null);
  const val = [...pool.values()].flatMap((t) => {
    const v = get(t);
    return v == null ? [] : [v];
  });
  const sum = emptyTotals();
  for (const t of pool.values()) merge(sum, t);
  const mean =
    metric === '打率' || metric === '防御率'
      ? get(sum)
      : ratio(
          val.reduce((a, b) => a + b, 0),
          val.length,
        );
  const percent = (n: number | null) =>
    n == null
      ? null
      : ratio(
          val.filter((x) => (metric === '防御率' ? x > n : x < n)).length +
            val.filter((x) => x === n).length / 2,
          val.length,
        );
  const options = c.players.filter(
    (x) =>
      !selected.includes(x) &&
      [playerName(x), x.playerId, clubName(c, x.clubId ?? '')].some((t) =>
        t.replaceAll(' ', '').includes(query.replaceAll(' ', '')),
      ),
  );
  const history = selected.flatMap((q) =>
    all.flatMap((s) => {
      const t = lines(s, level).rows.get(q.playerId)?.totals;
      if (
        !s.rosterAtStart.some((r) => r.playerId === q.playerId) &&
        !t?.batting &&
        !t?.pitching &&
        !q.history.some((x) => x.year === s.year)
      )
        return [];
      return [
        {
          q,
          s,
          t,
          age: ageOn(q, start(s)),
          n: get(t),
          a: ability(s, q, code, c.season),
          salary: salary(q, s.year),
        },
      ];
    }),
  );
  const ages = [...new Set(history.map((x) => x.age))].sort((a, b) => a - b);
  const series = history.filter((x) => !age || age === x.age);
  const year = ss.at(-1)!.year;
  const label = (x: (typeof history)[number]) => x.s.year + ' ' + playerName(x.q);
  const names = (ids: string[]) => ids.map((id) => clubName(c, id)).join('・') || '—';
  const events: Cell[][] = [];
  for (const q of selected) {
    const id = q.playerId,
      n = playerName(q);
    if (q.draft.year != null)
      events.push([n, q.draft.year, 'ドラフト', q.draft.round ? q.draft.round + '巡' : '—']);
    for (const h of q.memberships)
      events.push([n, h.fromYear + '〜' + (h.untilYear ?? ''), '所属', clubName(c, h.clubId)]);
    for (const m of c.market?.log.filter((x) => x.playerId === id) ?? [])
      events.push([
        n,
        m.date,
        {
          trade: 'トレード',
          free: '再契約',
          fa: 'FA',
          release: '自由契約',
          retire: '引退',
          compensation: '人的補償',
          foreign: '外国人獲得',
        }[m.reason],
        (m.from ? clubName(c, m.from) : '—') + ' → ' + (m.to ? clubName(c, m.to) : '—'),
      ]);
    for (const s of all) {
      for (const a of s.awards ?? [])
        if (a.id === id) events.push([n, s.year, '表彰', a.title + ' ' + (a.position ?? '')]);
      for (const a of s.memory?.marks ?? [])
        if (a.id === id && a.group === '達成') events.push([n, a.date, '達成', a.kind]);
    }
  }
  return (
    <>
      <div className="dx-tools">
        <input
          aria-label="比較選手検索"
          placeholder="選手名・球団で検索"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <select
          disabled={peers.length >= 3}
          value=""
          aria-label="比較選手追加"
          onChange={(e) => {
            if (e.target.value) setPeers([...peers, e.target.value]);
            search('');
          }}
        >
          <option value="">＋ 比較選手を追加</option>
          {options.map((x) => (
            <option key={x.playerId} value={x.playerId}>
              {playerName(x)} ／ {x.clubId ? clubName(c, x.clubId) : '退団'}　
              {positionLabels[x.profile.primaryPosition]}
            </option>
          ))}
        </select>
        {selected.slice(1).map((q) => (
          <button key={q.playerId} onClick={() => setPeers(peers.filter((i) => i !== q.playerId))}>
            {playerName(q)} ×
          </button>
        ))}
      </div>
      <Table
        title="選手比較"
        head={['選手', ...advanced, ...head]}
        rows={selected.map((q) => [
          playerName(q),
          ...advanced.map((k) =>
            measureText(k, extra?.find((t) => t.id === q.playerId)?.values[k]),
          ),
          ...metrics(everyone.get(q.playerId)),
        ])}
      />
      <div className="dx-tools">
        <select aria-label="比較する指標" value={metric} onChange={(e) => change(e.target.value)}>
          {['打率', '本塁打', '防御率', '奪三振'].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <select
          aria-label="基準リーグ"
          value={league}
          onChange={(e) => setLeague(e.target.value as typeof league)}
        >
          <option value="all">全体</option>
          <option value="east">東リーグ</option>
          <option value="west">西リーグ</option>
        </select>
      </div>
      <Bars
        title={metric + '　パーセンタイル'}
        unit="上位ほど100に近い"
        items={selected.map((q) => {
          const n = percent(get(everyone.get(q.playerId)));
          return [playerName(q), n == null ? null : n * 100];
        })}
      />
      <Table
        title={'比較母集団　' + val.length + '人'}
        head={['選手', metric, '基準平均', '百分位']}
        rows={selected.map((q) => {
          const x = get(everyone.get(q.playerId));
          return [playerName(q), value(x), value(mean), pct(percent(x))];
        })}
      />
      <Bars
        title={year + '年　' + COMMON_ABILITIES[code]}
        items={selected.map((q) => [playerName(q), ability(ss.at(-1)!, q, code, c.season)])}
      />
      <Table
        title={
          year + '年　能力比較（' + (year === c.season.year ? '現在値' : '年度内最終記録') + '）'
        }
        head={['能力', ...selected.map(playerName)]}
        rows={Object.entries(COMMON_ABILITIES).map(([k, v]) => [
          v,
          ...selected.map((q) => value(ability(ss.at(-1)!, q, k as CommonAbilityCode, c.season))),
        ])}
        choose={(i) => select(Object.keys(COMMON_ABILITIES)[i] as CommonAbilityCode)}
      />
      <div className="dx-tools">
        <select aria-label="比較年齢" value={age} onChange={(e) => setAge(Number(e.target.value))}>
          <option value={0}>全年齢</option>
          {ages.map((v) => (
            <option key={v} value={v}>
              {v}歳時
            </option>
          ))}
        </select>
        <select
          aria-label="能力推移"
          value={code}
          onChange={(e) => select(e.target.value as CommonAbilityCode)}
        >
          {Object.entries(COMMON_ABILITIES).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      <Table
        title={metric + '　キャリアハイ（全年度）'}
        head={['選手', '年度', metric, '打数', '投球アウト']}
        rows={selected.map((q) => {
          const x = history
            .filter((v) => v.q === q && v.n != null)
            .sort((a, b) => (metric === '防御率' ? 1 : -1) * (a.n! - b.n!))[0];
          return [
            playerName(q),
            x?.s.year,
            value(x?.n ?? null),
            x?.t?.batting?.atBats,
            x?.t?.pitching?.outsRecorded,
          ];
        })}
      />
      <Table
        title="年度別・同年齢時点　全履歴"
        head={['選手', '年度', '開幕年齢', '所属', COMMON_ABILITIES[code], '年俸 万円', ...head]}
        rows={series.map((x) => [
          playerName(x.q),
          x.s.year,
          x.age,
          names(lines(x.s, level).rows.get(x.q.playerId)?.clubIds ?? []),
          value(x.a),
          x.salary,
          ...metrics(x.t),
        ])}
      />
      <div className="dx-pair">
        <Bars
          title={COMMON_ABILITIES[code] + '　年別推移'}
          items={series.map((x) => [label(x), x.a])}
        />
        <Bars title="年俸推移" unit="万円" items={series.map((x) => [label(x), x.salary])} />
      </div>
      <Table
        title="球団歴・ドラフト・移籍・表彰・達成"
        head={['選手', '時期', '区分', '内容']}
        rows={events}
      />
    </>
  );
}
export function Clubs({ c, period, level }: Props) {
  const [club, choose] = useState(c.controlledClubId);
  const [code, select] = useState<CommonAbilityCode>('batting.contactVsRight');
  const players = new Map(c.players.map((x) => [x.playerId, x]));
  const season = seasons(c, period).at(-1)!;
  const positions = Object.keys(positionLabels) as (keyof typeof positionLabels)[];
  const roster = (s: CareerSeason, id: string) =>
    s.rosterAtStart.filter((v) => v.clubId === id).flatMap((x) => players.get(x.playerId) ?? []);
  const info = c.clubs.map((t) => {
    const group = roster(season, t.clubId);
    const ages = group.map((p) => ageOn(p, start(season)));
    return [
      t.name,
      group.length,
      fmt(
        ratio(
          ages.reduce((n, v) => n + v, 0),
          ages.length,
        ),
        1,
      ),
      ...[0, 25, 30, 35].map(
        (n, i) =>
          ages.filter((a) => a >= n && a < (i === 3 ? Infinity : n === 0 ? 25 : n + 5)).length,
      ),
      ...positions.map((k) => group.filter((p) => p.profile.primaryPosition === k).length),
    ];
  });
  const years = seasons(c, 'career').map((s) => {
    const r = roster(s, club);
    const games = selection(s, level).games.filter(
      (g) => g.result && (g.homeClubId === club || g.awayClubId === club),
    );
    const w = games.filter(
      (g) => g.result!.winner === (g.homeClubId === club ? 'home' : 'away'),
    ).length;
    const totals = emptyTotals();
    for (const t of leagueRows([s], level, [club]).values()) merge(totals, t);
    const values = r.flatMap((p) => {
      const x = p.history.find((v) => v.year === s.year && v.reason !== 'seasonEnd');
      return x ? [x.abilities[code] / 1000] : [];
    });
    return {
      year: s.year,
      n: r.length,
      w,
      g: games.length,
      t: totals,
      a: ratio(
        values.reduce((n, x) => n + x, 0),
        values.length,
      ),
      sample: values.length,
    };
  });
  return (
    <>
      <Table
        title={season.year + '年　期首名簿・開幕年齢'}
        head={[
          '球団',
          '選手',
          '平均歳',
          '〜24',
          '25–29',
          '30–34',
          '35〜',
          ...positions.map((k) => positionLabels[k]),
        ]}
        rows={info}
        selected={c.clubs.findIndex((x) => x.clubId === club)}
        choose={(i) => choose(c.clubs[i]!.clubId)}
      />
      <div className="dx-tools">
        <select aria-label="戦力推移球団" value={club} onChange={(e) => choose(e.target.value)}>
          {c.clubs.map((x) => (
            <option key={x.clubId} value={x.clubId}>
              {x.name}
            </option>
          ))}
        </select>
        <select
          aria-label="球団の平均能力"
          value={code}
          onChange={(e) => select(e.target.value as CommonAbilityCode)}
        >
          {Object.entries(COMMON_ABILITIES).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      <div className="dx-pair">
        <Bars title="期首平均　選択能力" items={years.map((x) => [String(x.year), x.a])} />
        <Bars title="チーム打率" items={years.map((x) => [String(x.year), rate(x.t)])} />
      </div>
      <Table
        title={'球団別戦力推移 ／ ' + clubName(c, club)}
        head={['年度', '期首人数', '能力標本', '能力平均', '試合', '勝', ...head]}
        rows={years.map((x) => [
          x.year,
          x.n,
          x.sample,
          value(x.a),
          level === 'stars' ? null : x.g,
          level === 'stars' ? null : x.w,
          ...metrics(x.t),
        ])}
      />
    </>
  );
}
