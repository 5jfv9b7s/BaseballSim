import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { playDay, createCareer, validateCareer, ageOn } from '../src/reboot/career.ts';
import { newMarket, command } from '../src/reboot/market.ts';
import { autoOffseason } from '../src/reboot/draft.ts';
import {
  prepareGames,
  saveCareer,
  loadCareer,
  storageUsage,
  readGame,
  type PreparedGame,
} from '../src/reboot/storage.ts';
import { inspectStorage } from '../src/reboot/portable.ts';
import { recordIndex } from '../src/reboot/records.ts';
import { teamRecords } from '../src/reboot/team-records.ts';
import { competitionView } from '../src/reboot/competition.ts';
const root = '.tmp/reboot-qa/';
await mkdir(root, { recursive: true });
const seed = Number(process.argv[2]),
  years = Number(process.argv[3] ?? 10),
  id = 'transfers-' + seed;
let c = newMarket(createCareer(id, seed, 'club-h', 'pennant'));
c.management!.clubs[c.controlledClubId]!.autoRegister = true;
c.market!.auto = true;
let revision = 0;
const rows = [];
for (let n = 1; n <= years; n++) {
  const start = performance.now(),
    year = c.season.year,
    offset = c.market!.log.length;
  const pending: PreparedGame[] = [];
  const free = c.players.filter((p) => p.releasedOn);
  const ages = c.players.filter((p) => p.clubId).map((p) => ageOn(p, c.season.dates[0]!));
  while (c.season.phase === 'regular') {
    const day = await playDay(c);
    pending.push(...(await prepareGames(id, day.blocks, c)));
    c = day.career;
    if (c.season.dayIndex % 40 === 0) console.log(year, c.season.dayIndex, pending.length);
  }
  assert.equal(pending.length, 1578);
  const index = recordIndex(c);
  for (const level of ['first', 'farm'] as const) {
    const view = competitionView(c, level);
    const teams = teamRecords(view, year);
    const lines = Array.from(recordIndex(view).seasons.get(year)!.rows.values());
    for (const key of ['ab', 'outs'] as const) {
      const metric = (v: (typeof lines)[number]['totals']) =>
        key === 'ab' ? (v.batting?.atBats ?? 0) : (v.pitching?.outsRecorded ?? 0);
      for (const line of lines)
        if (line.byClub)
          assert.equal(
            Object.values(line.byClub).reduce((s, v) => s + metric(v), 0),
            metric(line.totals),
          );
      assert.equal(
        teams.reduce((s, t) => s + t[key], 0),
        lines.reduce((s, l) => s + metric(l.totals), 0),
      );
    }
  }
  const saved = await saveCareer(c, pending, revision, 'auto');
  pending.length = 0;
  c = autoOffseason(saved.career);
  c = command(c, { kind: 'startWinter' });
  c = command(c, { kind: 'settleFA' });
  const w = c.market!.winter!;
  const releases = c.season.draft!.releases.length;
  const draft = c.season.draft!.picks.filter((p) => p.signed).length;
  c = command(c, { kind: 'finishRenewals' });
  validateCareer(c);
  const checkpoint = await saveCareer(c, [], saved.revision, 'auto');
  revision = checkpoint.revision;
  const loaded = await loadCareer(id, 'auto', true);
  c = loaded.career;
  assert.deepEqual(index.seasons.get(year)!.rows, recordIndex(c).seasons.get(year)!.rows);
  const sample = saved.career.season.games[0]!;
  assert.deepEqual((await readGame(c, sample.gameId)).result, sample.result);
  const moves = c.market!.log.slice(offset);
  const count = (key: string) => moves.filter((x) => x.reason === key).length;
  const usage = await storageUsage(id);
  const sizes = await inspectStorage();
  const size = sizes.bySlot[id + ':auto']!;
  assert.equal(size.legacy, 0);
  const result = {
    year,
    games: 1578,
    ages: [0, 25, 30, 35, 40].map(
      (v, i, a) => ages.filter((y) => y >= v && y < (a[i + 1] ?? 100)).length,
    ),
    freeStart: free.length,
    rehired: free.filter((p) => moves.some((x) => x.playerId === p.playerId && x.reason === 'free'))
      .length,
    releases,
    draft,
    tradePlayers: count('trade'),
    tradeDeals: c.market!.history.filter(
      (x) => x.date.startsWith(String(year)) && x.text.includes('トレード成立'),
    ).length,
    free: count('free'),
    foreign: count('foreign'),
    declared: w.declarations.length,
    fa: count('fa'),
    compensation: count('compensation'),
    retired: count('retire'),
    rosters: c.clubs.map((t) => c.players.filter((p) => p.clubId === t.clubId).length),
    cashYen: c.clubs.map((t) => t.cashYen),
    slot: size.bytes,
    usage,
    seconds: (performance.now() - start) / 1000,
  };
  rows.push(result);
  console.log(
    seed,
    year,
    result.seconds,
    result.tradePlayers,
    result.free,
    result.foreign,
    result.fa,
    result.slot,
  );
  await writeFile(root + id + '.json', JSON.stringify(rows, null, 2));
  global.gc?.();
}
