import test from 'node:test';
import assert from 'node:assert/strict';
import { createCareer } from '../src/reboot/career.ts';
import { standings } from '../src/reboot/stats.ts';
import { beginAdvance, dayMatches, scheduleBoard } from '../src/reboot/schedule.ts';
import type { CareerGame } from '../src/reboot/types.ts';
import type { GameResult } from '../src/game/types.ts';

/** 順位表示専用の合成スコア。試合エンジンは計算しない。 */
function result(game: CareerGame, winner: 'home' | 'away' | 'draw' = 'home'): GameResult {
  return {
    gameId: game.gameId,
    resultRevision: 1,
    winner,
    score: { home: winner === 'away' ? 0 : 1, away: winner === 'home' ? 0 : 1 },
    innings: { home: [], away: [] },
    batting: [],
    pitching: [],
    totalPitches: 0,
    completedAppearances: 0,
    contributionKey: 'schedule-display-fixture',
  };
}
const make = () => createCareer('schedule-display', 20261224, 'club-h');

test('開幕前は順位の線を作らず、指定日を含む進行日数を上限まで数える', () => {
  const c = make();
  const p = beginAdvance(c, 366);
  assert.equal(p.totalDays, 6);
  assert.equal(p.targetDate, '2026-04-06');
  assert.equal(p.board.confirmedDate, null);
  assert.deepEqual(p.board.history, []);
  assert.ok(p.board.rows.every((r) => r.rank === null && r.gamesBehind === null));
  assert.equal(p.matches.length, 2);
  assert.ok(p.matches.every((g) => g.result === null));
  assert.equal(beginAdvance(c, 1).targetDate, '2026-04-01');
});
test('同じ日の一部が終わっても更新せず、全試合終了で既存順位と一致する', () => {
  const c = make();
  const today = c.season.games.filter((g) => g.date === c.season.dates[0]);
  today[0]!.result = result(today[0]!);
  assert.equal(scheduleBoard(c).completedGames, 0);
  assert.equal(scheduleBoard(c).history.length, 0);
  today[1]!.result = result(today[1]!);
  const board = scheduleBoard(c);
  assert.equal(board.confirmedDate, '2026-04-01');
  assert.equal(board.completedGames, 2);
  assert.deepEqual(
    board.rows.map((r) => r.rank),
    [1, 1, 3, 3],
  );
  assert.deepEqual(
    board.rows.map((r) => r.gamesBehind),
    [0, 0, 1, 1],
  );
  assert.deepEqual(
    board.rows.map(({ rank, gamesBehind, ...row }) => row),
    standings(c, c.season),
  );
  const next = c.season.games.find((g) => g.date === c.season.dates[1])!;
  next.result = result(next, 'away');
  assert.deepEqual(scheduleBoard(c), board);
  const compact = dayMatches(c, today[0]!.date);
  assert.equal('batting' in compact[0]!.result!, false);
  compact[0]!.result!.score.home = 99;
  assert.notEqual(today[0]!.result!.score.home, 99);
});
test('全引分は既存表と同じ同順位で、架空の勝率を足さない', () => {
  const c = make();
  for (const g of c.season.games) g.result = result(g, 'draw');
  const board = scheduleBoard(c);
  assert.ok(board.rows.every((r) => r.rank === 1 && r.percentage === null));
  assert.ok(board.history.at(-1)!.ranks.every((r) => r.rank === 1));
});
test('月をまたいでも最新確定日を右端にした30暦日。過年度指定も独立', () => {
  const c = make();
  const template = c.season.games.slice(0, 2);
  const dates = Array.from({ length: 40 }, (_, i) =>
    new Date(Date.UTC(2026, 3, 1 + i)).toISOString().slice(0, 10),
  );
  const season = {
    ...structuredClone(c.season),
    dates,
    dayIndex: dates.length,
    games: dates.flatMap((date, index) =>
      template.map((g) => {
        const game = { ...g, gameId: `${index}/${g.gameId}`, date };
        game.result = result(game, index % 2 ? 'home' : 'away');
        return game;
      }),
    ),
  };
  const before = structuredClone(c);
  const board = scheduleBoard(c, season);
  assert.equal(board.history.length, 30);
  assert.equal(board.history[0]!.date, '2026-04-11');
  assert.equal(board.history.at(-1)!.date, '2026-05-10');
  assert.equal(board.completedGames, 80);
  assert.deepEqual(c, before);
  assert.equal(scheduleBoard(c).history.length, 0);
});
