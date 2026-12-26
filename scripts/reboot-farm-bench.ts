import { pennantV5Config } from '../config/reboot/pennant.ts';
import 'fake-indexeddb/auto';
import { gzipSync } from 'node:zlib';
import { competitionView } from '../src/reboot/competition.ts';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createCareer, playDay, rollover, ageOn } from '../src/reboot/career.ts';
import {
  saveCareer,
  loadCareer,
  storageUsage,
  prepareGames,
  readGame,
  type PreparedGame,
} from '../src/reboot/storage.ts';
import { recordRows, isPitchingAppearance } from '../src/reboot/records.ts';
import type { CareerPlayer, CareerGame } from '../src/reboot/types.ts';

await mkdir('.tmp/reboot-qa', { recursive: true });
const version = process.argv[2] ?? 'v6';
assert.ok(version === 'v5' || version === 'v6');
const specs =
  process.argv.length > 3 ? process.argv.slice(3) : ['20261224:3', '20261225:1', '311001:1'];
const sum = (ns: number[]) => ns.reduce((s, n) => s + n, 0);
const strength = (p: CareerPlayer) =>
  sum(Object.values(p.abilities).map((a) => a.valueMilli)) / 1000;
function distribution(ns: number[]) {
  ns.sort((a, b) => a - b);
  return [0.1, 0.5, 0.9].map((q) => ns[Math.floor(ns.length * q)]);
}
for (const spec of specs) {
  const [seed, years] = spec.split(':').map(Number) as [number, number];
  assert.ok(Number.isInteger(years) && years > 0);
  let c = createCareer(
    'farm-' + seed,
    seed,
    'club-h',
    'pennant',
    version === 'v5' ? pennantV5Config : undefined,
    false,
  );
  assert.equal(c.pennant!.config.version, 'reboot-pennant-' + version);
  c.management!.clubs[c.controlledClubId]!.autoRegister = true;
  const initial = new Set(c.players.map((p) => p.playerId));
  let saved = await saveCareer(c, [], 0, 'auto');
  c = saved.career;
  const samples = new Map<string, string>();
  const report = [];
  for (let y = 0; y < years; y++) {
    const before = new Map(
      c.players
        .filter((p) => !p.retiredOn && ageOn(p, c.season.dates[0]!) <= 24)
        .map((p) => [p.playerId, strength(p)]),
    );
    const logStart = c.management!.registrationLog.length;
    const pending: PreparedGame[] = [];
    const cpu = process.cpuUsage(),
      start = performance.now();
    let collisions = 0;
    while (c.season.phase === 'regular') {
      const next = await playDay(c);
      const participants = new Set<string>();
      const sampled = new Set<string>();
      for (const b of next.blocks) {
        const tier = b.record.competition ?? 'first';
        if (!sampled.has(tier) && c.season.dayIndex === 0) {
          samples.set(b.gameId, JSON.stringify(b.record));
          sampled.add(tier);
        }
        const res = b.record.result!;
        const ids = new Set(
          [
            ...res.batting,
            ...res.pitching.filter(isPitchingAppearance),
            ...(res.fielding ?? []),
          ].map((p) => p.playerId),
        );
        for (const id of ids) {
          if (participants.has(id)) collisions++;
          participants.add(id);
        }
      }
      pending.push(...(await prepareGames(c.careerId, next.blocks)));
      c = next.career;
    }
    assert.equal(collisions, 0);
    assert.equal(pending.length, version === 'v6' ? 1578 : 858);
    saved = await saveCareer(c, pending, saved.revision, 'auto');
    pending.length = 0;
    const seconds = (performance.now() - start) / 1000;
    const used = process.cpuUsage(cpu);
    const storage = await storageUsage(c.careerId);
    const loadStart = performance.now();
    const loaded = await loadCareer(c.careerId, 'auto');
    const loadSeconds = (performance.now() - loadStart) / 1000;
    assert.deepEqual(loaded.career, saved.career);
    c = loaded.career;
    for (const [id, text] of samples) assert.equal(JSON.stringify(await readGame(c, id)), text);
    function measure(games: CareerGame[]) {
      const rows = recordRows({ ...c, season: { ...c.season, games } }, c.season.year);
      const bat = rows.map((r) => r.totals.batting).filter((b) => b != null);
      const pit = rows.map((r) => r.totals.pitching).filter((b) => b != null);
      const runs = games.map((g) => g.result!.score.home + g.result!.score.away);
      return {
        games: games.length,
        batters: bat.length,
        pitchers: pit.length,
        avg: sum(bat.map((b) => b.hits)) / sum(bat.map((b) => b.atBats)),
        era: (27 * sum(pit.map((p) => p.earnedRuns))) / sum(pit.map((p) => p.outsRecorded)),
        avgDistribution: distribution(
          bat.filter((b) => b.atBats >= 100).map((b) => b.hits / b.atBats),
        ),
        eraDistribution: distribution(
          pit.filter((p) => p.outsRecorded >= 90).map((p) => (27 * p.earnedRuns) / p.outsRecorded),
        ),
        runsPerTeam: sum(runs) / (games.length * 2),
        youngPA: sum(bat.filter((b) => before.has(b.playerId)).map((b) => b.plateAppearances)),
        youngOuts: sum(pit.filter((p) => before.has(p.playerId)).map((p) => p.outsRecorded)),
        newPA: sum(bat.filter((b) => !initial.has(b.playerId)).map((b) => b.plateAppearances)),
        newOuts: sum(pit.filter((p) => !initial.has(p.playerId)).map((p) => p.outsRecorded)),
      };
    }
    const promoted = c
      .management!.registrationLog.slice(logStart)
      .filter((l) => l.level === 'first');
    const result = {
      seed,
      version,
      year: c.season.year,
      young: before.size,
      youngGrowth:
        sum(
          c.players
            .filter((p) => before.has(p.playerId))
            .map((p) => strength(p) - before.get(p.playerId)!),
        ) / before.size,
      promotions: promoted.length,
      youngPromoted: new Set(promoted.filter((l) => before.has(l.playerId)).map((l) => l.playerId))
        .size,
      retiring: c.season.retiringIds.length,
      first: measure(c.season.games),
      farm: c.season.farmGames ? measure(c.season.farmGames) : null,
      seconds,
      cpuSeconds: (used.user + used.system) / 1e6,
      loadSeconds,
      storage,
      collisions,
    };
    const ending = c;
    if (version === 'v6' && seed === 311001 && y === 0) {
      await writeFile(
        '.tmp/reboot-qa/farm-v6-311001-results.json.gz',
        gzipSync(
          JSON.stringify(
            [c.season.games, c.season.farmGames!].map((games) => games.map((g) => g.result)),
          ),
        ),
      );
    }
    report.push(result);
    console.log(JSON.stringify(result));
    await writeFile(
      `.tmp/reboot-qa/farm-${version}-${seed}.json`,
      JSON.stringify(report, null, 2) + '\n',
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
    saved = await saveCareer(rollover(c, c.season.year, salaries), [], saved.revision, 'auto');
    c = (await loadCareer(c.careerId, 'auto')).career;
    assert.deepEqual(c, saved.career);
    // 過年度と引退選手の通算は年度更新・保存・再開をまたいで不変。
    for (const level of ['first', 'farm'] as const) {
      if (level === 'farm' && !ending.season.farmGames) continue;
      const old = competitionView(ending, level),
        resumed = competitionView(c, level);
      assert.deepEqual(
        recordRows(resumed, ending.season.year),
        recordRows(old, ending.season.year),
      );
      const retired = (world: typeof c) =>
        recordRows(world, 'career').filter((row) =>
          ending.season.retiringIds.includes(row.playerId),
        );
      assert.deepEqual(retired(resumed), retired(old));
      assert.equal(retired(resumed).length, ending.season.retiringIds.length);
    }
    for (const [id, text] of samples) assert.equal(JSON.stringify(await readGame(c, id)), text);
  }
}
