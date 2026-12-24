import { useMemo, useState } from 'react';
import type { Career } from '../types.ts';
import type { RecordPeriod } from '../records.ts';
import {
  ageGroups,
  cohortLabels,
  entryGroups,
  generationReports,
  usagePercent,
  type Cohort,
  type UsageCounts,
} from '../generations.ts';
import { StatsChart } from './StatsChart.tsx';
import './generation-report.css';

const measures = { players: '開幕在籍', pa: '打席', outs: '投球アウト' };
type Measure = keyof UsageCounts;
const keys = Object.keys(measures) as Measure[];
const formatRate = (rate: number | null) => (rate === null ? '—' : rate.toFixed(2) + '%');

function Share({ metric, n, total }: { metric: Measure; n: number; total: number }) {
  const rate = usagePercent(n, total);
  return (
    <div className="rg-share" data-measure={metric}>
      <span className="rg-compact">{measures[metric]}</span>
      <span>{n.toLocaleString('ja-JP')}</span>
      <span className="rg-rail" aria-hidden="true">
        {rate !== null && <i style={{ width: rate + '%' }} />}
      </span>
      <strong>{formatRate(rate)}</strong>
    </div>
  );
}

export function GenerationReport({
  c,
  period,
  clubId,
  onClub,
}: {
  c: Career;
  period: RecordPeriod;
  clubId: string;
  onClub: (id: string) => void;
}) {
  const [group, setGroup] = useState<Cohort>('young');
  const [measure, setMeasure] = useState<Measure>('pa');
  const { years, career } = useMemo(() => generationReports(c, clubId), [c, clubId]);
  const report = period === 'career' ? career : years.find((s) => s.year === period)!;
  const club = c.clubs.find((v) => v.clubId === clubId);
  const points = years.map((s) => {
    const value = usagePercent(s.groups[group][measure], s.total[measure]);
    return {
      key: String(s.year),
      label: String(s.year),
      value,
      detail: `${formatRate(value)}（${s.groups[group][measure]} / ${s.total[measure]}）`,
    };
  });
  const peak = Math.max(0, ...points.map((p) => p.value ?? 0));
  const maximum = peak ? [4, 8, 20, 40, 60, 80, 100].find((n) => n >= peak) : 100;
  return (
    <section className="rg-report" aria-label="世代別起用">
      <div className="rg-controls">
        <label>
          当時の球団
          <select value={clubId} aria-label="起用の球団" onChange={(e) => onClub(e.target.value)}>
            <option value="all">全球団</option>
            {c.clubs.map((v) => (
              <option key={v.clubId} value={v.clubId}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
        <div className="rg-total">
          <span>{period === 'career' ? '通算・延べ在籍' : `${period}年度・開幕在籍`}</span>
          <strong>{report.total.players.toLocaleString('ja-JP')}人</strong>
          <span>{report.total.pa.toLocaleString('ja-JP')} 打席</span>
          <span>{report.total.outs.toLocaleString('ja-JP')} 投球アウト</span>
        </div>
      </div>
      <div className="rg-grid">
        <div className="rg-breakdown">
          {[ageGroups, entryGroups].map((groups, i) => (
            <section key={i} aria-label={i ? '加入時期別' : '開幕年齢別'}>
              <div className="rg-line rg-columns">
                <h3>{i ? '加入時期別' : '開幕年齢別'}</h3>
                {keys.map((k) => (
                  <span key={k}>{measures[k]}</span>
                ))}
              </div>
              {groups.map((key) => {
                const values = report.groups[key];
                if (key.startsWith('unknown') && !keys.some((k) => career.groups[key][k]))
                  return null;
                return (
                  <div className="rg-line" key={key} data-group={key} data-selected={group === key}>
                    <button aria-pressed={group === key} onClick={() => setGroup(key)}>
                      {cohortLabels[key]}
                    </button>
                    {keys.map((k) => (
                      <Share key={k} metric={k} n={values[k]} total={report.total[k]} />
                    ))}
                  </div>
                );
              })}
            </section>
          ))}
          <p>
            各年度の開幕時点で分類。通算は年度ごとの実数を合算します。割合の分母が0のときは — です。
          </p>
        </div>
        <div className="rg-history">
          <div className="rp-tabs" role="group" aria-label="起用推移の指標">
            {keys.map((k) => (
              <button key={k} aria-pressed={measure === k} onClick={() => setMeasure(k)}>
                {measures[k]}
              </button>
            ))}
          </div>
          <StatsChart
            title={`${cohortLabels[group]}の${measures[measure]}割合`}
            description={`${club?.name ?? '全球団'} · 全年度の推移`}
            points={points}
            unit="%"
            maximum={maximum}
          />
        </div>
      </div>
    </section>
  );
}
