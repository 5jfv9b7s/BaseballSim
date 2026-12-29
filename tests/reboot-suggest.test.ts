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
