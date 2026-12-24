import { useState } from 'react';
import { COMMON_ABILITIES, type CommonAbilityCode } from '../../players/abilities.ts';
import { PITCH_TYPES } from '../../data/pitch-types/index.ts';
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

export function PlayerDetail({
  c,
  p,
  disabled,
  send,
  initialTab,
  initialPeriod,
  initialKind,
}: {
  c: Career;
  p: CareerPlayer;
  disabled: boolean;
  send: (command: RebootCommand) => Promise<void>;
  initialTab: PlayerInfoTab;
  initialPeriod?: RecordPeriod;
  initialKind?: RecordKind;
}) {
  const [tab, setTab] = useState<PlayerInfoTab>(initialTab);
  const date =
    c.season.phase === 'offseason' ? `${c.season.year}-11-30` : c.season.dates[c.season.dayIndex]!;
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
      <p className="ra-asof">
        {p.retiredOn ? `能力・状態は引退時の保持値（${p.retiredOn}）` : `現在能力・状態：${date}`}{' '}
        ／ 成績の年度選択では変わりません。
      </p>
      <PlayerInfoTabs value={tab} onChange={setTab} />
      {tab === 'abilities' && (
        <div className="rp-detail-content">
          {[
            { label: '打撃・走塁', prefixes: ['batting.', 'running.'] },
            { label: '基礎守備能力', prefixes: ['fielding.'] },
            { label: '捕手能力', prefixes: ['catching.'] },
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
          <DefenseSkills p={p} />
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
        <PlayerStatistics
          key={p.playerId}
          c={c}
          p={p}
          initialPeriod={initialPeriod}
          initialKind={initialKind}
        />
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
          <AbilityHistory p={p} date={date} />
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
