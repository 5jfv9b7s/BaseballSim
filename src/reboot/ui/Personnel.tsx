import { createContext, useContext, useState, type ReactNode } from 'react';
import type { Career, CareerPlayer } from '../types.ts';
import { recordIndex, type PlayerTotals } from '../records.ts';
import { compareMetric, metricText, RECORD_METRICS, type RecordMetric } from '../record-metrics.ts';
import { competitionView } from '../competition.ts';
import { assessment, salary } from '../transfers.ts';
import { currentDate } from '../management.ts';
import { Choices } from './ClubControls.tsx';
import { lastLevel } from './EventGames.tsx';
import {
  playerAge,
  playerName,
  positionLabels,
  salaryText,
  battingHandLabel,
  throwingHandLabel,
} from './format.ts';
import { PositionBadge } from './PlayerPlate.tsx';
import './personnel.css';
import { report } from '../advanced.ts';
import { measureText } from './Advanced.tsx';

const games: RecordMetric = {
  key: 'games',
  label: '試合',
  definition: '先発と途中出場の合計',
  unit: '試合',
  value: (t) => {
    const b = t.batting;
    return b?.starts == null || b.substitutions == null ? null : b.starts + b.substitutions;
  },
};
const metrics = {
  batting: [
    games,
    ...RECORD_METRICS.batting.filter((m) =>
      ['pa', 'avg', 'hits', 'hr', 'rbi', 'steals', 'obp', 'slg', 'ops'].includes(m.key),
    ),
  ],
  pitching: RECORD_METRICS.pitching.filter((m) =>
    [
      'appearances',
      'pstarts',
      'ip',
      'wins',
      'losses',
      'saves',
      'holds',
      'era',
      'strikeouts',
      'walks',
      'whip',
    ].includes(m.key),
  ),
};
function useResults(c: Career) {
  const [period, setPeriod] = useState('current'),
    [level, setLevel] = useState('first');
  const years = [c.season.year, ...c.archives.map((s) => s.year).reverse()];
  const year = period === 'current' ? c.season.year : Number(period);
  const idx = recordIndex(competitionView(c, level === 'farm' ? 'farm' : 'first'));
  const rows = period === 'all' ? idx.career : idx.seasons.get(year)?.rows;
  const controls = (
    <div className="rw-period">
      {c.season.farmGames && (
        <Choices
          label="公式戦区分"
          options={[
            ['first', '一軍'],
            ['farm', '二軍'],
          ]}
          value={level}
          change={setLevel}
        />
      )}
      <Choices
        label="記録期間"
        options={[
          ['current', c.season.year + '年'],
          ...(years.length > 1 ? [[String(years[1]), years[1] + '年'] as const] : []),
          ['all', '通算'],
        ]}
        value={period}
        change={setPeriod}
      />
      {years.length > 2 && (
        <select
          aria-label="過年度の公式戦"
          value={years.slice(2).includes(year) ? period : ''}
          onChange={(e) => setPeriod(e.target.value)}
        >
          <option disabled value="">
            過年度
          </option>
          {years.slice(2).map((y) => (
            <option key={y} value={y}>
              {y}年
            </option>
          ))}
        </select>
      )}
    </div>
  );
  const valuation = (p: CareerPlayer) =>
    report(c, period === 'all' ? 'career' : year, level === 'farm' ? 'farm' : 'first').find(
      (v) => v.id === p.playerId,
    )?.values;
  return { controls, valuation, totals: (p: CareerPlayer) => rows?.get(p.playerId)?.totals };
}
const RosterResults = createContext<ReturnType<typeof useResults> | null>(null);
function delta(p: CareerPlayer) {
  const a = p.history.filter((h) => h.reason !== 'seasonEnd').at(-1);
  if (!a) return null;
  return (
    Object.entries(a.abilities).reduce(
      (n, [k, v]) => n + p.abilities[k as keyof typeof p.abilities].valueMilli - v,
      0,
    ) / 1000
  );
}
const signed = (n: number) => (n > 0 ? '↑ +' : n < 0 ? '↓ ' : '') + n;
const show = (m: RecordMetric, t?: PlayerTotals) => (t ? metricText(m, t) : '—');
export function QuickStats({ c, p, other }: { c: Career; p: CareerPlayer; other?: CareerPlayer }) {
  const local = useResults(c);
  const { controls, totals, valuation } = useContext(RosterResults) ?? local;
  return (
    <section className="rw-mini" aria-label="個人成績">
      {controls}
      {[p, ...(other && other.playerId !== p.playerId ? [other] : [])].map((q) => {
        const t = totals(q),
          arm = q.profile.primaryPosition === 'P';
        return (
          <div key={q.playerId}>
            <b>
              <PositionBadge position={q.profile.primaryPosition} /> {playerName(q)}
            </b>
            <div className="rw-metrics" aria-label="主要指標">
              {['WAR', 'wRC+', 'FIP', 'BsR'].map((k) => (
                <span key={k}>
                  <small>{k}</small>
                  {measureText(k, valuation(q)?.[k])}
                </span>
              ))}
            </div>
            {(arm ? (['pitching', 'batting'] as const) : (['batting', 'pitching'] as const)).map(
              (kind) => (
                <div
                  className="rw-metrics"
                  key={kind}
                  aria-label={kind === 'batting' ? '打撃' : '投球'}
                >
                  {metrics[kind].map((m) => (
                    <span key={m.key} title={m.definition}>
                      <small>{m.label}</small>
                      {show(m, t)}
                    </span>
                  ))}
                </div>
              ),
            )}
          </div>
        );
      })}
    </section>
  );
}
type Column = {
  name: string;
  value: (p: CareerPlayer) => number | string | null;
  cell?: (p: CareerPlayer) => ReactNode;
};
export function Personnel({
  c,
  items,
  selected,
  select,
  action,
  renew = false,
  detail,
  flag,
}: {
  c: Career;
  items: CareerPlayer[];
  selected: string;
  select: (id: string) => void;
  action?: (p: CareerPlayer) => ReactNode;
  renew?: boolean;
  detail: ReactNode;
  flag?: (p: CareerPlayer) => string;
}) {
  const [category, setCategory] = useState('batting'),
    [name, sort] = useState(''),
    [asc, flip] = useState(false);
  const [focus, setFocus] = useState(false),
    [query, search] = useState(''),
    [pos, filter] = useState('');
  const results = useResults(c);
  const { controls, totals } = results;
  const age = (p: CareerPlayer) => playerAge(p, currentDate(c));
  const pay = (p: CareerPlayer) => salary(p);
  const estimate = (p: CareerPlayer) => assessment(c, p).recommended;
  const change = (p: CareerPlayer) => estimate(p) - pay(p);
  const rate = (p: CareerPlayer) => (pay(p) ? (change(p) / pay(p)) * 100 : null);
  const columns: Column[] = [
    {
      name: '選手',
      value: playerName,
      cell: (p) => (
        <button
          aria-pressed={selected === p.playerId}
          onClick={() => {
            select(p.playerId);
            setFocus(true);
          }}
        >
          <PositionBadge position={p.profile.primaryPosition} />
          {playerName(p)}
        </button>
      ),
    },
    { name: '年齢', value: age },
    { name: '年俸', value: pay, cell: (p) => salaryText(pay(p)) },
    ...(renew
      ? [
          { name: '査定額', value: estimate, cell: (p: CareerPlayer) => salaryText(estimate(p)) },
          {
            name: '増減',
            value: change,
            cell: (p: CareerPlayer) => (
              <b data-up={Math.sign(change(p))}>{signed(change(p) / 10000)}</b>
            ),
          },
          {
            name: '増減率',
            value: rate,
            cell: (p: CareerPlayer) =>
              rate(p) === null ? '—' : signed(Number(rate(p)!.toFixed(1))) + '%',
          },
        ]
      : []),
    { name: '所属', value: (p) => lastLevel(c, p) },
    {
      name: '投打',
      value: (p) => throwingHandLabel(p.throwingHand) + battingHandLabel(p.battingHand),
    },
    {
      name: '成長計',
      value: delta,
      cell: (p) => (delta(p) === null ? '—' : signed(Number(delta(p)!.toFixed(2)))),
    },
    {
      name: '対右ミート',
      value: (p) => Math.floor(p.abilities['batting.contactVsRight'].valueMilli / 1000),
    },
    {
      name: '対右パワー',
      value: (p) => Math.floor(p.abilities['batting.powerVsRight'].valueMilli / 1000),
    },
    {
      name: 'スタミナ',
      value: (p) => Math.floor(p.abilities['physical.stamina'].valueMilli / 1000),
    },
    ...['WAR', 'wRC+', 'FIP'].map((k) => ({
      name: k,
      value: (p: CareerPlayer) => results.valuation(p)?.[k] ?? null,
      cell: (p: CareerPlayer) => measureText(k, results.valuation(p)?.[k]),
    })),
    ...metrics[category === 'batting' ? 'batting' : 'pitching'].map((m) => ({
      name: m.label,
      value: (p: CareerPlayer) => {
        const t = totals(p);
        return t ? m.value(t) : null;
      },
      cell: (p: CareerPlayer) => show(m, totals(p)),
    })),
  ];
  // 横スクロール前にも年俸と主な実績を比較できるようにする。
  const head = renew ? 6 : 3;
  const keys = category === 'batting' ? ['打率', '本塁打', '打点'] : ['防御率', '勝', '奪三振'];
  columns.splice(
    head,
    0,
    ...keys.flatMap((key) => {
      const i = columns.findIndex((col) => col.name === key);
      return i < 0 ? [] : columns.splice(i, 1);
    }),
  );
  const current = columns.find((v) => v.name === name);
  const list = items.filter(
    (p) =>
      (!pos || p.profile.primaryPosition === pos) &&
      playerName(p).replaceAll(' ', '').includes(query.trim().replaceAll(' ', '')),
  );
  if (current)
    list.sort((a, b) => {
      const x = current.value(a),
        y = current.value(b);
      return typeof x === 'string' || typeof y === 'string'
        ? String(x).localeCompare(String(y), 'ja') * (asc ? 1 : -1)
        : compareMetric(x, y, asc);
    });
  return (
    <div className="rw-desk" data-focus={focus}>
      <section className="rw-roster">
        <div className="rw-period">
          <input
            type="search"
            placeholder="選手を検索"
            aria-label="選手を検索"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <select aria-label="登録位置" value={pos} onChange={(e) => filter(e.target.value)}>
            <option value="">全位置</option>
            {Object.entries(positionLabels).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          <Choices
            label="表示成績"
            value={category}
            options={[
              ['batting', '打撃'],
              ['pitching', '投球'],
            ]}
            change={(v) => {
              sort('');
              setCategory(v);
            }}
          />
          <small>{list.length}人・万円</small>
        </div>
        {controls}
        <div className="rw-scroller">
          <table>
            <thead>
              <tr>
                {columns.map((v, i) => (
                  <th
                    key={v.name}
                    aria-sort={name === v.name ? (asc ? 'ascending' : 'descending') : 'none'}
                  >
                    <button
                      onClick={() => {
                        sort(v.name);
                        flip(v.name === name ? !asc : false);
                      }}
                    >
                      {v.name}
                      {name === v.name ? (asc ? ' ↑' : ' ↓') : ' ↕'}
                    </button>
                    {!i && action ? '　処遇' : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.playerId} data-state={flag?.(p)} data-current={p.playerId === selected}>
                  {columns.map((v, i) => (
                    <td key={v.name}>
                      {v.cell ? v.cell(p) : (v.value(p) ?? '—')}
                      {!i && action?.(p)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <small>成長計は直近の初期・入団・年度更新時からの22能力の増減合計</small>
      </section>
      <aside>
        <button className="rw-back" onClick={() => setFocus(false)}>
          ‹ 選手一覧
        </button>
        <RosterResults.Provider value={results}>{detail}</RosterResults.Provider>
      </aside>
    </div>
  );
}
