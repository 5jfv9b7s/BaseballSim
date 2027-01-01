import locations from '../../data/initial-2026/seibu/locations.json' with { type: 'json' };
import { factorNames } from '../retirement.ts';
import type { Competition } from '../types.ts';
import { injured } from '../management.ts';
import { lazy, Suspense, useState } from 'react';
import { COMMON_ABILITIES, type CommonAbilityCode } from '../../players/abilities.ts';
import { Crest, Choices } from './ClubControls.tsx';
import { PitchMap } from './PitchMap.tsx';
import type { RecordPeriod, RecordKind } from '../records.ts';
import { PlayerStatistics } from './PlayerStatistics.tsx';
import { DefenseSkills } from './DefenseSkills.tsx';
import { AbilityHistory, historyLabels } from './AbilityHistory.tsx';
import './records.css';
import type { Career, CareerPlayer, RebootCommand } from '../types.ts';
import {
  playerName as name,
  trainingLabels,
  playerAge,
  throwingHandLabel,
  battingHandLabel,
} from './format.ts';
import { PositionBadge } from './PlayerPlate.tsx';
import {
  AbilityGrid,
  PlayerCondition,
  PlayerInfoTabs,
  type PlayerInfoTab,
} from './PlayerPanels.tsx';

import { PlayerGrowth, PlayerEvents } from './EventGames.tsx';
import { PersonalHonors } from './AnnualScreen.tsx';
import { History, ContractHistory } from './FrontOffice.tsx';
const Analysis = lazy(() => import('./Analysis.tsx'));
import { Individual, FocusPractice } from './Individual.tsx';
export function PlayerDetail({
  c,
  p,
  disabled,
  send,
  back,
  initialTab,
  initialPeriod,
  overview,
  initialKind,
  initialLevel,
}: {
  c: Career;
  p: CareerPlayer;
  disabled: boolean;
  send: (command: RebootCommand) => Promise<void>;
  back?: () => void;
  initialTab: PlayerInfoTab;
  initialPeriod?: RecordPeriod;
  overview?: boolean;
  initialKind?: RecordKind;
  initialLevel?: Competition;
}) {
  const reports = [...c.archives, c.season].flatMap(
    (s) =>
      s.exitLog?.requests
        .filter((r) => r.playerId === p.playerId)
        .map((r) => ({ ...r, year: s.year })) ?? [],
  );
  const departed = p.retiredOn ?? p.releasedOn;
  const [compare, showCompare] = useState(false);
  const [tab, setTab] = useState<PlayerInfoTab>(initialTab);
  const date =
    c.season.phase === 'offseason' ? `${c.season.year}-11-30` : c.season.dates[c.season.dayIndex]!;
  return (
    <section className="r-player-detail" aria-label="選手詳細">
      {back && (
        <button className="ux-back" onClick={back}>
          ‹ 一覧に戻る
        </button>
      )}
      <div className="rp-profile-header">
        {p.clubId && <Crest club={c.clubs.find((x) => x.clubId === p.clubId)!} />}
        <PositionBadge position={p.profile.primaryPosition} />
        <div>
          <p className="r-kicker">{p.releasedOn ? '自由契約' : p.retiredOn ? '引退' : '現役'}</p>
          <h2>{name(p)}</h2>
          <p>
            {departed ? '退団時 ' : '現在 '}
            {playerAge(p, departed ?? date)}歳 · {throwingHandLabel(p.throwingHand)}投
            {battingHandLabel(p.battingHand)}打 · {p.profile.birthDate}生
          </p>
        </div>
        <PlayerCondition
          injury={injured(c, p.playerId) ? c.management!.players[p.playerId]!.injury : undefined}
          p={p}
          condition={c.management?.players[p.playerId]?.condition.conditionMilli}
          boundaries={c.management?.conditionConfig.stageBoundariesMilli}
        />
      </div>
      <p className="rp-affiliation">
        {p.clubId
          ? c.clubs.find((v) => v.clubId === p.clubId)?.name
          : p.releasedOn
            ? `${p.releasedOn} 自由契約`
            : `${p.retiredOn} 引退`}{' '}
        ／ {p.draft.origin === 'assessed-2026' ? '出身地' : '出生地'}　
        {p.draft.origin === 'assessed-2026'
          ? (locations.regions.find((r) => r.regionId === p.profile.birthplace.regionId)?.name ??
            (p.profile.birthplace.countryCode === 'JP'
              ? '日本（地域未記録）'
              : new Intl.DisplayNames('ja', { type: 'region' }).of(
                  p.profile.birthplace.countryCode,
                )))
          : [p.profile.birthplace.countryCode, p.profile.birthplace.regionId]
              .filter(Boolean)
              .join(' ')}
      </p>
      <p className="ra-asof">
        {departed ? `能力・状態は退団時の保持値（${departed}）` : `現在能力・状態：${date}`} ／
        成績の年度選択では変わりません。
      </p>
      <div className="ux-player-tabs">
        <PlayerInfoTabs
          analysis
          value={tab}
          onChange={(v) => {
            showCompare(false);
            setTab(v);
          }}
        />
        <button
          onClick={() => {
            showCompare(true);
            setTab('analysis');
          }}
        >
          比較する
        </button>
      </div>
      {tab === 'analysis' && (
        <Suspense fallback={<p>読み込み中…</p>}>
          <Analysis
            key={p.playerId + String(compare)}
            compare={compare}
            overview={overview}
            c={c}
            p={p}
            initialPeriod={initialPeriod}
            initialLevel={initialLevel}
          />
        </Suspense>
      )}
      {tab === 'abilities' && (
        <div className="rp-detail-content">
          <Individual c={c} p={p} />
          {!!p.pitches.length && <PitchMap key={p.playerId} p={p} />}
          {[
            { label: '打撃・走塁', prefixes: ['batting.', 'running.'] },
            { label: '基礎守備能力', prefixes: ['fielding.'] },
            { label: '捕手能力', prefixes: ['catching.'] },
            { label: '身体・投手', prefixes: ['physical.', 'pitching.'] },
          ]
            .sort((a, b) =>
              p.pitches.length
                ? Number(b.label === '身体・投手') - Number(a.label === '身体・投手')
                : 0,
            )
            .map((group) => (
              <section className="rp-ability-group" key={group.label}>
                <h3>{group.label}</h3>
                <AbilityGrid
                  p={p}
                  codes={(Object.keys(COMMON_ABILITIES) as CommonAbilityCode[]).filter((code) =>
                    group.prefixes.some((prefix) => code.startsWith(prefix)),
                  )}
                />
              </section>
            ))}
          <DefenseSkills key={p.playerId} p={p} />
        </div>
      )}
      {tab === 'stats' && (
        <>
          {c.annual && <PersonalHonors c={c} p={p} />}
          {c.cycle && <PlayerEvents c={c} p={p} />}
          <PlayerStatistics
            key={p.playerId}
            c={c}
            p={p}
            initialPeriod={initialPeriod}
            initialKind={initialKind}
            initialLevel={initialLevel}
          />
        </>
      )}
      {tab === 'development' && (
        <div className="rp-detail-content">
          {!p.retiredOn && p.clubId === c.controlledClubId && (
            <Choices
              label="継続する練習"
              value={p.autoTraining ? 'auto' : p.training}
              options={
                Object.entries({ ...trainingLabels, auto: 'おまかせ' }) as [
                  CareerPlayer['training'] | 'auto',
                  string,
                ][]
              }
              disabled={disabled}
              change={(training) =>
                void send({ kind: 'training', playerIds: [p.playerId], training })
              }
            />
          )}
          <FocusPractice c={c} p={p} send={send} disabled={disabled} />
          <History c={c} id={p.playerId} />
          <ContractHistory c={c} p={p} />
          {reports.length > 0 && (
            <section aria-label="引退と残留交渉の履歴">
              <h3>引退申し出・残留交渉</h3>
              {reports.map((r) => (
                <details key={r.year}>
                  <summary>
                    {r.year}年 · {r.age}歳　{factorNames[r.reason]} ／{' '}
                    {
                      {
                        requested: '交渉前',
                        retired: '引退',
                        declined: '残留交渉不成立・引退',
                        stayed: '残留承諾',
                        protected: '人数確保のため保留',
                      }[r.outcome]
                    }
                  </summary>
                  <p>
                    直近{r.usage.length}年の稼働率（新しい順）{' '}
                    {r.usage.map((u) => Math.round(u * 100) + '%').join('・')} ／ 負傷合計{' '}
                    {r.injuredDays}日
                  </p>
                  <p>
                    引退判定 {(r.chance * 100).toFixed(2)}%　
                    {Object.entries(r.factors)
                      .map(
                        ([key, v]) =>
                          factorNames[key as keyof typeof factorNames] +
                          ' ' +
                          (v * 100).toFixed(2) +
                          '%',
                      )
                      .join(' ／ ')}
                  </p>
                </details>
              ))}
            </section>
          )}
          <AbilityHistory p={p} date={date} />
          {c.cycle && <PlayerGrowth c={c} p={p} />}
          <div className="r-table">
            <table>
              <thead>
                <tr>
                  <th>日付</th>
                  <th>区切り</th>
                  <th>右ミート</th>
                  <th>右パワー</th>
                  <th>走力</th>
                  <th>守備範囲</th>
                </tr>
              </thead>
              <tbody>
                {p.history.map((h, i) => (
                  <tr key={i}>
                    <th>{h.date}</th>
                    <td>{historyLabels[h.reason]}</td>
                    {(
                      [
                        'batting.contactVsRight',
                        'batting.powerVsRight',
                        'running.speed',
                        'fielding.range',
                      ] as const
                    ).map((code) => (
                      <td key={code}>{(h.abilities[code] / 1000).toFixed(2)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            入団：
            {p.draft.origin === 'draft'
              ? `${p.profile.firstProYear}年入団 ／ ${p.draft.year}年ドラフト${p.draft.round}位`
              : p.draft.year
                ? `${p.draft.year}年度・新人補充（試作）`
                : p.draft.origin === 'prototype-roster-extension'
                  ? '試作ロスター追加（架空テンプレート由来）'
                  : '初期在籍（旧ドラフト情報は未記録）'}{' '}
            ／ 才能 {Math.floor(p.development.growthProfile.talentMilli / 1000)} ／ 向上心{' '}
            {Math.floor(p.development.growthProfile.ambitionMilli / 1000)}
          </p>
          {c.pennant && (
            <section aria-label="傷病履歴">
              <h3>傷病履歴（試作）</h3>
              {c.pennant.injuries.some((v) => v.playerId === p.playerId) ? (
                <div className="r-table">
                  <table>
                    <thead>
                      <tr>
                        <th>発生日</th>
                        <th>復帰予定日</th>
                      </tr>
                    </thead>
                    <tbody>
                      {c.pennant.injuries
                        .filter((v) => v.playerId === p.playerId)
                        .map((v) => (
                          <tr key={v.occurredOn}>
                            <td>{v.occurredOn}</td>
                            <td>{v.recoverOn}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p>記録なし</p>
              )}
            </section>
          )}
          <p className="rp-model-note">
            {c.management
              ? c.pennant
                ? '調子は滑らかな波、怪我は出場・疲労に基づく試作です。復帰日まで出場しません。'
                : '調子は滑らかな波の試作モデルです。この短縮保存には怪我モデルを導入していません。'
              : '調子・怪我のモデルは工事中です。'}
            体力・疲労と能力履歴は保存された現在値です。
          </p>
        </div>
      )}
    </section>
  );
}
