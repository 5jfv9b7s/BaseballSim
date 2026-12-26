import { pennantV5Config } from '../config/reboot/pennant.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCareer, fixtureFor, playDay } from '../src/reboot/career.ts';
import { autoManageClub } from '../src/reboot/pennant-management.ts';
import { currentDate, formationDraft, selectTeam } from '../src/reboot/management.ts';
import { previewRegistration, sustainedSlump } from '../src/reboot/registration.ts';
import { fielderValue, pitcherValue, assignRoles, defenseValue } from '../src/reboot/selection.ts';
import { pennantConfig as cfg } from '../config/reboot/pennant.ts';
import { chartLabels } from '../src/reboot/ui/chart-labels.ts';

function setup() {
  const c = createCareer('test-selection', 20261224, 'club-h', 'pennant', pennantV5Config);
  const game = c.season.games.find(
    (g) => g.date === currentDate(c) && [g.awayClubId, g.homeClubId].includes(c.controlledClubId),
  )!;
  const id = game.homeClubId === c.controlledClubId ? game.awayClubId : game.homeClubId;
  const club = c.clubs.find((t) => t.clubId === id)!;
  const get = (id: string) => c.players.find((p) => p.playerId === id)!;
  const registered = () => formationDraft(c, id).firstIds.slice().sort();
  return { c, id, club, get, game, m: c.management!, registered };
}

test('登録と起用を分ける。直前の落調・疲労を登録比較には使わず当日だけ休ませる', () => {
  const { c, id, m, club, get, registered } = setup();
  autoManageClub(c, id);
  const before = registered(),
    ideal = structuredClone(club.lineup);
  const regular = get(ideal[0]!.playerId);
  regular.energyMilli = 10_000;
  regular.fatigueMilli = 90_000;
  m.players[regular.playerId]!.condition.conditionMilli = 0;
  c.season.dayIndex = cfg.reviewDays;
  autoManageClub(c, id);
  assert.deepEqual(registered(), before);
  const selected = selectTeam(c, id, currentDate(c));
  assert.ok(!selected.lineup.some((s) => s.playerId === regular.playerId));
  assert.ok(selected.lineup.every((s) => before.includes(s.playerId)));
  assert.ok(club.lineup.some((s) => s.playerId === regular.playerId));
  assert.equal(m.players[regular.playerId]!.eligibleOn, null);
});

test('緊急補充は怪我・固定・再登録待機を尊重し、登録と抹消に同じ理由を記録', () => {
  const { c, id, m, club, get, registered } = setup();
  autoManageClub(c, id);
  c.season.dayIndex = 1;
  const idOut = club.lineup[0]!.playerId;
  const injured = { occurredOn: '2026-04-01', recoverOn: '2026-04-18' };
  m.players[idOut]!.injury = injured;
  const pinned = club.lineup[1]!.playerId;
  m.players[pinned]!.injury = injured;
  m.players[pinned]!.pin = 'first';
  const farm = c.players.filter(
    (p) => p.clubId === id && !p.pitches.length && m.players[p.playerId]!.level === 'farm',
  );
  m.players[farm[0]!.playerId]!.pin = 'farm';
  m.players[farm[1]!.playerId]!.eligibleOn = '2026-04-12';
  const start = m.registrationLog.length;
  autoManageClub(c, id);
  assert.ok(registered().includes(pinned));
  assert.ok(!registered().includes(idOut));
  assert.equal(registered().length, 31);
  assert.equal(m.players[idOut]!.eligibleOn, '2026-04-12');
  assert.equal(m.registrationLog.length, start + 2);
  assert.ok(m.registrationLog.slice(start).every((l) => l.reason === 'injury' && l.clubId === id));
  assert.ok(!registered().includes(farm[0]!.playerId) && !registered().includes(farm[1]!.playerId));
  assert.ok(!selectTeam(c, id, currentDate(c)).lineup.some((s) => s.playerId === pinned));
  assert.equal(get(pinned).clubId, id);
});

test('不調判定には28暦日分を必要とし、直近7日で回復した選手を除く', () => {
  const { c, club, m, get } = setup();
  const p = get(club.lineup[0]!.playerId);
  const u = m.players[p.playerId]!;
  u.formWindow = new Array(27).fill(10_000);
  assert.equal(sustainedSlump(c, p, cfg), false);
  u.formWindow.push(10_000);
  assert.equal(sustainedSlump(c, p, cfg), true);
  u.formWindow.fill(60_000, 21);
  assert.equal(sustainedSlump(c, p, cfg), false);
});

test('相手先発の実際の左右に応じてDHを選び、登録と理想の打順を変更しない', () => {
  const { c, id, m, get, club, game, registered } = setup();
  const pool = registered()
    .map(get)
    .filter((p) => !p.pitches.length);
  for (const p of pool) {
    for (const a of Object.values(p.abilities)) a.valueMilli = 60_000;
    for (const skill of Object.values(p.development.positionSkills)) {
      skill.aptitudeMilli = 80_000;
      skill.familiarity.valueMilli = 80_000;
    }
  }
  const right = pool[0]!,
    left = pool[1]!;
  for (const p of [left, right]) {
    for (const skill of Object.values(p.development.positionSkills)) {
      skill.aptitudeMilli = 0;
      skill.familiarity.valueMilli = 0;
    }
  }
  left.abilities['batting.contactVsLeft'].valueMilli = 105_000;
  right.abilities['batting.contactVsRight'].valueMilli = 105_000;
  const pitcher = get(m.clubs[c.controlledClubId]!.rotation[0]!);
  const initial = formationDraft(c, id);
  for (const hand of ['R', 'L'] as const) {
    pitcher.throwingHand = hand;
    const lineup = selectTeam(c, id, currentDate(c)).lineup;
    assert.equal(
      lineup.find((s) => s.position === 'DH')!.playerId,
      (hand === 'L' ? left : right).playerId,
    );
    const fixture = fixtureFor(c, game);
    assert.deepEqual(
      Object.values(fixture.teams).find((t) => t.clubId === club.clubId)!.lineup,
      lineup,
    );
    assert.deepEqual(formationDraft(c, id), initial);
  }
});

test('個別の制球・再現性・球種の厚み、守備位置ごとの能力・適性・習熟を評価。年齢加点なし', () => {
  const { club, get } = setup();
  const p = get(club.pitcherIds[0]!);
  const better = structuredClone(p);
  better.pitches.forEach((v) => {
    v.control.valueMilli += 2000;
    v.repeatability.valueMilli += 3000;
  });
  assert.ok(pitcherValue(better, true, cfg) > pitcherValue(p, true, cfg));
  better.pitches.splice(1);
  assert.ok(pitcherValue(better, true, cfg) < pitcherValue(p, true, cfg));
  const a = get(club.lineup[0]!.playerId),
    b = structuredClone(a);
  b.profile.birthDate = '2007-01-01';
  assert.equal(fielderValue(a, 'SS', null), fielderValue(b, 'SS', null));
  b.abilities['catching.blocking'].valueMilli += 3000;
  assert.ok(defenseValue(b, 'C') > defenseValue(a, 'C'));
  assert.equal(defenseValue(b, 'SS'), defenseValue(a, 'SS'));
  b.development.positionSkills.SS.aptitudeMilli += 3000;
  assert.ok(defenseValue(b, 'SS') > defenseValue(a, 'SS'));
  const v = defenseValue(b, 'SS');
  b.development.positionSkills.SS.familiarity.valueMilli += 1000;
  assert.ok(defenseValue(b, 'SS') > v);
  assert.equal(fielderValue(b, 'DH', null), fielderValue(a, 'DH', null));
  assert.deepEqual(
    assignRoles([0, 1], [a, b], (p, i) => (p === a ? (i ? 90 : 100) : i ? 1 : 99)),
    [b, a],
  );
});

test('自軍の自動登録OFFと一軍・二軍固定、理想打順、救援条件、休養OFFを尊重', () => {
  const { c, m, get } = setup();
  const id = c.controlledClubId;
  const manual = formationDraft(c);
  autoManageClub(c, id);
  assert.deepEqual(formationDraft(c), manual);
  m.clubs[id]!.autoRegister = true;
  m.clubs[id]!.autoRest = false;
  const p = get(manual.lineup[0]!.playerId);
  p.energyMilli = 0;
  m.players[p.playerId]!.pin = 'first';
  const before = formationDraft(c);
  autoManageClub(c, id);
  assert.deepEqual(formationDraft(c), before);
  assert.equal(selectTeam(c, id, currentDate(c)).lineup[0]!.playerId, p.playerId);
});

test('ホームの予告先発と編成の見込みを計算しても元状態は不変で、実際の試合記録に一致', async () => {
  const { c, game } = setup();
  const before = structuredClone(c);
  const projected = previewRegistration(c);
  const preview = fixtureFor(projected, game);
  assert.deepEqual(c, before);
  const next = await playDay(c);
  const b = next.blocks.find((b) => b.gameId === game.gameId)!;
  assert.deepEqual(preview.teams, b.record.fixture.teams);
  for (const side of ['away', 'home'] as const) {
    const selection = b.record.selection!.teams[side];
    assert.equal(selection.starterId, preview.teams[side].pitcherIds[0]);
    assert.deepEqual(selection.lineup, preview.teams[side].lineup);
  }
  assert.deepEqual(c, before);
  assert.equal(next.career.management!.players[c.players[0]!.playerId]!.formWindow?.length, 1);
});

test('日程の1〜30日で最初と最後のラベルを保持し、描画可能な間隔を空ける', () => {
  for (const w of [190, 230, 340, 562, 780, 880, 1100])
    for (let n = 1; n <= 30; n++) {
      const ticks = [...chartLabels(n, w)];
      assert.equal(ticks[0], 0);
      assert.equal(ticks.at(-1), n - 1);
      for (let i = 1; i < ticks.length; i++)
        assert.ok(((ticks[i]! - ticks[i - 1]!) * w) / (n - 1) > 50);
    }
});

test('一軍の捕手不足なら二軍から適任者を選び、登録履歴に守備位置の補充を残す', () => {
  const { c, id, m, registered } = setup();
  const roster = c.players.filter((p) => p.clubId === id && !p.pitches.length);
  const specialist = roster.find((p) => !registered().includes(p.playerId))!;
  for (const p of roster) {
    for (const a of Object.values(p.abilities)) a.valueMilli = 60_000;
    for (const [pos, s] of Object.entries(p.development.positionSkills)) {
      const value = pos === 'C' ? (p === specialist ? 90_000 : 20_000) : 60_000;
      s.familiarity.valueMilli = value;
      s.aptitudeMilli = value;
    }
  }
  autoManageClub(c, id);
  assert.ok(registered().includes(specialist.playerId));
  assert.ok(
    m.registrationLog.some((l) => l.playerId === specialist.playerId && l.reason === 'position'),
  );
});

test('登録自動化ONで先発の長期離脱を補充する場合も、二軍に残した救援指定を先発に流用しない', () => {
  const { c, m, get } = setup();
  const own = c.controlledClubId;
  const plan = m.clubs[own]!;
  plan.autoRegister = true;
  const p = c.players.find(
    (p) => p.clubId === own && p.pitches.length && m.players[p.playerId]!.level === 'farm',
  )!;
  plan.relief.push({ ...structuredClone(plan.relief[0]!), playerId: p.playerId });
  p.abilities['physical.stamina'].valueMilli = 110000;
  p.development.pitchingAptitudes.starterMilli = 110000;
  const out = plan.rotation[0]!;
  m.players[out]!.injury = { occurredOn: '2026-03-31', recoverOn: '2026-04-20' };
  const before = structuredClone(plan.relief);
  autoManageClub(c, own);
  assert.deepEqual(plan.relief, before);
  assert.equal(m.players[p.playerId]!.level, 'farm');
  assert.equal(m.players[out]!.level, 'farm');
  assert.equal(plan.rotation.filter((id) => m.players[id]!.level === 'first').length, 6);
  assert.ok(get(plan.rotation.at(-1)!).pitches.length);
});
