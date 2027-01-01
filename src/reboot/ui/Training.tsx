import { useState } from 'react';
import type { Career, CareerPlayer, RebootCommand } from '../types.ts';
import { springBatch } from '../cycle.ts';
import { Choices } from './ClubControls.tsx';
import { PositionBadge } from './PlayerPlate.tsx';
import { playerName, trainingLabels } from './format.ts';
import { Individual, FocusPractice } from './Individual.tsx';
import './field.css';

export function Training({
  c,
  disabled,
  execute,
  open,
}: {
  c: Career;
  disabled: boolean;
  execute: (cmd: RebootCommand) => Promise<boolean>;
  open: (id: string) => void;
}) {
  const [side, setSide] = useState('bat');
  const [level, setLevel] = useState('first');
  const [ids, select] = useState<string[]>([]);
  const list = c.players.filter(
    (p) =>
      p.clubId === c.controlledClubId &&
      !p.retiredOn &&
      (p.profile.primaryPosition === 'P') === (side === 'pitch') &&
      (c.management?.players[p.playerId]?.level ?? 'first') === level,
  );
  const target = ids.length === 1 ? list.find((p) => p.playerId === ids[0]) : undefined;
  const all = list.length > 0 && ids.length === list.length;
  const change = async (training: CareerPlayer['training'] | 'auto') => {
    if (await execute({ kind: 'training', playerIds: ids, training })) select([]);
  };
  const toggle = (id: string) =>
    select(ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id]);
  return (
    <section className="rt-training">
      <header>
        <Choices
          label="練習対象"
          options={[
            ['bat', '野手'],
            ['pitch', '投手'],
          ]}
          value={side}
          change={(v) => {
            select([]);
            setSide(v);
          }}
        />
        {c.management && (
          <Choices
            label="所属"
            options={[
              ['first', '一軍'],
              ['farm', '二軍'],
            ]}
            value={level}
            change={(v) => {
              select([]);
              setLevel(v);
            }}
          />
        )}
        <b>通常練習　{list.length}人</b>
      </header>
      {springBatch(c.season) && (
        <p>開幕後に適用します。キャンプの重点練習は年間行事で設定できます。</p>
      )}
      <div className="rt-actions">
        <button
          disabled={!list.length}
          onClick={() => select(all ? [] : list.map((p) => p.playerId))}
        >
          {all ? '全解除' : '全選択'}
        </button>
        <strong>{ids.length}人に指示</strong>
        {Object.entries({ ...trainingLabels, auto: 'おまかせ' }).map(([id, name]) => (
          <button
            key={id}
            disabled={disabled || !ids.length}
            onClick={() => void change(id as CareerPlayer['training'] | 'auto')}
          >
            {name}
          </button>
        ))}
      </div>
      {target && c.individuality && (
        <>
          <FocusPractice c={c} p={target} send={execute} disabled={disabled} />
          <Individual c={c} p={target} />
        </>
      )}
      <div className="rt-list">
        <table>
          <thead>
            <tr>
              <th>選手</th>
              <th>練習</th>
              <th>疲労</th>
              <th>{side === 'pitch' ? 'スタミナ' : '対右ミート'}</th>
              <th>前回記録比</th>
              <th>成長</th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => {
              const id = p.playerId,
                code = side === 'pitch' ? 'physical.stamina' : 'batting.contactVsRight';
              const current = p.abilities[code].valueMilli,
                prev = p.history.at(-1)?.abilities[code];
              const delta = prev === undefined ? undefined : (current - prev) / 1000;
              return (
                <tr key={id} data-active={ids.includes(id)}>
                  <th>
                    <label>
                      <input
                        type="checkbox"
                        checked={ids.includes(id)}
                        onChange={() => toggle(id)}
                      />
                      <PositionBadge position={p.profile.primaryPosition} />
                      {playerName(p)}
                    </label>
                  </th>
                  <td>
                    {p.autoTraining ? '自動・' : ''}
                    {trainingLabels[p.training]}
                  </td>
                  <td>
                    <meter min={0} max={100000} value={p.fatigueMilli} />
                    {Math.round(p.fatigueMilli / 1000)}
                  </td>
                  <td>{Math.floor(current / 1000)}</td>
                  <td>
                    {delta === undefined ? '—' : (delta > 0 ? '+' : '') + Number(delta.toFixed(3))}
                  </td>
                  <td>
                    <button onClick={() => open(id)}>詳細 ›</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
