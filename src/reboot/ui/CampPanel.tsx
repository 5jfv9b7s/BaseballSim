import { useMemo, useState } from 'react';
import type { Career, CareerPlayer, CareerSeason } from '../types.ts';
import {
  COMMON_ABILITIES,
  type CommonAbilityCode,
  FIELD_POSITIONS,
  type FieldPosition,
} from '../../players/abilities.ts';
import { PITCH_TYPES } from '../../data/pitch-types/index.ts';
import { playerName, positionLabels, trainingLabels } from './format.ts';
import {
  codes,
  groups,
  campRoster,
  recommend,
  growthTotal,
  type CampAction,
  type CampPlan,
  type TrainingDelta,
  type Awakening,
} from '../camp.ts';
import { stage } from '../cycle.ts';
import { injured } from '../management.ts';

const groupNames: Record<string, string> = {
  ...trainingLabels,
  physical: '身体',
  running: '走塁',
  catching: '捕手',
};
const effort = { light: '軽め', normal: '標準', hard: '強化', rest: '休養' };
export const burstLabel = { camp: '成長爆発', rookie: 'ルーキー覚醒', transfer: '移籍覚醒' };
export const points = (n: number) => (n > 0 ? '+' : '') + (n / 1000).toFixed(3);
export function trainingName(p: CareerPlayer, key: string) {
  if (key.startsWith('group:')) return groupNames[key.slice(6)] + ' 全般';
  if (key.startsWith('position:'))
    return positionLabels[key.slice(9) as FieldPosition] + '・守備習熟';
  if (key.startsWith('pitch:')) {
    const q = p.pitches.find(
      (v) => key === 'pitch:' + v.pitchId || key.startsWith('pitch:' + v.pitchId + ':'),
    );
    return (
      (q ? PITCH_TYPES[q.pitchTypeCode].name : '球種') +
      (key.endsWith(':control') ? ' 制球' : key.endsWith(':repeatability') ? ' 再現性' : '')
    );
  }
  return COMMON_ABILITIES[key as CommonAbilityCode];
}
function labels(p: CareerPlayer) {
  return [
    { name: '能力群', keys: groups.map((k) => 'group:' + k) },
    { name: '個別能力', keys: codes },
    { name: '守備位置', keys: FIELD_POSITIONS.map((k) => 'position:' + k) },
    { name: '個別球種', keys: p.pitches.map((q) => 'pitch:' + q.pitchId) },
  ];
}
export function GrowthLines({ p, items }: { p: CareerPlayer; items: TrainingDelta['changes'] }) {
  return (
    <div className="cy-growth">
      {items.map((x) => (
        <div key={x.key}>
          <span>{trainingName(p, x.key)}</span>
          <small>
            {(x.before / 1000).toFixed(3)} → {(x.after / 1000).toFixed(3)}
          </small>
          <b>{points(x.after - x.before)}</b>
          <progress aria-label={trainingName(p, x.key)} max={120000} value={x.after} />
        </div>
      ))}
    </div>
  );
}
export function Changes({ p, log }: { p: CareerPlayer; log: TrainingDelta }) {
  const total = growthTotal(log.changes);
  const gain = growthTotal(log.changes.filter((x) => x.after > x.before));
  return (
    <>
      <div className="cy-total">
        <span>
          成長合計 <b>{points(total)}</b>
        </span>
        <span>
          増加 {points(gain)}　減少 {points(total - gain)}
        </span>
      </div>
      {log.changes.length ? (
        <GrowthLines p={p} items={log.changes} />
      ) : (
        <p className="an-hint">まだ成長記録はありません。</p>
      )}
      <small>合計は基本22能力のみ。守備習熟・球種は別集計。</small>
    </>
  );
}
export function BurstLog({ p, x }: { p: CareerPlayer; x: Awakening }) {
  return (
    <div className="cy-burst">
      <header>
        <b>{burstLabel[x.kind]}</b>
        <time>{x.date}</time>
      </header>
      <GrowthLines p={p} items={x.changes} />
    </div>
  );
}
export function CampPanel({
  c,
  s,
  save,
  busy,
  openPlayer,
}: {
  c: Career;
  s: CareerSeason;
  save: (action: CampAction) => void;
  busy: boolean;
  openPlayer: (id: string) => void;
}) {
  const a = s.calendar!,
    editing = s === c.season && stage(s) === 'camp' && s.dayIndex === 0;
  const [team, setTeam] = useState(c.controlledClubId);
  const [filter, setFilter] = useState('全員');
  const [chosen, choose] = useState('');
  const [query, setQuery] = useState('');
  const editable = editing && team === c.controlledClubId;
  const players = useMemo(() => {
    const roster = campRoster(s, team);
    return c.players.filter((p) => (editing ? p.clubId === team : roster.has(p.playerId)));
  }, [c, s, team, editing]);
  const visible = players.filter(
    (p) =>
      (filter === '全員' || (filter === '投手' ? p.pitches.length : !p.pitches.length)) &&
      playerName(p).replaceAll(' ', '').includes(query.trim().replaceAll(' ', '')),
  );
  const p = visible.find((p) => p.playerId === chosen) ?? visible[0];
  const plan = p ? (a.plans[p.playerId] ?? recommend(p, c.cycle!.camp)) : undefined;
  const log = p ? a.training[p.playerId] : undefined;
  const update = (plan: CampPlan) => p && save({ id: p.playerId, plan });
  return (
    <>
      <div className="an-tools">
        <select aria-label="キャンプ球団" value={team} onChange={(e) => setTeam(e.target.value)}>
          {c.clubs.map((t) => (
            <option key={t.clubId} value={t.clubId}>
              {t.name}
            </option>
          ))}
        </select>
        {['全員', '投手', '野手'].map((f) => (
          <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {f}
          </button>
        ))}
        <input
          type="search"
          aria-label="キャンプ選手検索"
          value={query}
          placeholder="選手名"
          onChange={(e) => setQuery(e.target.value)}
        />
        {editable && (
          <button
            disabled={busy}
            onClick={() => {
              if (confirm('自球団全員の重点練習と強度を再設定しますか？')) save({ auto: true });
            }}
          >
            全員おまかせ
          </button>
        )}
      </div>
      <div className="cy-split">
        <div className="cy-roster">
          <div className="cy-row cy-head">
            <span>守</span>
            <span>選手</span>
            <span>重点練習</span>
            <span>強度</span>
            <span>成長合計</span>
          </div>
          {visible.map((q) => {
            const id = q.playerId,
              menu = a.plans[id] ?? recommend(q);
            return (
              <button
                key={id}
                className="cy-row"
                aria-pressed={id === p?.playerId}
                onClick={() => choose(id)}
              >
                <i>{positionLabels[q.profile.primaryPosition]}</i>
                <strong>{playerName(q)}</strong>
                <span>{trainingName(q, menu.target)}</span>
                <span>{editing && injured(c, id) ? '離脱' : effort[menu.intensity]}</span>
                <b>{points(growthTotal(a.training[id]?.changes ?? []))}</b>
              </button>
            );
          })}
          {!visible.length && <p className="an-hint">該当する選手がいません。</p>}
        </div>
        {p && plan && (
          <aside className="cy-focus">
            <header>
              <span>{positionLabels[p.profile.primaryPosition]}</span>
              <button onClick={() => openPlayer(p.playerId)}>{playerName(p)} ›</button>
              <small>
                練習 {log?.days ?? 0}日 ／ 休養 {log?.rest ?? 0}日
              </small>
            </header>
            {editing && (
              <>
                <div className="cy-health">
                  <label>
                    体力　{Math.round(p.energyMilli / 1000)}
                    <progress max={100000} value={p.energyMilli} />
                  </label>
                  <label>
                    疲労　{Math.round(p.fatigueMilli / 1000)}
                    <progress max={100000} value={p.fatigueMilli} />
                  </label>
                </div>
                {injured(c, p.playerId) && <p className="an-gold">負傷中　復帰まで自動休養</p>}
              </>
            )}
            {editable ? (
              <fieldset disabled={busy}>
                <label>
                  重点練習
                  <select
                    aria-label="重点練習"
                    value={plan.target}
                    onChange={(e) => update({ ...plan, target: e.target.value })}
                  >
                    {labels(p)
                      .filter((g) => g.keys.length)
                      .map((g) => (
                        <optgroup key={g.name} label={g.name}>
                          {g.keys.map((k) => (
                            <option key={k} value={k}>
                              {trainingName(p, k)}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                  </select>
                </label>
                <div className="cy-effort">
                  {(Object.keys(effort) as CampPlan['intensity'][]).map((v) => (
                    <button
                      aria-pressed={v === plan.intensity}
                      onClick={() => update({ ...plan, intensity: v })}
                      key={v}
                    >
                      {effort[v]}
                    </button>
                  ))}
                </div>
                <small>
                  キャンプ後の通常練習　{trainingLabels[p.training]}　／　{c.cycle!.camp.restEvery}
                  日ごとに休養
                </small>
              </fieldset>
            ) : (
              <p>
                重点練習　{trainingName(p, plan.target)}　／　{effort[plan.intensity]}
              </p>
            )}
            <Changes p={p} log={log ?? { changes: [], days: 0, rest: 0 }} />
            {a.awakenings
              .filter((x) => x.id === p.playerId && x.kind === 'camp')
              .map((x) => (
                <BurstLog key={x.id} p={p} x={x} />
              ))}
          </aside>
        )}
      </div>
    </>
  );
}
