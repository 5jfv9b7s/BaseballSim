import { ensure } from '../engine/validation.ts';
import type { GameFixture, GameRecord, GameState, TeamSide, Team } from './types.ts';
import type { FielderState, FielderChange, FielderCommand } from './fielder-types.ts';
import { performanceFixture, performanceFactors } from './performance.ts';

const offense = (s: GameState) => (s.half === 'top' ? 'away' : 'home');
const on = (s: GameState, id: string) =>
  s.baseOccupants.findIndex((r) => r?.currentRunnerId === id);

/** 手動・自動共通の純粋な遷移。検査が完了するまで打順・塁上・記録を変更しない。 */
export function applyFielderChange(book: FielderState, state: GameState, command: FielderCommand) {
  const { kind, side, inId, outId } = command;
  ensure(
    state.phase === 'readyForPitch' && state.paPitches === 0 && state.outs < 3,
    '交代は打席の開始前に限ります。',
  );
  ensure(
    ['hit', 'run', 'defense', 'switch'].includes(kind) && command.reason.trim().length > 0,
    '交代種別または理由が不正です。',
  );
  ensure(
    (kind === 'hit' || kind === 'run') === (side === offense(state)),
    '攻守と交代種別が一致しません。',
  );
  const team = book.teams[side];
  const slot = team.order.findIndex((s) => s.playerId === outId);
  ensure(slot >= 0 && inId !== outId, '交代元の野手が出場していません。');
  const order = team.order.map((s) => ({ ...s }));
  const current = order[slot]!;
  const entry: FielderChange = {
    ...command,
    slot,
    position: current.position,
    eventSeq: state.nextEventSeq,
    inning: state.inning,
    half: state.half,
    outs: state.outs,
  };
  let bases = state.baseOccupants;
  let next = { ...team, order };
  if (kind === 'switch') {
    const partner = order.find((s) => s.playerId === inId);
    ensure(
      partner && partner.position !== 'DH' && current.position !== 'DH',
      '守備中の野手同士で位置を交換してください。',
    );
    entry.otherPosition = partner.position;
    [current.position, partner.position] = [partner.position, current.position];
  } else {
    ensure(
      team.bench.includes(inId) &&
        !team.removed.includes(inId) &&
        book.values[inId] &&
        !order.some((s) => s.playerId === inId),
      '未出場の当日ベンチ野手を指定してください。',
    );
    ensure(
      !book.changes.some(
        (m) => m.eventSeq === state.nextEventSeq && m.inId === outId && m.kind !== 'switch',
      ),
      '同じ投球の前に交代した選手を続けて交代できません。',
    );
    if (kind === 'hit')
      ensure(state.lineupIndex[side] === slot && on(state, outId) < 0, '代打は次打者に限ります。');
    if (kind === 'defense') ensure(current.position !== 'DH', 'DHの守備固めはできません。');
    if (kind === 'run') {
      const base = on(state, outId);
      ensure(base >= 0, '代走の対象走者が塁上にいません。');
      const runner = bases[base]!;
      entry.base = base + 1;
      entry.runInstanceId = runner.runInstanceId;
      bases = [...bases];
      bases[base] = { ...runner, currentRunnerId: inId };
    }
    const arm = team.arm;
    if (arm && current.position === 'DH') {
      ensure(arm.noDh || arm.dhFaced, '指名打者の初打席が未完了です。');
      ensure(!arm.noDh || arm.unused.some((id) => id !== inId), '交代後の投手が必要です。');
    }
    if (arm?.noDh && team.removed.includes(arm.current))
      ensure(
        arm.unused.some((id) => id !== inId),
        '後続投手を残してください。',
      );
    current.playerId = inId;
    next = {
      ...team,
      ...(arm && { arm: { ...arm, unused: arm.unused.filter((id) => id !== inId) } }),
      order,
      bench: team.bench.filter((id) => id !== inId),
      removed: [...team.removed, outId],
    };
  }
  const fielders = {
    ...book,
    teams: { ...book.teams, [side]: next },
    changes: [...book.changes, entry],
  };
  return { fielders, baseOccupants: bases };
}

const cache = new WeakMap<FielderState, GameFixture>();
/** 捕球・範囲は必ず試合前の元能力から再計算。既に適用した補正を累積しない。 */
export function activeFixture(record: GameRecord, book: FielderState): GameFixture {
  const saved = cache.get(book);
  if (saved) return saved;
  const base = performanceFixture(record);
  const teams = {
    home: { ...base.teams.home, lineup: book.teams.home.order },
    away: { ...base.teams.away, lineup: book.teams.away.order },
  };
  for (const side of ['away', 'home'] as const) {
    const t = book.teams[side],
      arm = t.arm;
    if (!arm) continue;
    teams[side].blockedArms = teams[side].pitcherIds.filter(
      (p) =>
        !arm.unused.includes(p) &&
        p !== arm.current &&
        (t.removed.includes(p) || t.order.some((s) => s.playerId === p)),
    );
    teams[side].mustRelieve = arm.noDh && t.removed.includes(arm.current);
  }
  const positions = new Map(
    [...teams.home.lineup, ...teams.away.lineup].map((s) => [s.playerId, s.position]),
  );
  const players = base.players.map((p) => {
    const pos = positions.get(p.playerId);
    if (!pos || pos === 'DH') return p;
    const data = book.values[p.playerId]!;
    const factor = data.factors[pos]!;
    const form = record.performance
      ? performanceFactors(
          record.performance.players[p.playerId]!,
          record.performance.config,
          'fielding',
        ).factorPermille
      : 1000;
    const project = (raw: number, ability: typeof p.fieldingRange) => {
      const valueMilli = Math.min(
        120000,
        Math.round((Math.round((raw * factor) / 1000) * form) / 1000),
      );
      return { ...ability, valueMilli, ceilingMilli: Math.max(ability.ceilingMilli, valueMilli) };
    };
    const fieldingRange = project(data.range, p.fieldingRange);
    const catching = project(data.catching, p.fielding!.catching);
    // 元の試合前補正は不変。守備補正で新しく作った部分も固定し、
    // 名簿が同じ間は検査結果を再利用する。投打捕は引き続き毎球検査する。
    return Object.freeze({
      ...p,
      fieldingRange: Object.freeze(fieldingRange),
      fielding: Object.freeze({ ...p.fielding!, catching: Object.freeze(catching) }),
    });
  });
  Object.freeze(players);
  const fixture = { ...base, teams, players };
  cache.set(book, fixture);
  return fixture;
}

/** 自責点の再構成には該当投球時の守備を使う。実際の守備位置は各投球に保存済み。 */
export function defensiveFixture(record: GameRecord, side: TeamSide, order: Team['lineup']) {
  if (!record.fielders) return performanceFixture(record);
  const b = record.fielders;
  return activeFixture(record, {
    ...b,
    teams: { ...b.teams, [side]: { ...b.teams[side], order } },
  });
}
