import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCareer, validateCareer, ageOn } from '../src/reboot/career.ts';
import {
  scoutInterest,
  autoOffseason,
  draftStep,
  startOffseason,
  retained,
  currentBidder,
  draftOrder,
} from '../src/reboot/draft.ts';
import { applyDraft, validateDraft } from '../src/reboot/draft-roster.ts';
import { saveCareer, loadCareer } from '../src/reboot/storage.ts';
import type { Career } from '../src/reboot/types.ts';
import { FIELD_POSITIONS, COMMON_ABILITIES } from '../src/players/abilities.ts';

const own = 'club-h',
  year = 2026;
function offseason(seed = 6101) {
  // ここでは試合成績のない状態から会議だけを検査。実日程の年度更新は通常日程ベンチで検査する。
  const c = createCareer('draft-test-' + seed, seed, own, 'pennant');
  c.season.phase = 'offseason';
  startOffseason(c);
  return c;
}
function open(c: Career) {
  const releases = c.players
    .filter((p) => p.clubId === own && c.season.draft!.releases.includes(p.playerId))
    .map((p) => p.playerId);
  return draftStep(c, year, { kind: 'begin', releases });
}

test('候補は180人、各守備位置の最低人数・年齢帯・22能力・習熟上限・投手別球種を保持', () => {
  const classes = [];
  for (const seed of [6101, 6102, 6103]) {
    const c = offseason(seed),
      pool = c.season.draft!.pool;
    classes.push(pool);
    validateCareer(c);
    assert.equal(pool.length, 180);
    assert.equal(new Set(pool.map((p) => p.playerId)).size, 180);
    assert.equal(new Set(pool.map((p) => p.profile.background)).size, 4);
    for (const pos of FIELD_POSITIONS) {
      assert.ok(
        pool.filter((p) => p.profile.primaryPosition === pos).length >= c.draftConfig!.minimum[pos],
      );
    }
    for (const p of pool) {
      const origins = c.draftConfig!.origins;
      const origin = origins[p.profile.background as keyof typeof origins];
      const age = ageOn(p, '2027-04-01');
      assert.ok(age >= origin.min && age <= origin.max);
      assert.deepEqual(Object.keys(p.abilities).sort(), Object.keys(COMMON_ABILITIES).sort());
      assert.equal(p.pitches.length > 0, p.profile.primaryPosition === 'P');
      for (const a of [
        ...Object.values(p.abilities),
        ...FIELD_POSITIONS.map((k) => p.development.positionSkills[k].familiarity),
      ]) {
        assert.ok(a.valueMilli >= 0 && a.valueMilli <= a.ceilingMilli && a.ceilingMilli <= 120000);
      }
      for (const pitch of p.pitches) assert.equal(pitch.playerId, p.playerId);
    }
    assert.ok(new Set(pool.flatMap((p) => p.pitches.map((q) => q.control.valueMilli))).size > 60);
  }
  assert.deepEqual(classes[0], offseason().season.draft!.pool);
  assert.notDeepEqual(classes[0], classes[1]);
  assert.notDeepEqual(classes[1], classes[2]);
});

test('自軍の未公表入札によって他球団の入札先が変わらない。再入札は外れた球団に限定', () => {
  const c = open(offseason()),
    d = c.season.draft!;
  assert.throws(() => draftStep(c, year, { kind: 'end' }));
  assert.throws(() => draftStep(c, year + 1, { kind: 'auto' }));
  function otherBids(id: string) {
    const result = draftStep(c, year, { kind: 'bid', playerId: id }).season.draft!;
    return result.picks
      .filter((p) => p.round === 1 && p.attempt === 1)
      .flatMap((p) => p.bidders.filter((b) => b !== own).map((b) => [b, p.playerId]))
      .sort();
  }
  const a = otherBids(d.pool[0]!.playerId),
    b = otherBids(d.pool[1]!.playerId);
  assert.equal(a.length, 11);
  assert.deepEqual(a, b);
  assert.equal(d.picks.length, 0);
  const taken = autoOffseason(c, true).season.draft!;
  const first = taken.picks.filter((p) => p.round === 1);
  let eligible = [...d.order],
    attempt = 1;
  while (eligible.length) {
    const rows = first.filter((p) => p.attempt === attempt);
    attempt++;
    assert.deepEqual(rows.flatMap((p) => p.bidders).sort(), eligible.sort());
    eligible = eligible.filter((id) => !rows.some((p) => p.clubId === id));
  }
  assert.ok(attempt > 2);
  assert.equal(first.length, 12);
  assert.equal(new Set(taken.picks.map((p) => p.playerId)).size, taken.picks.length);
  assert.deepEqual(
    taken.picks.filter((p) => p.round === 2).map((p) => p.clubId),
    d.order,
  );
  assert.deepEqual(
    taken.picks.filter((p) => p.round === 3).map((p) => p.clubId),
    [...d.order].reverse(),
  );
  const next = draftOrder({ ...c, season: { ...c.season, year: year + 1 } });
  assert.deepEqual(
    next,
    d.order.map((_, i) => d.order[i ^ 1]),
  );
});

test('指名途中に保存・再開しても交渉権・乱数が一致。獲得済み、他球団の契約、二重契約を拒否', async () => {
  const c = open(offseason(6104));
  const mid = draftStep(c, year, { kind: 'bid', playerId: c.season.draft!.pool[0]!.playerId });
  const d = mid.season.draft!;
  assert.throws(() => draftStep(mid, year, { kind: 'bid', playerId: d.picks[0]!.playerId }));
  await saveCareer(mid, [], 0, 'auto');
  const resumed = (await loadCareer(mid.careerId, 'auto')).career;
  assert.deepEqual(resumed.season.draft, d);
  const expected = autoOffseason(mid, true),
    result = autoOffseason(resumed, true);
  assert.deepEqual(result.season.draft, expected.season.draft);
  assert.deepEqual(result.generationRng, expected.generationRng);
  const picks = result.season.draft!.picks;
  assert.ok(picks.every((p) => p.signed === null));
  const id = picks.find((p) => p.clubId === own)!.playerId;
  for (const ids of [[id, id], [picks.find((p) => p.clubId !== own)!.playerId]]) {
    assert.throws(() => draftStep(result, year, { kind: 'contract', ids }));
  }
  const ready = draftStep(result, year, { kind: 'contract', ids: [id] });
  assert.throws(() => draftStep(ready, year, { kind: 'contract', ids: [] }));
  assert.equal(ready.season.draft!.picks.filter((p) => p.signed && p.clubId === own).length, 1);
  applyDraft(ready);
  const p = ready.players.find((q) => q.playerId === id)!;
  assert.equal(p.draft.round, 1);
  assert.equal(p.memberships[0]!.clubId, own);
  assert.equal(p.contracts[0]!.year, 2027);
  assert.equal(p.profile.firstProYear, 2027);
  for (const player of ready.players) {
    if (ready.season.retiringIds.includes(player.playerId))
      assert.ok(player.retiredOn && !player.releasedOn && !player.clubId);
    if (ready.season.draft!.releases.includes(player.playerId))
      assert.ok(player.releasedOn && !player.retiredOn && !player.clubId);
  }
});

test('人数・役割・予算の上限を守り、自分で選択終了すると以降は指名しない', () => {
  const c = offseason(6105);
  const keep = retained(c, own, []);
  const remove = (pos: string) =>
    keep.filter((p) => p.profile.primaryPosition === pos).map((p) => p.playerId);
  for (const releases of [
    remove('P'),
    remove('C'),
    [c.players.find((p) => p.clubId !== own)!.playerId],
  ])
    assert.throws(() => draftStep(c, year, { kind: 'begin', releases }));
  const start = open(c);
  const expected = autoOffseason(start, true).season.draft!;
  const solo = start.season.draft!.pool.find(
    (q) => !expected.picks.some((p) => p.playerId === q.playerId),
  )!;
  const next = draftStep(start, year, { kind: 'bid', playerId: solo.playerId });
  assert.equal(currentBidder(next.season.draft!), own);
  const finish = draftStep(next, year, { kind: 'end' });
  assert.equal(finish.season.draft!.picks.filter((p) => p.clubId === own).length, 1);
  finish.clubs.find((t) => t.clubId === own)!.cashYen = retained(finish, own).reduce(
    (sum, p) => sum + p.contracts.at(-1)!.salaryYen,
    0,
  );
  assert.throws(() => draftStep(finish, year, { kind: 'contract', ids: [solo.playerId] }));
  assert.equal(draftStep(finish, year, { kind: 'contract', ids: [] }).season.draft!.stage, 'ready');
});

test('0.5.0相当の保存にはドラフト設定を追加しない', async () => {
  const old = createCareer('draft-pre-060', 6106, own, 'pennant', undefined, false);
  await saveCareer(old, [], 0, 'auto');
  const { career } = await loadCareer(old.careerId, 'auto');
  assert.equal(career.pennant!.config.version, 'reboot-pennant-v6');
  assert.ok(!career.draftConfig && !career.season.draft);
  assert.deepEqual(career, old);
});

test('引退判定が全員に出ても投手・野手・各主位置の最低人数を割り込まない', () => {
  const c = createCareer('draft-shortage', 6107, own, 'pennant');
  c.season.phase = 'offseason';
  c.draftConfig!.exits.base = 1;
  c.retirementRules!.youngUntil = 0;
  c.retirementRules!.cpuActive = 2;
  startOffseason(c);
  const rng = structuredClone(c.generationRng);
  assert.throws(() => startOffseason(c));
  assert.deepEqual(c.generationRng, rng);
  for (const t of c.clubs) {
    const keep = retained(c, t.clubId);
    assert.equal(keep.filter((p) => p.pitches.length).length, 26);
    assert.equal(keep.filter((p) => !p.pitches.length).length, 28);
    for (const pos of FIELD_POSITIONS)
      assert.ok(keep.filter((p) => p.profile.primaryPosition === pos).length >= 2);
  }
});

test('過年度の契約履歴と入団履歴の食い違いを拒否し、退団後も指名情報を保持する', () => {
  const c = autoOffseason(offseason(6108));
  applyDraft(c);
  const archived = c.season;
  c.archives = [archived];
  c.season = { ...archived, year: year + 1, phase: 'regular' };
  delete c.season.draft;
  const id = archived.draft!.picks.find((p) => p.signed)!.playerId;
  const rookie = c.players.find((p) => p.playerId === id)!;
  validateDraft(c);
  rookie.clubId = null;
  rookie.memberships[0]!.untilYear = year + 1;
  rookie.releasedOn = '2027-11-30';
  validateDraft(c);
  rookie.draft.round = 88;
  assert.throws(() => validateDraft(c), /入団記録/);
});

test('独立リーグは総数から除外し、他球団が早期終了すれば11巡目に進める', () => {
  let c = open(offseason(6109));
  const taken = autoOffseason(c, true).season.draft!.picks;
  const unused = c.season.draft!.pool.find(
    (p) => p.profile.background === 'independent' && !taken.some((q) => p.playerId === q.playerId),
  );
  assert.ok(unused);
  c = draftStep(c, year, { kind: 'bid', playerId: unused.playerId });
  for (let round = 2; round <= 11; round++) {
    const d = c.season.draft!;
    assert.equal(d.stage, 'meeting');
    assert.equal(d.round, round);
    const next = d.pool.find(
      (p) =>
        p.profile.background !== 'independent' && !d.picks.some((q) => p.playerId === q.playerId),
    )!;
    if (round === 11) {
      const counted = d.picks.filter(
        (q) => d.pool.find((p) => q.playerId === p.playerId)!.profile.background !== 'independent',
      );
      c.draftConfig!.limits.overall = counted.length + 1;
    }
    c = draftStep(c, year, { kind: 'bid', playerId: next.playerId });
  }
  assert.equal(c.season.draft!.stage, 'contracts');
  const ids = c.season.draft!.picks.filter((p) => p.clubId === own).map((p) => p.playerId);
  assert.equal(ids.length, 11);
  assert.throws(() => draftStep(c, year, { kind: 'contract', ids }), /所属上限/);
});

test('注目予想は抽選を消費せず、同時入札とくじの開封を保存して再開できる', async () => {
  const c = open(offseason(9023)),
    snapshot = structuredClone(c);
  const predictions = scoutInterest(c);
  assert.ok(predictions.size > 0);
  assert.deepEqual(c, snapshot);
  const target = draftStep(c, year, { kind: 'auto' }).season.draft!.picks.find(
    (q) => q.round === 1 && q.bidders.some((b) => b !== own),
  )!.playerId;
  const bid = draftStep(c, year, { kind: 'bid', playerId: target, present: true });
  assert.deepEqual(
    bid.season.draft!.picks,
    draftStep(c, year, { kind: 'bid', playerId: target }).season.draft!.picks,
  );
  assert.throws(() => draftStep(bid, year, { kind: 'auto' }));
  const opened = draftStep(bid, year, { kind: 'reveal', ticket: 1 });
  assert.throws(() => draftStep(opened, year, { kind: 'reveal', ticket: 0 }));
  const saved = await saveCareer(opened, [], 0, 'auto');
  const loaded = await loadCareer(saved.career.careerId, 'auto');
  assert.equal(loaded.career.season.draft?.presentation?.ticket, 1);
  assert.deepEqual(loaded.career.season.draft?.picks, bid.season.draft?.picks);
  const after = draftStep(loaded.career, year, { kind: 'reveal' });
  assert.equal(after.season.draft?.presentation, undefined);
  assert.deepEqual(after.season.draft!.picks, bid.season.draft!.picks);
});
