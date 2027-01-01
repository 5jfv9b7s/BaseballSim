import { useState, useEffect, useRef } from 'react';
import type { Career, Competition, CareerSeason } from '../types.ts';
import type { RecordPeriod } from '../records.ts';
import { report, installTracking, hasTracking, clearMetrics } from '../advanced.ts';
import { Crest } from './ClubControls.tsx';
import { downloadCSV } from './AnalysisCharts.tsx';
import './advanced.css';

const groups = {
  総合: [
    'WAR',
    '野手WAR',
    '投手WAR',
    '失点WAR',
    'WAA',
    'RAR',
    '打撃得点',
    '走塁得点',
    '守備得点',
    '位置補正',
    '投球得点',
    '代替水準',
  ],
  打撃: ['wRC+', '打席', 'OPS+', 'wOBA', 'wRAA', 'ISO', 'BABIP', 'BB%', 'K%'],
  投球: ['FIP', 'WHIP', 'xFIP', 'ERA+', 'ERA-', 'FIP-', 'K-BB%', 'QS%', 'HQS%', 'LOB%'],
  守備: [
    'OAA相当',
    'UZR相当',
    '守備機会',
    'フレーム',
    'ブロック',
    ...['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'].map((p) => p + '抑止'),
  ],
  走塁: ['BsR', 'wSB', 'UBR相当', '盗塁企図率', '進塁率'],
  打球: ['xwOBA', '打球数', '速度', '角度', 'Barrel%', 'HardHit%', 'xBA', 'xSLG'],
  勝負: ['WPA', 'RE24', 'LI', '投WPA', '投LI'],
};
type Group = keyof typeof groups;
const low = (k: string) => ['K%', 'FIP', 'WHIP', 'xFIP', 'ERA-', 'FIP-'].includes(k);
export function measureText(k: string, x: number | null | undefined) {
  if (x == null || !Number.isFinite(x)) return '—';
  const digits = ['打席', '打球数', '守備機会'].includes(k)
    ? 0
    : ['wOBA', 'xBA', 'xSLG', 'xwOBA', 'ISO', 'BABIP', 'ピタゴラス勝率', 'WPA', '投WPA'].includes(k)
      ? 3
      : k.endsWith('%') || k.endsWith('率')
        ? 1
        : 2;
  return x.toFixed(digits) + (k.endsWith('%') || ['進塁率', '盗塁企図率'].includes(k) ? '%' : '');
}
function Help() {
  return (
    <details className="rm-help">
      <summary>指標の読み方・ゲーム内の計算方法</summary>
      <dl>
        <dt>総合　勝と得点</dt>
        <dd>
          野手は打撃・走塁・守備・位置補正、投手はリーグ防御率とFIPの差を得点換算。平均比を勝数に直した値がWAA、代替水準分を加えた得点がRAR、同じく勝数がWAR。失点WARは投手WARの別計算で、合計には含みません。
        </dd>
        <dt>打撃</dt>
        <dd>
          OPS+とwRC+は100がリーグ水準。wOBAは四死球と安打を種類別に加重、wRAAは平均との差を得点換算。ISOは長打率−打率。BABIPは本塁打を除くインプレー打率。BB%・K%は打席比。
        </dd>
        <dt>投球</dt>
        <dd>
          WHIPは1回当たりの安打と四球。FIPは本塁打、四死球、奪三振から防御率尺度に換算。xFIPは飛球当たり本塁打をリーグ水準に置換。ERA+は大きいほど、ERA−・FIP−は小さいほど良好。QSとHQSは先発の6回3自責以内、7回2自責以内。LOB%は残塁率の近似、K-BB%は対戦打者比。
        </dd>
        <dt>守備・走塁</dt>
        <dd>
          同じ守備位置・打球種・到達難度の平均と比べたアウト差がOAA相当、得点換算がUZR相当。守備機会は本塁打を除く担当打球数。フレーム・ブロックは中立捕手との差。BsRは盗塁得点wSBと安打時の追加進塁UBR相当の合計。企図率は走れる投球、進塁率は追加進塁可能な安打が分母。
        </dd>
        <dt>打球・勝負</dt>
        <dd>
          速度はkm/h、角度は度。HardHitは95mph以上、Barrelは98mph以上で角度帯に入る強打。x系は速度と角度からの期待値。WPAは勝率の変化、RE24は塁・アウト別の期待得点変化と実得点、LIは勝率の動きやすさ。投は投手視点。
        </dd>
        <dt>対象</dt>
        <dd>
          ゲーム内の公式戦を年度・リーグ別に集計。WAR・期待値・守備・走塁・勝率モデルは独自近似。球場効果の補正なし。本拠地PF相当はホームと遠征の1試合平均総得点比×100。ピタゴラス勝率は得失点を1.83乗。未取得・分母なしは
          —。
        </dd>
      </dl>
    </details>
  );
}
type Props = { c: Career; period: RecordPeriod; level: Competition };
function Restore({
  c,
  level,
  season,
  done,
}: {
  c: Career;
  level: Competition;
  season: CareerSeason;
  done: () => void;
}) {
  const [status, set] = useState('');
  const worker = useRef<Worker | null>(null);
  function stop() {
    worker.current?.terminate();
    worker.current = null;
  }
  useEffect(() => stop, [season, level]);
  if (hasTracking(season, level)) return null;
  const refs = (level === 'first' ? season.games : (season.farmGames ?? []))
    .filter((g) => g.result)
    .map((g) => ({ id: g.gameId, ref: g.recordRef }));
  if (!refs.length) return null;
  function start() {
    if (worker.current) {
      stop();
      set('中断しました');
      return;
    }
    const w = new Worker(new URL('../tracking-worker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    set('0 / ' + refs.length);
    w.onmessage = ({ data }) => {
      if (w !== worker.current) return;
      if (data.progress) {
        set(data.progress + ' / ' + refs.length);
        return;
      }
      stop();
      if (data.error) {
        set(data.error);
        return;
      }
      installTracking(season, level, data.book);
      clearMetrics(c);
      done();
    };
    w.onerror = () => {
      stop();
      set('再集計できませんでした');
    };
    w.postMessage({ refs, careerId: c.careerId, clubs: c.clubs, level });
  }
  return (
    <div className="rm-recover">
      <button onClick={start} disabled={refs.some((x) => !x.ref)}>
        {worker.current ? '中断' : season.year + '年の保存済み原記録から再集計'}
      </button>
      <small role="status">{status || '記録のある項目のみ。この画面用の一時集計です。'}</small>
    </div>
  );
}
function MeasureGroups({ group, change }: { group: Group; change: (x: Group) => void }) {
  return (
    <div className="rm-groups">
      {(Object.keys(groups) as Group[]).map((k) => (
        <button key={k} aria-pressed={k === group} onClick={() => change(k)}>
          {k}
        </button>
      ))}
    </div>
  );
}
export function Ranking({
  c,
  period,
  level,
  team,
  league,
  club,
  showPlayer,
}: Props & { team: boolean; league: string; club: string; showPlayer: (id: string) => void }) {
  const [group, setGroup] = useState<Group>('総合');
  const [sort, setSort] = useState({ k: 'WAR', asc: false });
  const [page, turn] = useState(0);
  const [term, search] = useState('');
  const [, refresh] = useState(0);
  const season = [...c.archives, c.season].find((s) => s.year === period);
  const keys =
    team && group === '総合'
      ? ['WAR', 'ピタゴラス勝率', '本拠地PF相当', ...groups.総合.slice(1)]
      : groups[group];
  const all = report(c, period, level, team, league, club).filter(
    (r) => r.name.includes(term.trim()) && keys.some((k) => r.values[k] != null),
  );
  const rows = all.sort((a, b) => {
    const x = a.values[sort.k],
      y = b.values[sort.k];
    return x == null
      ? y == null
        ? 0
        : 1
      : y == null
        ? -1
        : (sort.asc ? x - y : y - x) || a.name.localeCompare(b.name, 'ja');
  });
  const start = Math.min(Math.max(0, Math.floor((rows.length - 1) / 32)), page) * 32;
  const max = Math.max(0.001, ...rows.map((x) => Math.abs(x.values[sort.k] ?? 0)));
  const clubs = new Map(c.clubs.map((t) => [t.clubId, t]));
  const heading = team ? '球団' : '選手';
  return (
    <section className="rm" aria-label={heading + '指標ランキング'}>
      <MeasureGroups
        group={group}
        change={(g) => {
          setGroup(g);
          const k = groups[g][0]!;
          setSort({ k, asc: low(k) });
          turn(0);
        }}
      />
      <div className="rm-toolbar">
        <input
          type="search"
          aria-label={heading + '検索'}
          placeholder={heading + '名で検索'}
          value={term}
          onChange={(e) => {
            turn(0);
            search(e.target.value);
          }}
        />
        <button
          onClick={() =>
            downloadCSV(heading + '指標-' + period + '-' + level, [
              [heading, ...keys],
              ...rows.map((r) => [r.name, ...keys.map((k) => measureText(k, r.values[k]))]),
            ])
          }
        >
          CSV保存
        </button>
        <span>
          {rows.length ? start + 1 : 0}–{Math.min(rows.length, start + 32)} / {rows.length}
        </span>
        <button disabled={!start} onClick={() => turn(start / 32 - 1)}>
          前へ
        </button>
        <button disabled={start + 32 >= rows.length} onClick={() => turn(start / 32 + 1)}>
          次へ
        </button>
      </div>
      {season && (
        <Restore
          key={period + level}
          c={c}
          level={level}
          season={season}
          done={() => refresh((x) => x + 1)}
        />
      )}
      <div className="rm-scroll">
        <table>
          <thead>
            <tr>
              <th>{heading}</th>
              {keys.map((k) => (
                <th
                  key={k}
                  aria-sort={sort.k === k ? (sort.asc ? 'ascending' : 'descending') : 'none'}
                >
                  <button
                    onClick={() => {
                      turn(0);
                      setSort({ k, asc: k === sort.k ? !sort.asc : low(k) });
                    }}
                  >
                    {k}
                    {sort.k === k ? (sort.asc ? ' ▲' : ' ▼') : ''}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(start, start + 32).map((row, i) => (
              <tr key={row.id}>
                <th>
                  <span>{i + start + 1}</span>
                  {row.clubs.map((id) => clubs.get(id) && <Crest key={id} club={clubs.get(id)!} />)}
                  {team ? row.name : <button onClick={() => showPlayer(row.id)}>{row.name}</button>}
                </th>
                {keys.map((k) => (
                  <td key={k} data-key={k} data-selected={sort.k === k}>
                    {sort.k === k && (
                      <i
                        style={{ width: (100 * Math.abs(row.values[k] ?? 0)) / max + '%' }}
                        className={(row.values[k] ?? 0) < 0 ? 'down' : ''}
                      />
                    )}
                    <b>{measureText(k, row.values[k])}</b>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <p>対象の公式戦記録がありません。</p>}
      <Help />
    </section>
  );
}

function Distribution({
  peers,
  id,
  group,
}: {
  peers: ReturnType<typeof report>;
  id: string;
  group: Group;
}) {
  const [x, y] =
    group === '投球'
      ? (['K-BB%', 'FIP'] as const)
      : group === '打球'
        ? (['速度', 'HardHit%'] as const)
        : group === '守備'
          ? (['守備機会', 'OAA相当'] as const)
          : group === '走塁'
            ? (['進塁率', 'BsR'] as const)
            : group === '勝負'
              ? (['LI', 'WPA'] as const)
              : (['wRC+', 'WAR'] as const);
  const points = peers.flatMap((q) =>
    q.values[x] != null && q.values[y] != null
      ? [{ id: q.id, x: q.values[x]!, y: q.values[y]! }]
      : [],
  );
  const self = points.find((q) => q.id === id);
  if (!self || points.length < 2) return null;
  const scale = (data: number[], size: number) => {
    const lo = Math.min(...data),
      hi = Math.max(...data);
    return (v: number) => (hi === lo ? size / 2 : ((v - lo) * size) / (hi - lo));
  };
  const X = scale(
      points.map((q) => q.x),
      208,
    ),
    Y = scale(
      points.map((q) => q.y),
      84,
    );
  return (
    <figure className="rm-plot">
      <figcaption>
        {y} ↑　{points.length}人
      </figcaption>
      <svg
        viewBox="0 0 240 112"
        role="img"
        aria-label={
          '本人 ' + x + ' ' + measureText(x, self.x) + ' ' + y + ' ' + measureText(y, self.y)
        }
      >
        <path d="M10 6V104H234 M10 56H234 M120 6V104" fill="none" stroke="#335574" />
        {points.map((q) => (
          <circle
            key={q.id}
            cx={16 + X(q.x)}
            cy={98 - Y(q.y)}
            r="2.2"
            fill="#6CCDD4"
            opacity=".65"
          />
        ))}
        <circle
          cx={16 + X(self.x)}
          cy={98 - Y(self.y)}
          r="5"
          fill="#ffd078"
          stroke="white"
          strokeWidth="1.4"
        />
      </svg>
      <figcaption>
        本人　{measureText(y, self.y)} ／ {x} {measureText(x, self.x)} →
      </figcaption>
    </figure>
  );
}
export function Dashboard({ c, period, level, id }: Props & { id: string }) {
  const [group, change] = useState<Group>('総合');
  const [metric, pick] = useState('WAR');
  const [, refresh] = useState(0);
  const seasons = [...c.archives, c.season];
  const current = seasons.find((s) => s.year === period);
  const row = report(c, period, level).find((x) => x.id === id);
  const peers = report(c, period, level, false, row?.league === 'mixed' ? '' : row?.league);
  const years = seasons
    .map((s) => ({
      year: s.year,
      values: report(c, s.year, level).find((x) => x.id === id)?.values,
    }))
    .filter((v) => v.values);
  const height = Math.max(0.01, ...years.map((y) => Math.abs(y.values?.[metric] ?? 0)));
  return (
    <section className="rm" aria-label="個人の総合評価">
      <MeasureGroups
        group={group}
        change={(k) => {
          change(k);
          pick(groups[k][0]!);
        }}
      />
      {current && (
        <Restore
          key={period + level}
          c={c}
          season={current}
          level={level}
          done={() => refresh((v) => v + 1)}
        />
      )}
      <div className="rm-summary">
        <div className="rm-scroll">
          <table>
            <thead>
              <tr>
                <th>指標</th>
                <th>本人</th>
                <th>順位</th>
                <th>平均差</th>
                <th>自己最高</th>
              </tr>
            </thead>
            <tbody>
              {groups[group].map((k) => {
                const x = row?.values[k];
                const values = peers.flatMap((p) => (p.values[k] == null ? [] : [p.values[k]!]));
                const mean = values.reduce((n, b) => n + b, 0) / values.length;
                const rank =
                  x == null ? null : 1 + values.filter((v) => (low(k) ? v < x : v > x)).length;
                const high = years
                  .filter((y) => y.values![k] != null)
                  .sort((a, b) => (a.values![k]! - b.values![k]!) * (low(k) ? 1 : -1))[0];
                return (
                  <tr key={k}>
                    <th>
                      <button aria-pressed={metric === k} onClick={() => pick(k)}>
                        {k}
                      </button>
                    </th>
                    <td>
                      <b>{measureText(k, x)}</b>
                    </td>
                    <td>{rank ? rank + ' / ' + values.length : '—'}</td>
                    <td>
                      {x != null && x > mean ? '+' : ''}
                      {measureText(k, x == null ? null : x - mean)}
                    </td>
                    <td>{high ? measureText(k, high.values![k]) + '・' + high.year : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="rm-trend">
          <h3>{metric}　年度推移</h3>
          {years.map((y) => (
            <div key={y.year}>
              <span>{y.year}</span>
              <div>
                <i
                  className={(y.values![metric] ?? 0) < 0 ? 'down' : ''}
                  style={{ width: (Math.abs(y.values![metric] ?? 0) / height) * 100 + '%' }}
                />
              </div>
              <strong>{measureText(metric, y.values![metric])}</strong>
            </div>
          ))}
          {!years.length && '出場記録なし'}
          <Distribution peers={peers} id={id} group={group} />
          <small>
            {row?.league === 'mixed'
              ? '両リーグ'
              : row?.league === 'west'
                ? '西リーグ'
                : row?.league === 'east'
                  ? '東リーグ'
                  : '全体'}
            ・有効記録のある選手の平均との比較
          </small>
        </div>
      </div>
      <Help />
    </section>
  );
}
