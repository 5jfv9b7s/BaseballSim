import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { ageOn, validateCareer } from '../src/reboot/career.ts';
import type { Career } from '../src/reboot/types.ts';

/** 年度人数だけでなく、実際の打席・投球アウトのうち新しい世代が担う割合を測る。 */
const input = process.env.REBOOT_LONG_OUTPUT ?? '.tmp/reboot-qa/long-pennant-corrected';
const c = JSON.parse(
  gunzipSync(await readFile(`${input}/career-2035.json.gz`)).toString('utf8'),
) as Career;
validateCareer(c);
const seasons = [...c.archives, c.season];
assert.equal(seasons.length, 10);
const initial = new Set(seasons[0]!.rosterAtStart.map((p) => p.playerId));
const players = new Map(c.players.map((p) => [p.playerId, p]));
const reports = seasons.map((s) => {
  let pa = 0,
    newPA = 0,
    outs = 0,
    newOuts = 0,
    youngPA = 0,
    youngOuts = 0;
  const used = new Set<string>(),
    newUsed = new Set<string>();
  for (const g of s.games) {
    assert.ok(g.result);
    for (const line of g.result.batting) {
      if (!line.plateAppearances) continue;
      const p = players.get(line.playerId);
      assert.ok(p);
      used.add(p.playerId);
      pa += line.plateAppearances;
      if (!initial.has(p.playerId)) {
        newUsed.add(p.playerId);
        newPA += line.plateAppearances;
      }
      if (ageOn(p, `${s.year}-04-01`) < 25) youngPA += line.plateAppearances;
    }
    for (const line of g.result.pitching) {
      if (!line.pitches && !line.outsRecorded) continue;
      const p = players.get(line.playerId);
      assert.ok(p);
      used.add(p.playerId);
      outs += line.outsRecorded;
      if (!initial.has(p.playerId)) {
        newUsed.add(p.playerId);
        newOuts += line.outsRecorded;
      }
      if (ageOn(p, `${s.year}-04-01`) < 25) youngOuts += line.outsRecorded;
    }
  }
  assert.ok(pa > 0 && outs > 0);
  return {
    year: s.year,
    playersUsed: used.size,
    newPlayersUsed: newUsed.size,
    plateAppearances: pa,
    newPlateAppearances: newPA,
    newBatterSharePercent: (newPA / pa) * 100,
    pitchingOuts: outs,
    newPitchingOuts: newOuts,
    newPitcherSharePercent: (newOuts / outs) * 100,
    under25BatterSharePercent: (youngPA / pa) * 100,
    under25PitcherSharePercent: (youngOuts / outs) * 100,
  };
});
const clubs = c.clubs.map((club) => {
  const active = c.players.filter((p) => p.clubId === club.clubId && !p.retiredOn);
  const first = active.filter((p) => c.management!.players[p.playerId]!.level === 'first');
  assert.equal(active.length, 70);
  assert.equal(club.pitcherIds.length, 35);
  assert.ok(first.length <= 31);
  return {
    clubId: club.clubId,
    name: club.name,
    active: active.length,
    first: first.length,
    farm: active.length - first.length,
    pitchers: club.pitcherIds.length,
    rotation: c.management!.clubs[club.clubId]!.rotation.length,
    relief: c.management!.clubs[club.clubId]!.relief.filter((r) =>
      first.some((p) => p.playerId === r.playerId),
    ).length,
  };
});
const result = {
  source: 'actual-season-results',
  initialYear: 2026,
  openingAgeReference: '04-01',
  reports,
  clubs,
};
await writeFile(`${input}/generations.json`, JSON.stringify(result, null, 2));
console.log(
  JSON.stringify({
    input,
    last: reports.at(-1),
    rosters: clubs.map((c) => [c.active, c.first, c.pitchers]),
  }),
);
