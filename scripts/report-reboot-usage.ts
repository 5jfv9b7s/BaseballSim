import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { generationReports, usagePercent, type UsageCounts } from '../src/reboot/generations.ts';
import type { Career } from '../src/reboot/types.ts';

const root = '.tmp/reboot-qa';
const dest = 'reports/reboot-usage-2026-12-25';
const reference = 'long-pennant-corrected';
const current = 'long-pennant-v3';

async function world(folder: string, year: number): Promise<Career> {
  const raw = await readFile(`${root}/${folder}/career-${year}.json.gz`);
  return JSON.parse(gunzipSync(raw).toString('utf8'));
}

async function load(folder: string) {
  const path = `${root}/${folder}`;
  const run = JSON.parse(await readFile(path + '/report.json', 'utf8'));
  const check = JSON.parse(await readFile(path + '/generations.json', 'utf8'));
  const c = await world(folder, 2035);
  assert.equal(run.seed, 20261224);
  assert.equal(run.mode, folder === current ? 'reboot-pennant-v3' : 'reboot-pennant-v2');
  assert.equal(c.pennant!.config.version, run.mode);
  assert.equal(run.reports.length, 10);
  const yearly = generationReports(c, 'all').years;
  assert.equal(yearly.length, 10);
  const annual = yearly.map(({ year, groups, total }, i) => {
    const direct = check.reports[i];
    const stats = run.reports[i];
    assert.equal(year, direct.year);
    assert.equal(year, stats.year);
    assert.equal(stats.games, 858);
    assert.equal(total.players, 840);
    assert.equal(total.pa, direct.plateAppearances);
    assert.equal(total.outs, direct.pitchingOuts);
    assert.equal(groups.joined.pa, direct.newPlateAppearances);
    assert.equal(groups.joined.outs, direct.newPitchingOuts);
    assert.equal(groups.joined.players, stats.newPlayers);
    const percent = (row: UsageCounts, key: keyof UsageCounts) =>
      Number(usagePercent(row[key], total[key])!.toFixed(2));
    const youngPA = percent(groups.young, 'pa');
    assert.equal(youngPA, Number(direct.under25BatterSharePercent.toFixed(2)));
    assert.equal(
      percent(groups.young, 'outs'),
      Number(direct.under25PitcherSharePercent.toFixed(2)),
    );
    const bands = [groups.young, groups.prime, groups.veteran, groups.senior];
    for (const key of ['players', 'pa', 'outs'] as const)
      assert.equal(
        bands.reduce((n, b) => n + b[key], 0),
        total[key],
      );
    return {
      year,
      players: total.players,
      joined: groups.joined.players,
      pa: total.pa,
      joinedPA: groups.joined.pa,
      joinedShare: percent(groups.joined, 'pa'),
      youngPA,
      joinedOutShare: percent(groups.joined, 'outs'),
      youngOutShare: percent(groups.young, 'outs'),
      average: stats.battingAverage,
      runs: stats.runsPerTeamGame,
      registerChanges: stats.registrationChangesThisYear,
      injuries: stats.injuriesThisYear,
    };
  });
  const samples = [];
  for (const year of [2026, 2030, 2035]) {
    const sample = year === 2035 ? c : await world(folder, year);
    const batters = sample.players.filter((p) => p.clubId && !p.retiredOn && !p.pitches.length);
    assert.equal(batters.length, 420);
    const after = batters.filter((p) => p.draft.origin === 'prototype-replacement');
    const onFirst = (id: string) => sample.management!.players[id]!.level === 'first';
    const games = sample.season.games;
    const used = new Set(
      games.flatMap((g) =>
        g.result!.batting.filter((b) => b.plateAppearances).map((b) => b.playerId),
      ),
    );
    const stats = run.reports[year - 2026];
    samples.push({
      year,
      fatigued: batters.filter((p) => p.fatigueMilli > 0).length,
      restThreshold: batters.filter(
        (p) => p.fatigueMilli >= sample.management!.config.restFatigueMilli,
      ).length,
      battersUsed: used.size,
      joinedBatters: after.length,
      joinedOnFirst: after.filter((p) => onFirst(p.playerId)).length,
      joinedUsed: after.filter((p) => used.has(p.playerId)).length,
      seconds: stats.elapsedSeconds,
      compressedMiB: stats.storage.compressedBytes / 1048576,
      age: stats.ages.mean,
      ageGroups: yearly[year - 2026]!.groups,
      battingAverageDistribution: stats.batterAverage,
      earnedRunAverageDistribution: stats.pitcherERA,
      contact: stats.abilities.contact.mean,
      power: stats.abilities.power.mean,
      stamina: stats.abilities.stamina.mean,
    });
  }
  const clubs = c.clubs.map((club) => {
    const { total, groups } = generationReports(c, club.clubId).years.at(-1)!;
    const team = c.players.filter((p) => p.clubId === club.clubId && !p.retiredOn);
    assert.equal(total.players, 70);
    return {
      club: club.name,
      joinedPA: groups.joined.pa,
      pa: total.pa,
      joinedShare: Number(usagePercent(groups.joined.pa, total.pa)!.toFixed(2)),
      lineupContact: run.reports
        .at(-1)
        .clubs.find((t: { clubId: string }) => t.clubId === club.clubId).lineupMeanContact,
      first: team.filter((p) => c.management!.players[p.playerId]!.level === 'first').length,
    };
  });
  return {
    model: run.mode,
    seed: run.seed,
    events: run.reports.at(-1).totalEvents,
    conditions: run.conditions,
    teamResults: run.reports.at(-1).clubs,
    annual,
    samples,
    clubs,
  };
}

const old = await load(reference);
const updated = await load(current);
await mkdir(dest, { recursive: true });
await writeFile(dest + '/comparison.json', JSON.stringify({ old, updated }, null, 2) + '\n');
const csv = [['model', ...Object.keys(old.annual[0]!)].join(',')];
for (const group of [old, updated])
  for (const row of group.annual) csv.push([group.model, ...Object.values(row)].join(','));
await writeFile(dest + '/annual.csv', '\uFEFF' + csv.join('\n') + '\n');

// 共通のゼロ基準。実際の割合だけを使い、比較する2系列は線種でも識別する。
const scale = Math.max(
  5,
  Math.ceil(Math.max(...[...old.annual, ...updated.annual].map((r) => r.joinedShare)) / 5) * 5,
);
const x = (i: number) => 80 + i * 82;
const y = (v: number) => 320 - (v * 225) / scale;
const svg = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 940 390" width="940" height="390" role="img">',
  '<title>初年度の翌年以降に加入した選手の打席割合</title>',
  '<rect width="940" height="390" fill="#102537" rx="6"/>',
  '<g font-family="Meiryo, sans-serif" fill="#f2f7fb" font-size="16">',
  '<text x="26" y="38" font-size="21" font-weight="bold">2年目以降に加入した選手の打席割合</text>',
  '<text x="26" y="65" fill="#aec6dc">全球団・一軍公式戦　各年度の総打席に占める割合</text>',
];
for (let v = 0; v <= scale; v += 5) {
  svg.push(
    `<path d="M80 ${y(v)}H818" stroke="#38516a"/><text x="63" y="${y(v) + 5}" text-anchor="end">${v}%</text>`,
  );
}
updated.annual.forEach((r, i) =>
  svg.push(`<text x="${x(i)}" y="355" text-anchor="middle">${r.year}</text>`),
);
for (const [index, group] of [old, updated].entries()) {
  const color = index ? '#65ddf4' : '#ffc271';
  const style = `stroke="${color}" stroke-width="3" stroke-dasharray="${index ? 'none' : '7 5'}" fill="none"`;
  const points = group.annual.map((r, i) => `${x(i)},${y(r.joinedShare)}`);
  const pos = 600 + index * 145;
  svg.push(
    `<path d="M${pos} 40h50" ${style}/><text x="${pos + 60}" y="45">${index ? 'v3' : 'v2'}</text>`,
  );
  svg.push(`<polyline points="${points.join(' ')}" ${style}/>`);
  group.annual.forEach((r, i) =>
    svg.push(
      `<circle cx="${x(i)}" cy="${y(r.joinedShare)}" r="4" fill="${color}"><title>${r.year}年度 ${r.joinedShare}%</title></circle>`,
    ),
  );
  const last = group.annual.at(-1)!.joinedShare;
  svg.push(
    `<text x="833" y="${y(last) + 6}" fill="${color}" font-size="19" font-weight="bold">${last.toFixed(2)}%</text>`,
  );
}
svg.push('</g></svg>');
await writeFile(dest + '/usage.svg', svg.join('\n') + '\n');
console.log(
  JSON.stringify({ samples: updated.samples, last: updated.annual.at(-1), clubs: updated.clubs }),
);
