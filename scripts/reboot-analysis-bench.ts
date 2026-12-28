import 'fake-indexeddb/auto';
import { snapshot } from './reboot-analysis-snapshot.ts';
import { loadCareer, storageUsage } from '../src/reboot/storage.ts';
import { queryFor, summary, lines, totalRows } from '../src/reboot/analysis.ts';
import { AnalysisCache } from '../src/reboot/analysis-cache.ts';
import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const root = '.tmp/reboot-qa/';
const seed = 811;
await snapshot(root + 'ten-' + seed, true);
const start = performance.now();
const c = (await loadCareer('analysis-' + seed, 'auto', true)).career;
assert.equal(c.archives.length, 10);
const time = performance.now() - start;
const size = await storageUsage(c.careerId);
const cache = new AnalysisCache();
const results = [];
const mib = (x: number) => Math.round((x / 1048576) * 10) / 10;
function memory() {
  const { rss, heapUsed } = process.memoryUsage();
  return { rss: mib(rss), heap: mib(heapUsed) };
}
global.gc?.();
const before = memory();
const map = totalRows(c, 'career', 'first');
for (const mode of ['bat', 'arm'] as const) {
  const measure = (id: string) => {
    const t = map.get(id)!.totals;
    return mode === 'arm' ? (t.pitching?.pitches ?? 0) : (t.batting?.plateAppearances ?? 0);
  };
  const id = [...map.keys()].sort((a, b) => measure(b) - measure(a))[0]!;
  const player = c.players.find((x) => x.playerId === id)!;
  for (const period of [2035, 'career', 'career'] as const) {
    const t = performance.now();
    const query = queryFor(c, id, period, 'first');
    let peak = memory();
    const data = (await cache.load(query, () => {
      const m = memory();
      peak = { heap: Math.max(m.heap, peak.heap), rss: Math.max(m.rss, peak.rss) };
    }))!;
    const pitches = data.games.flatMap((g) => g.pitches.filter((p) => p.role === mode));
    const stats = summary(pitches);
    const duration = performance.now() - t;
    const line = (period === 'career' ? map : lines(c.archives.at(-1)!, 'first').rows).get(
      id,
    )?.totals;
    if (mode === 'arm') {
      assert.equal(stats.n, line?.pitching?.pitches ?? 0);
      assert.equal(stats.h, line?.pitching?.hitsAllowed ?? 0);
      assert.equal(stats.k, line?.pitching?.strikeouts ?? 0);
    } else {
      assert.equal(stats.pa, line?.batting?.plateAppearances ?? 0);
      assert.equal(stats.ab, line?.batting?.atBats ?? 0);
      assert.equal(stats.h, line?.batting?.hits ?? 0);
    }
    if (period === 'career')
      for (const s of c.archives) {
        const v = summary(pitches.filter((p) => p.date.startsWith(String(s.year))));
        const expected = lines(s, 'first').rows.get(id)?.totals;
        assert.equal(
          mode === 'arm' ? v.n : v.ab,
          mode === 'arm' ? (expected?.pitching?.pitches ?? 0) : (expected?.batting?.atBats ?? 0),
        );
      }
    global.gc?.();
    const row = {
      mode,
      id,
      name: player.familyName + ' ' + player.givenName,
      period,
      refs: query.refs.length,
      games: data.games.length,
      decoded: data.decoded,
      pitches: pitches.length,
      ms: Math.round(duration),
      peak,
      after: memory(),
    };
    results.push(row);
    console.log(JSON.stringify(row));
  }
}
// 10年目の各大会で最多打席の選手を選び、年度表示と投球単位の分析を独立に照合。
const scopes = [];
for (const scope of ['farm', 'open', 'stars', 'cs', 'japan'] as const) {
  const year = c.archives.at(-1)!;
  const top = [...lines(year, scope).rows.values()].sort(
    (a, b) => (b.totals.batting?.plateAppearances ?? 0) - (a.totals.batting?.plateAppearances ?? 0),
  )[0]!;
  const games = (await cache.load(queryFor(c, top.playerId, year.year, scope)))!.games;
  const v = summary(games.flatMap((g) => g.pitches.filter((p) => p.role === 'bat')));
  assert.ok(v.n > 0, scope);
  assert.equal(v.ab, top.totals.batting?.atBats);
  assert.equal(v.h, top.totals.batting?.hits);
  assert.equal(v.pa, top.totals.batting?.plateAppearances);
  scopes.push({ scope, games: games.length, pa: v.pa, ab: v.ab, h: v.h });
}
console.log(scopes);
assert.equal((await storageUsage(c.careerId)).compressedBytes, size.compressedBytes);
const get = async (tag: string) => JSON.parse(await readFile(root + tag + '-refs.json', 'utf8'));
const ref = await get('analysis');
const compare = [];
for (const tag of ['old', 'repeat']) {
  const other = await get(tag);
  if (tag === 'repeat') assert.deepEqual(other, ref);
  compare.push({
    tag,
    first: Object.keys(other).length,
    second: Object.keys(ref).length,
    same: Object.entries(ref).filter(([k, v]) => other[k] === v).length,
  });
}
await writeFile(
  root + 'bench9.json',
  JSON.stringify({ time, before, size, results, compare, scopes }, null, 2),
);
