import { useMemo, useState } from 'react';
import { COMMON_ABILITIES, type CommonAbilityCode } from '../../players/abilities.ts';
import { PITCH_TYPES } from '../../data/pitch-types/index.ts';
import { battingAverage, era, innings, playerStats } from '../stats.ts';
import type { Career, CareerPlayer, RebootCommand } from '../types.ts';
import {
  playerName as name,
  money,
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

export function PlayerDetail({
  c,
  p,
  disabled,
  send,
  initialTab,
}: {
  c: Career;
  p: CareerPlayer;
  disabled: boolean;
  send: (command: RebootCommand) => Promise<void>;
  initialTab: PlayerInfoTab;
}) {
  const [tab, setTab] = useState<PlayerInfoTab>(initialTab);
  const date =
    c.season.phase === 'offseason' ? `${c.season.year}-11-30` : c.season.dates[c.season.dayIndex]!;
  const career = useMemo(
      () => (tab === 'stats' ? playerStats(c, p.playerId) : { batting: null, pitching: null }),
      [c, p.playerId, tab],
    ),
    years = [
      ...new Set(
        [...c.archives, c.season]
          .filter((s) => s.rosterAtStart.some((v) => v.playerId === p.playerId))
          .map((s) => s.year),
      ),
    ];
  return (
    <section className="r-player-detail" aria-label="選手詳細">
      <div className="rp-profile-header">
        <PositionBadge position={p.profile.primaryPosition} />
        <div>
          <p className="r-kicker">{p.retiredOn ? 'CAREER ARCHIVE / 引退' : 'PLAYER FILE / 現役'}</p>
          <h2>{name(p)}</h2>
          <p>
            {playerAge(p, date)}歳 · {throwingHandLabel(p.throwingHand)}投
            {battingHandLabel(p.battingHand)}打 · {p.profile.birthDate}生
          </p>
        </div>
        <PlayerCondition
          p={p}
          condition={c.management?.players[p.playerId]?.condition.conditionMilli}
          boundaries={c.management?.conditionConfig.stageBoundariesMilli}
        />
      </div>
      <p className="rp-affiliation">
        {p.clubId ? c.clubs.find((v) => v.clubId === p.clubId)?.name : `${p.retiredOn} 引退`} ／
        出生地：{p.profile.birthplace.countryCode}・{p.profile.birthplace.regionId ?? '未記録'}
      </p>
      <PlayerInfoTabs value={tab} onChange={setTab} />
      {tab === 'abilities' && (
        <div className="rp-detail-content">
          {[
            { label: '打撃・走塁', prefixes: ['batting.', 'running.'] },
            { label: '守備・捕手', prefixes: ['fielding.', 'catching.'] },
            { label: '身体・投手', prefixes: ['physical.', 'pitching.'] },
          ].map((group) => (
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
          <details>
            <summary>守備適性・習熟度・投手適性</summary>
            <p>守備の適性と習熟は別に保持しています。試合への反映は既存エンジンの対応範囲です。</p>
            <div className="r-position-skills">
              {Object.entries(p.development.positionSkills).map(([position, skill]) => (
                <div key={position}>
                  <b>{position}</b>
                  <span>適性 {Math.floor(skill.aptitudeMilli / 1000)}</span>
                  <span>
                    習熟 {Math.floor(skill.familiarity.valueMilli / 1000)} /{' '}
                    {Math.floor(skill.familiarity.ceilingMilli / 1000)}
                  </span>
                </div>
              ))}
            </div>
            <p>
              先発 {Math.floor(p.development.pitchingAptitudes.starterMilli / 1000)} ／ 救援{' '}
              {Math.floor(p.development.pitchingAptitudes.relieverMilli / 1000)}
            </p>
          </details>
          {!!p.pitches.length && (
            <>
              <h3>持ち球</h3>
              <div className="r-pitches">
                {p.pitches.map((pitch) => (
                  <div key={pitch.pitchId}>
                    <b>{PITCH_TYPES[pitch.pitchTypeCode].name}</b>
                    <span>
                      {(pitch.velocity.typicalCentiKph / 100).toFixed(1)}〜
                      {(pitch.velocity.maxCentiKph / 100).toFixed(1)} km/h
                    </span>
                    <small>
                      制球 {Math.floor(pitch.control.valueMilli / 1000)} ／ 再現性{' '}
                      {Math.floor(pitch.repeatability.valueMilli / 1000)}
                    </small>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
      {tab === 'stats' && (
        <div className="rp-detail-content">
          <h3>年度別と通算</h3>
          <div className="r-table">
            <table>
              <thead>
                <tr>
                  <th>年度</th>
                  <th>所属</th>
                  <th>打率</th>
                  <th>安打</th>
                  <th>本塁打</th>
                  <th>投球回</th>
                  <th>防御率</th>
                  <th>年俸</th>
                </tr>
              </thead>
              <tbody>
                {years.map((year) => {
                  const stats = playerStats(c, p.playerId, year),
                    contract = p.contracts.find((v) => v.year === year);
                  return (
                    <tr key={year}>
                      <th>{year}</th>
                      <td>{c.clubs.find((v) => v.clubId === contract?.clubId)?.name ?? '—'}</td>
                      <td>{battingAverage(stats.batting)}</td>
                      <td>{stats.batting?.hits ?? '—'}</td>
                      <td>{stats.batting?.homeRuns ?? '—'}</td>
                      <td>{innings(stats.pitching)}</td>
                      <td>{era(stats.pitching)}</td>
                      <td>{contract ? money(contract.salaryYen) : '未記録'}</td>
                    </tr>
                  );
                })}
                <tr className="r-total">
                  <th>通算</th>
                  <td>公式戦</td>
                  <td>{battingAverage(career.batting)}</td>
                  <td>{career.batting?.hits ?? '—'}</td>
                  <td>{career.batting?.homeRuns ?? '—'}</td>
                  <td>{innings(career.pitching)}</td>
                  <td>{era(career.pitching)}</td>
                  <td>—</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
      {tab === 'development' && (
        <div className="rp-detail-content">
          {!p.retiredOn && p.clubId === c.controlledClubId && (
            <label>
              継続する練習
              <select
                aria-label="継続する練習"
                value={p.training}
                disabled={disabled}
                onChange={(e) =>
                  void send({
                    kind: 'training',
                    playerId: p.playerId,
                    training: e.target.value as CareerPlayer['training'],
                  })
                }
              >
                {Object.entries(trainingLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <h3>能力の歩み</h3>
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
                    <td>
                      {
                        {
                          initial: '初期値',
                          seasonEnd: 'シーズン終了',
                          aging: '年度更新',
                          joined: '入団',
                        }[h.reason]
                      }
                    </td>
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
            {p.draft.year
              ? `${p.draft.year}年度・新人補充（試作）`
              : p.draft.origin === 'prototype-roster-extension'
                ? 'R2試作ロスター追加（架空テンプレート由来）'
                : '初期在籍（旧ドラフト情報は未記録）'}{' '}
            ／ 才能 {Math.floor(p.development.growthProfile.talentMilli / 1000)} ／ 向上心{' '}
            {Math.floor(p.development.growthProfile.ambitionMilli / 1000)}
          </p>
          <p className="rp-model-note">
            {c.management
              ? '調子は滑らかな波の試作モデルです。怪我は工事中です。'
              : '調子・怪我のモデルは工事中です。'}
            体力・疲労と能力履歴は保存された現在値です。
          </p>
        </div>
      )}
    </section>
  );
}
