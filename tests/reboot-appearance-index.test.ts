import test from 'node:test';
import assert from 'node:assert/strict';
import { createCareer, playDay } from '../src/reboot/career.ts';
import { compact } from '../src/reboot/storage.ts';
import { participated, queryFor } from '../src/reboot/analysis.ts';
import { flexRules } from '../config/reboot/flex.ts';
import { commitFormation, formationDraft } from '../src/reboot/management.ts';
test('出場試合索引は投打の兼任・途中出場・一二軍ごとに原記録と一致する', async () => {
  const base = createCareer('index-092', 934, 'club-h', 'pennant');
  base.flex = flexRules;
  const draft = formationDraft(base);
  draft.dh = { mode: 'none' };
  let c: typeof base = commitFormation(base, draft);
  for (let i = 0; i < 3; i++) c = (await playDay(c)).career;
  const saved = (games: typeof c.season.games) =>
    games.filter((g) => g.result).map((g) => ({ ...g, recordRef: 'ref-' + g.gameId }));
  const full = { ...c.season, games: saved(c.season.games), farmGames: saved(c.season.farmGames!) };
  const projected = compact(full, 'original');
  const archived = {
    ...c,
    archives: [projected],
    season: { ...c.season, year: c.season.year + 1 },
  };
  for (const level of ['first', 'farm'] as const) {
    const games = level === 'first' ? full.games : full.farmGames;
    assert.ok(games.length);
    for (const p of c.players) {
      const expected = games
        .filter((g) => participated(g.result!, p.playerId))
        .map((g) => g.gameId);
      const q = queryFor(archived, p.playerId, full.year, level);
      assert.deepEqual(
        q.refs.map((r) => r.gameId),
        expected,
        p.playerId,
      );
      assert.ok(q.refs.every((r) => !r.seasonRef));
    }
  }
  const legacy = structuredClone(projected);
  delete legacy.summary!.appearances;
  const arm = full.games[0]!.result!.pitching.find((x) => x.pitches > 0)!;
  assert.ok(
    queryFor({ ...archived, archives: [legacy] }, arm.playerId, full.year, 'first').refs.some(
      (r) => r.seasonRef === 'original',
    ),
  );
});
