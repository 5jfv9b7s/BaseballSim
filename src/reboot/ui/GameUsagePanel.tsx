import type { GameRecord } from '../../game/types.ts';
import { reliefRoleLabels } from '../../game/relief.ts';
import { playerName } from './format.ts';
import { innings } from '../stats.ts';

/** 再表示では保存された起用・実登板・判断だけを読む。再選考や乱数消費をしない。 */
export function GameUsagePanel({ record }: { record: GameRecord }) {
  const selection = record.selection;
  const name = (id: string) => {
    const p = record.fixture.players.find((p) => p.playerId === id);
    return p
      ? playerName(p)
      : (selection?.teams.away.playerNames?.[id] ?? selection?.teams.home.playerNames?.[id] ?? id);
  };
  return (
    <section aria-label="登板と自動采配の結果">
      <h3>登板と自動采配</h3>
      {record.fixture.positionExperience && (
        <p className="rp-model-note">
          守備習熟の試作補正を適用（基礎守備の70〜100%）。元の能力・上限とは別の当日実効値です。
        </p>
      )}
      {(['away', 'home'] as const).map((side) => (
        <section key={side}>
          <h4>
            {record.fixture.teams[side].name}　
            {record.fixture.teams[side].dh?.mode === 'dual'
              ? '先発兼DH'
              : record.fixture.teams[side].dh?.mode === 'none'
                ? 'DHなし'
                : '通常DH'}
            {record.fielders?.changes.some((v) => v.side === side && v.kind === 'endDh')
              ? ' → DH解除'
              : ''}
          </h4>
          {selection && (
            <p>
              先発 {name(selection.teams[side].starterId)} · {selection.teams[side].starterReason}
            </p>
          )}
          <div className="r-table">
            <table>
              <thead>
                <tr>
                  <th>順</th>
                  <th>投手</th>
                  <th>役割</th>
                  <th>投球回</th>
                  <th>球数</th>
                  <th>自責点</th>
                </tr>
              </thead>
              <tbody>
                {(
                  record.state.usedPitcherIds?.[side] ??
                  record.fixture.teams[side].pitcherIds.filter(
                    (id) => (record.state.pitcherPitchCounts[id] ?? 0) > 0,
                  )
                ).map((id, index) => {
                  const line = record.result!.pitching.find((p) => p.playerId === id)!;
                  const rule = record.fixture.reliefPolicy?.teams[side].reliefRoles.find(
                    (r) => r.playerId === id,
                  );
                  return (
                    <tr key={id}>
                      <td>{index + 1}</td>
                      <th>{name(id)}</th>
                      <td>{index === 0 ? '先発' : rule ? reliefRoleLabels[rule.role] : '救援'}</td>
                      <td>{innings(line)}</td>
                      <td>{line.pitches}</td>
                      <td>{line.earnedRuns}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {selection?.teams[side].changes.map((v, i) => (
            <p key={i}>
              {v.slot + 1}番 {name(v.idealId)} → {name(v.actualId)}：{v.reason}
            </p>
          ))}
          <details>
            <summary>継投の判断・ベンチ外の理由</summary>
            {record.events
              .filter((e) => e.substitution?.side === side)
              .map((e) => (
                <p key={e.eventSeq}>
                  {e.before.inning}回：{name(e.substitution!.outPlayerId)} →{' '}
                  {name(e.substitution!.inPlayerId)} · {e.reliefDecision?.reason ?? '球数基準'}
                </p>
              ))}
            {selection?.teams[side].notices?.map((v) => (
              <p key={v.playerId}>
                {name(v.playerId)}：{v.reason}
              </p>
            ))}
            {selection?.teams[side].excluded.map((v) => (
              <p key={v.playerId}>
                {name(v.playerId)}：{v.reason}
              </p>
            ))}
          </details>
        </section>
      ))}
    </section>
  );
}
