import {
  signature,
  practice,
  enableIndividuality,
  lessons,
  health,
  pitchMix,
} from '../src/reboot/individuality.ts';
import { assignTraining } from '../src/reboot/training.ts';
import { simulateProfilePitch } from '../src/engine/pitch-profile.ts';
import { generateConfiguredBattedBall } from '../src/game/batted-ball-configured.ts';
import 'fake-indexeddb/auto';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { annualRules } from '../config/reboot/annual.ts';
import { balanceRules925 } from '../config/reboot/balance.ts';
import { createCareer, playDay } from '../src/reboot/career.ts';
import { enableBalance } from '../src/reboot/balance.ts';
import { newMarket } from '../src/reboot/market.ts';
import { saveCareer, loadCareer, prepareGames, readGame } from '../src/reboot/storage.ts';
function sample(id: string) {
  const c = newMarket(createCareer(id, 911, 'club-h', 'pennant'));
  c.annual = structuredClone(annualRules);
  enableBalance(c, balanceRules925);
  enableIndividuality(c);
  return c;
}

test('個性と守備機会の保存・再開、旧セーブの判定の維持', async () => {
  const c = sample('traits-927');
  const next = await playDay(c);
  const prepared = await prepareGames(c.careerId, next.blocks, c);
  await saveCareer(next.career, prepared, 0, 'auto');
  const restored = (await loadCareer(c.careerId, 'auto', true)).career;
  assert.deepEqual(restored.individuality, c.individuality);
  for (const { record: r } of next.blocks) {
    assert.deepEqual(await readGame(restored, r.state.gameId), r);
    for (const e of r.events)
      if (e.battedBall && e.battedBall.projectedBases !== 4) {
        assert.ok(e.battedBall.opportunity);
        if (e.battedBall.fielderId)
          assert.equal(e.battedBall.fielderId, e.battedBall.opportunity.playerId);
      }
  }
  assert.deepEqual((await playDay(restored)).blocks, (await playDay(next.career)).blocks);
  delete c.individuality;
  const old = await playDay(c);
  assert.ok(
    old.blocks.every(
      (b) =>
        !b.record.fixture.individuality &&
        b.record.events.every((e) => !e.battedBall?.opportunity && !e.stealOpportunity),
    ),
  );
});
test('習得前は配球対象外。習得完了は1度だけ。転向は習熟だけを上げる', () => {
  const c = sample('lessons');
  const p = c.players.find((p) => p.clubId === c.controlledClubId && lessons(c, p).length)!;
  const code = lessons(c, p)[0]!.code;
  const next = assignTraining(c, {
    kind: 'training',
    playerIds: [p.playerId],
    training: 'pitching',
    focus: { code, progress: 0 },
  });
  const q = next.players.find((x) => x.playerId === p.playerId)!;
  const count = q.pitches.length;
  practice(next, q, 0.8, 0.8);
  assert.equal(q.pitches.length, count);
  for (let i = 0; i < 150; i++) practice(next, q, 0.8, 0.8);
  assert.equal(q.pitches.length, count + 1);
  assert.equal(q.pitches.at(-1)!.pitchTypeCode, code);
  assert.ok(
    Math.abs(pitchMix(next, q, signature(q, c.individuality!)).reduce((a, b) => a + b, 0) - 1) <
      1e-9,
  );
  const s = q.development.positionSkills.SS;
  q.focus = { position: 'SS' };
  q.training = 'fielding';
  s.familiarity.valueMilli = 0;
  const apt = s.aptitudeMilli;
  for (let i = 0; i < 600; i++) practice(next, q, 0.7, 0.7);
  assert.equal(s.familiarity.valueMilli, s.familiarity.ceilingMilli);
  assert.equal(s.aptitudeMilli, apt);
  const u = next.management!.players[q.playerId]!;
  u.injury = { occurredOn: '2026-03-10', rehabOn: '2026-03-18', recoverOn: '2026-03-21' };
  assert.equal(health(u, '2026-03-17'), '療養');
  assert.equal(health(u, '2026-03-18'), 'リハビリ');
});
test('同一試行で配球、打撃、捕手の違いを分離', async () => {
  const c = sample('contrast');
  const { record: r } = (await playDay(c)).blocks[0]!;
  const event = r.events.find((e) => e.pitch)!;
  const { pitcherId, batterId, catcherId } = event.pitch!;
  function model(side: 1 | -1) {
    const fixture = { ...structuredClone(r.fixture), matchup: { pitcherId, batterId, catcherId } };
    const target = fixture.pitches.find((q) => q.playerId === pitcherId)!;
    const who = (id: string) => fixture.players.find((p) => p.playerId === id)!.tendency!;
    who(pitcherId).weights[target.pitchId] = side === 1 ? 2 : 0.4;
    who(batterId).aggression = 50000 + 30000 * side;
    who(batterId).pull = side;
    who(batterId).style = side;
    who(catcherId).frame = 60000 + 60000 * side;
    let selected = 0,
      swings = 0,
      frames = 0,
      angle = 0,
      direction = 0;
    for (let i = 1; i <= 1200; i++) {
      const rng = { ...event.rngAfter, fullState: { word: Math.imul(i, 2654435761) >>> 0 } };
      const out = simulateProfilePitch(
        {
          gameId: event.gameId,
          attemptNo: 1,
          activeAppearanceId: event.appearanceId!,
          phase: 'readyForPitch',
          count: event.before.count,
          nextEventSeq: event.eventSeq,
          rng,
          initialDatasetVersion: fixture.initialDatasetVersion,
        },
        fixture,
        'test',
        r.state.config!.pitch,
        c.individuality,
        event.before,
      );
      const p = out.event.pitch;
      selected += Number(p.pitchId === target.pitchId);
      swings += Number(p.action === 'swing');
      frames += out.decision.frame?.chance ?? 0;
      const b = generateConfiguredBattedBall(
        { ...event.pitch!, ruling: 'inPlay' },
        fixture,
        'home',
        rng,
        r.state.config!,
      ).ball;
      angle += b.launchAngleCentiDegree / 100;
      direction += ((event.pitch!.battingSide === 'R' ? -1 : 1) * b.fairBearingCentiDegree) / 100;
    }
    return { selected, swings, frames, angle: angle / 1200, direction: direction / 1200 };
  }
  const a = model(-1),
    b = model(1);
  console.log('対照実験', a, b);
  assert.ok(
    b.selected > a.selected &&
      b.frames > a.frames &&
      b.swings > a.swings &&
      b.angle > a.angle &&
      b.direction > a.direction,
  );
});
