import { pennantV5Config } from '../config/reboot/pennant.ts';
import 'fake-indexeddb/auto';
import { pennantV2Config, pennantV3Config, pennantV4Config } from '../config/reboot/pennant.ts';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { createCareer, playDay, rollover, ageOn, validateCareer } from '../src/reboot/career.ts';
import {
  prepareGames,
  saveCareer,
  loadCareer,
  readGame,
  storageUsage,
  type PreparedGame,
} from '../src/reboot/storage.ts';
import { recordRows } from '../src/reboot/records.ts';
import { standings } from '../src/reboot/stats.ts';
import { injured } from '../src/reboot/management.ts';
import type { Career } from '../src/reboot/types.ts';

/** 実v11の全投球を計算する連続10年。1・5・10年の同一経路の節目を比較する。 */
const model = process.env.REBOOT_LONG_MODEL ?? 'v5';
assert.ok(model === 'v1' || model === 'v2' || model === 'v3' || model === 'v4' || model === 'v5');
const directories = {
  v1: 'long-pennant',
  v2: 'long-pennant-corrected',
  v3: 'long-pennant-v3',
  v4: 'long-pennant-v4',
  v5: 'long-pennant-v5',
};
const output = process.env.REBOOT_LONG_OUTPUT ?? `.tmp/reboot-qa/${directories[model]}`;
const years = Number(process.env.REBOOT_LONG_YEARS ?? '10');
assert.ok(Number.isInteger(years) && years >= 1 && years <= 10);
await mkdir(`${output}/raw`, { recursive: true });
let c = createCareer('long-pennant-20261224', 20261224, 'club-h', 'pennant', pennantV5Config);
// 人間の操作を省略する試験では、自軍の登録自動化だけを明示的にONにする。
c.management!.clubs[c.controlledClubId]!.autoRegister = true;
if (model !== 'v5') for (const plan of Object.values(c.management!.clubs)) delete plan.tactics;
if (model === 'v4') c.pennant!.config = structuredClone(pennantV4Config);
else if (model === 'v3') c.pennant!.config = structuredClone(pennantV3Config);
else if (model !== 'v5') {
  c.pennant!.config = { ...pennantV2Config, version: `reboot-pennant-${model}` };
}
let saved = await saveCareer(c, [], 0, 'auto');
c = saved.career;
let revision = saved.revision;
const conditions = structuredClone(c.pennant!.config);
const startingIds = new Set(c.players.map((p) => p.playerId));
const baseline = Object.fromEntries(
  c.players.map((p) => [p.playerId, p.abilities['batting.contactVsRight'].valueMilli]),
);
const start = performance.now();
let played = 0,
  events = 0,
  firstGameId = '',
  firstGameText = '';
const reports: unknown[] = [],
  checkpoints: unknown[] = [];
function distribution(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const q = (p: number) =>
    sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))] ?? null;
  return {
    n: values.length,
    minimum: q(0),
    p10: q(0.1),
    median: q(0.5),
    p90: q(0.9),
    maximum: q(1),
    mean: values.length ? values.reduce((n, x) => n + x, 0) / values.length : null,
  };
}
function metrics(c: Career) {
  const rows = recordRows(c, c.season.year);
  const batters = rows.filter((r) => (r.totals.batting?.plateAppearances ?? 0) >= 200);
  const pitchers = rows.filter((r) => (r.totals.pitching?.outsRecorded ?? 0) >= 90);
  const active = c.players.filter((p) => !p.retiredOn && p.clubId);
  const allBat = rows.flatMap((r) => (r.totals.batting ? [r.totals.batting] : []));
  const ab = allBat.reduce((n, b) => n + b.atBats, 0),
    hits = allBat.reduce((n, b) => n + b.hits, 0);
  const runs = c.season.games.reduce((n, g) => n + g.result!.score.home + g.result!.score.away, 0);
  const ability = (code: keyof (typeof active)[0]['abilities']) =>
    distribution(active.map((p) => p.abilities[code].valueMilli / 1000));
  return {
    year: c.season.year,
    games: c.season.games.length,
    dates: c.season.dates.length,
    battingAverage: ab ? hits / ab : null,
    runsPerTeamGame: runs / (2 * c.season.games.length),
    homeRunsPerTeamGame: allBat.reduce((n, b) => n + b.homeRuns, 0) / (2 * c.season.games.length),
    strikeoutsPerTeamGame:
      allBat.reduce((n, b) => n + b.strikeouts, 0) / (2 * c.season.games.length),
    batterAverage: distribution(
      batters.map((r) => r.totals.batting!.hits / r.totals.batting!.atBats),
    ),
    pitcherERA: distribution(
      pitchers.map((r) => (r.totals.pitching!.earnedRuns * 27) / r.totals.pitching!.outsRecorded),
    ),
    pitchersUsed: rows.filter((r) => r.totals.pitching).length,
    ages: distribution(active.map((p) => ageOn(p, `${c.season.year}-04-01`))),
    ageGroups: [17, 23, 28, 33, 38].map((from, i, froms) => ({
      from,
      until: (froms[i + 1] ?? 100) - 1,
      count: active.filter((p) => {
        const age = ageOn(p, `${c.season.year}-04-01`);
        return age >= from && age < (froms[i + 1] ?? 100);
      }).length,
    })),
    active: active.length,
    retired: c.players.filter((p) => p.retiredOn).length,
    initialSurvivors: active.filter((p) => startingIds.has(p.playerId)).length,
    newPlayers: active.filter((p) => !startingIds.has(p.playerId)).length,
    injuriesThisYear: c.pennant!.injuries.filter((v) =>
      v.occurredOn.startsWith(String(c.season.year)),
    ).length,
    registrationChangesThisYear: c.management!.registrationLog.filter((v) =>
      v.date.startsWith(String(c.season.year)),
    ).length,
    abilities: {
      contact: ability('batting.contactVsRight'),
      power: ability('batting.powerVsRight'),
      stamina: ability('physical.stamina'),
    },
    initialCohortContactDelta: distribution(
      active
        .filter((p) => startingIds.has(p.playerId))
        .map(
          (p) => (p.abilities['batting.contactVsRight'].valueMilli - baseline[p.playerId]!) / 1000,
        ),
    ),
    atCeilingPercent:
      (active
        .flatMap((p) => Object.values(p.abilities))
        .filter((a) => a.valueMilli === a.ceilingMilli).length /
        (active.length * 22)) *
      100,
    clubs: standings(c, c.season).map((row) => {
      const club = c.clubs.find((v) => v.clubId === row.clubId)!;
      const get = (id: string) => c.players.find((p) => p.playerId === id)!;
      return {
        ...row,
        leagueId: club.leagueId,
        cashYen: club.cashYen,
        lineupMeanContact:
          club.lineup.reduce(
            (n, s) => n + get(s.playerId).abilities['batting.contactVsRight'].valueMilli / 1000,
            0,
          ) / 9,
        rotationMeanStamina:
          c.management!.clubs[club.clubId]!.rotation.reduce(
            (n, id) => n + get(id).abilities['physical.stamina'].valueMilli / 1000,
            0,
          ) / c.management!.clubs[club.clubId]!.rotation.length,
      };
    }),
  };
}
for (let yearIndex = 0; yearIndex < years; yearIndex++) {
  const yearStart = performance.now(),
    year = c.season.year;
  const pending: PreparedGame[] = [];
  while (c.season.phase === 'regular') {
    const previous = c;
    const next = await playDay(c);
    for (const b of next.blocks) {
      for (const player of b.record.fixture.players)
        assert.ok(!injured(previous, player.playerId, b.record.performance!.date), '怪我人の出場');
      assert.equal(b.record.state.phase, 'gameComplete');
      for (const side of ['home', 'away'] as const) {
        const selection = b.record.selection!.teams[side];
        assert.ok(selection.benchIds.length <= 26);
        assert.ok(
          b.record.fixture.teams[side].pitcherIds.every((id) => selection.benchIds.includes(id)),
        );
        const roster = new Set(
          b.record.fixture.clubs.find((v) => v.clubId === selection.clubId)!.playerIds,
        );
        assert.equal(
          b.record
            .result!.batting.filter((p) => roster.has(p.playerId))
            .reduce((n, p) => n + p.runs, 0),
          b.record.result!.score[side],
        );
      }
      if (!firstGameId) {
        firstGameId = b.gameId;
        firstGameText = JSON.stringify(b.record);
      }
      played++;
      events += b.record.events.length;
    }
    const prepared = await prepareGames(c.careerId, next.blocks);
    // 元の圧縮Blobそのものを出力。実験の途中で原記録を捨てない。
    for (const item of prepared)
      await writeFile(
        `${output}/raw/${item.gameId}.json.gz`,
        new Uint8Array(await item.block.payload.arrayBuffer()),
      );
    pending.push(...prepared);
    c = next.career;
    if (c.season.dayIndex % 14 === 0 || c.season.phase === 'offseason') {
      const status = {
        year,
        day: c.season.dayIndex,
        days: c.season.dates.length,
        played,
        seconds: Math.round((performance.now() - start) / 1000),
        heapMiB: Math.round(process.memoryUsage().heapUsed / 1048576),
      };
      console.log(JSON.stringify(status));
      await writeFile(`${output}/progress.json`, JSON.stringify(status, null, 2));
    }
  }
  assert.equal(c.season.games.filter((g) => g.result).length, 858);
  validateCareer(c);
  const saveStart = performance.now();
  saved = await saveCareer(c, pending, revision, 'auto');
  c = saved.career;
  revision = saved.revision;
  const saveMs = performance.now() - saveStart;
  const data = metrics(c);
  const size = await storageUsage(c.careerId);
  const report = {
    ...data,
    completedYears: yearIndex + 1,
    totalGames: played,
    totalEvents: events,
    elapsedSeconds: (performance.now() - start) / 1000,
    yearSeconds: (performance.now() - yearStart) / 1000,
    saveMs,
    storage: size,
  };
  reports.push(report);
  if ([1, 5, 10].includes(yearIndex + 1)) {
    const before = JSON.stringify(c),
      loadStart = performance.now();
    const loaded = await loadCareer(c.careerId, 'auto');
    assert.deepEqual(loaded.career, c, '保存再開で世界が変わった');
    assert.equal(
      JSON.stringify(await readGame(loaded.career, firstGameId)),
      firstGameText,
      '初年度の原記録が変わった',
    );
    for (const season of [...loaded.career.archives, loaded.career.season]) {
      const rows = recordRows(loaded.career, season.year);
      assert.equal(
        rows.reduce((n, r) => n + (r.totals.batting?.runs ?? 0), 0),
        season.games.reduce((n, g) => n + g.result!.score.home + g.result!.score.away, 0),
      );
    }
    checkpoints.push({
      years: yearIndex + 1,
      loadAndVerifyMs: performance.now() - loadStart,
      storage: size,
    });
    await writeFile(`${output}/career-${year}.json.gz`, gzipSync(before));
    c = loaded.career;
  }
  await writeFile(
    `${output}/report.json`,
    JSON.stringify(
      {
        seed: 20261224,
        mode: conditions.version,
        conditions,
        engine: 'game-prototype-v11',
        innings: 9,
        maximumInnings: 12,
        clubs: 12,
        rosterPerClub: 70,
        gamesPerClub: 143,
        method: 'continuous-checkpoints-1-5-10',
        reports,
        checkpoints,
      },
      null,
      2,
    ),
  );
  console.log(
    'YEAR_COMPLETE ' +
      JSON.stringify({
        year,
        years: yearIndex + 1,
        seconds: report.yearSeconds,
        storageMiB: size.compressedBytes / 1048576,
      }),
  );
  if (yearIndex + 1 < years) {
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
    c = rollover(c, year, salaries);
    saved = await saveCareer(c, [], revision, 'auto');
    c = saved.career;
    revision = saved.revision;
    assert.equal(c.players.filter((p) => !p.retiredOn).length, 840);
  }
  globalThis.gc?.();
}
console.log(
  'LONG_COMPLETE ' +
    JSON.stringify({ years, played, events, seconds: (performance.now() - start) / 1000, output }),
);
