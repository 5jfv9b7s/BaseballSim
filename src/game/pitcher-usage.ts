import { ensure, integer } from '../engine/validation.ts';
import { reliefMatches, selectReliever } from './relief.ts';
import type { GameFixture, GameState, TeamSide } from './types.ts';

/** このスナップショットを持たない既存試合は、従来の球数と交代処理のまま。 */
export function validatePitcherUsage(fixture: GameFixture) {
  const policy = fixture.pitcherUsage;
  if (!policy) return;
  ensure(
    policy.version === 'pitcher-usage-v1' && fixture.reliefPolicy,
    '投手運用の版・救援方針が不正です。',
  );
  ensure(typeof policy.roleHandover === 'boolean', '回頭継投の指定が不正です。');
  const ids = [...fixture.teams.away.pitcherIds, ...fixture.teams.home.pitcherIds];
  ensure(Object.keys(policy.limits).length === ids.length, '全登板候補の球数目安が必要です。');
  for (const id of ids) integer(policy.limits[id]!, 5, 200, '球数目安');
}
export function usageReliefDecision(
  state: GameState,
  fixture: GameFixture,
  side: TeamSide,
  pitches: number,
  limit: number,
) {
  if (!fixture.reliefPolicy || state.paPitches !== 0) return undefined;
  if (fixture.teams[side].mustRelieve) {
    const team = fixture.teams[side],
      decision = selectReliever(state, fixture, side);
    const id =
      decision.selectedId ??
      team.pitcherIds.find(
        (p) => !state.usedPitcherIds![side].includes(p) && !team.blockedArms?.includes(p),
      );
    ensure(id, '代打・代走後の救援投手がいません');
    return { ...decision, selectedId: id, reason: '投手の打順に代打・代走を起用したため継投' };
  }
  if (pitches >= limit) return selectReliever(state, fixture, side);
  if (
    !fixture.pitcherUsage?.roleHandover ||
    pitches === 0 ||
    state.outs !== 0 ||
    state.usageHalf?.[side] === `${state.inning}:${state.half}`
  )
    return undefined;
  const decision = selectReliever(state, fixture, side);
  const selected = decision.candidates.find((c) => c.playerId === decision.selectedId);
  if (!selected) return undefined;
  const id = fixture.teams[side].pitcherIds[state.pitcherIndex[side]]!;
  const load = fixture.pitcherUsage.load;
  if (load && state.pitcherIndex[side] !== 0) {
    const role = fixture.reliefPolicy.teams[side].reliefRoles.find((r) => r.playerId === id)?.role;
    const fresh = decision.candidates.filter((c) => c.eligible && c.restPriority === 0);
    const protect = role === 'setup' || role === 'closer';
    const tight = Math.abs(decision.scoreDifference) <= load.closeMargin;
    const match = selected.role === 'closer' || selected.role === 'setup';
    if (
      protect &&
      selected.restPriority === 0 &&
      (match || !tight || fresh.length >= load.spareArms) &&
      (pitches >= load.shortOuting || match || !tight)
    ) {
      return { ...decision, reason: '回頭で勝ち継投の負荷・点差と残り救援を考慮し交代' };
    }
  }
  if (!['closer', 'setup'].includes(selected.role!)) return undefined;
  const current = fixture.reliefPolicy.teams[side].reliefRoles.filter(
    (r) => r.playerId === id && reliefMatches(r.conditions, state.inning, decision.scoreDifference),
  );
  const rank = (role: string) => (role === 'closer' ? 0 : role === 'setup' ? 1 : 2);
  if (current.some((r) => rank(r.role) <= rank(selected.role!))) return undefined;
  return { ...decision, reason: '回頭で条件に合うセットアッパー・抑えへ継投' };
}
