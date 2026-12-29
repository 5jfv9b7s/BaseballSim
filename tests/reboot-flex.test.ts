import { applyFielderChange } from '../src/game/fielders.ts';
import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCareer, playDay, playGame, validateCareer } from '../src/reboot/career.ts';
import { formationDraft, commitFormation, selectTeam } from '../src/reboot/management.ts';
import { newMarket } from '../src/reboot/market.ts';
import { annualRules } from '../config/reboot/annual.ts';
import { enableBalance } from '../src/reboot/balance.ts';
import { flexRules } from '../config/reboot/flex.ts';
import { reliefLoad } from '../config/reboot/relief-load.ts';
import { saveCareer, loadCareer, prepareGames, readGame } from '../src/reboot/storage.ts';
import { playerStats } from '../src/reboot/stats.ts';
import { endDh } from '../src/game/designated.ts';
import type { DhPlan } from '../src/game/usage-types.ts';

function season(dh: DhPlan, seed = 932) {
  const c = createCareer('flex-' + dh.mode + '-' + seed, seed, 'club-h', 'pennant');
  newMarket(c);
  c.annual = structuredClone(annualRules);
  enableBalance(c);
  c.flex = flexRules;
  c.reliefLoad = reliefLoad;
  const d = formationDraft(c);
  d.dh = dh;
  d.autoRest = false;
  return commitFormation(c, d);
}
function first(c: ReturnType<typeof season>) {
  return c.season.games.find((g) => [g.awayClubId, g.homeClubId].includes(c.controlledClubId))!;
}
for (const mode of ['standard', 'dual', 'none'] as const)
  test('投打の原記録・当日名簿・再開 ' + mode, async () => {
    const c = season({ mode });
    const g = first(c),
      side = g.homeClubId === c.controlledClubId ? 'home' : 'away';
    const { career, blocks } = await playDay(c);
    const b = blocks.find((b) => b.gameId === g.gameId)!,
      r = b.record,
      t = r.fixture.teams[side],
      pitcher = t.pitcherIds[0]!;
    assert.equal(t.dh?.mode, mode);
    assert.equal(
      t.lineup.find((s) => s.position === 'DH')!.playerId === pitcher,
      mode !== 'standard',
    );
    assert.equal(new Set(r.fixture.players.map((p) => p.playerId)).size, r.fixture.players.length);
    assert.equal(
      r.selection!.teams[side].benchIds.length,
      new Set(r.selection!.teams[side].benchIds).size,
    );
    assert.ok(r.state.usedPitcherIds![side].length > 1);
    const book = r.fielders!.teams[side];
    assert.equal(book.arm!.noDh, mode === 'none');
    if (mode === 'dual') {
      const slot = t.lineup.findIndex((s) => s.playerId === pitcher);
      const sub = r.events.find((e) => e.substitution?.side === side)!;
      assert.ok(
        !r.fielders!.changes.some(
          (m) => m.side === side && m.slot === slot && m.eventSeq === sub.eventSeq,
        ),
      );
      const stats = playerStats(career, pitcher, career.season.year);
      assert.ok(stats.pitching!.pitches && stats.batting!.plateAppearances);
    }
    if (mode === 'none')
      assert.ok(r.fielders!.changes.some((m) => m.kind === 'pitch' && m.side === side));
    await saveCareer(career, await prepareGames(career.careerId, blocks), 0, 'auto');
    const loaded = (await loadCareer(career.careerId, 'auto')).career;
    assert.deepEqual(formationDraft(loaded).dh, { mode });
    const restored = await readGame(loaded, b.gameId);
    assert.deepEqual(restored.events, r.events);
    assert.deepEqual(restored.result, r.result);
    assert.deepEqual(restored.fielders, r.fielders);
  });
test('試合中の解除後に同じ打順で投手を交代し、DHを戻せない', async () => {
  const c = season({ mode: 'standard', cancelFrom: 2 });
  const r = (await playGame(c, first(c))).record;
  const m = r.fielders!.changes.find((v) => v.kind === 'endDh')!;
  assert.ok(m);
  assert.ok(m.inning >= 2);
  assert.ok(r.fielders!.teams[m.side].arm!.noDh);
  assert.throws(() => endDh(r.fielders!, r.state, m.side));
  assert.equal(r.events[m.eventSeq - 1]!.pitch?.batterId, m.inId);
  assert.ok(
    r.fielders!.changes.some((e) => e.kind === 'pitch' && e.side === m.side && m.slot === e.slot),
  );
});
test('投手の野手先発と役割設定を分離し、試合中は同時登板させない', async () => {
  const c = season({ mode: 'standard' }),
    d = formationDraft(c);
  const id = d.relief.find((r) => d.firstIds.includes(r.playerId))!.playerId;
  d.lineup.find((s) => s.position === 'LF')!.playerId = id;
  const edited = commitFormation(c, d);
  validateCareer(edited);
  const team = selectTeam(edited, c.controlledClubId, first(c).date);
  assert.ok(team.lineup.some((s) => s.playerId === id));
  assert.ok(!team.pitchLimits[id]);
  assert.ok(formationDraft(edited).relief.some((r) => r.playerId === id));
  const r = (await playGame(edited, first(c))).record;
  assert.ok(r.result!.fielding!.some((f) => f.playerId === id && f.position === 'LF'));
});

test('投手の代打・代走・守備起用は救援候補から外れ、交代済み選手は戻れない', async () => {
  const c = season({ mode: 'standard' });
  const r = (await playGame(c, first(c))).record;
  const state = structuredClone(r.state);
  state.phase = 'readyForPitch';
  state.paPitches = 0;
  state.outs = 0;
  state.half = 'top';
  const book = r.fielders!,
    team = book.teams.away;
  const id = team.arm!.unused[0]!;
  assert.ok(id);
  const slot = team.order.findIndex((s) => s.position === 'LF');
  state.lineupIndex.away = slot;
  const outId = team.order[slot]!.playerId;
  for (const kind of ['hit', 'run', 'defense'] as const) {
    state.half = kind === 'defense' ? 'bottom' : 'top';
    const runner = r.events.flatMap((e) => e.before.baseOccupants).find(Boolean)!;
    state.baseOccupants = [
      kind === 'run' ? { ...runner, currentRunnerId: outId } : null,
      null,
      null,
    ];
    const command = { kind, side: 'away' as const, inId: id, outId, reason: '選手起用' };
    const next = applyFielderChange(book, state, command);
    assert.ok(!next.fielders.teams.away.arm!.unused.includes(id));
    assert.equal(next.fielders.teams.away.order[slot]!.playerId, id);
    if (kind === 'run') assert.deepEqual(next.baseOccupants[0], { ...runner, currentRunnerId: id });
    assert.throws(() =>
      applyFielderChange(next.fielders, state, { ...command, inId: outId, outId: id }),
    );
  }
});
