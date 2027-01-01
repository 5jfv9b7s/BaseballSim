import { gamesFor, qualify } from '../awards.ts';
import { standings } from '../stats.ts';
import { DraftResults } from './DraftResults.tsx';
import type { Competition } from '../types.ts';
import { competitionView } from '../competition.ts';
import { competitionNames, CompetitionSwitch } from './CompetitionSwitch.tsx';
import { TeamRecords } from './TeamRecords.tsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Career } from '../types.ts';
import { recordIndex, recordRows, type RecordKind, type RecordPeriod } from '../records.ts';
import { compareMetric, metricText, RECORD_METRICS, recordKindLabels } from '../record-metrics.ts';
import { GenerationReport } from './GenerationReport.tsx';
import { Standings } from './Standings.tsx';
import { Ranking } from './Advanced.tsx';
import { PlayerDetail } from './PlayerDetail.tsx';
import './records.css';
import { Clubs, Choices, YearArrows, Crest } from './ClubControls.tsx';
import type { Route } from './MainMenu.tsx';

type Tab = RecordKind | 'draft' | 'team' | 'standings' | 'members' | 'generations';
const labels: [Tab, string][] = [
  ['batting', '打撃'],
  ['pitching', '投手'],
  ['fielding', '守備'],
  ['standings', '順位'],
  ['team', 'チーム成績'],
  ['draft', 'ドラフト'],
  ['generations', '世代別起用'],
  ['members', '年度のメンバー'],
];
export function RecordLimitations() {
  return (
    <details className="ra-limitations">
      <summary>指標の定義・取得範囲・今後の実装</summary>
      <p>
        選択中の区分の確定試合だけを集計。率は分子・分母を合算して算出し、—
        は未取得・未打席/未登板・分母0です。通算はこの世界で開始した年度以降だけです。
      </p>
      <p>
        守備の失策はゴロ捕球失策のみ。守備機会・守備率もその範囲に限定します。守備記録のない旧試合が混ざる場合は完全な率を出しません。
      </p>
      <ul>
        <li>投手の勝敗・セーブ・ホールド、盗塁・盗塁死は0.8.0以降の新規通常プレイで記録します。</li>
        <li>
          犠打・敬遠・暴投・捕逸の公式記録、投打合算の出場数、送球失策は未集計です。高度指標はゲーム内の近似値です。
        </li>
        <li>能力履歴は記録済みの22能力。過去の守備習熟度・上限・調子の日別推移は未保存です。</li>
      </ul>
      <div className="r-table ra-scroll">
        <table>
          <thead>
            <tr>
              <th>指標</th>
              <th>定義</th>
            </tr>
          </thead>
          <tbody>
            {Object.values(RECORD_METRICS)
              .flat()
              .map((m) => (
                <tr key={m.key}>
                  <th>{m.label}</th>
                  <td>{m.definition}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
export function RecordsScreen({
  go,
  c: source,
  period,
  onPeriod,
}: {
  c: Career;
  period: RecordPeriod;
  go: Route;
  onPeriod: (period: RecordPeriod) => void;
}) {
  const [advanced, setAdvanced] = useState<'team' | 'player' | null>(null);
  const [menu, show] = useState(true);
  const [league, selectLeague] = useState('');
  const [level, setLevel] = useState<Competition>('first');
  const c = competitionView(source, level);
  const [tab, setTab] = useState<Tab>('batting');
  const [search, setSearch] = useState('');
  const [clubId, setClubId] = useState('all');
  const [status, setStatus] = useState('all');
  const [recordedOnly, setRecordedOnly] = useState(false);
  const [qualOnly, setQualOnly] = useState(false);
  const games = useMemo(() => {
    const s = [...c.archives, c.season].find((s) => s.year === period);
    return new Map(s ? standings(c, s).map((r) => [r.clubId, r.games]) : []);
  }, [c, period]);
  const byQuota = !!c.annual && period !== 'career' && (tab === 'batting' || tab === 'pitching');
  const [minimum, setMinimum] = useState(0);
  const [sort, setSort] = useState({ key: 'avg', ascending: false });
  const [page, setPage] = useState(0);
  const [detailId, setDetailId] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const currentPlayers = useMemo(() => new Map(c.players.map((p) => [p.playerId, p])), [c]);
  const data = useMemo(() => (menu ? [] : recordRows(c, period)), [c, period, menu]);
  const metrics =
    tab === 'draft' ||
    tab === 'team' ||
    tab === 'standings' ||
    tab === 'members' ||
    tab === 'generations'
      ? []
      : RECORD_METRICS[tab];
  const metric = metrics.find((v) => v.key === sort.key) ?? metrics[0];
  const rows = useMemo(() => {
    if (tab === 'draft' || tab === 'team' || tab === 'generations' || tab === 'standings')
      return [];
    const q = search.normalize('NFKC').trim().toLowerCase();
    return data
      .map((row) =>
        clubId !== 'all' && row.byClub?.[clubId]
          ? { ...row, clubIds: [clubId], totals: row.byClub[clubId]! }
          : row,
      )
      .filter((row) => {
        if (byQuota && qualOnly) {
          const n = gamesFor(row, games),
            q = qualify(c, n, level);
          if (
            !n ||
            (tab === 'batting'
              ? (row.totals.batting?.plateAppearances ?? 0) < q.pa
              : (row.totals.pitching?.outsRecorded ?? 0) < q.outs)
          )
            return false;
        }
        const p = currentPlayers.get(row.playerId);
        const hasRecord =
          tab === 'batting'
            ? !!row.totals.batting
            : tab === 'pitching'
              ? !!row.totals.pitching
              : tab === 'fielding'
                ? !!row.totals.fielding.length
                : true;
        const size =
          tab === 'batting'
            ? (row.totals.batting?.plateAppearances ?? 0)
            : tab === 'pitching'
              ? (row.totals.pitching?.outsRecorded ?? 0) / 3
              : row.totals.fielding.reduce((n, line) => n + line.fieldingOuts, 0) / 3;
        return (
          (row.name + row.playerId).normalize('NFKC').toLowerCase().includes(q) &&
          (clubId === 'all' || row.clubIds.includes(clubId)) &&
          (!league ||
            row.clubIds.some((id) => c.clubs.find((t) => t.clubId === id)?.leagueId === league)) &&
          (status === 'all' ||
            (!!p &&
              (status === 'released'
                ? !!p.releasedOn
                : status === 'retired'
                  ? !!p.retiredOn
                  : !!p.clubId))) &&
          (tab === 'members' || ((!recordedOnly || hasRecord) && size >= minimum))
        );
      })
      .sort(
        (a, b) =>
          (metric
            ? compareMetric(metric.value(a.totals), metric.value(b.totals), sort.ascending)
            : a.name.localeCompare(b.name, 'ja')) || a.playerId.localeCompare(b.playerId),
      );
  }, [
    data,
    league,
    currentPlayers,
    tab,
    search,
    clubId,
    status,
    recordedOnly,
    minimum,
    byQuota,
    level,
    qualOnly,
    c,
    games,
    metric,
    sort.ascending,
  ]);
  const pageSize = 40;
  const actualPage = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  const shown = rows.slice(actualPage * pageSize, (actualPage + 1) * pageSize);
  const detail = currentPlayers.get(detailId);
  useEffect(() => {
    if (detail && !dialog.current?.open) dialog.current?.showModal();
    else if (!detail) dialog.current?.close();
  }, [detail]);
  const drafts = [...source.archives, source.season]
    .flatMap((s) => (s.draft && (period === 'career' || period === s.year) ? [s.draft] : []))
    .reverse();
  const index = recordIndex(c);
  const seasonInfo = period === 'career' ? null : index.seasons.get(period);
  const changeTab = (value: Tab) => {
    show(false);
    setTab(value);
    setPage(0);
    setMinimum(0);
    if (
      value !== 'draft' &&
      value !== 'team' &&
      value !== 'standings' &&
      value !== 'members' &&
      value !== 'generations'
    ) {
      const first = RECORD_METRICS[value][0]!;
      setSort({ key: first.key, ascending: !!first.ascending });
    }
  };
  const clubNames = (ids: string[]) =>
    ids.map((id) => c.clubs.find((v) => v.clubId === id)?.name ?? id).join(' / ') || '所属未記録';
  return (
    <section className="ra-records-screen" aria-label="全球団の成績閲覧">
      <div className="r-heading">
        <div>
          <h2>
            {advanced
              ? advanced === 'team'
                ? 'チーム指標'
                : '個人指標'
              : menu
                ? 'シーズン記録'
                : tab === 'draft'
                  ? '年度別ドラフト結果'
                  : tab === 'team'
                    ? 'チーム成績'
                    : tab === 'standings'
                      ? 'リーグ順位'
                      : '全球団の個人成績'}
          </h2>
          {tab !== 'draft' && (
            <p className="ra-asof">
              {competitionNames[level]}公式戦 ·{' '}
              {period === 'career'
                ? '世界内の全年度合算'
                : seasonInfo?.confirmedDate
                  ? `${seasonInfo.confirmedDate} 全試合終了時点`
                  : `${period}年度・記録なし`}{' '}
              {byQuota && '· 規定は所属球団の消化試合数から算定'}
            </p>
          )}
        </div>
        {(advanced || tab !== 'draft') && source.season.farmGames && (
          <CompetitionSwitch
            label="成績の切替"
            value={level}
            change={(value) => {
              setLevel(value);
              setPage(0);
            }}
          />
        )}
        <YearArrows
          years={[...c.archives, c.season].map((s) => s.year)}
          value={period === 'career' ? c.season.year : period}
          career={period === 'career'}
          change={(y) => {
            onPeriod(y);
            setPage(0);
          }}
        />
        <button
          aria-pressed={period === 'career'}
          onClick={() => {
            onPeriod('career');
            setPage(0);
          }}
        >
          通算
        </button>
      </div>
      {c.pennant && (
        <Choices
          label="対象リーグ"
          value={league}
          options={[
            ['', '両リーグ'],
            ['east', '東リーグ'],
            ['west', '西リーグ'],
          ]}
          change={(v) => {
            selectLeague(v);
            setClubId('all');
            setPage(0);
          }}
        />
      )}
      <Clubs
        clubs={c.clubs.filter((t) => !league || t.leagueId === league)}
        label="成績の球団"
        all="all"
        value={clubId}
        change={(v) => {
          setClubId(v);
          setPage(0);
        }}
      />
      {advanced ? (
        <>
          <button onClick={() => setAdvanced(null)}>‹ 記録メニュー</button>
          <Ranking
            key={period + level + league + clubId}
            c={source}
            level={level}
            period={period}
            team={advanced === 'team'}
            league={league}
            club={clubId}
            showPlayer={setDetailId}
          />
        </>
      ) : menu ? (
        <div className="rec-links">
          {(
            [
              ['チーム成績', ['standings', 'team', 'generations', 'members']],
              ['個人成績', ['batting', 'pitching', 'fielding']],
            ] as const
          ).map(([title, items]) => (
            <section key={title}>
              <h3>{title}</h3>
              {items.map((k) => (
                <button key={k} onClick={() => changeTab(k)}>
                  {labels.find((x) => x[0] === k)![1]}
                  <span aria-hidden="true">›</span>
                </button>
              ))}
              <button onClick={() => setAdvanced(title === '個人成績' ? 'player' : 'team')}>
                {title === '個人成績' ? '個人指標・WARランキング' : 'チーム指標・戦力比較'}
                <span aria-hidden="true">›</span>
              </button>
              {title === '個人成績' && (
                <button onClick={() => go('players', 'analysis')}>
                  比較・詳細分析 <span aria-hidden="true">›</span>
                </button>
              )}
            </section>
          ))}
          {source.annual && (
            <section>
              <h3>大会・表彰</h3>
              {['大会表', '年間表彰'].map((s) => (
                <button key={s} onClick={() => go('annual', s)}>
                  {s}
                  <span aria-hidden="true">›</span>
                </button>
              ))}
            </section>
          )}
          <section>
            <h3>歴代記録・メモリアル</h3>
            {source.annual &&
              ['メモリアル', '歴代順位', '殿堂'].map((s) => (
                <button key={s} onClick={() => go('annual', s)}>
                  {s}
                  <span aria-hidden="true">›</span>
                </button>
              ))}
            {source.draftConfig && (
              <button onClick={() => changeTab('draft')}>
                ドラフト記録<span aria-hidden="true">›</span>
              </button>
            )}
          </section>
        </div>
      ) : (
        <>
          <div className="option-strip">
            <button onClick={() => show(true)}>‹ 記録メニュー</button>
            {labels
              .filter(
                ([v]) =>
                  ['batting', 'pitching', 'fielding'].includes(tab) &&
                  ['batting', 'pitching', 'fielding'].includes(v),
              )
              .map(([v, l]) => (
                <button aria-pressed={v === tab} key={v} onClick={() => changeTab(v)}>
                  {l}
                </button>
              ))}
          </div>
          {tab === 'draft' ? (
            drafts.length ? (
              drafts.map((d) => (
                <DraftResults key={d.year} c={source} d={d} onPlayer={setDetailId} />
              ))
            ) : (
              <p>この年度のドラフトはまだ行われていません。</p>
            )
          ) : tab === 'team' ? (
            <TeamRecords c={c} period={period} leagueId={league} clubId={clubId} />
          ) : tab === 'generations' ? (
            <GenerationReport
              c={c}
              period={period}
              clubId={clubId}
              onClub={(id) => {
                setClubId(id);
                setPage(0);
              }}
            />
          ) : tab === 'standings' ? (
            period === 'career' ? (
              <p>順位は年度ごとに表示します。表示年度を選択してください。</p>
            ) : (
              <Standings c={c} year={period} league={league} target={clubId} />
            )
          ) : (
            <>
              <div className="ra-filters">
                <label>
                  成績の選手検索
                  <input
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(0);
                    }}
                    placeholder="名前・選手ID"
                  />
                </label>
                <Choices
                  label="現役・引退"
                  value={status}
                  options={[
                    ['all', '全選手'],
                    ['active', '現役'],
                    ['retired', '引退'],
                    ['released', '自由契約'],
                  ]}
                  change={(v) => {
                    setStatus(v);
                    setPage(0);
                  }}
                />
                {tab !== 'members' && (
                  <>
                    <label>
                      {tab === 'batting'
                        ? '最小打席数'
                        : tab === 'pitching'
                          ? '最小投球回（整数）'
                          : '最小守備回（整数）'}
                      <input
                        type="number"
                        min="0"
                        max="1000000"
                        step="1"
                        value={minimum}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          setMinimum(Number.isSafeInteger(n) && n >= 0 ? Math.min(n, 1000000) : 0);
                          setPage(0);
                        }}
                      />
                    </label>
                    <label className="r-check">
                      <input
                        type="checkbox"
                        checked={recordedOnly}
                        onChange={(e) => {
                          setRecordedOnly(e.target.checked);
                          setPage(0);
                        }}
                      />
                      記録のある選手のみ
                    </label>
                    {byQuota && (
                      <label className="r-check">
                        <input
                          type="checkbox"
                          checked={qualOnly}
                          onChange={(e) => {
                            setQualOnly(e.target.checked);
                            setPage(0);
                          }}
                        />
                        {tab === 'batting' ? '規定打席' : '規定投球回'}到達のみ
                      </label>
                    )}
                  </>
                )}
              </div>
              {tab === 'members' && <h3>年度のメンバー</h3>}
              <div className="ra-table-toolbar">
                <span>
                  {rows.length}人
                  {period === 'career' && clubId !== 'all'
                    ? ' · 所属履歴で抽出、成績は全所属合算'
                    : ''}
                </span>
                <small>
                  {tab === 'members'
                    ? '引退表示・主位置は現在の保持値'
                    : '列名で並べ替え · 選手名から詳細'}
                </small>
              </div>
              <div
                className="r-table ra-scroll ra-record-table"
                role="region"
                aria-label="全球団の個人成績表"
                tabIndex={0}
              >
                <table>
                  <caption className="r-sr-only">
                    {period === 'career' ? '通算' : `${period}年度`}{' '}
                    {tab === 'members' ? '年度のメンバー' : recordKindLabels[tab]}
                  </caption>
                  <thead>
                    <tr>
                      <th className="ra-sticky">
                        選手 / {period === 'career' ? '所属履歴' : '当時の球団'}
                      </th>
                      {tab === 'members' ? (
                        <>
                          <th>現在の主位置</th>
                          <th>現在の区分</th>
                        </>
                      ) : (
                        metrics.map((m) => (
                          <th
                            key={m.key}
                            aria-sort={
                              metric?.key === m.key
                                ? sort.ascending
                                  ? 'ascending'
                                  : 'descending'
                                : 'none'
                            }
                          >
                            <button
                              title={m.definition}
                              onClick={() => {
                                setSort({
                                  key: m.key,
                                  ascending:
                                    metric?.key === m.key ? !sort.ascending : !!m.ascending,
                                });
                                setPage(0);
                              }}
                            >
                              {m.label}
                              {metric?.key === m.key ? (sort.ascending ? ' ▲' : ' ▼') : ''}
                            </button>
                          </th>
                        ))
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((row) => {
                      const p = currentPlayers.get(row.playerId);
                      return (
                        <tr
                          key={row.playerId}
                          data-player-id={row.playerId}
                          data-own={row.clubIds.includes(c.controlledClubId)}
                        >
                          <th className="ra-sticky">
                            <button
                              disabled={!p}
                              onClick={() => setDetailId(row.playerId)}
                              aria-label={`${row.name}の詳細`}
                            >
                              <b>
                                {row.name}
                                <span aria-hidden="true"> ›</span>
                              </b>
                              <small>
                                {row.clubIds.map((id) => {
                                  const t = c.clubs.find((x) => x.clubId === id);
                                  return t ? <Crest key={id} club={t} /> : null;
                                })}
                                {clubNames(row.clubIds)}
                                {p?.retiredOn && ' · 引退'}
                                {p?.releasedOn && ' · 自由契約'}
                              </small>
                            </button>
                          </th>
                          {tab === 'members' ? (
                            <>
                              <td>{p?.profile.primaryPosition ?? '—'}</td>
                              <td>
                                {p
                                  ? p.releasedOn
                                    ? '自由契約'
                                    : p.retiredOn
                                      ? '引退'
                                      : '現役'
                                  : '未記録'}
                              </td>
                            </>
                          ) : (
                            metrics.map((m) => (
                              <td key={m.key} data-metric={m.key}>
                                {metricText(m, row.totals)}
                              </td>
                            ))
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {!rows.length && <p>該当する記録がありません。絞り込み条件を変更してください。</p>}
              <div className="ra-pagination">
                <span>
                  {rows.length
                    ? `${actualPage * pageSize + 1}—${Math.min(rows.length, (actualPage + 1) * pageSize)} / ${rows.length}人`
                    : '0人'}
                </span>
                <button disabled={actualPage === 0} onClick={() => setPage(actualPage - 1)}>
                  前の40人
                </button>
                <button
                  disabled={(actualPage + 1) * pageSize >= rows.length}
                  onClick={() => setPage(actualPage + 1)}
                >
                  次の40人
                </button>
              </div>
            </>
          )}
          {tab === 'fielding' && rows.some((r) => r.totals.fieldingIncomplete) && (
            <p className="ra-note">
              一部の試合は守備記録未取得。守備回・刺殺・補殺は取得分のみの集計です。
            </p>
          )}
          <RecordLimitations />
        </>
      )}
      {detail && (
        <dialog
          ref={dialog}
          className="ra-detail-dialog"
          aria-label="成績からの選手詳細"
          onCancel={(e) => {
            e.preventDefault();
            setDetailId('');
          }}
        >
          <header>
            <span>PLAYER RECORD · 閲覧</span>
            <button onClick={() => setDetailId('')}>一覧へ戻る</button>
          </header>
          <PlayerDetail
            key={detail.playerId}
            c={source}
            initialLevel={level}
            p={detail}
            disabled={true}
            send={async () => {}}
            overview={!!advanced}
            initialTab={advanced ? 'analysis' : 'stats'}
            initialPeriod={!advanced && tab === 'draft' ? 'career' : period}
            initialKind={
              tab === 'batting' || tab === 'pitching' || tab === 'fielding' ? tab : undefined
            }
          />
        </dialog>
      )}
    </section>
  );
}
