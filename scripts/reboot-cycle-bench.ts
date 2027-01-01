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
import { startCycle, stage } from '../src/reboot/cycle.ts';
import { growthTotal } from '../src/reboot/camp.ts';
const root = '.tmp/reboot-qa/';
await mkdir(root, { recursive: true });
const seed = Number(process.argv[2] ?? 801),
  years = Number(process.argv[3] ?? 10);
const baseline = process.argv[4] === 'baseline';
const tag = process.argv[4];
const analysis = ['old', 'analysis', 'repeat'].includes(tag ?? '');
const id =
  (analysis ? 'analysis-' : baseline ? 'baseline-' : tag === 'balance' ? 'balance-' : 'cycle-') +
  seed;
const data =
  tag === 'initial'
    ? (await import('../src/data/reboot/initial-2026/index.ts')).assessedRoster()
    : undefined;
let c = newMarket(createCareer(id, seed, 'club-h', 'pennant', undefined, true, data));
const initial = new Set(c.players.map((p) => p.playerId));
c.annual = structuredClone(annualRules);
if (tag === 'ux' || tag === 'initial') {
  c.flex = structuredClone((await import('../config/reboot/flex.ts')).flexRules);
  c.reliefLoad = structuredClone((await import('../config/reboot/relief-load.ts')).reliefLoad);
}
if (tag === 'balance' || tag === 'ux' || tag === 'initial') {
  const { enableBalance } = await import('../src/reboot/balance.ts');
  const { balanceRules925 } = await import('../config/reboot/balance.ts');
  enableBalance(c, tag === 'initial' ? balanceRules925 : undefined);
}
if (!baseline) startCycle(c);
c.market!.auto = true;
c.management!.clubs[c.controlledClubId]!.autoRegister = true;
let rev = 0;
const rows = [];
for (let i = 0; i < years; i++) {
  const start = performance.now();
  const year = c.season.year;
  const total = (p: (typeof c.players)[number]) =>
    Object.values(p.abilities).reduce((sum, v) => sum + v.valueMilli, 0);
  const before = new Map(c.players.filter((p) => p.clubId).map((p) => [p.playerId, total(p)]));

  const pending: PreparedGame[] = [];
  let interrupted = false;
  const stages = new Set<string>();
  if (!baseline) assert.equal(stage(c.season), 'camp');
  let steals = 0,
    caught = 0,
    saves = 0,
    holds = 0,
    draws = 0;
  while (c.season.phase === 'regular') {
    const phase = stage(c.season);
    const next = await playDay(c);
    if (!baseline && phase !== 'regular') {
      const sum = (c: typeof next.career) =>
        c.players.reduce((n, p) => n + (p.service?.thisYear ?? 0), 0);
      assert.equal(sum(next.career), sum(c));
    }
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
    if (
      !baseline &&
      !stages.has(phase) &&
      ((phase === 'camp' && c.season.dayIndex === 12) ||
        ((phase === 'open' || phase === 'stars') && next.blocks.length > 0))
    ) {
      const mid = await saveCareer(c, pending, rev, 'auto');
      rev = mid.revision;
      pending.length = 0;
      const resumed = await loadCareer(id, 'auto', true);
      assert.deepEqual(resumed.career.season.calendar, mid.career.season.calendar);
      c = resumed.career;
      stages.add(phase);
    }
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
  const changes = c.players
    .filter((p) => before.has(p.playerId))
    .map((p) => total(p) - before.get(p.playerId)!);
  const growth = changes.reduce((a, b) => a + b, 0) / changes.length / 1000;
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
  if (tag === 'balance') {
    assert.deepEqual(c.balance, after.career.balance);
    // 過年度読込で所属・集計・年俸負担の再現性も照合する。
    const { readFile } = await import('node:fs/promises');
    const expected = JSON.parse(
      await readFile(root + 'balance/calibrated-' + seed + '.json', 'utf8'),
    )[i];
    assert.equal(expected.year, year);
    assert.equal(expected.champ, p.champion);
    assert.deepEqual(
      expected.exit.nextCash,
      c.clubs.map((t) => t.cashYen / 10000),
    );
    for (const [level, rows] of [
      ['first', first],
      ['farm', farm],
    ] as const) {
      for (const metric of [
        'hits',
        'walks',
        'strikeouts',
        'homeRuns',
        'runs',
        'plateAppearances',
        'atBats',
      ] as const) {
        const total = [...rows.values()].reduce((s, v) => s + (v.totals.batting?.[metric] ?? 0), 0);
        assert.equal(total, expected[level].t[metric]);
      }
    }
  }
  assert.deepEqual(archive.awards, s.awards);
  assert.deepEqual(archive.memory, s.memory);
  assert.deepEqual(archive.post, after.career.season.post);
  assert.deepEqual(recordIndex(c).seasons.get(year)!.rows, first);
  assert.deepEqual(recordIndex(competitionView(c, 'farm')).seasons.get(year)!.rows, farm);
  const a = archive.calendar;
  if (!baseline) {
    assert.ok(a);
    assert.equal(stages.size, 3);
    assert.deepEqual(a, after.career.season.calendar);
    assert.equal(a.games.length, 98);
    assert.equal(Object.keys(a.mvp).length, 2);
    assert.equal(archive.awards!.filter((x) => x.position === 'DH').length, 2);
    assert.equal(stage(c.season), 'camp');
    for (const event of ['open', 'stars']) {
      const game: import('../src/reboot/types.ts').CareerGame = a.games.find(
        (g) => g.event === event,
      )!;
      assert.deepEqual((await readGame(c, game.gameId)).result, game.result);
    }
    for (const player of c.players)
      for (const v of [
        ...Object.values(player.abilities),
        ...player.pitches.flatMap((p) => [p.control, p.repeatability]),
      ])
        assert.ok(v.valueMilli <= v.ceilingMilli);
  }
  const final = p.games.at(-1)!;
  assert.deepEqual((await readGame(c, final.gameId)).result, final.result);
  assert.ok(c.archives.every((a) => a.awards?.length && a.post?.champion));
  const size = (await inspectStorage()).bySlot[id + ':auto']!;
  assert.equal(size.legacy, 0);
  const usage = await storageUsage(id);
  if (analysis && i === 0)
    await writeFile(
      root + tag + '-refs.json',
      JSON.stringify(Object.fromEntries(allGames(archive).map((g) => [g.gameId, g.recordRef]))),
    );
  const batting = (records: typeof first) => {
    const sum = (key: 'hits' | 'atBats' | 'runs' | 'homeRuns' | 'strikeouts') =>
      [...records.values()].reduce((n, r) => n + (r.totals.batting?.[key] ?? 0), 0);
    return {
      hits: sum('hits'),
      ab: sum('atBats'),
      runs: sum('runs'),
      hr: sum('homeRuns'),
      k: sum('strikeouts'),
    };
  };
  const row = {
    first: batting(first),
    farm: batting(farm),
    wins: c.clubs.map(
      (t) =>
        s.games.filter(
          (g) =>
            g.result?.winner ===
            (t.clubId === g.homeClubId ? 'home' : t.clubId === g.awayClubId ? 'away' : null),
        ).length,
    ),
    nextPlayers: c.players.filter((p) => p.clubId).length,
    nextOriginal: c.players.filter((p) => p.clubId && initial.has(p.playerId)).length,
    newPlayersInFirst: [...first.values()].filter(
      ({ playerId, totals: t }) =>
        !initial.has(playerId) && (t.batting || t.pitching || t.fieldingGames),
    ).length,
    ...(analysis
      ? { springMoves: archive.transfers?.filter((m) => m.date < archive.calendar!.opening).length }
      : {}),
    growth,
    ...(a
      ? {
          stages: [...stages],
          registered: before.size,
          campGrowth:
            Object.values(a.training).reduce((n, x) => n + growthTotal(x.changes), 0) /
            before.size /
            1000,
          stars: a.stars.length,
          withdrawn: a.stars.filter((x) => x.withdrawn).length,
          bursts: Object.fromEntries(
            ['camp', 'rookie', 'transfer'].map((key) => [
              key,
              {
                eligible: Object.keys(a.draws).filter((k) => k.startsWith(key + '/')).length,
                hits: a.awakenings.filter((x) => x.kind === key).length,
              },
            ]),
          ),
        }
      : {}),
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
  await writeFile(
    root +
      (tag === 'initial'
        ? (process.env.MEASURE_FINAL === '1' ? 'final925-' : 'initial-') + seed
        : analysis
          ? tag + '-' + seed
          : id) +
      '.json',
    JSON.stringify(rows, null, 2),
  );
  global.gc?.();
  if (tag === 'analysis' && i === years - 1) {
    const { snapshot } = await import('./reboot-analysis-snapshot.ts');
    await snapshot(root + 'ten-' + seed);
  }
}
