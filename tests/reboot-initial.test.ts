import assert from 'node:assert/strict';
import test from 'node:test';
import 'fake-indexeddb/auto';
import { assessedRoster } from '../src/data/reboot/initial-2026/index.ts';
import { createCareer, validateCareer } from '../src/reboot/career.ts';
import { canField } from '../src/reboot/draft.ts';
import { newMarket } from '../src/reboot/market.ts';
import { loadCareer, saveCareer } from '../src/reboot/storage.ts';
import { validateDelivery, validatePitchProfiles } from '../src/engine/pitch-profile-validation.ts';
import { startingStrength } from '../src/reboot/starting-strength.ts';
import strengths from '../src/data/reboot/starting-strength.json' with { type: 'json' };
import { recordIndex } from '../src/reboot/records.ts';

test('開始画面の6項目は通常・短縮の初期名簿と一致し、シードと操作球団に依存しない', () => {
  for (const mode of ['pennant', 'managed'] as const) {
    const normal = mode === 'pennant';
    const c = createCareer(
      'chart',
      12345,
      'club-a',
      mode,
      undefined,
      true,
      normal ? assessedRoster() : undefined,
    );
    const actual = startingStrength(c);
    assert.equal(Object.keys(actual).length, normal ? 12 : 4);
    assert.deepEqual(
      strengths[mode],
      actual,
      '名簿更新後は node scripts/reboot-starting-strength.ts で再集計してください。',
    );
    for (const club of c.clubs) {
      const values = actual[club.clubId]!;
      assert.equal(Object.keys(values).length, 6);
      assert.ok(Object.values(values).every((v) => v > 0 && v <= 120));
      const batters = club.lineup.map((s) => c.players.find((p) => p.playerId === s.playerId)!);
      const total = batters.reduce(
        (n, p) =>
          n +
          p.abilities['batting.powerVsRight'].valueMilli +
          p.abilities['batting.powerVsLeft'].valueMilli,
        0,
      );
      assert.equal(values.power, Math.round(total / 18 / 100) / 10);
    }
  }
});

test('通常新規の840人はID・名前・球種IDが一意、登録・上限が有効、参照成績なし', () => {
  const c = newMarket(
    createCareer('assessed', 921, 'club-h', 'pennant', undefined, true, assessedRoster()),
  );
  validateCareer(c);
  validatePitchProfiles(c.pitchProfiles!);
  const profiles = new Set(c.pitchProfiles!.profiles.map((t) => t.code));
  assert.equal(c.players.length, 840);
  assert.equal(new Set(c.players.map((p) => p.playerId)).size, 840);
  assert.equal(new Set(c.players.map((p) => p.familyName + ' ' + p.givenName)).size, 840);
  assert.equal(c.players.filter((p) => p.playerId.startsWith('initial-2026-')).length, 70);
  assert.equal(c.players.filter((p) => p.playerId.startsWith('np26-fill-')).length, 5);
  for (const t of c.clubs) {
    const own = c.players.filter((p) => p.clubId === t.clubId);
    assert.equal(own.length, 70);
    assert.ok(canField(own, c.draftConfig!.limits));
    const first = own.filter((p) => c.management!.players[p.playerId]!.level === 'first');
    assert.equal(first.length, 31);
    assert.ok(first.filter((p) => p.foreign).length <= 5);
    assert.ok(t.lineup.every((s) => first.some((p) => p.playerId === s.playerId)));
  }
  const ids = new Set<string>();
  for (const p of c.players) {
    assert.equal(p.draft.origin, 'assessed-2026');
    assert.equal(p.profile.generationBatchId, 'season-2026-r2');
    assert.equal(p.profile.primaryPosition === 'P', !!p.pitches.length);
    assert.equal(Object.keys(p.development.positionSkills).length, 9);
    for (const { aptitudeMilli, familiarity: v } of Object.values(p.development.positionSkills)) {
      assert.ok(aptitudeMilli >= 0 && aptitudeMilli <= 120000);
      assert.ok(v.valueMilli <= v.ceilingMilli && v.ceilingMilli <= 120000);
    }
    for (const x of p.pitches) {
      assert.equal(x.playerId, p.playerId);
      assert.ok(!ids.has(x.pitchId));
      ids.add(x.pitchId);
      assert.ok(profiles.has(x.pitchTypeCode));
      validateDelivery(x.delivery!);
      for (const a of [x.control, x.repeatability])
        assert.ok(a.valueMilli >= 0 && a.valueMilli <= a.ceilingMilli && a.ceilingMilli <= 120000);
      assert.ok(x.velocity.typicalCentiKph <= x.velocity.maxCentiKph);
    }
  }
  assert.equal(ids.size, 2075);
  for (const row of recordIndex(c).career.values()) {
    assert.equal(row.totals.batting, null);
    assert.equal(row.totals.pitching, null);
  }
});
test('旧名簿・新名簿を別々に保存し、再開後も初期能力や球種と所属が一致', async () => {
  for (const upgraded of [false, true]) {
    const c = createCareer(
      'roster-' + upgraded,
      921,
      'club-h',
      'pennant',
      undefined,
      true,
      upgraded ? assessedRoster() : undefined,
    );
    const saved = await saveCareer(c, [], 0, 'auto');
    const { career } = await loadCareer(c.careerId, 'auto', true);
    assert.deepEqual(career.players, saved.career.players);
    assert.deepEqual(career.clubs, c.clubs);
    assert.equal(
      career.players.some((p) => p.draft.origin === 'assessed-2026'),
      upgraded,
    );
  }
});
