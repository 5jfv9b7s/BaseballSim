import type { FielderChange, FielderState } from './fielder-types.ts';
import type { GameState, TeamSide, GameEvent } from './types.ts';
import { ensure } from '../engine/validation.ts';

type SideBook = FielderState['teams'][TeamSide];
/** 保存済みの9枠目の記号DHは配列上の非守備枠。実際の投手守備は投手インデックスから引く。 */
function update(
  book: FielderState,
  side: TeamSide,
  team: SideBook,
  entry?: FielderChange,
): FielderState {
  return {
    ...book,
    teams: { ...book.teams, [side]: team },
    changes: entry ? [...book.changes, entry] : book.changes,
  };
}

function putPitcher(book: FielderState, side: TeamSide, state: GameState, kind: 'pitch' | 'endDh') {
  const t = book.teams[side],
    arm = t.arm!;
  const slot = t.order.findIndex((s) => s.position === 'DH'),
    outId = t.order[slot]!.playerId,
    inId = arm.current;
  ensure(
    !t.removed.includes(inId) && !t.order.some((s) => s.playerId === inId),
    '打順への再出場・重複はできません。',
  );
  return update(
    book,
    side,
    {
      ...t,
      arm: { ...arm, noDh: true },
      order: t.order.map((s, i) => (i === slot ? { ...s, playerId: inId } : s)),
      removed: [...t.removed, outId],
    },
    {
      side,
      kind,
      slot,
      outId,
      inId,
      eventSeq: state.nextEventSeq,
      inning: state.inning,
      half: state.half,
      outs: state.outs,
      position: 'DH',
      reason:
        kind === 'pitch'
          ? 'DHなしのため後続投手が打順を継承'
          : '投手が指名打者に代わり打席へ。以降はDHなし',
    },
  );
}

/** 5.11(a) 投手が指名打者の代わりに打つ場合。解除後の再指定経路は持たない。 */
export function endDh(book: FielderState, state: GameState, side: TeamSide) {
  const t = book.teams[side],
    arm = t.arm;
  ensure(arm && !arm.noDh && arm.dhFaced, 'DHを解除できません。');
  ensure(
    state.phase === 'readyForPitch' &&
      !state.paPitches &&
      side === (state.half === 'top' ? 'away' : 'home') &&
      t.order[state.lineupIndex[side]]?.position === 'DH',
    'DHの打席開始時に限ります。',
  );
  return putPitcher(book, side, state, 'endDh');
}

export function beforeBatting(book: FielderState, state: GameState) {
  const side = state.half === 'top' ? 'away' : 'home',
    t = book.teams[side],
    arm = t.arm,
    slot = t.order[state.lineupIndex[side]]!;
  return arm?.cancelFrom &&
    !arm.noDh &&
    arm.dhFaced &&
    state.inning >= arm.cancelFrom &&
    slot.position === 'DH' &&
    slot.playerId !== arm.current &&
    !t.removed.includes(arm.current)
    ? endDh(book, state, side)
    : book;
}

/** 先発兼DHの降板は投手だけを変更。DHなしの場合だけ打順を同時更新。 */
export function afterPlay(book: FielderState, state: GameState, event: GameEvent) {
  const sub = event.substitution;
  if (sub) {
    const side = sub.side,
      t = book.teams[side],
      arm = t.arm;
    if (!arm) return book;
    const id = sub.inPlayerId;
    ensure(arm.unused.includes(id), '登板済みまたは野手出場済みです。');
    const next = update(book, side, {
      ...t,
      bench: t.bench.filter((b) => b !== id),
      arm: { ...arm, current: id, unused: arm.unused.filter((p) => p !== id) },
    });
    return arm.noDh ? putPitcher(next, side, state, 'pitch') : next;
  }
  if (event.outcome) {
    const side = state.half === 'top' ? 'away' : 'home',
      t = book.teams[side],
      arm = t.arm;
    if (
      arm &&
      !arm.dhFaced &&
      t.order.find((s) => s.position === 'DH')?.playerId === event.pitch!.batterId
    )
      return update(book, side, { ...t, arm: { ...arm, dhFaced: true } });
  }
  return book;
}
