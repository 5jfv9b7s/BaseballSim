import { useEffect, useRef, useState } from 'react';
export interface ChartPoint {
  key: string;
  label: string;
  value: number | null;
  detail: string;
}
/** 実測点だけを描く。欠損を0にせず、欠損の前後では線を切る。 */
export function StatsChart({
  title,
  description,
  points,
  maximum,
  unit,
  decimals = 2,
}: {
  title: string;
  description: string;
  points: ChartPoint[];
  maximum?: number;
  unit: string;
  decimals?: number;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    if (!svg.current) return;
    const observer = new ResizeObserver(([e]) =>
      setWidth(Math.max(220, Math.round(e!.contentRect.width))),
    );
    observer.observe(svg.current);
    return () => observer.disconnect();
  }, []);
  const height = 250,
    left = 52,
    right = 18,
    top = 20,
    bottom = 48;
  const valid = points.filter((p) => p.value !== null);
  const max = maximum ?? Math.max(1, ...valid.map((p) => p.value!)) * 1.1;
  const axisDecimals =
    maximum !== undefined && max >= 10 ? 0 : decimals === 0 && max < 10 ? 1 : decimals;
  const x = (i: number) =>
    points.length < 2 ? width - right : left + (i * (width - left - right)) / (points.length - 1);
  const y = (v: number) => top + (height - top - bottom) * (1 - v / max);
  let connected = false;
  const path = points
    .map((p, i) => {
      if (p.value === null) {
        connected = false;
        return '';
      }
      const point = `${connected ? 'L' : 'M'} ${x(i)} ${y(p.value)}`;
      connected = true;
      return point;
    })
    .join(' ');
  // 始点と終点を含めて等間隔に間引く。最終年だけ追加すると、直前の年と重なる。
  const last = points.length - 1;
  const intervals = Math.max(1, Math.min(last, Math.floor((width - left - right) / 105)));
  const labels = new Set(
    Array.from({ length: intervals + 1 }, (_, i) => Math.round((last * i) / intervals)),
  );
  const ticks = unit === '%' ? 4 : 3;
  return (
    <figure className="ra-chart">
      <figcaption>
        <strong>{title}</strong>
        <span>{unit}</span>
      </figcaption>
      <p>{description}</p>
      <svg
        ref={svg}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${title}。${description}。${valid.length}点。単位：${unit}`}
      >
        {Array.from({ length: ticks + 1 }, (_, tick) => {
          const value = (max * tick) / ticks;
          return (
            <g key={tick} className="ra-chart-guide">
              <line x1={left} x2={width - right} y1={y(value)} y2={y(value)} />
              <text x={left - 8} y={y(value) + 4} textAnchor="end">
                {value.toFixed(axisDecimals)}
              </text>
            </g>
          );
        })}
        <path className="ra-chart-line" d={path} />
        {points.map((p, i) =>
          p.value === null ? null : (
            <circle
              key={p.key}
              cx={x(i)}
              cy={y(p.value)}
              r="4"
              tabIndex={0}
              aria-label={`${p.label} ${p.detail}`}
            >
              <title>
                {p.label}：{p.detail}
              </title>
            </circle>
          ),
        )}
        {points.map((p, i) =>
          labels.has(i) ? (
            <text
              className="ra-chart-date"
              key={p.key}
              x={x(i)}
              y={height - 17}
              textAnchor={
                i === 0 && points.length > 1 ? 'start' : i === points.length - 1 ? 'end' : 'middle'
              }
            >
              {p.label}
            </text>
          ) : null,
        )}
        {!valid.length && (
          <text className="ra-chart-empty" x={width / 2} y={height / 2} textAnchor="middle">
            記録がありません
          </text>
        )}
      </svg>
      <details>
        <summary>グラフの値を見る</summary>
        <div className="r-table">
          <table>
            <thead>
              <tr>
                <th>記録時点</th>
                <th>{title}</th>
              </tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={p.key}>
                  <th>{p.label}</th>
                  <td>{p.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
