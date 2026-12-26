import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createCareer, validateCareer } from '../src/reboot/career.ts';
import { autoOffseason, potential, startOffseason } from '../src/reboot/draft.ts';
import type { Career } from '../src/reboot/types.ts';
import type { Prospect } from '../src/reboot/draft-types.ts';
import { FIELD_POSITIONS } from '../src/players/abilities.ts';

// テスト用の初年度終了スナップショットを読み、同じ試合成績からの退団・新人抽選を照合する。
// 本体のセーブや保存設定は変更しない。
const seeds = process.argv.slice(2).map(Number);
assert.ok(seeds.length);
const results = [];
for (const seed of seeds) {
  const root = '.tmp/reboot-qa/draft-' + seed + '/';
  const source: Career = JSON.parse(
    gunzipSync(await readFile(root + 'offseason.json.gz')).toString('utf8'),
  );
  const baseline = JSON.parse(await readFile(root + 'results.json', 'utf8'))[0];
  assert.equal(source.seed, seed);
  assert.equal(source.archives.length, 0);
  const initial = createCareer(source.careerId, seed, source.controlledClubId, 'pennant');
  const c: Career = {
    ...source,
    generationRng: initial.generationRng,
    draftConfig: initial.draftConfig,
    season: { ...source.season, retiringIds: [] },
  };
  delete c.season.draft;
  startOffseason(c);
  assert.deepEqual(c.season.draft, source.season.draft);
  assert.deepEqual(c.season.retiringIds, source.season.retiringIds);
  assert.deepEqual(c.generationRng, source.generationRng);
  const final = autoOffseason(c);
  validateCareer(final);
  const d = final.season.draft!;
  const signed = new Set(d.picks.filter((p) => p.signed).map((p) => p.playerId));
  assert.equal(signed.size, baseline.signed);
  assert.equal(d.picks.length, baseline.rights);
  assert.equal(d.picks.filter((p) => p.bidders.length > 1).length, baseline.conflicts);
  const everyone = d.pool.filter((p) => signed.has(p.playerId));
  const ability = (p: Prospect) =>
    Object.values(p.abilities).reduce((n, v) => n + v.valueMilli, 0) / 22000;
  const summaries = (pool: Prospect[]) => {
    const values = pool.map(ability).sort((a, b) => a - b);
    const count = pool.length;
    return {
      count,
      signed: pool.filter((p) => signed.has(p.playerId)).length,
      mean22: count ? values.reduce((a, b) => a + b, 0) / count : null,
      p10: values[Math.floor(count * 0.1)],
      median: values[Math.floor(count * 0.5)],
      p90: values[Math.floor(count * 0.9)],
      meanHeadroom: count ? pool.reduce((n, p) => n + potential(p), 0) / 1000 / count : null,
    };
  };
  results.push({
    seed,
    all: summaries(d.pool),
    contracts: summaries(everyone),
    positions: Object.fromEntries(
      FIELD_POSITIONS.map((k) => [
        k,
        summaries(d.pool.filter((p) => p.profile.primaryPosition === k)),
      ]),
    ),
    backgrounds: Object.fromEntries(
      Object.keys(c.draftConfig!.origins).map((k) => [
        k,
        summaries(d.pool.filter((p) => p.profile.background === k)),
      ]),
    ),
    firstRound: d.picks
      .filter((p) => p.round === 1)
      .map((p) => {
        const q = d.pool.find((v) => v.playerId === p.playerId)!;
        return {
          club: p.clubId,
          name: q.familyName + ' ' + q.givenName,
          position: q.profile.primaryPosition,
          background: q.profile.background,
          attempt: p.attempt,
          bidders: p.bidders,
        };
      }),
  });
  console.log(seed, d.pool.length, signed.size);
}
await writeFile('.tmp/reboot-qa/draft-analysis.json', JSON.stringify(results, null, 2) + '\n');
