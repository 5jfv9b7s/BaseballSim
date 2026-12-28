import { useRef, useState, useEffect, type ReactNode } from 'react';
import { summary, zoneOrder, group, type Pitch } from '../analysis.ts';
export type Cell = string | number | null | undefined;
export const fmt = (x: number | null | undefined, d = 2) =>
  x == null || !Number.isFinite(x) ? '—' : x.toFixed(d);
export const pct = (x: number | null | undefined) => (x == null ? '—' : fmt(x * 100, 1) + '%');
export const avg = (x: number | null | undefined) => fmt(x, 3).replace(/^0\./, '.');
export function downloadCSV(name: string, rows: Cell[][]) {
  const escape = (v: Cell) => {
    const s = String(v ?? '—');
    const safe = /^\s*[=+@-]/.test(s) && !Number.isFinite(Number(s)) ? "'" + s : s;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const file = new Blob(['\ufeff', rows.map((row) => row.map(escape).join(',')).join('\r\n')], {
    type: 'text/csv;charset=utf-8',
  });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export function Table({
  title,
  head,
  rows,
  choose,
  selected,
  caption,
}: {
  title: string;
  head: string[];
  rows: Cell[][];
  choose?: (index: number) => void;
  selected?: number;
  caption?: ReactNode;
}) {
  const [index, setIndex] = useState<number | null>(null);
  return (
    <section className="dx-block">
      <header>
        <h3>{title}</h3>
        {caption}
        <small>{rows.length}件</small>
      </header>
      <div className="dx-scroll">
        <table aria-label={title}>
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={i}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr
                key={i}
                aria-selected={i === (selected ?? index)}
                onClick={() => {
                  setIndex(i);
                  choose?.(i);
                }}
              >
                {row.map((v, j) =>
                  j ? (
                    <td key={j}>{v ?? '—'}</td>
                  ) : (
                    <th key={j}>
                      <button type="button">{v ?? '—'}</button>
                    </th>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length ? (
        <p>該当記録 —</p>
      ) : (
        index != null &&
        rows[index] && (
          <div className="dx-readout">
            {rows[index]!.map((v, i) => (
              <span key={i}>
                {head[i]} <b>{v ?? '—'}</b>
              </span>
            ))}
          </div>
        )
      )}
    </section>
  );
}
export function Bars({
  title,
  items,
  unit = '',
  choose,
}: {
  title: string;
  items: [string, number | null][];
  unit?: string;
  choose?: (i: number) => void;
}) {
  const top = Math.max(...items.map((x) => Math.abs(x[1] ?? 0)), 1);
  const [i, set] = useState<number | null>(null);
  return (
    <section className="dx-block">
      <header>
        <h3>{title}</h3>
        <small>{unit}</small>
      </header>
      <div className="dx-bars">
        {items.map(([label, n], j) => (
          <button
            key={j}
            aria-pressed={i === j}
            onClick={() => {
              set(j);
              choose?.(j);
            }}
          >
            <span>{label}</span>
            <i>
              <u style={{ width: (Math.abs(n ?? 0) * 100) / top + '%' }} />
            </i>
            <b>{n == null ? '—' : +n.toFixed(2)}</b>
          </button>
        ))}
      </div>
      {i != null && items[i] && (
        <div className="dx-readout">
          {items[i]![0]}　{items[i]![1] ?? '—'} {unit}
        </div>
      )}
    </section>
  );
}
type Dot = { x: number; y: number; text: string; hot: boolean; key?: string };
export function Plot({
  title,
  kind,
  dots,
  select,
  bounds,
}: {
  title: string;
  kind: 'field' | 'location' | 'break';
  dots: Dot[];
  select?: (key: string) => void;
  bounds?: Pitch['bounds'];
}) {
  const field = kind === 'field',
    location = kind === 'location';
  const ref = useRef<HTMLCanvasElement>(null);
  const [idx, set] = useState<number | null>(null);
  const b = location ? bounds : undefined;
  const scale = field
    ? Math.max(135, ...dots.map((d) => Math.hypot(d.x, d.y)))
    : location
      ? Math.max(650, ...dots.map((d) => Math.max(Math.abs(d.x), Math.abs(d.y - 750))))
      : Math.max(20, ...dots.map((d) => Math.max(Math.abs(d.x), Math.abs(d.y))));
  const point = (x: number, y: number) =>
    [
      200 + (x * (field ? 230 : 148)) / scale,
      (field ? 255 : 168) - ((y - (location ? 750 : 0)) * (field ? 230 : 148)) / scale,
    ] as const;
  const chosen = idx != null ? dots[idx] : undefined;
  useEffect(() => {
    const g = ref.current?.getContext('2d');
    if (!g) return;
    g.setTransform(2, 0, 0, 2, 0, 0);
    g.clearRect(0, 0, 400, 336);
    g.lineWidth = 1;
    g.strokeStyle = '#537188';
    g.fillStyle = '#aed2e7';
    g.font = '13px system-ui';
    g.textAlign = 'center';
    const line = (x: number, y: number, u: number, v: number) => {
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(u, v);
      g.stroke();
    };
    if (field) {
      const fair = (distance: number) => {
        g.beginPath();
        g.moveTo(...point(0, 0));
        for (let i = -45; i <= 45; i++)
          g.lineTo(
            ...point(
              distance * Math.sin((i * Math.PI) / 180),
              distance * Math.cos((i * Math.PI) / 180),
            ),
          );
        g.closePath();
        g.stroke();
      };
      fair(120);
      g.fillStyle = '#123f43';
      g.fill();
      g.strokeStyle = '#2f706d';
      fair(90);
      fair(60);
      g.strokeStyle = '#97c7bc';
      for (const deg of [-27, -9, 9, 27])
        line(
          200,
          255,
          ...point(120 * Math.sin((deg * Math.PI) / 180), 120 * Math.cos((deg * Math.PI) / 180)),
        );
      g.beginPath();
      for (const [x, y] of [
        [0, 0],
        [19.4, 19.4],
        [0, 38.8],
        [-19.4, 19.4],
        [0, 0],
      ] as const)
        g.lineTo(...point(x, y));
      g.stroke();
      g.fillStyle = '#dcf5f4';
      g.fillText('左翼', 62, 86);
      g.fillText('中堅', 200, 19);
      g.fillText('右翼', 338, 86);
      g.fillText('本塁　／　同心線 60・90・120 m', 200, 284);
    } else {
      const offset = location ? 750 : 0;
      for (const n of [-1, -0.5, 0, 0.5, 1]) {
        const [x, y] = point(n * scale, offset + n * scale);
        line(x, 20, x, 316);
        line(52, y, 348, y);
        g.fillText(String(Math.round(n * scale)), x, 332);
        g.fillText(String(Math.round(offset + n * scale)), 26, y + 4);
      }
      g.strokeStyle = '#b7d4e5';
      if (b) {
        for (let i = 0; i <= 3; i++) {
          const x = b.leftMm + (i * (b.rightMm - b.leftMm)) / 3,
            y = b.bottomMm + (i * (b.topMm - b.bottomMm)) / 3;
          line(...point(x, b.topMm), ...point(x, b.bottomMm));
          line(...point(b.leftMm, y), ...point(b.rightMm, y));
        }
      } else {
        line(200, 20, 200, 316);
        line(52, 168, 348, 168);
      }
    }
    for (const d of dots) {
      g.fillStyle = d.hot ? '#ffc65cbd' : '#68d4ff8c';
      g.beginPath();
      g.arc(...point(d.x, d.y), d.hot ? 3.2 : 2.4, 0, Math.PI * 2);
      g.fill();
    }
    if (chosen) {
      g.strokeStyle = 'white';
      g.lineWidth = 2;
      g.beginPath();
      g.arc(...point(chosen.x, chosen.y), 7, 0, Math.PI * 2);
      g.stroke();
    }
  });
  function pick(i: number) {
    set(i);
    const k = dots[i]?.key;
    if (k) select?.(k);
  }
  return (
    <section className="dx-block dx-plot">
      <header>
        <h3>{title}</h3>
        <small>{dots.length}件</small>
      </header>
      {dots.length ? (
        <>
          <canvas
            ref={ref}
            width={800}
            height={672}
            tabIndex={0}
            aria-label={title + '　点を選択・左右キーで移動'}
            onKeyDown={(e) => {
              if (['ArrowRight', 'ArrowLeft'].includes(e.key)) {
                e.preventDefault();
                pick(((idx ?? 0) + (e.key === 'ArrowRight' ? 1 : -1) + dots.length) % dots.length);
              }
            }}
            onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              let n = 0,
                dist = Infinity;
              dots.forEach((d, i) => {
                const [x, y] = point(d.x, d.y),
                  v = Math.hypot(
                    x - (400 * (e.clientX - box.left)) / box.width,
                    y - (336 * (e.clientY - box.top)) / box.height,
                  );
                if (v < dist) {
                  dist = v;
                  n = i;
                }
              });
              pick(n);
            }}
          />
          <div className="dx-readout">
            {chosen
              ? chosen.text + '　(' + fmt(chosen.x, 1) + ', ' + fmt(chosen.y, 1) + ')'
              : '点を選択して記録を確認'}
          </div>
        </>
      ) : (
        <p>座標記録 —</p>
      )}
    </section>
  );
}
export function Heat({
  rows,
  arm,
  zone,
  set,
}: {
  rows: Pitch[];
  arm: boolean;
  zone: string;
  set: (s: string) => void;
}) {
  const bins = group(rows, (p) => p.zone, zoneOrder);
  const [metric, change] = useState(arm ? '割合' : '打率');
  const cells = bins.map(([k, list]) => {
    const t = summary(list);
    const v =
      metric === '打率'
        ? t.avg
        : metric === '割合'
          ? rows.length
            ? t.n / rows.length
            : null
          : t.whiff;
    return { k, t, v };
  });
  const max = Math.max(0.01, ...cells.map((x) => x.v ?? 0));
  return (
    <section className="dx-block">
      <header>
        <h3>17ゾーン</h3>
        <small>捕手視点</small>
        <select aria-label="ゾーン指標" value={metric} onChange={(e) => change(e.target.value)}>
          <option value="打率">{arm ? '被打率' : '打率'}</option>
          <option value="割合">投球割合</option>
          <option>空振り率</option>
        </select>
      </header>
      <div className="dx-heat">
        {cells.map(({ k, t, v }) => (
          <button
            key={k}
            data-zone={k}
            data-n={t.n}
            data-ab={t.ab}
            data-h={t.h}
            data-miss={t.miss}
            aria-pressed={zone === k}
            title={k}
            aria-label={
              k + ' ' + t.n + '球 ' + metric + ' ' + (metric === '打率' ? avg(v) : pct(v))
            }
            disabled={!t.n}
            style={{
              background:
                v == null
                  ? '#132b40'
                  : 'hsl(' + (206 - (196 * v) / max) + ' 60% ' + (23 + (17 * v) / max) + '%)',
            }}
            onClick={() => set(zone === k ? '' : k)}
          >
            <b>{metric === '打率' ? avg(v) : pct(v)}</b>
            <small>{metric === '打率' ? t.h + '/' + t.ab : t.n + '球'}</small>
          </button>
        ))}
      </div>
      <div className="dx-readout">
        {metric === '打率' ? '安打 / 打数' : '全 ' + rows.length + '球'}
        {'　｜　'}
        {zone ? <button onClick={() => set('')}>{zone} を解除 ×</button> : '区画選択で絞り込み'}
      </div>
    </section>
  );
}
