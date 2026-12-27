import { Fragment } from 'react';
import type { Competition } from '../types.ts';
import { competitionView } from '../competition.ts';
import { competitionNames, CompetitionSwitch } from './CompetitionSwitch.tsx';
import { useEffect, useMemo, useState } from 'react';
import type { Career, CareerPlayer } from '../types.ts';
import {
  annualRecords,
  emptyTotals,
  performanceSeries,
  recordIndex,
  type RecordKind,
  type RecordPeriod,
} from '../records.ts';
import {
  fieldingTotals,
  inningsText,
  metricText,
  RECORD_METRICS,
  recordKindLabels,
} from '../record-metrics.ts';
import { StatsChart } from './StatsChart.tsx';
import { money, positionLabels } from './format.ts';

export function PlayerStatistics({
  c: source,
  p,
  initialPeriod,
  initialKind,
  initialLevel,
}: {
  c: Career;
  p: CareerPlayer;
  initialPeriod?: RecordPeriod;
  initialKind?: RecordKind;
  initialLevel?: Competition;
}) {
  const [level, setLevel] = useState<Competition>(initialLevel ?? 'first');
  const c = competitionView(source, level);
  const years = useMemo(() => annualRecords(c, p.playerId), [c, p.playerId]);
  const [period, setPeriod] = useState<RecordPeriod>(
    initialPeriod ?? (!p.clubId ? 'career' : c.season.year),
  );
  const [kind, setKind] = useState<RecordKind>(
    initialKind ?? (p.profile.primaryPosition === 'P' ? 'pitching' : 'batting'),
  );
  const [metricKey, setMetricKey] = useState('');
  const metrics = RECORD_METRICS[kind];
  const metric = metrics.find((v) => v.key === metricKey) ?? metrics[0]!;
  const career = recordIndex(c).career.get(p.playerId)?.totals ?? emptyTotals();
  const selected =
    period === 'career' ? career : (years.find((r) => r.year === period)?.totals ?? emptyTotals());
  const archive = source.archives.find((s) => s.year === period && s.summary);
  const [loaded, setLoaded] = useState<{
    source: Career['season'];
    detail?: Career['season'];
    error?: string;
  }>();
  useEffect(() => {
    if (!archive) return;
    let active = true;
    import('../storage.ts')
      .then((m) => m.archiveDetail(source.careerId, archive))
      .then((detail) => {
        if (active) setLoaded({ source: archive, detail });
      })
      .catch(() => {
        if (active) setLoaded({ source: archive, error: '過年度の試合別成績を読み込めません。' });
      });
    return () => {
      active = false;
    };
  }, [archive, source.careerId]);
  const detail = loaded?.source === archive ? loaded?.detail : undefined;
  const series = useMemo(() => {
    if (!archive) return performanceSeries(c, p.playerId, period);
    if (!detail) return [];
    const season = level === 'farm' ? { ...detail, games: detail.farmGames ?? [] } : detail;
    return performanceSeries({ ...c, season, archives: [] }, p.playerId, period);
  }, [archive, c, detail, level, p.playerId, period]);
  const points = series.map((point) => {
    const value = metric.value(point.totals);
    const sample =
      kind === 'batting'
        ? `${point.totals.batting?.plateAppearances ?? 0}打席・${point.totals.batting?.atBats ?? 0}打数`
        : kind === 'pitching'
          ? `${point.totals.pitchingGames}登板・${inningsText(point.totals.pitching?.outsRecorded ?? 0)}回`
          : `${point.totals.fieldingGames}試合の守備記録`;
    return {
      key: point.key,
      label: point.label,
      value: value === null ? null : metric.innings ? value / 3 : value,
      detail: `${metricText(metric, point.totals)} ${metric.unit} ／ ${sample}`,
    };
  });
  const headline = (
    kind === 'batting'
      ? ['avg', 'hr', 'ops']
      : kind === 'pitching'
        ? ['era', 'ip', 'strikeouts']
        : ['fieldingGames', 'putouts', 'fpct']
  ).map((key) => metrics.find((v) => v.key === key)!);
  return (
    <section className="ra-player-stats" aria-label="年度別・通算成績">
      {source.season.farmGames && (
        <CompetitionSwitch label="選手成績の切替" value={level} change={setLevel} />
      )}
      <div className="ra-player-stat-controls">
        <div className="rp-tabs" role="group" aria-label="個人成績の種類">
          {(Object.keys(recordKindLabels) as RecordKind[]).map((value) => (
            <button
              key={value}
              aria-pressed={kind === value}
              onClick={() => {
                setKind(value);
                setMetricKey('');
              }}
            >
              {recordKindLabels[value]}
            </button>
          ))}
        </div>
        <label>
          成績の期間
          <select
            aria-label="成績の期間"
            value={period}
            onChange={(e) =>
              setPeriod(e.target.value === 'career' ? 'career' : Number(e.target.value))
            }
          >
            <option value="career">通算</option>
            {years.map((r) => (
              <option key={r.year} value={r.year}>
                {r.year}年度
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="ra-asof">
        {period === 'career' ? '世界内の全年度' : `${period}年度`} · {competitionNames[level]}
        公式戦のみ
      </p>
      <dl className="ra-stat-strip">
        {headline.map((m) => (
          <div key={m.key}>
            <dt>{m.label}</dt>
            <dd>{metricText(m, selected)}</dd>
          </div>
        ))}
      </dl>
      {kind === 'batting' && selected.batting?.starts !== undefined && (
        <dl className="rt-usage" aria-label="野手の起用内訳">
          {['starts', 'substitutions', 'ph', 'phAvg', 'pr', 'prR', 'defense'].map((key) => {
            const m = metrics.find((item) => item.key === key)!;
            return (
              <div key={key}>
                <dt>{m.label}</dt>
                <dd>{metricText(m, selected)}</dd>
              </div>
            );
          })}
        </dl>
      )}
      <label className="ra-chart-choice">
        推移する指標
        <select
          aria-label="推移する指標"
          value={metric.key}
          onChange={(e) => setMetricKey(e.target.value)}
        >
          {metrics.map((m) => (
            <option key={m.key} value={m.key}>
              {m.label}
            </option>
          ))}
        </select>
      </label>
      {archive && !detail ? (
        <p role="status">{(loaded?.source === archive && loaded.error) || '読み込み中…'}</p>
      ) : (
        <StatsChart
          title={`${metric.label}推移`}
          description={
            period === 'career'
              ? '各年度の成績。年度ごとの母数で計算しています。'
              : `${period}年度・各出場試合後の累計成績。欠場試合の点は追加しません。`
          }
          points={points}
          maximum={['avg', 'obp', 'fpct'].includes(metric.key) ? 1 : undefined}
          unit={metric.unit}
          decimals={metric.decimals ?? 0}
        />
      )}
      <h3>年度別と通算</h3>
      <div
        className="r-table ra-scroll"
        tabIndex={0}
        role="region"
        aria-label="年度別と通算の成績表"
      >
        <table>
          <caption>
            {recordKindLabels[kind]} · {competitionNames[level]}公式戦 ／ .1・.2は1/3回・2/3回
          </caption>
          <thead>
            <tr>
              <th className="ra-sticky">年度 / 当時の所属</th>
              {metrics.map((m) => (
                <th key={m.key} title={m.definition}>
                  {m.label}
                </th>
              ))}
              <th>年俸</th>
            </tr>
          </thead>
          <tbody>
            {years.map((row) => (
              <Fragment key={row.year}>
                <tr data-own={period === row.year}>
                  <th className="ra-sticky">
                    <button onClick={() => setPeriod(row.year)}>{row.year}年度</button>
                    <small>
                      {row.clubIds
                        .map((id) => c.clubs.find((v) => v.clubId === id)?.name ?? id)
                        .join(' / ')}
                    </small>
                  </th>
                  {metrics.map((m) => (
                    <td key={m.key}>{metricText(m, row.totals)}</td>
                  ))}
                  <td>
                    {p.contracts.some((v) => v.year === row.year)
                      ? money(p.contracts.filter((v) => v.year === row.year).at(-1)!.salaryYen)
                      : '未記録'}
                  </td>
                </tr>
                {row.byClub &&
                  row.clubIds.length > 1 &&
                  Object.entries(row.byClub).map(([id, t]) => (
                    <tr key={id}>
                      <th className="ra-sticky">↳ {c.clubs.find((v) => v.clubId === id)?.name}</th>
                      {metrics.map((m) => (
                        <td key={m.key}>{metricText(m, t)}</td>
                      ))}
                      <td>
                        {p.contracts
                          .filter((v) => v.year === row.year && v.clubId === id)
                          .map((v) => money(v.salaryYen))
                          .join(' → ') || '―'}
                      </td>
                    </tr>
                  ))}
              </Fragment>
            ))}
            <tr className="r-total" data-own={period === 'career'}>
              <th className="ra-sticky">
                <button onClick={() => setPeriod('career')}>通算</button>
                <small>全所属合算</small>
              </th>
              {metrics.map((m) => (
                <td key={m.key}>{metricText(m, career)}</td>
              ))}
              <td>—</td>
            </tr>
          </tbody>
        </table>
      </div>
      {kind === 'fielding' && (
        <>
          <h3>{period === 'career' ? '通算' : `${period}年度`}の位置別守備記録</h3>
          <div className="r-table ra-scroll">
            <table>
              <thead>
                <tr>
                  <th>位置</th>
                  <th>出場</th>
                  <th>守備回</th>
                  <th>刺殺</th>
                  <th>補殺</th>
                  <th>失策*</th>
                  <th>併殺参加</th>
                </tr>
              </thead>
              <tbody>
                {selected.fielding.map((line) => (
                  <tr key={line.position}>
                    <th>
                      {positionLabels[line.position]} ({line.position})
                    </th>
                    <td>{line.gamesAtPosition}</td>
                    <td>{inningsText(line.fieldingOuts)}</td>
                    <td>{line.putouts}</td>
                    <td>{line.assists}</td>
                    <td>{line.errors ?? '—'}</td>
                    <td>{line.doublePlayParticipations}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!fieldingTotals(selected) && <p>守備記録がありません。</p>}
        </>
      )}
      {kind === 'fielding' && selected.fieldingIncomplete && (
        <p className="ra-note">
          守備記録のない試合が含まれます。守備回・刺殺・補殺は取得分のみです。
        </p>
      )}
      <p className="ra-note">
        — は未打席/未登板・未取得・分母0。率は通算カウンタから再計算します。
        {kind === 'fielding' && ' * 失策はゴロ捕球失策のみ。守備機会・守備率もその記録範囲です。'}
      </p>
    </section>
  );
}
