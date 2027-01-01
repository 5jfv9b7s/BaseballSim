import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCareer, playDay } from '../src/reboot/career.ts';
import { formationDraft, commitFormation } from '../src/reboot/management.ts';
import { newMarket } from '../src/reboot/market.ts';
import { annualRules } from '../config/reboot/annual.ts';
import { enableBalance } from '../src/reboot/balance.ts';
import { balanceRules925 } from '../config/reboot/balance.ts';
import { flexRules } from '../config/reboot/flex.ts';
import { enableIndividuality } from '../src/reboot/individuality.ts';
import { saveCareer, loadCareer, prepareGames, readGame } from '../src/reboot/storage.ts';
import { report, metricsOf, installTracking, clearMetrics } from '../src/reboot/advanced.ts';
import { reduceTracking, trackRecord, emptyTracking } from '../src/reboot/tracking.ts';

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8, a + ' / ' + b);
test('投打の分母、未記録の区別、単純加算できない率', () => {
  const v = metricsOf({
    pa: 100,
    ab: 90,
    h: 28,
    hr: 3,
    k: 20,
    tb: 42,
    bb: 8,
    sf: 1,
    bf: 30,
    so: 12,
    walk: 2,
    out: 21,
    ha: 4,
    er: 1,
    expectedER: 63,
    starts: 2,
    hqs: 1,
    qs: 2,
    old: 1,
  });
  near(v.BABIP!, 25 / 68);
  near(v.ISO!, 14 / 90);
  near(v['K-BB%']!, 100 / 3);
  near(v.WHIP!, 6 / 7);
  near(v['ERA-']!, 2700 / 63);
  near(v['ERA+']!, 6300 / 27);
  assert.equal(v.WAR, null);
  assert.equal(v['QS%'], null);
  assert.equal(v['OAA相当'], null);
  assert.equal(metricsOf({}).FIP, null);
  assert.equal(metricsOf({ pa: 1, noSF: 1, obDen: 1 }).wOBA, null);
  assert.equal(metricsOf({ starts: 2, hqs: 1 })['HQS%'], 50);
});
test('先発兼DHを一人で集計。年度内差分、原記録再集計、再開、所属別、二軍分離', async () => {
  const c = newMarket(createCareer('metrics-dual', 932, 'club-h', 'pennant'));
  c.annual = structuredClone(annualRules);
  enableBalance(c, balanceRules925);
  enableIndividuality(c);
  c.flex = flexRules;
  const d = formationDraft(c);
  d.dh = { mode: 'dual' };
  d.autoRest = false;
  const { career, blocks } = await playDay(commitFormation(c, d));
  const id = c.controlledClubId;
  const fixture = blocks.find(
    (b) => b.record.competition !== 'farm' && b.record.fixture.clubs.some((t) => t.clubId === id),
  )!.record.fixture;
  const t = Object.values(fixture.teams).find((t) => t.clubId === id)!;
  const dual = t.lineup.find((s) => s.position === 'DH')!.playerId;
  assert.equal(dual, t.pitcherIds[0]);
  const year = c.season.year;
  const data = report(career, year, 'first');
  const line = data.find((p) => p.id === dual)!;
  assert.ok(line.counts.dhPa! > 0 && line.counts.bf! > 0);
  near(line.values.WAR!, line.values.野手WAR! + line.values.投手WAR!);
  assert.equal(
    report(career, year, 'farm').find((p) => p.id === dual),
    undefined,
  );
  const before = structuredClone(career.season.tracking);
  const prepared = await prepareGames(c.careerId, blocks, c);
  await saveCareer(career, prepared, 0, 'auto');
  const restored = (await loadCareer(c.careerId, 'auto', true)).career;
  assert.deepEqual(report(restored, year, 'first'), data);
  const another = await playDay(restored);
  assert.deepEqual(career.season.tracking, before);
  assert.deepEqual(restored.season.tracking, before);
  assert.ok(another.career.season.tracking!.first!.games > before!.first!.games);
  delete restored.season.tracking;
  const old = structuredClone(restored);
  assert.equal(report(old, year, 'first').find((p) => p.id === dual)!.values.WAR, null);
  const book = emptyTracking();
  for (const b of blocks.filter((b) => b.record.competition !== 'farm'))
    trackRecord(book, await readGame(old, b.gameId));
  const roll = reduceTracking(book, old.clubs);
  installTracking(old.season, 'first', roll);
  clearMetrics(old);
  assert.deepEqual(report(old, year, 'first'), data);
  const positions = data.reduce((n, r) => n + (r.values['OAA相当'] ?? 0), 0);
  near(positions, 0);
  for (const team of report(career, year, 'first', true)) {
    const parts = report(career, year, 'first', false, '', team.id);
    near(
      parts.reduce((n, p) => n + (p.values.WAR ?? 0), 0),
      team.values.WAR!,
    );
  }
});
