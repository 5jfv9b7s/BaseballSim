import { strict as assert } from 'node:assert';
import { createCareer, playDay } from '../src/reboot/career.ts';
import { assessedRoster } from '../src/data/reboot/initial-2026/index.ts';
import { balanceRules925 } from '../config/reboot/balance.ts';
import { annualRules } from '../config/reboot/annual.ts';
import { flexRules } from '../config/reboot/flex.ts';
import { reliefLoad } from '../config/reboot/relief-load.ts';
import { newMarket, command } from '../src/reboot/market.ts';
import { startCycle } from '../src/reboot/cycle.ts';
import { autoOffseason } from '../src/reboot/draft.ts';
import { enableIndividuality } from '../src/reboot/individuality.ts';
import { enableBalance } from '../src/reboot/balance.ts';
import { compact } from '../src/reboot/storage.ts';
import { report } from '../src/reboot/advanced.ts';
import { readFile } from 'node:fs/promises';
const seed = 9251;
let c = newMarket(
  createCareer('balance-' + seed, seed, 'club-h', 'pennant', undefined, true, assessedRoster()),
);
c.annual = structuredClone(annualRules);
c.flex = structuredClone(flexRules);
c.reliefLoad = structuredClone(reliefLoad);
enableBalance(c, balanceRules925);
enableIndividuality(c);
startCycle(c);
c.market.auto = true;
c.management.clubs[c.controlledClubId].autoRegister = true;
const totals = new Map();
for (let i = 0; i < Number(process.argv[2] ?? 2); i++) {
  const year = c.season.year,
    begin = performance.now();
  while (c.season.phase === 'regular') c = (await playDay(c)).career;
  const baseline = JSON.parse(
    await readFile('.tmp/reboot-qa/balance/traits927-' + seed + '-' + year + '.json', 'utf8'),
  );
  for (const level of ['first', 'farm']) {
    const now = performance.now(),
      team = report(c, year, level, true),
      players = report(c, year, level),
      ms = performance.now() - now;
    assert.equal(team.length, 12);
    const sum = (a, k) => a.reduce((n, v) => n + (v.values[k] ?? 0), 0);
    assert.ok(Math.abs(sum(players, 'WAR') - sum(team, 'WAR')) < 1e-7);
    assert.ok(Math.abs(sum(players, 'OAA相当')) < 1e-7);
    assert.ok(Math.abs(sum(players, 'WPA') + sum(players, '投WPA')) < 1e-7);
    const raw = baseline[level].t;
    for (const [k, s] of Object.entries({
      ab: 'atBats',
      hr: 'homeRuns',
      r: 'runs',
      pa: 'plateAppearances',
      sb: 'steals',
      out: 'outsRecorded',
      er: 'earnedRuns',
    })) {
      assert.equal(
        team.reduce((n, t) => n + (t.counts[k] ?? 0), 0),
        raw[s],
        year + ' ' + level + ' ' + k,
      );
    }
    const traded = players.filter((p) => p.clubs.length > 1);
    for (const p of players) {
      const id = level + p.id;
      totals.set(id, (totals.get(id) ?? 0) + (p.values.WAR ?? 0));
    }
    const start = performance.now();
    for (let j = 0; j < 100; j++) report(c, year, level);
    console.log({
      year,
      level,
      ms,
      cache100: performance.now() - start,
      players: players.length,
      traded: traded.length,
      WAR: sum(players, 'WAR'),
      peak: Math.max(...players.map((p) => p.values.WAR ?? 0)),
      bytes: JSON.stringify(c.season.tracking[level]).length,
      seconds: (performance.now() - begin) / 1000,
    });
  }
  c = autoOffseason(c);
  for (const kind of ['startWinter', 'settleFA', 'finishRenewals']) c = command(c, { kind });
  c.archives[c.archives.length - 1] = compact(c.archives.at(-1), 'bench-' + year);
  for (const level of ['first', 'farm'])
    for (const row of report(c, 'career', level))
      assert.ok(Math.abs((row.values.WAR ?? 0) - totals.get(level + row.id)) < 1e-7);
  console.log('通算一致', year, process.memoryUsage().rss);
}
