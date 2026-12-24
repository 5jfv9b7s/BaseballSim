import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import {
  createCareer,
  playGame,
  closeSeason,
  rollover,
  changeLineup,
  validateCareer,
} from '../src/reboot/career.ts';
import { loadCareer, saveCareer, readGame, listSaved } from '../src/reboot/storage.ts';
import type { GameResult } from '../src/game/types.ts';

/** 最大1試合だけ計算。以下の5年度更新はゼロ成績fixtureであり、5年の実シミュレーションではない。 */
const start = performance.now();
const initial = createCareer('reboot-smoke-only', 20261223, 'club-h', 'legacy');
assert.equal(initial.players.length, 60);
assert.equal(initial.season.games.length, 12);
assert.equal(initial.season.dates.length, 6);
for (const club of initial.clubs)
  assert.equal(initial.season.games.filter((g) => g.homeClubId === club.clubId).length, 3);
const owner = initial.clubs.find((c) => c.clubId === initial.controlledClubId)!;
const edited = changeLineup(initial, 0, owner.lineup[1]!.playerId);
assert.equal(
  edited.clubs.find((c) => c.clubId === owner.clubId)!.lineup[1]!.playerId,
  owner.lineup[0]!.playerId,
);
assert.notDeepEqual(edited, initial);
const saved = await saveCareer(initial, [], 0, 'auto');
const restored = await loadCareer(initial.careerId, 'auto');
assert.deepEqual(restored.career, initial);
const block = await playGame(initial, initial.season.games[0]!);
assert.equal(block.record.state.phase, 'gameComplete');
assert.equal(block.record.result!.gameId, initial.season.games[0]!.gameId);
for (const side of ['home', 'away'] as const) {
  const ids = new Set(
    block.record.fixture.clubs.find((c) => c.clubId === block.record.fixture.teams[side].clubId)!
      .playerIds,
  );
  const runs = block.record
    .result!.batting.filter((p) => ids.has(p.playerId))
    .reduce((n, p) => n + p.runs, 0);
  assert.equal(runs, block.record.result!.score[side]);
}
// 原記録の保存境界を確認する専用fixture。日次を完了した製品状態とは区別する。
const oneGameFixture = structuredClone(initial);
oneGameFixture.season.games[0]!.result = structuredClone(block.record.result!);
const withGame = await saveCareer(oneGameFixture, [block], saved.revision, 'auto');
assert.ok(withGame.career.season.games[0]!.recordRef);
const raw = await readGame(withGame.career, block.gameId);
assert.deepEqual(JSON.parse(JSON.stringify(raw)), JSON.parse(JSON.stringify(block.record)));
assert.deepEqual((await loadCareer(initial.careerId, 'previousAuto')).career, initial);
assert.deepEqual((await loadCareer(initial.careerId, 'auto')).career, withGame.career);
await assert.rejects(saveCareer(initial, [], 0, 'manual'), /別タブ/);
const manual = await saveCareer(withGame.career, [], withGame.revision, 'manual');
assert.equal((await listSaved())[0]!.slots.length, 3);
assert.deepEqual((await loadCareer(initial.careerId, 'manual')).career, manual.career);

let boundary = structuredClone(initial);
for (let i = 0; i < 5; i++) {
  const year = boundary.season.year;
  // 年度更新だけを確認する、製品に出さない架空の完了記録。
  for (const g of boundary.season.games)
    g.result = {
      gameId: g.gameId,
      resultRevision: 1,
      winner: 'draw',
      score: { home: 0, away: 0 },
      innings: { home: [0], away: [0] },
      batting: [],
      pitching: [],
      totalPitches: 0,
      completedAppearances: 0,
      contributionKey: 'synthetic-boundary-only',
    } satisfies GameResult;
  boundary.season.dayIndex = boundary.season.dates.length;
  closeSeason(boundary);
  const before = structuredClone(boundary),
    retiring = boundary.season.retiringIds.length;
  assert.throws(() => closeSeason(boundary), /年度確定/);
  const salaries = Object.fromEntries(
    boundary.players
      .filter(
        (p) =>
          p.clubId === boundary.controlledClubId &&
          !p.retiredOn &&
          !boundary.season.retiringIds.includes(p.playerId),
      )
      .map((p) => [p.playerId, p.contracts.at(-1)!.salaryYen]),
  );
  boundary = rollover(boundary, year, salaries);
  assert.equal(boundary.season.year, year + 1);
  assert.deepEqual(boundary.archives.at(-1), before.season);
  assert.equal(boundary.players.filter((p) => !p.retiredOn).length, 60);
  assert.equal(boundary.players.length, before.players.length + retiring);
  assert.equal(boundary.players.filter((p) => p.retiredOn).length, boundary.players.length - 60);
  assert.throws(() => rollover(boundary, year, salaries), /年度/);
  validateCareer(boundary);
  for (const p of before.players)
    assert.ok(
      boundary.players.some(
        (v) => v.playerId === p.playerId && v.history.length >= p.history.length,
      ),
    );
}
console.log(
  JSON.stringify(
    {
      status: 'passed',
      calculatedGames: 1,
      score: block.record.result!.score,
      savedSlots: 3,
      syntheticRolloverBoundaries: 5,
      currentYear: boundary.season.year,
      retainedRetiredPlayers: boundary.players.filter((p) => p.retiredOn).length,
      ms: Math.round(performance.now() - start),
      note: '5年分の試合を計算した結果ではありません。',
    },
    null,
    2,
  ),
);
