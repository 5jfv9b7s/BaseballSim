import { useMemo, useState } from 'react';
import {
  COMMON_ABILITIES,
  FIELD_POSITIONS,
  type CommonAbilityCode,
} from '../../players/abilities.ts';
import { BACKGROUND_NAMES } from '../../world/player-profile-types.ts';
import { PITCH_TYPES } from '../../data/pitch-types/index.ts';
import type { Career, CareerPlayer } from '../types.ts';
import type { DraftState, Prospect } from '../draft-types.ts';
import { Crest } from './ClubControls.tsx';
import { playingStrength, potential, scoutInterest } from '../draft.ts';
import { ageOn } from '../age.ts';
import {
  playerName,
  money,
  positionLabels,
  throwingHandLabel,
  battingHandLabel,
} from './format.ts';
import { PositionBadge } from './PlayerPlate.tsx';
import './draft.css';

export const yearAge = (p: CareerPlayer, year: number) => ageOn(p, year + 1 + '-04-01');
const score = (n: number) => (n / 1000).toFixed(1);
const labels = { skills: '能力', defense: '適性・習熟', growth: '成長', pitches: '持ち球' };
export function ScoutCard({
  p,
  compare,
  year,
  market,
  asOf,
}: {
  market?: boolean;
  asOf?: string;
  p: Prospect;
  compare?: Prospect;
  year: number;
}) {
  const [tab, setTab] = useState<keyof typeof labels>('skills');
  const players = compare && compare !== p ? [p, compare] : [p];
  const value = (n: number, limit?: number) => (
    <span className="rd-value">
      <b>{score(n)}</b>
      {limit !== undefined && <small> / {score(limit)}</small>}
      <span className="rd-meter">
        <i style={{ width: (limit ?? n) / 1200 + '%' }} />
        <i style={{ width: n / 1200 + '%' }} />
      </span>
    </span>
  );
  return (
    <section className="rd-card" aria-label="候補詳細">
      <div className="rd-card-head">
        {players.map((q, i) => (
          <div key={q.playerId}>
            <small>
              {i ? '比較対象' : '選択中'}　{q.style}
            </small>
            <h3>
              <PositionBadge position={q.profile.primaryPosition} />
              {playerName(q)}
            </h3>
            <span>
              {BACKGROUND_NAMES[q.profile.background]} · {asOf ? ageOn(q, asOf) : yearAge(q, year)}
              歳　
              {throwingHandLabel(q.throwingHand)}投{battingHandLabel(q.battingHand)}打
            </span>
            <small>
              {!market && (
                <>
                  一軍実績　WAR — ／ wRC+ — ／ FIP —<br />
                </>
              )}
              {market && q.clubId ? '現年俸' : '希望年俸'}　{money(q.askingYen)}
            </small>
          </div>
        ))}
      </div>
      <div className="rd-tabs" role="group" aria-label="候補の情報">
        {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => (
          <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>
            {labels[k]}
          </button>
        ))}
      </div>
      <div className="rd-scroll" key={p.playerId + tab}>
        {tab === 'skills' && (
          <table>
            <thead>
              <tr>
                <th>共通22能力</th>
                {players.map((q) => (
                  <th key={q.playerId}>現在 / 上限</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(Object.keys(COMMON_ABILITIES) as CommonAbilityCode[]).map((k) => (
                <tr key={k}>
                  <th>{COMMON_ABILITIES[k]}</th>
                  {players.map((q) => (
                    <td key={q.playerId}>
                      {value(q.abilities[k].valueMilli, q.abilities[k].ceilingMilli)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === 'defense' && (
          <table>
            <thead>
              <tr>
                <th>位置</th>
                {players.map((q) => (
                  <th key={q.playerId}>適性　習熟 / 上限</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {FIELD_POSITIONS.map((pos) => (
                <tr key={pos}>
                  <th>{positionLabels[pos]}</th>
                  {players.map((q) => {
                    const r = q.development.positionSkills[pos];
                    return (
                      <td key={q.playerId}>
                        <b>{score(r.aptitudeMilli)}</b>　{score(r.familiarity.valueMilli)} /{' '}
                        {score(r.familiarity.ceilingMilli)}
                      </td>
                    );
                  })}
                </tr>
              ))}
              <tr>
                <th>先発 / 救援</th>
                {players.map((q) => (
                  <td key={q.playerId}>
                    {score(q.development.pitchingAptitudes.starterMilli)} /{' '}
                    {score(q.development.pitchingAptitudes.relieverMilli)}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        )}
        {tab === 'growth' && (
          <table>
            <thead>
              <tr>
                <th>成長要素</th>
                {players.map((q) => (
                  <th key={q.playerId}>{q.familyName}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>才能</th>
                {players.map((q) => (
                  <td key={q.playerId}>{value(q.development.growthProfile.talentMilli)}</td>
                ))}
              </tr>
              <tr>
                <th>向上心</th>
                {players.map((q) => (
                  <td key={q.playerId}>{value(q.development.growthProfile.ambitionMilli)}</td>
                ))}
              </tr>
              <tr>
                <th>平均伸びしろ</th>
                {players.map((q) => (
                  <td key={q.playerId}>{value(potential(q))}</td>
                ))}
              </tr>
              {(['physical', 'technique', 'judgment'] as const).map((k, i) => (
                <tr key={k}>
                  <th>{['身体', '技術', '判断'][i]}ピーク</th>
                  {players.map((q) => (
                    <td key={q.playerId}>{q.growthPeaks[k]}歳</td>
                  ))}
                </tr>
              ))}
              <tr>
                <th>生年月日</th>
                {players.map((q) => (
                  <td key={q.playerId}>{q.profile.birthDate}</td>
                ))}
              </tr>
              <tr>
                <th>身長 / 体重</th>
                {players.map((q) => (
                  <td key={q.playerId}>
                    {q.profile.heightMm / 10}cm / {q.profile.weightGrams / 1000}kg
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        )}
        {tab === 'pitches' &&
          players.map((q) => (
            <div className="rd-arm" key={q.playerId}>
              <strong>{playerName(q)}</strong>
              {!q.pitches.length && <p>登録球種なし</p>}
              {q.pitches.map((pitch) => (
                <div key={pitch.pitchId}>
                  <b>
                    {PITCH_TYPES[pitch.pitchTypeCode].name}　{pitch.velocity.typicalCentiKph / 100}{' '}
                    km/h
                  </b>
                  <div>
                    最高 {pitch.velocity.maxCentiKph / 100} km/h　習得{' '}
                    {score(pitch.acquisitionProgressMilli)}%
                  </div>
                  <div>
                    制球 {score(pitch.control.valueMilli)} / {score(pitch.control.ceilingMilli)}
                    {'　'}再現性 {score(pitch.repeatability.valueMilli)} /{' '}
                    {score(pitch.repeatability.ceilingMilli)}
                  </div>
                  <small>
                    球速幅 ±{pitch.velocity.spreadCentiKph / 100} km/h{'　'}
                    {pitch.delivery &&
                      `回転 ${pitch.delivery.spinRateRpm} ±${pitch.delivery.spinSpreadRpm} rpm`}
                  </small>
                  {pitch.delivery && (
                    <details>
                      <summary>回転軸・リリース</summary>
                      <p>
                        軸 (ppm) {Object.values(pitch.delivery.spinAxis).join(' / ')}
                        <br />横 / 高さ / 踏み出し (mm) {pitch.delivery.release.lateralMm} /{' '}
                        {pitch.delivery.release.heightMm} / {pitch.delivery.release.extensionMm}
                      </p>
                    </details>
                  )}
                </div>
              ))}
            </div>
          ))}
      </div>
    </section>
  );
}

export function ProspectList({
  c,
  d,
  select,
  selected,
  locked,
}: {
  c: Career;
  d: DraftState;
  select: (id: string) => void;
  selected: string;
  locked: Set<string>;
}) {
  const [position, setPosition] = useState('all'),
    [bg, setBg] = useState('all'),
    [sort, setSort] = useState('now'),
    [text, setText] = useState(''),
    [openOnly, setOpenOnly] = useState(false);
  const rows = useMemo(
    () => d.pool.map((p) => ({ p, now: playingStrength(c, p), growth: potential(p) })),
    [c, d],
  );
  const interest = useMemo(() => scoutInterest(c), [c]);
  const [hot, filterHot] = useState(false);
  const shown = rows
    .filter(
      ({ p }) =>
        (!hot || interest.has(p.playerId)) &&
        (!openOnly || !locked.has(p.playerId)) &&
        (position === 'all' || p.profile.primaryPosition === position) &&
        (bg === 'all' || p.profile.background === bg) &&
        (playerName(p) + p.style).replaceAll(' ', '').includes(text.trim().replaceAll(' ', '')),
    )
    .sort((a, b) =>
      sort === 'popular'
        ? (interest.get(b.p.playerId)?.length ?? 0) - (interest.get(a.p.playerId)?.length ?? 0)
        : sort === 'now'
          ? b.now - a.now
          : sort === 'growth'
            ? b.growth - a.growth
            : sort === 'salary'
              ? a.p.askingYen - b.p.askingYen
              : sort === 'age'
                ? b.p.profile.birthDate.localeCompare(a.p.profile.birthDate)
                : a.p.familyName.localeCompare(b.p.familyName, 'ja'),
    );
  return (
    <section className="rd-list" aria-label="ドラフト候補一覧">
      <div className="rd-section">
        <h3>指名候補</h3>
        <label>
          <input type="checkbox" checked={hot} onChange={(e) => filterHot(e.target.checked)} />
          注目あり
        </label>
        <label>
          <input
            type="checkbox"
            checked={openOnly}
            onChange={(e) => setOpenOnly(e.target.checked)}
          />{' '}
          未指名のみ
        </label>
        <span>
          {shown.length} / {d.pool.length} 人
        </span>
      </div>
      <div className="rd-filters">
        <input
          type="search"
          placeholder="名前・タイプ"
          aria-label="候補を検索"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <select
          aria-label="候補の守備位置"
          value={position}
          onChange={(e) => setPosition(e.target.value)}
        >
          <option value="all">全位置</option>
          {FIELD_POSITIONS.map((k) => (
            <option key={k} value={k}>
              {positionLabels[k]}
            </option>
          ))}
        </select>
        <select aria-label="候補の経歴" value={bg} onChange={(e) => setBg(e.target.value)}>
          <option value="all">全経歴</option>
          {Object.keys(c.draftConfig!.origins).map((k) => (
            <option value={k} key={k}>
              {BACKGROUND_NAMES[k as keyof typeof BACKGROUND_NAMES]}
            </option>
          ))}
        </select>
        <select aria-label="候補の並べ替え" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="popular">注目順</option>
          <option value="now">即戦力順</option>
          <option value="growth">伸びしろ順</option>
          <option value="salary">年俸が安い順</option>
          <option value="age">若い順</option>
          <option value="name">氏名順</option>
        </select>
      </div>
      <div className="rd-scroll" key={position + bg + sort + text + openOnly}>
        <div className="rd-prospect rd-columns">
          <span>選手 / 経歴</span>
          <span>型・年齢</span>
          <span>即戦力</span>
          <span>伸び</span>
        </div>
        {shown.map(({ p, now, growth }) => (
          <button
            key={p.playerId}
            data-id={p.playerId}
            className="rd-prospect"
            data-taken={locked.has(p.playerId)}
            aria-pressed={selected === p.playerId}
            onClick={() => select(p.playerId)}
          >
            <span>
              <PositionBadge position={p.profile.primaryPosition} />
              <span>
                {playerName(p)}
                <small>{BACKGROUND_NAMES[p.profile.background]}</small>
              </span>
            </span>
            <span>
              {p.style}
              <small>
                {yearAge(p, d.year)}歳 {throwingHandLabel(p.throwingHand)}投
                {battingHandLabel(p.battingHand)}打
              </small>
            </span>
            <b>{score(now)}</b>
            <span>{locked.has(p.playerId) ? '指名済' : '+' + score(growth)}</span>
            {!locked.has(p.playerId) && (
              <span className="rw-interest" data-hot={interest.has(p.playerId)}>
                {(interest.get(p.playerId)?.length ?? 0) > 2
                  ? '★ 人気候補'
                  : interest.has(p.playerId)
                    ? '◆ 競合注意'
                    : '◇ 単独指名の可能性'}
                {interest.get(p.playerId)?.map((id) => (
                  <Crest key={id} club={c.clubs.find((t) => t.clubId === id)!} />
                ))}
              </span>
            )}
          </button>
        ))}
        {!shown.length && <p>該当する候補はいません。</p>}
      </div>
      <small>スカウト評価は主位置と22能力の伸びしろ。マークは各球団の需要上位5人の予想。</small>
    </section>
  );
}
