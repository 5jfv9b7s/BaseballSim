import { newMarket } from '../src/reboot/market.ts';
import { flexRules } from '../config/reboot/flex.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCareer } from '../src/reboot/career.ts';
import { formationDraft, validateFormation } from '../src/reboot/management.ts';
import { suggestFormation } from '../src/reboot/suggest-formation.ts';
test('単発自動編成は元の登録・手動方針を変えず、現在の一軍または全体で提案する', () => {
  const c = createCareer('suggest', 921, 'club-h', 'pennant');
  const d = formationDraft(c),
    before = structuredClone(d);
  for (const mode of ['pitchers', 'batters'] as const) {
    for (const both of [false, true]) {
      const preview = suggestFormation(c, d, mode, both);
      validateFormation(c, c.controlledClubId, preview);
      assert.equal(preview.autoRegister, d.autoRegister);
      if (!both) {
        assert.deepEqual(preview.firstIds, d.firstIds);
        if (mode === 'batters') assert.deepEqual(preview.rotation, d.rotation);
        else assert.deepEqual(preview.lineup, d.lineup);
      }
      assert.deepEqual(formationDraft(c), before);
      assert.deepEqual(d, before);
    }
  }
});

test('登録込みでも反対側の名簿・全指示を維持し、二刀流を重複登録しない', () => {
  const c = createCareer('split', 924, 'club-h', 'pennant');
  const d = formationDraft(c);
  const pitchers = new Set(c.clubs.find((v) => v.clubId === c.controlledClubId)!.pitcherIds);
  const kept = (ids: string[], pitching: boolean) =>
    ids.filter((id) => pitchers.has(id) === pitching).sort();
  const before = structuredClone(d);
  const bat = suggestFormation(c, d, 'batters', true);
  assert.deepEqual(bat.rotation, d.rotation);
  assert.deepEqual(bat.relief, d.relief);
  assert.deepEqual(kept(bat.firstIds, true), kept(d.firstIds, true));
  const pit = suggestFormation(c, d, 'pitchers', true);
  assert.deepEqual(pit.lineup, d.lineup);
  assert.deepEqual(kept(pit.firstIds, false), kept(d.firstIds, false));
  assert.deepEqual(d, before);
  const firstArm = d.firstIds.find((id) => pitchers.has(id))!;
  c.flex = structuredClone(flexRules);
  d.dh = { mode: 'dual' };
  d.lineup.find((s) => s.position === 'DH')!.playerId = firstArm;
  d.pins[firstArm] = 'first';
  const two = suggestFormation(c, d, 'pitchers', true);
  assert.deepEqual(two.lineup, d.lineup);
  assert.deepEqual(two.dh, d.dh);
  assert.equal(two.firstIds.filter((id) => id === firstArm).length, 1);
  d.pins[firstArm] = 'farm';
  assert.throws(() => suggestFormation(c, d, 'pitchers', true), /野手側|指定|固定/);
});

test('外国人枠を投手が使い切った日は投手を抹消せず、再登録不可の野手も昇格させない', () => {
  const c = newMarket(createCareer('limited', 925, 'club-h', 'pennant'));
  const d = formationDraft(c);
  const staff = new Set(c.clubs.find((q) => q.clubId === c.controlledClubId)!.pitcherIds);
  const own = c.players.filter((q) => q.clubId === c.controlledClubId);
  const first = own.filter((q) => d.firstIds.includes(q.playerId));
  const arms = first.filter((q) => staff.has(q.playerId));
  const bats = first.filter((q) => !staff.has(q.playerId));
  const waiting = own.find((q) => !staff.has(q.playerId) && !first.includes(q))!;
  for (const p of own) p.foreign = false;
  for (const p of arms.slice(0, 5)) p.foreign = true;
  for (const p of bats.slice(0, 3)) p.foreign = true;
  c.management!.players[waiting.playerId]!.eligibleOn = '2026-12-31';
  const next = suggestFormation(c, d, 'batters', true);
  assert.ok(!next.firstIds.includes(waiting.playerId));
  assert.ok(arms.every((q) => next.firstIds.includes(q.playerId)));
  assert.ok(bats.slice(0, 3).every((q) => !next.firstIds.includes(q.playerId)));
  assert.equal(next.firstIds.length, 31);
  assert.deepEqual(next.rotation, d.rotation);
  assert.deepEqual(next.relief, d.relief);
  d.pins[bats[0]!.playerId] = 'first';
  assert.throws(() => suggestFormation(c, d, 'batters', true), /外国人枠/);
});

test('DHなしでの先発再編は打順と固定を変えず、現登録での野手再編は投手の登録を変えない', () => {
  const c = createCareer('no-dh', 926, 'club-h', 'pennant');
  c.flex = structuredClone(flexRules);
  const d = formationDraft(c);
  d.dh = { mode: 'none' };
  const fixed = d.rotation[0]!;
  d.pins[fixed] = 'first';
  const next = suggestFormation(c, d, 'pitchers', true);
  assert.deepEqual(next.dh, d.dh);
  assert.deepEqual(next.pins, d.pins);
  assert.ok(next.firstIds.includes(fixed));
  assert.deepEqual(next.lineup, d.lineup);
  const bat = suggestFormation(c, next, 'batters', false);
  assert.deepEqual(bat.firstIds, next.firstIds);
  assert.deepEqual(bat.dh, next.dh);
  assert.deepEqual(bat.relief, next.relief);
});
