import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCareer } from '../src/reboot/career.ts';
import { formationDraft } from '../src/reboot/management.ts';
import { saveCareer, loadCareer } from '../src/reboot/storage.ts';
import { REBOOT_VERSION, type CareerView } from '../src/reboot/types.ts';
import { finishDrafts, remember, recoverFormation } from '../src/reboot/ui/drafts.ts';

test('一軍の仮超過を同じ保存時点だけに復元し、手動保存時に移し、取消後は残さない', async (t) => {
  const entries = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => entries.get(k) ?? null,
      setItem: (k: string, v: string) => entries.set(k, v),
      removeItem: (k: string) => entries.delete(k),
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  const c = createCareer('phone-test', 921, 'club-h', 'pennant');
  const before = formationDraft(c);
  const d = structuredClone(before);
  d.firstIds.push(Object.keys(d.pins).find((id) => !d.firstIds.includes(id))!);
  const saved = await saveCareer(c, [], 0, 'auto');
  remember(saved.snapshotId, 'formation', d);
  const loaded = await loadCareer(c.careerId, 'auto');
  const view: CareerView = {
    version: REBOOT_VERSION,
    unsaved: false,
    career: loaded.career,
    snapshotId: loaded.snapshotId,
    storageRevision: loaded.revision,
  };
  assert.equal(loaded.snapshotId, saved.snapshotId);
  assert.deepEqual(recoverFormation(view), d);
  assert.deepEqual(formationDraft(loaded.career), before);
  assert.equal(recoverFormation({ ...view, snapshotId: undefined }), null);
  const manual = await saveCareer(loaded.career, [], loaded.revision, 'manual');
  const next = { ...view, snapshotId: manual.snapshotId };
  assert.equal(recoverFormation(next), null);
  finishDrafts(loaded.snapshotId, manual.snapshotId);
  assert.equal(recoverFormation(view), null);
  assert.deepEqual(recoverFormation(next), d);
  remember(manual.snapshotId, 'formation', null);
  assert.equal(recoverFormation(next), null);
  assert.equal(entries.size, 0);
  remember(manual.snapshotId, 'formation', { ...d, firstIds: ['missing'] });
  assert.equal(recoverFormation(next), null);
  remember(manual.snapshotId, 'formation', {
    ...d,
    relief: [{ playerId: d.firstIds[0], conditions: {} }],
  });
  assert.equal(recoverFormation(next), null);
  entries.set([...entries.keys()][0]!, '{');
  assert.equal(recoverFormation(next), null);
  remember(manual.snapshotId, 'formation', d);
  assert.deepEqual(recoverFormation(next), d);
  finishDrafts(manual.snapshotId);
  assert.equal(entries.size, 0);
});
