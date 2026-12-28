import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createCareer, playDay, validateCareer } from '../src/reboot/career.ts';
import { command, newMarket } from '../src/reboot/market.ts';
import { autoOffseason } from '../src/reboot/draft.ts';
import {
  loadCareer,
  prepareGames,
  saveCareer,
  readGame,
  storageUsage,
  type PreparedGame,
} from '../src/reboot/storage.ts';
import { inspectStorage } from '../src/reboot/portable.ts';
import { annualRules } from '../config/reboot/annual.ts';
import { recordIndex } from '../src/reboot/records.ts';
import { competitionView, allGames } from '../src/reboot/competition.ts';
import { hallClass } from '../src/reboot/memorial.ts';
import { awardSeason } from '../src/reboot/awards.ts';
import { winterDates } from '../src/reboot/service.ts';
const root = '.tmp/reboot-qa/';
await mkdir(root, { recursive: true });
const seed = Number(process.argv[2] ?? 801),
  years = Number(process.argv[3] ?? 10);
const id = 'annual-' + seed;
let c = newMarket(createCareer(id, seed, 'club-h', 'pennant'));
c.annual = structuredClone(annualRules);
c.market!.auto = true;
c.management!.clubs[c.controlledClubId]!.autoRegister = true;
let rev = 0;
const rows = [];
for (let i = 0; i < years; i++) {
  const start = performance.now();
  const year = c.season.year;
  const pending: PreparedGame[] = [];
  let interrupted = false;
  let steals = 0,
    caught = 0,
    saves = 0,
    holds = 0,
    draws = 0;
  while (c.season.phase === 'regular') {
    const next = await playDay(c);
    for (const { record: r } of next.blocks) {
      const res = r.result!;
      const sum = (key: 'wins' | 'losses' | 'saves' | 'holds' | 'starts') =>
        res.pitching.reduce((s, p) => s + (p[key] ?? 0), 0);
      assert.equal(sum('wins'), +(res.winner !== 'draw'));
      assert.equal(sum('losses'), sum('wins'));
      assert.equal(sum('starts'), 2);
      assert.ok(sum('saves') <= sum('wins'));
      for (const p of res.pitching)
        assert.ok((p.wins ?? 0) + (p.losses ?? 0) + (p.holds ?? 0) + (p.saves ?? 0) <= 1);
      const sb = res.batting.reduce((s, b) => s + b.steals!, 0),
        cs = res.batting.reduce((s, b) => s + b.caughtStealing!, 0);
      assert.equal(sb + cs, r.events.filter((e) => e.steal).length);
      steals += sb;
      caught += cs;
      saves += sum('saves');
      holds += sum('holds');
      draws += +(res.winner === 'draw');
    }
    pending.push(...(await prepareGames(id, next.blocks, c)));
    c = next.career;
    if (c.season.dayIndex % 40 === 0) console.log(seed, year, c.season.dayIndex);
    if (!interrupted && c.season.post?.games.some((g) => g.result)) {
      const mid = await saveCareer(c, pending, rev, 'auto');
      rev = mid.revision;
      pending.length = 0;
      const resumed = await loadCareer(id, 'auto', true);
      assert.deepEqual(resumed.career.season.post, mid.career.season.post);
      c = resumed.career;
      interrupted = true;
    }
  }
  const s = c.season,
    p = s.post!;
  assert.ok(interrupted && p.champion && p.endedOn && p.series.length === 5);
  assert.equal(s.games.length, 858);
  assert.equal(s.farmGames!.length, 720);
  assert.ok(allGames(s).every((g) => g.result));
  const games = allGames(s).length;
  const sumWins = (level: 'first' | 'farm') => {
    const view = competitionView(c, level),
      raw = view.season.games;
    const stats = recordIndex(view).seasons.get(year)!;
    assert.equal(stats.completedGames, raw.length);
    assert.equal(
      [...stats.rows.values()].reduce((n, r) => n + (r.totals.pitching?.wins ?? 0), 0),
      raw.filter((g) => g.result!.winner !== 'draw').length,
    );
    return stats.rows;
  };
  const first = sumWins('first'),
    farm = sumWins('farm');
  assert.deepEqual(s.awards, awardSeason(c));
  assert.equal(s.awards!.filter((a) => a.title === 'MVP').length, 2);
  const after = await saveCareer(c, pending, rev, 'auto');
  pending.length = 0;
  c = autoOffseason(after.career);
  c = command(c, { kind: 'startWinter' });
  c = command(c, { kind: 'settleFA' });
  c = command(c, { kind: 'finishRenewals' });
  validateCareer(c);
  const saved = await saveCareer(c, [], after.revision, 'auto');
  rev = saved.revision;
  c = (await loadCareer(id, 'auto', true)).career;
  const archive = c.archives.at(-1)!;
  assert.deepEqual(archive.awards, s.awards);
  assert.deepEqual(archive.memory, s.memory);
  assert.deepEqual(archive.post, after.career.season.post);
  assert.deepEqual(recordIndex(c).seasons.get(year)!.rows, first);
  assert.deepEqual(recordIndex(competitionView(c, 'farm')).seasons.get(year)!.rows, farm);
  const final = p.games.at(-1)!;
  assert.deepEqual((await readGame(c, final.gameId)).result, final.result);
  assert.ok(c.archives.every((a) => a.awards?.length && a.post?.champion));
  const size = (await inspectStorage()).bySlot[id + ':auto']!;
  assert.equal(size.legacy, 0);
  const usage = await storageUsage(id);
  const row = {
    year,
    games,
    ps: p.games.length,
    series: p.series.map((q) => q.winner),
    champion: p.champion,
    inter: p.interleague[0]!.clubId,
    last: p.endedOn,
    fa: winterDates(after.career).declareBy,
    draws,
    steals,
    caught,
    saves,
    holds,
    awards: s.awards!.length,
    achievements: s.memory!.marks.filter((x) => x.group === '達成').map((x) => x.kind),
    hall: hallClass(c).length,
    slot: size.bytes,
    bytes: usage.compressedBytes,
    seconds: (performance.now() - start) / 1000,
  };
  rows.push(row);
  console.log(year, games, row.champion, row.awards, row.seconds, row.slot);
  await writeFile(root + id + '.json', JSON.stringify(rows, null, 2));
  global.gc?.();
}
