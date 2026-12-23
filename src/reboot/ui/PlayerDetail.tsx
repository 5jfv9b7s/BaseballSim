import { COMMON_ABILITIES, abilityRank } from '../../players/abilities.ts';
import { PITCH_TYPES } from '../../data/pitch-types/index.ts';
import { battingAverage, era, innings, playerStats } from '../stats.ts';
import type { Career, CareerPlayer, RebootCommand } from '../types.ts';
import { playerName as name, money, trainingLabels } from './format.ts';

export function PlayerDetail({
  c,
  p,
  disabled,
  send,
}: {
  c: Career;
  p: CareerPlayer;
  disabled: boolean;
  send: (command: RebootCommand) => Promise<void>;
}) {
  const career = playerStats(c, p.playerId),
    years = [
      ...new Set(
        [...c.archives, c.season]
          .filter((s) => s.rosterAtStart.some((v) => v.playerId === p.playerId))
          .map((s) => s.year),
      ),
    ];
  return (
    <section className="r-player-detail" aria-label="選手詳細">
      <div className="r-heading">
        <div>
          <p className="r-kicker">{p.retiredOn ? 'CAREER ARCHIVE / 引退' : 'PLAYER FILE / 現役'}</p>
          <h2>{name(p)}</h2>
          <p>
            {p.profile.primaryPosition} · {p.throwingHand}投 {p.battingHand}打 ·{' '}
            {p.profile.birthDate}生まれ
          </p>
        </div>
        <div className="r-state">
          <span>
            体力 <b>{Math.floor(p.energyMilli / 1000)}</b>
            <meter min="0" max="100000" value={p.energyMilli} />
          </span>
          <span>
            疲労 <b>{Math.floor(p.fatigueMilli / 1000)}</b>
            <meter min="0" max="100000" value={p.fatigueMilli} />
          </span>
        </div>
      </div>
      <p>
        {p.clubId ? c.clubs.find((v) => v.clubId === p.clubId)?.name : `${p.retiredOn} 引退`} ／
        出生地：{p.profile.birthplace.countryCode}・{p.profile.birthplace.regionId ?? '未記録'}
      </p>
      {!p.retiredOn && p.clubId === c.controlledClubId && (
        <label>
          継続する練習
          <select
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
      <h3>基本能力</h3>
      <div className="r-abilities">
        {(Object.keys(COMMON_ABILITIES) as (keyof typeof COMMON_ABILITIES)[]).map((code) => {
          const a = p.abilities[code];
          return (
            <div key={code}>
              <span>{COMMON_ABILITIES[code]}</span>
              <b>
                {abilityRank(a.valueMilli)} {Math.floor(a.valueMilli / 1000)}
              </b>
              <meter
                min="0"
                max="120000"
                value={a.valueMilli}
                aria-label={COMMON_ABILITIES[code]}
              />
              <small>上限 {Math.floor(a.ceilingMilli / 1000)}</small>
            </div>
          );
        })}
      </div>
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
          : '初期在籍（旧ドラフト情報は未記録）'}{' '}
        ／ 才能 {Math.floor(p.development.growthProfile.talentMilli / 1000)} ／ 向上心{' '}
        {Math.floor(p.development.growthProfile.ambitionMilli / 1000)}
      </p>
    </section>
  );
}
