import { readFile, writeFile } from 'node:fs/promises';
const sum = (a) => a.reduce((s, n) => s + n, 0);
const mean = (a) => sum(a) / a.length;
const rows = [];
for (const seed of [9251, 9252])
  for (const model of ['final925', 'traits927']) {
    const all = [];
    for (let y = 2026; y <= 2035; y++) {
      const row = JSON.parse(
        await readFile('.tmp/reboot-qa/balance/' + model + '-' + seed + '-' + y + '.json', 'utf8'),
      );
      const players = Object.values(row.players);
      const t = row.first.t;
      all.push([
        y,
        row.first.a.r,
        row.farm.a.r,
        t.triples,
        t.sacrificeFlies,
        t.steals,
        t.caughtStealing,
        Math.max(...players.map((p) => p.first[0]?.steals ?? 0)),
        (100 * sum(players.filter((p) => p.age >= 35).map((p) => p.pa))) / t.plateAppearances,
        (100 * sum(players.filter((p) => p.age >= 35).map((p) => p.outs))) / t.outsRecorded,
        row.traits?.tags,
        row.traits?.stealChances,
        row.traits?.held,
        row.traits?.passed,
        row.traits?.learned,
        row.seconds,
      ]);
    }
    const totals = all[0].map((_, i) => mean(all.map((a) => a[i])));
    console.log(seed, model, totals.map((v) => v.toFixed(2)).join(' '));
    for (const row of all)
      rows.push(
        [seed, model, ...row.map((v) => (v === undefined ? '' : Number(v.toFixed(4))))].join(','),
      );
  }
await writeFile(
  'reports/reboot-individuality-0.9.2.7/balance.csv',
  [
    'seed,model,year,firstRunsPerGame,farmRunsPerGame,3B,SF,SB,CS,SBLeader,age35PaPct,age35OutPct,tags,stealOpportunities,blocked,advanced,learnedTotal,seconds',
    ...rows,
    '',
  ].join('\n'),
);
