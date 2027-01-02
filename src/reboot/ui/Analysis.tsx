import { useEffect, useState, useMemo, useRef } from 'react';
import type { Career, CareerPlayer } from '../types.ts';
import { Choices } from './ClubControls.tsx';
import { Dashboard } from './Advanced.tsx';
import { report as ratings } from '../advanced.ts';
import { levels, queryFor, totalRows, fipConstant, type Period, type Scope } from '../analysis.ts';
import type { Reply } from '../analysis-cache.ts';
import { playerName } from './format.ts';
import { downloadCSV } from './AnalysisCharts.tsx';
import { PitchPanel } from './PitchPanel.tsx';
import { GlovePanel } from './GlovePanel.tsx';
import { Clubs, Comparison } from './Comparison.tsx';
import './analysis.css';
const tabs = ['総合評価', '打者', '投手', '守備・走塁', '選手比較', '球団分析'] as const;
let worker: Worker | undefined;
let serial = 0;
let idleRelease: ReturnType<typeof setTimeout> | undefined;
function acquire() {
  clearTimeout(idleRelease);
  return (worker ??= new Worker(new URL('../analysis-worker.ts', import.meta.url), {
    type: 'module',
  }));
}
export default function Analysis({
  c,
  p,
  initialPeriod,
  initialLevel,
  overview = false,
  compare = false,
}: {
  c: Career;
  p: CareerPlayer;
  initialPeriod?: Period;
  initialLevel?: Scope;
  overview?: boolean;
  compare?: boolean;
}) {
  const [period, setPeriod] = useState<Period>(
    initialPeriod ??
      (c.season.dayIndex === 0 && c.archives.length ? c.archives.at(-1)!.year : c.season.year),
  );
  const [level, setLevel] = useState<Scope>(initialLevel ?? 'first');
  const [tab, select] = useState<(typeof tabs)[number]>(
    compare ? '選手比較' : overview ? '総合評価' : p.pitches.length ? '投手' : '打者',
  );
  const [refresh, rebuild] = useState(0);
  const raw = tab !== '総合評価' && tab !== '球団分析' && tab !== '選手比較';
  const [reply, setReply] = useState<Reply>();
  const q = useMemo(
    () => (raw ? queryFor(c, p.playerId, period, level) : null),
    [c, p, period, level, raw, refresh],
  );
  const constant = useMemo(() => {
    if (tab !== '投手') return null;
    if (level === 'first' || level === 'farm') {
      const row = ratings(c, period, level).find((x) => x.id === p.playerId)?.counts;
      return row?.out ? (row.fip! - row.fipRaw!) / row.out : null;
    }
    return fipConstant(totalRows(c, period, level).values());
  }, [c, p, period, level, tab]);
  const current = useRef(q);
  const report = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!q) return;
    const seq = ++serial;
    current.current = q;
    setReply({ seq, progress: 0 });
    if (!q.refs.length && !q.missing) {
      setReply({ seq, result: { games: [], ms: 0, decoded: 0 } });
      return;
    }
    const task = acquire();
    task.onmessage = ({ data }: MessageEvent<Reply>) => {
      if (data.seq === seq) setReply(data);
    };
    task.onerror = () => {
      setReply({ seq, error: '分析を開始できません。再集計してください。' });
      task.terminate();
      worker = undefined;
    };
    task.postMessage({ seq, query: q });
    return () => {
      task.onmessage = null;
      task.onerror = null;
      task.postMessage({ seq: ++serial });
      // 選手切替の直後はキャッシュを残し、分析を離れたら専用Workerごと解放する。
      idleRelease = setTimeout(
        () => {
          if (worker === task) {
            worker.terminate();
            worker = undefined;
          }
        },
        document.hidden ? 0 : 45000,
      );
    };
  }, [q]);
  const data = current.current === q ? reply : undefined;
  const result = data?.result;
  const title =
    playerName(p) +
    '　' +
    levels[level] +
    '　' +
    (period === 'career' ? '通算' : period + '年') +
    '　' +
    tab;
  function download() {
    const rows = [[title]];
    const root = report.current!;
    for (const el of root.querySelectorAll('select'))
      rows.push([el.getAttribute('aria-label') ?? '', el.selectedOptions[0]?.text ?? '—']);
    const filter = root.querySelector('.dx-reset')?.textContent;
    if (filter) rows.push(['選択行', filter.replace(/\s*×$/, '')]);
    for (const el of root.querySelectorAll('.dx-score,table,.dx-bars,.dx-heat')) {
      const header = el.closest('section')?.querySelector('header');
      rows.push([]);
      if (el instanceof HTMLTableElement) {
        rows.push([el.getAttribute('aria-label') ?? '']);
        for (const row of el.rows) rows.push(Array.from(row.cells, (v) => v.innerText));
      } else if (el.classList.contains('dx-score')) {
        rows.push(['指標', '値', '分子 / 分母']);
        for (const x of el.children)
          rows.push([
            x.firstChild?.textContent ?? '',
            x.querySelector('b')?.innerText ?? '—',
            x.querySelector('small')?.innerText ?? '—',
          ]);
      } else if (el.classList.contains('dx-heat')) {
        rows.push([
          'ゾーン',
          header?.querySelector('select')?.selectedOptions[0]?.text ?? '値',
          '球数',
          '打数',
          '安打',
          '空振',
          '選択中',
        ]);
        for (const x of el.querySelectorAll('button'))
          rows.push([
            x.dataset.zone!,
            x.querySelector('b')!.innerText,
            x.dataset.n!,
            x.dataset.ab!,
            x.dataset.h!,
            x.dataset.miss!,
            x.getAttribute('aria-pressed')!,
          ]);
      } else {
        rows.push([
          header?.querySelector('h3')?.innerText ?? '',
          header?.querySelector('small')?.innerText || '値',
        ]);
        for (const x of el.querySelectorAll('button'))
          rows.push([x.querySelector('span')!.innerText, x.querySelector('b')!.innerText]);
      }
    }
    downloadCSV(title, rows);
  }
  const props = { c, p, level, period };
  return (
    <section className="dx" aria-label="詳細データ分析">
      <div className="dx-title">
        <b>詳細分析</b>
        <strong>{playerName(p)}</strong>
        <Choices
          label="分析対象大会"
          options={Object.entries(levels) as [Scope, string][]}
          value={level}
          change={setLevel}
        />
        <select
          aria-label="分析対象年度"
          value={period}
          onChange={(e) =>
            setPeriod(e.target.value === 'career' ? 'career' : Number(e.target.value))
          }
        >
          <option value="career">通算</option>
          {[c.season, ...c.archives.slice().reverse()].map((s) => (
            <option key={s.year} value={s.year}>
              {s.year}年度
            </option>
          ))}
        </select>
        <button disabled={raw && !result?.games.length} onClick={download}>
          表示をCSV保存
        </button>
      </div>
      <nav className="dx-tabs" aria-label="分析の種類">
        {tabs.map((k) => (
          <button key={k} aria-pressed={k === tab} onClick={() => select(k)}>
            {k}
          </button>
        ))}
      </nav>
      {raw && (
        <div className="dx-status" role="status">
          {data?.error ??
            (result
              ? '出場 ' +
                result.games.length +
                '試合　／　原記録読込 ' +
                result.decoded +
                '件　' +
                Math.round(result.ms) +
                ' ms'
              : '読み込み中　' + (data?.progress ?? 0) + ' / ' + (q?.refs.length ?? 0))}
          {!result && !data?.error ? (
            <>
              <progress
                aria-label="出場試合の読込"
                max={q?.refs.length || 1}
                value={data?.progress ?? 0}
              />
              <button
                onClick={() => {
                  const seq = ++serial;
                  if (worker) {
                    worker.onmessage = null;
                    worker.postMessage({ seq });
                  }
                  setReply({ seq, error: '集計を中断しました。保存記録は変わりません。' });
                }}
              >
                中断
              </button>
            </>
          ) : (
            <button
              onClick={() => {
                if (!data?.error?.includes('中断')) {
                  worker?.terminate();
                  worker = undefined;
                }
                rebuild((x) => x + 1);
              }}
            >
              {data?.error?.includes('中断') ? '再開' : '再集計'}
            </button>
          )}
        </div>
      )}
      <div ref={report} key={p.playerId + tab + (raw ? level + period : '')}>
        {tab === '総合評価' ? (
          level === 'first' || level === 'farm' ? (
            <Dashboard c={c} period={period} level={level} id={p.playerId} />
          ) : (
            <p>総合評価は一軍・二軍の公式戦を対象とします。</p>
          )
        ) : tab === '選手比較' ? (
          <Comparison {...props} />
        ) : tab === '球団分析' ? (
          <Clubs {...props} />
        ) : result ? (
          result.games.length ? (
            tab === '守備・走塁' ? (
              <GlovePanel games={result.games} p={p} />
            ) : (
              <PitchPanel games={result.games} c={c} arm={tab === '投手'} constant={constant} />
            )
          ) : (
            <p>出場記録 —　大会または年度を切り替えてください。</p>
          )
        ) : null}
      </div>
      <details className="dx-notes">
        <summary>集計定義・分母を確認</summary>
        <p>
          コース・球種・カウント別の打率は打席が決まった投球の安打÷打数。空振り率は空振り÷全投球、振時空振り率は空振り÷スイング数。コンタクトはファウルを含む。ボール球振率はゾーン外のスイング÷ゾーン外の投球。座標は捕手視点。
        </p>
        <p>
          QSは先発6回以上・自責点3以下。FIPは同じ期間・大会の全体防御率に基準を合わせる。直近・投手指標は球種などで絞る前の実績。比較の比率平均は分母で加重。百分位は有効記録のある選手のうち劣る人数＋同値の半数を母数で割る。分母0と未記録は
          — 。
        </p>
      </details>
    </section>
  );
}
