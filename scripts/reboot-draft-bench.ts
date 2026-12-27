import 'fake-indexeddb/auto';
import { mkdir, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { ageOn, createCareer, playDay, rollover } from '../src/reboot/career.ts';
import {
  draftStep,
  autoOffseason,
  canField,
  retained,
  playingStrength,
} from '../src/reboot/draft.ts';
import {
  prepareGames,
  saveCareer,
  loadCareer,
  storageUsage,
  readGame,
  type PreparedGame,
} from '../src/reboot/storage.ts';
import { allGames } from '../src/reboot/competition.ts';
import type { Career, CareerGame, CareerPlayer } from '../src/reboot/types.ts';

const seed = Number(process.argv[2] ?? 20261227),
  years = Number(process.argv[3] ?? 10);
const path = '.tmp/reboot-qa/draft-' + seed;
await mkdir(path, { recursive: true });
const club = 'club-h';
let c = createCareer('draft-' + seed, seed, club, 'pennant');
c.management!.clubs[club]!.autoRegister = true;
let revision = 0;
const reports = [];
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const dist = (a: number[]) => {
  a.sort((x, y) => x - y);
  return {
    count: a.length,
    mean: a.length ? sum(a) / a.length : null,
    p10: a[Math.floor(a.length * 0.1)],
    median: a[Math.floor(a.length / 2)],
    p90: a[Math.floor(a.length * 0.9)],
    min: a[0],
    max: a.at(-1),
  };
};
const value = (p: CareerPlayer) => sum(Object.values(p.abilities).map((a) => a.valueMilli)) / 1000;
function volume(games: CareerGame[], ids: Set<string>) {
  const used = new Set<string>();
  let pa = 0,
    outs = 0;
  for (const { result: r } of games) {
    assert.ok(r);
    for (const b of r.batting)
      if (ids.has(b.playerId)) {
        used.add(b.playerId);
        pa += b.plateAppearances;
      }
    for (const p of r.pitching)
      if (ids.has(p.playerId) && (p.pitches || p.battersFaced || p.outsRecorded)) {
        used.add(p.playerId);
        outs += p.outsRecorded;
      }
  }
  return { players: used.size, pa, outs };
}
function verify(c: Career) {
  assert.equal(new Set(c.players.map((p) => p.playerId)).size, c.players.length);
  for (const p of c.players) {
    const open = p.memberships.filter((m) => !m.untilYear);
    assert.equal(open.length, p.clubId ? 1 : 0);
    assert.equal(open[0]?.clubId ?? null, p.clubId);
    assert.equal(new Set(p.contracts.map((q) => q.year)).size, p.contracts.length);
  }
  return c.clubs.map((t) => {
    const team = c.players.filter((p) => p.clubId === t.clubId);
    assert.ok(canField(team, c.draftConfig!.limits) && team.length <= 70);
    return team.length;
  });
}
async function save(games: PreparedGame[] = []) {
  const saved = await saveCareer(c, games, revision, 'auto');
  revision = saved.revision;
  c = saved.career;
}
async function reload() {
  const t = performance.now();
  const loaded = await loadCareer(c.careerId, 'auto');
  const seconds = (performance.now() - t) / 1000;
  assert.deepEqual(loaded.career, c);
  c = loaded.career;
  return seconds;
}
await save();
for (let i = 1; i <= years; i++) {
  global.gc?.();
  const start = performance.now(),
    cpu = process.cpuUsage();
  const year = c.season.year,
    active = c.players.filter((p) => p.clubId);
  const debut = active.filter((p) => p.draft.origin === 'draft' && p.profile.firstProYear === year);
  const newcomers = new Set(debut.map((p) => p.playerId));
  const class1 = new Set(
    active
      .filter((p) => p.draft.origin === 'draft' && p.draft.year === 2026)
      .map((p) => p.playerId),
  );
  const rosters = verify(c);
  const pending: PreparedGame[] = [];
  while (c.season.phase === 'regular') {
    const next = await playDay(c);
    pending.push(...(await prepareGames(c.careerId, next.blocks, c)));
    c = next.career;
    if (c.season.dayIndex % 40 === 0) console.log(year, c.season.dayIndex, pending.length);
  }
  assert.equal(pending.length, 1578);
  await save(pending);
  pending.length = 0;
  const seasonSeconds = (performance.now() - start) / 1000;
  const d = c.season.draft!;
  const retire = c.players.filter((p) => c.season.retiringIds.includes(p.playerId));
  const date = year + '-11-30';
  const growth = debut.map(
    (p) => value(c.players.find((q) => q.playerId === p.playerId)!) - value(p),
  );
  const classGrowth = c.players
    .filter((p) => class1.has(p.playerId))
    .map((p) => value(p) - sum(Object.values(p.history[0]!.abilities)) / 1000);
  const stats = {
    seed,
    year,
    rosters,
    age: dist(active.map((p) => ageOn(p, c.season.dates[0]!))),
    ageGroups: [0, 25, 30, 35, 40].map(
      (n, k, a) =>
        active.filter((p) => {
          const v = ageOn(p, c.season.dates[0]!);
          return v >= n && v < (a[k + 1] ?? 100);
        }).length,
    ),
    retireAge: dist(retire.map((p) => ageOn(p, date))),
    released: d.releases.length,
    candidates: dist(d.pool.map((p) => playingStrength(c, p) / 1000)),
    origins: Object.fromEntries(
      Object.keys(c.draftConfig!.origins).map((k) => [
        k,
        d.pool.filter((p) => p.profile.background === k).length,
      ]),
    ),
    debut: dist(growth),
    first: volume(c.season.games, newcomers),
    farm: volume(c.season.farmGames!, newcomers),
    classGrowth: dist(classGrowth),
    classFirst: volume(c.season.games, class1),
    classFarm: volume(c.season.farmGames!, class1),
  };
  if (i === 1) await writeFile(path + '/offseason.json.gz', gzipSync(JSON.stringify(c)));
  const audit = i === 1 || i === 5 || i === 10 || i === years;
  let loadSeconds = 0;
  if (audit) {
    const manual = draftStep(c, year, {
      kind: 'begin',
      releases: d.releases.filter(
        (id) => c.players.find((p) => p.playerId === id)!.clubId === club,
      ),
    });
    const bid = draftStep(manual, year, { kind: 'bid', playerId: d.pool[0]!.playerId });
    // 同じ条件で自動指名を比較するため1巡目の候補は自動会議の公開結果から再現。
    const expected = autoOffseason(c);
    const chosen = expected.season.draft!.picks.find(
      (p) => p.round === 1 && p.bidders.includes(club),
    )!;
    c =
      chosen.playerId === d.pool[0]!.playerId
        ? bid
        : draftStep(manual, year, { kind: 'bid', playerId: chosen.playerId });
    assert.ok(c.season.draft!.picks.length > 0);
    await save();
    loadSeconds = await reload();
    c = autoOffseason(c);
    assert.deepEqual(c.season.draft, expected.season.draft);
    assert.deepEqual(c.generationRng, expected.generationRng);
  } else c = autoOffseason(c);
  const final = c.season.draft!;
  assert.equal(new Set(final.picks.map((p) => p.playerId)).size, final.picks.length);
  assert.equal(final.picks.filter((p) => p.round === 1).length, 12);
  const signed = final.picks.filter((p) => p.signed);
  const salaries = Object.fromEntries(
    retained(c, club).map((p) => [p.playerId, p.contracts.at(-1)!.salaryYen]),
  );
  c = rollover(c, year, salaries);
  verify(c);
  for (const pick of signed) {
    const p = c.players.find((p) => p.playerId === pick.playerId)!;
    assert.equal(p.clubId, pick.clubId);
    assert.equal(p.profile.firstProYear, year + 1);
  }
  await save();
  if (audit) {
    await reload();
    assert.equal(c.archives.length, i);
    assert.deepEqual(c.archives.at(-1)!.draft, final);
    for (const past of [c.archives[0]!, c.archives.at(-1)!]) {
      for (const game of [past.games[0]!, past.farmGames![0]!]) {
        const raw = await readGame(c, game.gameId);
        assert.deepEqual(raw.result, game.result);
      }
      assert.equal(allGames(past).filter((g) => g.recordRef).length, 1578);
    }
  }
  const used = process.cpuUsage(cpu);
  const report = {
    ...stats,
    rights: final.picks.length,
    signed: signed.length,
    conflicts: final.picks.filter((p) => p.bidders.length > 1).length,
    rebids: Math.max(...final.picks.map((p) => p.attempt)) - 1,
    seasonSeconds,
    totalSeconds: (performance.now() - start) / 1000,
    cpuSeconds: (used.user + used.system) / 1e6,
    loadSeconds,
    storage: await storageUsage(c.careerId),
  };
  reports.push(report);
  await writeFile(path + '/results.json', JSON.stringify(reports, null, 2) + '\n');
  console.log('done', year, report.totalSeconds, report.signed, report.storage.compressedBytes);
}
