import { useState } from 'react';
import type { CareerPlayer } from '../types.ts';
import { ballTypes, group, ratio, type GameSample, type FieldPoint } from '../analysis.ts';
import { emptyTotals, merge } from '../records.ts';
import { positionLabels } from './format.ts';
import { Plot, Table, pct, avg, downloadCSV } from './AnalysisCharts.tsx';
import { DefenseSkills } from './DefenseSkills.tsx';
export function GlovePanel({ games, p }: { games: GameSample[]; p: CareerPlayer }) {
  const [pos, change] = useState('');
  const totals = emptyTotals();
  for (const g of games)
    merge(totals, { ...emptyTotals(), batting: g.bat ?? null, fielding: g.defense });
  const b = totals.batting,
    attempts = b?.steals != null && b.caughtStealing != null ? b.steals + b.caughtStealing : null;
  const positions = totals.fielding;
  const all = games.flatMap((g) => g.field);
  const data = all.filter((x) => !pos || x.position === pos);
  const row = (k: string, v: FieldPoint[]) => {
    const outs = v.filter((x) => x.success).length;
    return [k, v.length, outs, pct(ratio(outs, v.length)), v.filter((x) => x.point).length];
  };
  const head = ['区分', '担当打球', 'アウト化', '成功率', '座標あり'];
  const level = (x: FieldPoint) =>
    x.difficulty == null
      ? '未測定'
      : x.difficulty < 0.01
        ? '1%未満'
        : x.difficulty < 0.03
          ? '1〜3%未満'
          : '3%以上';
  return (
    <>
      <Table
        title="守備位置別　実績"
        head={['守備', '出場', '守備アウト', '刺殺', '補殺', '失策', '守備率', '併殺参加']}
        rows={positions.map((x) => [
          positionLabels[x.position],
          x.gamesAtPosition,
          x.fieldingOuts,
          x.putouts,
          x.assists,
          x.errors,
          x.errors == null
            ? '—'
            : avg(ratio(x.putouts + x.assists, x.putouts + x.assists + x.errors)),
          x.doublePlayParticipations,
        ])}
        choose={(i) => change(positions[i]!.position)}
      />
      <div className="dx-tools">
        <select value={pos} onChange={(e) => change(e.target.value)} aria-label="処理位置を選択">
          <option value="">全守備位置</option>
          {[...new Set([...positions.map((x) => x.position), ...all.map((x) => x.position)])].map(
            (k) => (
              <option value={k} key={k}>
                {positionLabels[k as keyof typeof positionLabels] ?? k}
              </option>
            ),
          )}
        </select>
        <button
          onClick={() =>
            downloadCSV('打球処理', [
              [
                '日付',
                '連番',
                '守備',
                '種類',
                'X m',
                'Y m',
                'アウト化',
                '失策判定確率',
                '判定失策',
              ],
              ...data.map((x) => [
                x.date,
                x.seq,
                x.position,
                ballTypes[x.type],
                x.point ? x.point.xMm / 1000 : null,
                x.point ? x.point.yMm / 1000 : null,
                +x.success,
                x.difficulty,
                x.error === null ? null : +x.error,
              ]),
            ])
          }
        >
          処理明細 CSV
        </button>
      </div>
      <div className="dx-pair">
        <Plot
          key={pos}
          title="打球処理地点 m ／ 黄はアウト化"
          kind="field"
          dots={data.flatMap((x) =>
            x.point
              ? [
                  {
                    x: x.point.xMm / 1000,
                    y: x.point.yMm / 1000,
                    text:
                      x.date +
                      ' #' +
                      x.seq +
                      ' ' +
                      x.position +
                      ' ' +
                      ballTypes[x.type] +
                      (x.success ? ' アウト' : ' アウトなし'),
                    hot: x.success,
                  },
                ]
              : [],
          )}
        />
        <div>
          <Table
            title="打球別　処理成功率"
            head={head}
            rows={[
              row('合計', data),
              ...group(data, (x) => ballTypes[x.type]).map(([k, v]) => row(k, v)),
            ]}
          />
          <Table
            title="ゴロ捕球失策の判定確率別"
            head={head}
            rows={group(data, level).map(([k, v]) => row(k, v))}
          />
          <small>
            処理難易度
            —　失策の判定確率が記録されたプレーのみ区分。担当打球に対するアウト成立を集計。
          </small>
        </div>
      </div>
      <Table
        title="走塁"
        head={[
          '試合',
          '盗塁',
          '盗塁死',
          '企図',
          '成功率',
          '得点',
          '代走得点',
          '進塁記録',
          '2塁分以上',
          '塁上から生還',
        ]}
        rows={[
          [
            games.filter((g) => g.bat).length,
            b?.steals,
            b?.caughtStealing,
            attempts,
            attempts ? pct(b!.steals! / attempts) : '—',
            b?.runs,
            b?.pinchRunnerRuns,
            ...(['moves', 'extra', 'scored'] as const).map((k) =>
              games.reduce((n, g) => n + g[k], 0),
            ),
          ],
        ]}
      />
      <details>
        <summary>守備能力・適性・習熟度と上限（現在の保持値）</summary>
        <DefenseSkills p={p} />
      </details>
    </>
  );
}
