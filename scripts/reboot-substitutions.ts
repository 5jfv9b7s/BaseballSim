import { pennantV5Config } from '../config/reboot/pennant.ts';
import 'fake-indexeddb/auto';
import { pennantV4Config } from '../config/reboot/pennant.ts';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createCareer, playDay, rollover } from '../src/reboot/career.ts';
import {
  saveCareer,
  loadCareer,
  storageUsage,
  prepareGames,
  readGame,
  type PreparedGame,
} from '../src/reboot/storage.ts';
import { recordRows } from '../src/reboot/records.ts';

const version = process.argv[2] ?? 'v5';
assert.ok(version === 'v4' || version === 'v5');
const output = '.tmp/reboot-qa/substitutions';
await mkdir(output, { recursive: true });
for (const seed of process.argv.length > 3
  ? process.argv.slice(3).map(Number)
  : [20261224, 20261225, 311001]) {
  let c = createCareer('substitutions-' + seed, seed, 'club-h', 'pennant', pennantV5Config);
  if (version === 'v4') {
    c.pennant!.config = structuredClone(pennantV4Config);
    for (const club of Object.values(c.management!.clubs)) delete club.tactics;
  }
  assert.equal(c.pennant!.config.version, 'reboot-pennant-' + version);
  c.management!.clubs[c.controlledClubId]!.autoRegister = true;
  const fresh = await saveCareer(c, [], 0, 'auto');
  c = fresh.career;
  const pending: PreparedGame[] = [];
  const sample = { id: '', text: '' };
  const batters = new Set<string>(),
    subs = new Set<string>();
  const counters = {
    games: 0,
    withChanges: 0,
    bench: 0,
    sub: 0,
    hit: 0,
    run: 0,
    defense: 0,
    switch: 0,
    phAB: 0,
    phHits: 0,
    phRbi: 0,
    prRuns: 0,
    subPA: 0,
    subOuts: 0,
    subErrors: 0,
    subRuns: 0,
    starts: 0,
  };
  const start = performance.now(),
    cpu = process.cpuUsage();
  while (c.season.phase === 'regular') {
    const next = await playDay(c);
    for (const { record: r } of next.blocks) {
      counters.games++;
      const res = r.result!;
      const changes = r.fielders?.changes ?? [];
      if (changes.length) counters.withChanges++;
      if (!sample.id && (version === 'v4' || changes.some((m) => m.kind === 'run'))) {
        sample.id = r.state.gameId;
        sample.text = JSON.stringify(r);
      }
      for (const m of changes) if (m.kind !== 'pitch' && m.kind !== 'endDh') counters[m.kind]++;
      for (const side of ['home', 'away'] as const) {
        const selection = r.selection!.teams[side];
        const starters = new Set(selection.lineup.map((s) => s.playerId));
        const pool = selection.benchIds.filter(
          (id) => !starters.has(id) && !r.fixture.teams[side].pitcherIds.includes(id),
        );
        counters.bench += pool.length;
        const incoming = changes
          .filter((m) => m.side === side && m.kind !== 'switch')
          .map((m) => m.inId);
        assert.equal(new Set(incoming).size, incoming.length);
        for (const id of incoming) assert.ok(pool.includes(id));
        const ids = new Set([...starters, ...incoming]);
        const lines = res.batting.filter((b) => ids.has(b.playerId));
        assert.equal(lines.length, ids.size);
        assert.equal(
          lines.reduce((s, b) => s + b.runs, 0),
          res.score[side],
        );
        assert.deepEqual(r.fixture.teams[side].lineup, selection.lineup);
        for (const b of lines) {
          batters.add(b.playerId);
          if (starters.has(b.playerId)) {
            counters.starts++;
            continue;
          }
          subs.add(b.playerId);
          counters.sub++;
          counters.subPA += b.plateAppearances;
          counters.subRuns += b.runs;
          counters.phAB += b.pinchAtBats!;
          counters.phHits += b.pinchHits!;
          counters.phRbi += b.pinchRbi!;
          counters.prRuns += b.pinchRunnerRuns!;
          for (const f of res.fielding!.filter((f) => f.playerId === b.playerId)) {
            counters.subOuts += f.fieldingOuts;
            counters.subErrors += f.errors!;
          }
        }
      }
      assert.equal(res.batting.length, 18 + changes.filter((m) => m.kind !== 'switch').length);
      assert.equal(
        res.fielding!.reduce((s, l) => s + l.fieldingOuts, 0),
        9 * res.pitching.reduce((s, l) => s + l.outsRecorded, 0),
      );
      assert.equal(
        res.pitching.reduce((s, l) => s + l.earnedRuns, 0),
        r.events.flatMap((e) => e.runDecisions).filter((d) => d.earnedForPitcher).length,
      );
    }
    pending.push(...(await prepareGames(c.careerId, next.blocks)));
    c = next.career;
    if (c.season.dayIndex % 56 === 0)
      console.log(version, seed, counters.games, Math.round((performance.now() - start) / 1000));
  }
  const saved = await saveCareer(c, pending, fresh.revision, 'auto');
  const elapsedSeconds = (performance.now() - start) / 1000;
  const used = process.cpuUsage(cpu);
  const storage = await storageUsage(c.careerId);
  const loaded = await loadCareer(c.careerId, 'auto');
  assert.deepEqual(loaded.career, saved.career);
  assert.equal(JSON.stringify(await readGame(loaded.career, sample.id)), sample.text);
  assert.equal(counters.games, 858);
  assert.equal(counters.starts, 858 * 18);
  assert.equal(counters.sub, counters.hit + counters.run + counters.defense);
  if (version === 'v5') {
    const sums = recordRows(loaded.career, 2026).map((r) => r.totals.batting);
    assert.equal(
      sums.reduce((n, b) => n + (b?.substitutions ?? 0), 0),
      counters.sub,
    );
    assert.equal(
      sums.reduce((n, b) => n + (b?.pinchRunnerRuns ?? 0), 0),
      counters.prRuns,
    );
    const salaries = Object.fromEntries(
      c.players
        .filter(
          (p) =>
            p.clubId === c.controlledClubId &&
            !p.retiredOn &&
            !c.season.retiringIds.includes(p.playerId),
        )
        .map((p) => [p.playerId, p.contracts.at(-1)!.salaryYen]),
    );
    const next = rollover(loaded.career, 2026, salaries);
    const nextSave = await saveCareer(next, [], saved.revision, 'auto');
    const resumed = await loadCareer(c.careerId, 'auto');
    assert.equal(resumed.career.season.year, 2027);
    assert.deepEqual(resumed.career, nextSave.career);
    assert.equal(JSON.stringify(await readGame(resumed.career, sample.id)), sample.text);
    assert.deepEqual(
      recordRows(resumed.career, 2026).map((r) => r.totals.batting),
      sums,
    );
  }
  const result = {
    version,
    seed,
    ...counters,
    batters: batters.size,
    substitutes: subs.size,
    elapsedSeconds,
    cpuSeconds: (used.user + used.system) / 1e6,
    storage,
  };
  console.log(JSON.stringify(result));
  await writeFile(`${output}/${version}-${seed}.json`, JSON.stringify(result, null, 2) + '\n');
}
