import type { GameState, TeamSide, Team, GameRecord } from './types.ts';
import type { FielderCommand, FielderState, Frequency, Purpose } from './fielder-types.ts';
import { beforeBatting } from './designated.ts';
import { applyFielderChange } from './fielders.ts';

const bias = (v: Frequency) => (v === 'active' ? 1 : v === 'normal' ? 0 : -1);
type Slot = Team['lineup'][number];
/** 試合前に保存した比較値だけを参照し、投球乱数を消費しない。 */
export function fielderDecisions(
  book: FielderState,
  state: GameState,
  hand: 'L' | 'R',
): FielderCommand[] {
  const cfg = book.settings;
  if (state.paPitches || state.phase !== 'readyForPitch' || state.inning < cfg.firstInning - 1)
    return [];
  const attack = state.half === 'top' ? 'away' : 'home',
    field = attack === 'away' ? 'home' : 'away';
  const lead = state.score[field] - state.score[attack];
  if (Math.abs(lead) > cfg.maxMargin) return [];
  const late = state.inning >= 9;
  const runners = state.baseOccupants;
  const scoring = !!(runners[1] || runners[2]);
  const moves: FielderCommand[] = [];
  const values = (id: string) => book.values[id]!;
  const glove = (id: string, s: Slot) =>
    s.position === 'DH' ? 0 : values(id).defense[s.position]!;
  const seen = (id: string) =>
    book.changes.some((m) => m.kind !== 'switch' && m.kind !== 'pitch' && m.inId === id);
  const playerLimit = late ? cfg.keepAfterNinth : cfg.keepBeforeNinth;
  const ready = (side: TeamSide, kind: Purpose) =>
    state.inning >= cfg.firstInning - bias(book.tactics[side][kind]);
  const reserves = (t: FielderState['teams'][TeamSide]) =>
    t.bench.length - (t.arm?.unused.length ?? 0);
  const cost = (side: TeamSide, kind: Purpose) =>
    (reserves(book.teams[side]) <= playerLimit + 1 ? cfg.scarceBenchCost : 0) -
    bias(book.tactics[side][kind]) * cfg.policyStep -
    (late ? cfg.lateBonus : 0);
  const defense = book.teams[field];
  // 回頭に守備位置を再検討。DHは固定し、同じ打順を維持する。
  if (
    state.outs === 0 &&
    !runners.some(Boolean) &&
    lead >= 0 &&
    ready(field, 'defense') &&
    !book.changes.some(
      (m) => m.side === field && m.inning === state.inning && m.half === state.half,
    )
  ) {
    let best = cfg.switchGain,
      swap: FielderCommand | undefined;
    for (const [i, a] of defense.order.entries()) {
      if (a.position === 'DH') continue;
      for (const b of defense.order.slice(i + 1)) {
        if (b.position === 'DH') continue;
        const delta =
          glove(a.playerId, b) + glove(b.playerId, a) - glove(a.playerId, a) - glove(b.playerId, b);
        if (delta > best) {
          best = delta;
          swap = {
            side: field,
            kind: 'switch',
            outId: a.playerId,
            inId: b.playerId,
            reason: '両選手の適性・習熟度に合わせて守備位置を交換',
          };
        }
      }
    }
    if (swap) moves.push(swap);
    if (lead > 0 && reserves(defense) > playerLimit) {
      let gain = cfg.defenseGain + cost(field, 'defense'),
        choice: FielderCommand | undefined;
      for (const slot of defense.order) {
        const out = slot.playerId;
        if (
          slot.position === 'DH' ||
          swap?.inId === out ||
          swap?.outId === out ||
          book.changes.some((m) => m.inId === out && m.kind === 'defense')
        )
          continue;
        for (const id of defense.bench) {
          if (values(id).rest) continue;
          if (
            defense.arm?.unused.includes(id) &&
            (defense.arm.unused.length <= defense.arm.reserve ||
              glove(id, slot) - glove(out, slot) < defense.arm.margin)
          )
            continue;
          const delta = glove(id, slot) - glove(out, slot);
          if (delta > gain) {
            gain = delta;
            choice = {
              side: field,
              kind: 'defense',
              outId: out,
              inId: id,
              reason: lead + '点のリードを守るため守備力と位置経験を優先',
            };
          }
        }
      }
      if (choice) moves.push(choice);
    }
  }
  const team = book.teams[attack];
  if (reserves(team) <= playerLimit || lead < 0) return moves;
  // 同一の打席前には攻撃側で一手。代走は僅差の同点・勝ち越し走者を優先。
  let best = 0,
    choice: FielderCommand | undefined;
  const consider = (slot: Slot, kind: 'hit' | 'run', base = 0) => {
    if (!ready(attack, kind) || seen(slot.playerId)) return;
    if (
      slot.position === 'DH' &&
      team.arm &&
      (team.arm.noDh ? !team.arm.unused.length : !team.arm.dhFaced)
    )
      return;
    const outId = slot.playerId,
      before = values(outId);
    for (const inId of team.bench) {
      if (values(inId).rest) continue;
      if (
        team.arm?.unused.includes(inId) &&
        (team.arm.unused.length <= team.arm.reserve ||
          (kind === 'hit'
            ? values(inId).hit[hand] - before.hit[hand]
            : values(inId).running - before.running) < team.arm.margin)
      )
        continue;
      const after = values(inId);
      const loss = Math.max(0, glove(outId, slot) - glove(inId, slot));
      if (slot.position === 'C' && loss > cfg.maxCatcherDrop) continue;
      const delta =
        kind === 'hit'
          ? after.hit[hand] - before.hit[hand] - cfg.hitGain + (scoring ? cfg.scoringBonus : 0)
          : after.running - before.running - cfg.runGain - (base === 3 ? cfg.runnerOnThirdCost : 0);
      const gain =
        delta -
        cost(attack, kind) -
        (loss * cfg.defenseCostPermille) / 1000 +
        (state.outs === 2 ? cfg.twoOutBonus : 0);
      if (gain > best) {
        best = gain;
        const reason =
          kind === 'hit'
            ? (hand === 'L' ? '対左' : '対右') + '投手の打撃力を重視' + (scoring ? '・得点圏' : '')
            : base + '塁からの生還を狙い走力を優先';
        choice = { side: attack, kind, outId, inId, reason };
      }
    }
  };
  consider(team.order[state.lineupIndex[attack]]!, 'hit');
  if (lead <= 1)
    runners.forEach((r, i) => {
      if (!r) return;
      const slot = team.order.find((s) => s.playerId === r.currentRunnerId);
      if (slot) consider(slot, 'run', i + 1);
    });
  if (choice) moves.push(choice);
  return moves;
}

/** 投手交代の判定が済んだ打席開始時だけ呼ぶ。走者も計算中の一時状態に反映。 */
export function automaticChanges(record: GameRecord, state: GameState, hand: 'L' | 'R') {
  let book = beforeBatting(record.fielders!, state);
  for (const command of fielderDecisions(book, state, hand)) {
    const next = applyFielderChange(book, state, command);
    book = next.fielders;
    state.baseOccupants = next.baseOccupants;
  }
  return book;
}
