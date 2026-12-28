import { useState } from 'react';
import type { Career } from '../types.ts';
import { pitchNames, type PitchTypeCode } from '../../data/pitch-types/index.ts';
import {
  summary,
  counts,
  pitchingMetrics,
  ratio,
  group,
  ballTypes,
  directions,
  type Pitch,
  type GameSample,
} from '../analysis.ts';
import {
  Table,
  Heat,
  Plot,
  Bars,
  avg,
  pct,
  fmt,
  downloadCSV,
  type Cell,
} from './AnalysisCharts.tsx';
export const clubName = (c: Career, id: string) =>
  id === 'stars-east'
    ? '東選抜'
    : id === 'stars-west'
      ? '西選抜'
      : (c.clubs.find((v) => v.clubId === id)?.name ?? id);
export const nameOf = (p: Pitch) => pitchNames[p.type as PitchTypeCode] ?? p.type;
const labels: Record<string, string> = {
  ball: 'ボール',
  calledStrike: '見逃し',
  swingingStrike: '空振り',
  foul: 'ファウル',
  single: '単打',
  double: '二塁打',
  triple: '三塁打',
  homeRun: '本塁打',
  strikeout: '三振',
  walk: '四球',
  hitByPitch: '死球',
  battedOut: '打球アウト',
  sacrificeFly: '犠飛',
  doublePlay: '併殺',
  fieldersChoice: '野選',
  reachedOnError: '失策出塁',
};
const detail = (p: Pitch) =>
  p.date +
  ' ' +
  p.inning +
  '回' +
  (p.half === 'top' ? '表' : '裏') +
  ' #' +
  p.seq +
  ' ' +
  nameOf(p) +
  ' ' +
  p.speed +
  ' km/h　' +
  (labels[p.result] ?? p.result);
const bin = (x: number, width: number) => String(Math.floor(x / width) * width);
const bucket = (values: number[], width: number): [string, number][] =>
  group(values, (x) => bin(x, width))
    .sort((a, b) => +a[0] - +b[0])
    .map(([k, v]) => [k + '〜' + (+k + width) + '未満', v.length]);
const typeKey = (p: Pitch) => nameOf(p) + ' · ' + p.key;
function fields(t: ReturnType<typeof summary>, total: number): Cell[] {
  return [
    t.n,
    pct(ratio(t.n, total)),
    fmt(t.mean, 1),
    fmt(t.max, 1),
    avg(t.avg),
    t.pa,
    t.ab,
    t.h,
    t.hr,
    t.rbi,
    t.k,
    t.bb,
    t.hbp,
    pct(t.offer),
    pct(t.whiff),
    pct(t.missSwing),
    pct(t.touch),
    pct(t.outside),
    t.swing,
    t.miss,
    t.contact,
    t.chase,
    t.out,
  ];
}
const columns = [
  '球数',
  '割合',
  '平均 km/h',
  '最高 km/h',
  '打率',
  '打席',
  '打数',
  '安打',
  '本',
  '点',
  '三振',
  '四球',
  '死球',
  'スイング率',
  '空振り率',
  '振時空振り率',
  'コンタクト率',
  'ボール球振率',
  '振',
  '空振',
  '接触',
  '外振',
  '外球',
];
export function PitchPanel({
  c,
  games,
  arm,
  constant,
}: {
  c: Career;
  games: GameSample[];
  arm: boolean;
  constant: number | null;
}) {
  const [zone, setZone] = useState(''),
    [kind, setKind] = useState(''),
    [hand, setHand] = useState(''),
    [count, setCount] = useState(''),
    [split, setSplit] = useState(arm ? '球種ID' : '球種'),
    [groupKey, setGroupKey] = useState(''),
    [chosen, setChosen] = useState('');
  const [points, setPoints] = useState(arm ? '投球位置' : '打球位置');
  const source = games.flatMap((g) => g.pitches.filter((p) => p.role === (arm ? 'arm' : 'bat')));
  const type = arm ? typeKey : nameOf;
  const kinds = [...new Set(source.map(type))];
  const dates = games.filter((g) => (arm ? g.arm : g.bat || g.defense.length)).slice(-6);
  const against = (p: Pitch) => (p.vs === 'R' ? '右' : '左') + (arm ? '打者' : '投手');
  const splits: Record<string, (x: Pitch) => string> = {
    球種: nameOf,
    球種ID: (x) => (arm ? typeKey(x) : x.pitcher + ' ／ ' + typeKey(x)),
    カウント: (x) => x.count,
    左右: against,
    内外角: (x) => x.lane,
    月別: (x) => x.date.slice(0, 7),
    年度別: (x) => x.date.slice(0, 4),
    対戦球団: (x) => clubName(c, x.opponent),
    所属球団: (x) => clubName(c, x.club),
    回別: (x) => x.inning + '回',
    走者: (x) => x.bases,
    アウト: (x) => x.outs + '死',
    球場: () => '—',
  };
  const pre = source.filter(
    (p) => (!kind || type(p) === kind) && (!hand || p.vs === hand) && (!count || p.count === count),
  );
  const rows = zone ? pre.filter((p) => p.zone === zone) : pre;
  const groups =
    split === '球場'
      ? []
      : group(rows, splits[split]!, split === 'カウント' ? counts : []).sort(([a], [b]) =>
          a.localeCompare(b, 'ja', { numeric: true }),
        );
  const active = groups.find(([k]) => k === groupKey);
  const selected = active?.[1] ?? rows;
  const t = summary(selected);
  const balls = selected.flatMap((p) => (p.ball ? [{ p, b: p.ball }] : []));
  const hitLabel = arm ? '被打率' : '打率';
  const change = () => {
    setGroupKey('');
    setZone('');
    setChosen('');
  };
  const choose = (k: string) => {
    setGroupKey('');
    setZone(k);
    setChosen('');
  };
  const rates = pitchingMetrics(games, constant);
  const pick = (p: Pitch) => p.game + '/' + p.seq;
  const d = selected.find((p) => pick(p) === chosen);
  const plot = points === '打球位置' ? 'field' : points === '変化量' ? 'break' : 'location';
  const dots =
    plot === 'field'
      ? balls.map(({ p, b }) => ({
          x: b.terminalLocation.xMm / 1000,
          y: b.terminalLocation.yMm / 1000,
          text: detail(p),
          hot: !!p.h,
          key: pick(p),
        }))
      : selected.flatMap((p) =>
          plot === 'break'
            ? p.dx != null && p.dz != null
              ? [{ x: p.dx / 10, y: p.dz / 10, text: detail(p), hot: p.miss, key: pick(p) }]
              : []
            : [{ x: p.x, y: p.z, text: detail(p), hot: p.miss, key: pick(p) }],
        );
  const speed = group(selected, (p) => p.date.slice(0, 7)).map(
    ([k, v]) => [k, summary(v).mean] as [string, number | null],
  );
  const paHead = columns.map((v) => (v === '打率' ? hitLabel : v));
  function csv() {
    downloadCSV('投球明細', [
      [
        '試合',
        '日付',
        '連番',
        '回',
        '表裏',
        '自球団',
        '相手',
        '投手ID',
        '打者ID',
        '球種',
        '球種ID',
        '対左右',
        'カウント',
        '走者',
        'アウト',
        'ゾーン',
        '内外',
        '球速km/h',
        '横mm',
        '高mm',
        '横変化mm',
        '縦変化mm',
        '振',
        '空振',
        '接触',
        '結果',
        '打席',
        '打数',
        '安打',
        '打球方向',
        '打球種別',
        '速度km/h',
        '角度°',
        '距離m',
        '終点X m',
        '終点Y m',
      ],
      ...selected.map((p) => [
        p.game,
        p.date,
        p.seq,
        p.inning,
        p.half,
        clubName(c, p.club),
        clubName(c, p.opponent),
        p.pitcher,
        p.batter,
        nameOf(p),
        p.key,
        against(p),
        p.count,
        p.bases,
        p.outs,
        p.zone,
        p.lane,
        p.speed,
        p.x,
        p.z,
        p.dx,
        p.dz,
        +p.swing,
        +p.miss,
        +p.contact,
        labels[p.result] ?? p.result,
        p.pa,
        p.ab,
        p.h,
        p.ball ? directions[p.ball.directionCode] : null,
        p.ball ? ballTypes[p.ball.type] : null,
        p.ball ? p.ball.exitVelocityCentiKph / 100 : null,
        p.ball ? p.ball.launchAngleCentiDegree / 100 : null,
        p.ball ? p.ball.distanceMm / 1000 : null,
        p.ball ? p.ball.terminalLocation.xMm / 1000 : null,
        p.ball ? p.ball.terminalLocation.yMm / 1000 : null,
      ]),
    ]);
  }
  return (
    <>
      <div className="dx-tools">
        <select
          aria-label="球種を絞り込む"
          value={kind}
          onChange={(e) => {
            change();
            setKind(e.target.value);
          }}
        >
          <option value="">全球種</option>
          {kinds.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <select
          aria-label="相手左右"
          value={hand}
          onChange={(e) => {
            change();
            setHand(e.target.value);
          }}
        >
          <option value="">両側</option>
          <option value="R">対右{arm ? '打者' : '投手'}</option>
          <option value="L">対左{arm ? '打者' : '投手'}</option>
        </select>
        <select
          aria-label="カウント"
          value={count}
          onChange={(e) => {
            change();
            setCount(e.target.value);
          }}
        >
          <option value="">全カウント</option>
          {counts.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <button
          onClick={() => {
            change();
            setHand('');
            setCount('');
            setKind('');
          }}
        >
          解除
        </button>
        <button disabled={!t.n} onClick={csv}>
          投球明細 CSV
        </button>
      </div>
      <div className="dx-score">
        {[
          [hitLabel, avg(t.avg), t.h + '安 / ' + t.ab + '打数'],
          ['スイング率', pct(t.offer), t.swing + ' / ' + t.n],
          ['空振り率', pct(t.whiff), t.miss + ' / ' + t.n],
          ['振時空振り率', pct(t.missSwing), t.miss + ' / ' + t.swing],
          ['コンタクト率', pct(t.touch), t.contact + ' / ' + t.swing],
          ['ボール球振率', pct(t.outside), t.chase + ' / ' + t.out],
        ].map(([k, v, n]) => (
          <span key={k}>
            {k}
            <b>{v}</b>
            <small>{n}</small>
          </span>
        ))}
      </div>
      {active && (
        <button className="dx-reset" onClick={() => setGroupKey('')}>
          {split}　{active[0]}　×
        </button>
      )}
      <div className="dx-pair">
        <Heat rows={pre} zone={zone} set={choose} arm={arm} />
        <div>
          <div className="dx-tabs">
            {(arm ? ['投球位置', '変化量', '打球位置'] : ['打球位置', '投球位置']).map((k) => (
              <button
                key={k}
                aria-pressed={points === k}
                onClick={() => {
                  setPoints(k);
                  setChosen('');
                }}
              >
                {k}
              </button>
            ))}
          </div>
          <Plot
            key={points + zone + groupKey + kind + hand + count}
            title={
              plot === 'field'
                ? '打球終点 m ／ 黄は安打'
                : plot === 'location'
                  ? '投球位置 mm ／ 黄は空振り'
                  : '横・縦変化 cm ／ 黄は空振り'
            }
            dots={dots}
            kind={plot}
            select={setChosen}
            bounds={selected[0]?.bounds}
          />
          {d && (
            <aside className="dx-readout">
              {d.count}　{d.lane}　{d.zone}　{d.key}
            </aside>
          )}
        </div>
      </div>
      <div className="dx-tools">
        集計軸
        <select
          aria-label="集計軸"
          value={split}
          onChange={(e) => {
            setSplit(e.target.value);
            setGroupKey('');
          }}
        >
          {Object.keys(splits).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <small>行を選ぶと指標と散布図を絞り込みます</small>
      </div>
      {split === '球場' ? (
        <p>球場別 —　原記録に球場IDがありません。</p>
      ) : (
        <Table
          key={split + zone + hand + kind + count}
          title={split + '別成績'}
          head={[split, ...paHead]}
          rows={groups.map(([k, v]) => [k, ...fields(summary(v), rows.length)])}
          choose={(i) => setGroupKey(groupKey === groups[i]![0] ? '' : groups[i]![0])}
          selected={groups.findIndex(([k]) => k === groupKey)}
        />
      )}
      {arm && (
        <>
          <Table
            title="配球傾向　カウント・左右"
            head={['対戦条件', '投球数', ...kinds]}
            rows={[
              ...group(rows, (p) => p.count, counts),
              ...group(rows, against, ['右打者', '左打者']),
            ].map(([label, v]) => [
              label,
              v.length,
              ...kinds.map((k) => {
                const n = v.filter((p) => type(p) === k).length;
                return v.length ? n + '球 ' + pct(n / v.length) : '—';
              }),
            ])}
          />
          <div className="dx-pair">
            <Bars
              title="球速分布"
              items={bucket(
                selected.map((p) => p.speed),
                5,
              )}
              unit="km/h ・球"
            />
            <Bars title="月別の平均球速" unit="km/h" items={speed} />
          </div>
          <Table
            title="年度別球速"
            head={['年度', '球数', '平均 km/h', '最高 km/h']}
            rows={group(selected, (p) => p.date.slice(0, 4)).map(([year, v]) => [
              year,
              v.length,
              fmt(summary(v).mean),
              fmt(summary(v).max),
            ])}
          />
          <Table
            title="投手指標　選択期間全体"
            head={[
              '登板',
              'K/9',
              'BB/9',
              'HR/9',
              'K/BB',
              'K%',
              'BB%',
              'K−BB%',
              'QS率',
              'FIP',
              '定数',
              'QS',
              '先発',
              '対打者',
              '投球アウト',
              '三振',
              '四球',
              '死球',
              '被本',
            ]}
            rows={[
              [
                games.filter((g) => g.arm).length,
                fmt(rates.k9),
                fmt(rates.bb9),
                fmt(rates.hr9),
                fmt(rates.kbb),
                pct(rates.kp),
                pct(rates.bp),
                pct(rates.gap),
                pct(rates.quality),
                fmt(rates.fip),
                fmt(rates.constant, 3),
                rates.qs,
                rates.starts,
                rates.bf,
                rates.outs,
                rates.k,
                rates.bb,
                rates.hbp,
                rates.hr,
              ],
            ]}
          />
        </>
      )}
      <div className="dx-pair">
        <Bars
          title={'打球方向　' + balls.length + '球'}
          unit="%"
          items={Object.entries(directions).map(([k, name]) => [
            name,
            ratio(100 * balls.filter((x) => x.b.directionCode === k).length, balls.length),
          ])}
        />
        <Bars
          title="打球種類"
          unit="球"
          items={Object.entries(ballTypes).map(([k, name]) => [
            name,
            balls.filter((x) => x.b.type === k).length,
          ])}
        />
        <Bars
          title="打球速度"
          items={bucket(
            balls.map((x) => x.b.exitVelocityCentiKph / 100),
            10,
          )}
          unit="km/h ・球"
        />
        <Bars
          title="打球角度"
          items={bucket(
            balls.map((x) => x.b.launchAngleCentiDegree / 100),
            10,
          )}
          unit="度・球"
        />
        <Bars
          title="飛距離"
          items={bucket(
            balls.map((x) => x.b.distanceMm / 1000),
            10,
          )}
          unit="m ・球"
        />
      </div>
      {arm ? (
        <Table
          title="直近6登板"
          head={[
            '日付',
            '対戦',
            '投球数',
            '投球アウト',
            '被安打',
            '被本',
            '三振',
            '四球',
            '自責点',
          ]}
          rows={dates
            .reverse()
            .map((g) => [
              g.date,
              clubName(c, g.opponent),
              g.arm?.pitches,
              g.arm?.outsRecorded,
              g.arm?.hitsAllowed,
              g.arm?.homeRunsAllowed,
              g.arm?.strikeouts,
              g.arm?.walks,
              g.arm?.earnedRuns,
            ])}
        />
      ) : (
        <Table
          title="直近6試合"
          head={['日付', '対戦', '打席', '打数', '安打', '本', '打点', '得点', '四球', '三振']}
          rows={dates
            .reverse()
            .map((g) => [
              g.date,
              clubName(c, g.opponent),
              g.bat?.plateAppearances,
              g.bat?.atBats,
              g.bat?.hits,
              g.bat?.homeRuns,
              g.bat?.runsBattedIn,
              g.bat?.runs,
              g.bat?.walks,
              g.bat?.strikeouts,
            ])}
        />
      )}
    </>
  );
}
