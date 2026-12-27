import { writeFile } from 'node:fs/promises';
import { createCareer, playDay, ageOn, rollover } from '../src/reboot/career.ts';
import { autoOffseason, retained, canField } from '../src/reboot/draft.ts';
import { generationReports } from '../src/reboot/generations.ts';
import { competitionView } from '../src/reboot/competition.ts';
import assert from 'node:assert/strict';

const seed = Number(process.argv[2]),
  years = Number(process.argv[3] ?? 3);
const rows = [];
for (const model of ['061', '060']) {
  let c = createCareer('draft-' + seed, seed, 'club-h', 'pennant');
  if (model === '060') delete c.retirementRules;
  c.management!.clubs[c.controlledClubId]!.autoRegister = true;
  for (let i = 0; i < years; i++) {
    const year = c.season.year;
    const t = performance.now();
    while (c.season.phase === 'regular') {
      c = (await playDay(c)).career;
      if (c.season.dayIndex % 80 === 0) console.log(model, year, c.season.dayIndex);
    }
    const first = generationReports(c, 'all').years.at(-1)!;
    const farm = generationReports(competitionView(c, 'farm'), 'all').years.at(-1)!;
    c = autoOffseason(c);
    const current = c.players.filter((p) => p.clubId);
    const exits = current.filter((p) => c.season.retiringIds.includes(p.playerId));
    const ages = exits.map((p) => ageOn(p, year + '-11-30'));
    const d = c.season.draft!;
    const additions = d.pool.filter((p) =>
      d.picks.some((q) => p.playerId === q.playerId && q.signed),
    );
    const requests = c.season.exitLog?.requests;
    const report = {
      seed,
      model,
      year,
      seconds: (performance.now() - t) / 1000,
      ages: [0, 25, 30, 35, 40].map(
        (v, i, a) =>
          current.filter((p) => {
            const age = ageOn(p, c.season.dates[0]!);
            return age >= v && age < (a[i + 1] ?? 100);
          }).length,
      ),
      retired: ages.length,
      min: Math.min(...ages),
      max: Math.max(...ages),
      average: ages.reduce((n, a) => n + a, 0) / ages.length,
      youngRetirements: ages.filter((v) => v < 25).length,
      release: d.releases.length,
      requests: requests?.length,
      stayed: requests?.filter((r) => r.outcome === 'stayed').length,
      reasons: requests
        ?.filter((r) => c.season.retiringIds.includes(r.playerId))
        .map((r) => r.reason),
      signed: additions.length,
      pitchers: additions.filter((p) => p.pitches.length).length,
      origins: Object.fromEntries(
        Object.keys(c.draftConfig!.origins).map((key) => [
          key,
          additions.filter((p) => p.profile.background === key).length,
        ]),
      ),
      conflicts: d.picks.filter((p) => p.bidders.length > 1).length,
      first,
      farm,
    };
    rows.push(report);
    c = rollover(
      c,
      year,
      Object.fromEntries(
        retained(c, c.controlledClubId).map((p) => [p.playerId, p.contracts.at(-1)!.salaryYen]),
      ),
    );
    for (const team of c.clubs)
      assert.ok(
        canField(
          c.players.filter((p) => p.clubId === team.clubId),
          c.draftConfig!.limits,
        ),
      );
    console.log(seed, model, year, report.retired, report.min, report.signed);
    await writeFile('.tmp/reboot-qa/061-' + seed + '.json', JSON.stringify(rows, null, 2));
  }
}
