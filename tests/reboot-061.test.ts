import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCareer, playDay, rollover } from '../src/reboot/career.ts';
import { recordIndex, performanceSeries } from '../src/reboot/records.ts';
import { teamRecords } from '../src/reboot/team-records.ts';
import {
  archiveDetail,
  loadCareer,
  saveCareer,
  readGame,
  prepareGames,
  database,
  listSaved,
} from '../src/reboot/storage.ts';
import { exportSlot, importSlot, convertSlot, inspectStorage } from '../src/reboot/portable.ts';
import { salaryToYen, salaryText, money } from '../src/reboot/ui/format.ts';
import { sha256 } from '../src/storage/canonical.ts';
import { startOffseason, draftStep } from '../src/reboot/draft.ts';
import { finalizeGame } from '../src/game/results.ts';
import { activeFixture } from '../src/game/fielders.ts';
import { review } from '../src/reboot/retirement.ts';
import { columnize, toBinary, decodeGame } from '../src/reboot/game-codec.ts';
import type { GameBlock } from '../src/reboot/types.ts';

export async function originalBlock(careerId: string, g: GameBlock) {
  const text = JSON.stringify(g.record);
  const digest = await sha256(text);
  const raw = new Blob([text]);
  const payload = await new Response(
    raw.stream().pipeThrough(new CompressionStream('gzip')),
  ).blob();
  return {
    gameId: g.gameId,
    block: {
      careerId,
      blockId: careerId + ':game:' + digest,
      kind: 'game' as const,
      byteLength: raw.size,
      digest,
      payload,
    },
  };
}
test('万円は小数4桁で1円まで往復し、範囲外・指数・負値を年俸に使わない', () => {
  for (const v of [0, 1, 100, 10001, 123456789, Number.MAX_SAFE_INTEGER])
    assert.equal(salaryToYen(salaryText(v)), v);
  assert.equal(money(123456789), '12,345.6789万円');
  assert.equal(money(-1), '-0.0001万円');
  assert.equal(salaryToYen('１．２３４５'), 12345);
  for (const s of ['1.23456', '-2', '1e2', '', '900719925474.0992'])
    assert.ok(Number.isNaN(salaryToYen(s)));
});

test('0.6.0形式の全12試合をコピー変換し、全フィールドと元の保存を保持する', async () => {
  const before = createCareer('old-061', 20261227, 'club-h', 'pennant');
  delete before.retirementRules;
  const { career, blocks } = await playDay(before);
  assert.equal(blocks.length, 12);
  const old = await saveCareer(
    career,
    await Promise.all(blocks.map((g) => originalBlock(career.careerId, g))),
    0,
    'auto',
  );
  const { career: loaded } = await loadCareer(career.careerId, 'auto');
  assert.deepEqual(loaded, old.career);
  const beforeUsage = await inspectStorage();
  assert.equal(beforeUsage.bySlot['old-061:auto']!.legacy, 12);
  const copy = await convertSlot(career.careerId, 'auto');
  const next = copy.career;
  assert.notEqual(next.careerId, career.careerId);
  assert.equal(next.retirementRules, undefined);
  const usage = await inspectStorage();
  assert.equal(usage.bySlot[next.careerId + ':manual']!.legacy, 0);
  assert.deepEqual((await loadCareer(career.careerId, 'auto')).career, loaded);
  const file = await exportSlot(next.careerId, 'manual');
  const imported = await importSlot(file);
  assert.notEqual(imported.career.careerId, next.careerId);
  for (const g of blocks) {
    const original = await readGame(loaded, g.gameId);
    assert.deepEqual(await readGame(next, g.gameId), original);
    assert.deepEqual(await readGame(imported.career, g.gameId), original);
  }
  const later = await playDay(imported.career);
  const saved = await saveCareer(later.career, later.blocks, imported.revision, 'auto');
  assert.deepEqual((await loadCareer(saved.career.careerId, 'auto')).career, saved.career);
  const slots = await listSaved();
  await assert.rejects(importSlot(file.slice(0, -1)));
  await assert.rejects(importSlot(new Blob([file.slice(0, file.size - 4), 'XXXX'])));
  await assert.rejects(importSlot(new Blob(['not a save'])));
  assert.deepEqual(await listSaved(), slots);
});

test('二重保存失敗の後でも元枠は開ける。異なる辞書を試合に使わない', async () => {
  const c = createCareer('fixed-061', 6104, 'club-h', 'pennant');
  const day = await playDay(c);
  const games = await prepareGames(c.careerId, day.blocks, c);
  assert.equal(new Set(games.map((g) => g.shared?.blockId)).size, 1);
  const saved = await saveCareer(day.career, games, 0, 'auto');
  await assert.rejects(saveCareer(day.career, games, 0, 'auto'));
  assert.deepEqual((await loadCareer(c.careerId, 'auto')).career, saved.career);
  const db = database();
  try {
    await db.save_blocks.delete(games[0]!.shared!.blockId);
  } finally {
    db.close();
  }
  await assert.rejects(loadCareer(c.careerId, 'auto'));
});
test('可変長数値・小数・文字列を丸めず復元し、末尾欠損を拒否する', async () => {
  const day = await playDay(createCareer('roundtrip-061', 74001, 'club-h'));
  const g = day.blocks[0]!.record;
  const input = Object.assign({}, g, {
    edge: [
      Number.MAX_SAFE_INTEGER,
      -Number.MAX_SAFE_INTEGER,
      Math.PI,
      1e-10,
      null,
      true,
      false,
      { 長い名前: 'ひとつ' },
    ],
  });
  const bytes = toBinary(columnize(input));
  assert.equal(JSON.stringify(decodeGame(bytes)), JSON.stringify(input));
  assert.throws(() => decodeGame(bytes.slice(0, -1)));
});
test('過年度の集計だけで年度別・通算と球団成績が一致し、詳細と再保存も欠落しない', async () => {
  let c = createCareer('archive-061', 332, 'club-h');
  let rev = 0;
  for (let i = 0; i < 2; i++) {
    const games: GameBlock[] = [];
    while (c.season.phase === 'regular') {
      const next = await playDay(c);
      games.push(...next.blocks);
      c = next.career;
    }
    const saved = await saveCareer(c, games, rev, 'auto');
    rev = saved.revision;
    c = saved.career;
    const salaries = Object.fromEntries(
      c.players
        .filter(
          (p) => p.clubId === c.controlledClubId && !c.season.retiringIds.includes(p.playerId),
        )
        .map((p) => [p.playerId, p.contracts.at(-1)!.salaryYen]),
    );
    c = rollover(c, c.season.year, salaries);
    const next = await saveCareer(c, [], rev, 'auto');
    rev = next.revision;
    c = next.career;
  }
  const lazy = (await loadCareer(c.careerId, 'auto', true)).career;
  assert.equal(lazy.archives.length, 2);
  assert.ok(lazy.archives.every((s) => s.summary));
  assert.deepEqual(recordIndex(lazy), recordIndex(c));
  assert.deepEqual(teamRecords(lazy, 'career'), teamRecords(c, 'career'));
  const s = await archiveDetail(c.careerId, lazy.archives[0]!);
  assert.deepEqual(s, c.archives[0]);
  const sample = c.players[0]!.playerId;
  assert.deepEqual(
    performanceSeries({ ...lazy, archives: [s] }, sample, s.year),
    performanceSeries(c, sample, s.year),
  );
  await saveCareer(lazy, [], rev, 'manual');
  assert.deepEqual((await loadCareer(c.careerId, 'manual')).career, c);
  const imported = (await importSlot(await exportSlot(c.careerId, 'manual'))).career;
  assert.deepEqual(recordIndex(imported), recordIndex(c));
});
test('18歳の再現乱数と短期負傷では引退しない。複数年の稼働と負傷を判定に使う', () => {
  const c = createCareer('reasons-061', 9, 'club-h', 'pennant'),
    p = c.players[0]!;
  const roll = 0.00005725189112126827;
  p.profile.birthDate = '2008-01-01';
  const injured = (year: number) => ({
    playerId: p.playerId,
    occurredOn: year + '-06-01',
    recoverOn: year + '-06-09',
  });
  c.pennant!.injuries.push(injured(2026));
  assert.equal(review(c, p, 0, roll).chance, 0);
  p.profile.birthDate = '1997-01-01';
  c.season.exitLog = { usage: { [p.playerId]: 0 }, requests: [] };
  assert.equal(review(c, p, 0, roll).factors.usage, 0);
  c.archives = [{ ...c.season, year: 2025, exitLog: { usage: { [p.playerId]: 0 }, requests: [] } }];
  c.pennant!.injuries.push(injured(2025));
  const r = review(c, p, 3000, roll);
  assert.equal(r.injuredDays, 16);
  assert.ok(r.factors.usage > 0 && r.factors.decline > 0);
  c.archives[0]!.exitLog!.usage[p.playerId] = 1;
  assert.equal(review(c, p, 0, roll).factors.usage, 0);
});
test('引退の申し出に対する残留交渉は1回限り、別球団は操作できず、保存再開しても同じ結果', async () => {
  const c = createCareer('stay-061', 7434, 'club-h', 'pennant');
  c.season.phase = 'offseason';
  c.draftConfig!.exits.base = 1;
  c.retirementRules!.youngUntil = 0;
  startOffseason(c);
  const id = c.season.exitLog!.requests.find((r) => r.outcome === 'requested')!.playerId;
  const act = { kind: 'retain', playerId: id } as const;
  const result = draftStep(c, 2026, act);
  assert.throws(() => draftStep(result, 2026, act));
  const other = c.players.find((p) => p.clubId !== 'club-h')!;
  assert.throws(() => draftStep(c, 2026, { ...act, playerId: other.playerId }));
  assert.ok(c.season.retiringIds.includes(id));
  assert.deepEqual(c.generationRng, result.generationRng);
  await saveCareer(result, [], 0, 'auto');
  const loaded = (await loadCareer(c.careerId, 'auto')).career;
  assert.deepEqual(loaded.season.exitLog, result.season.exitLog);
  assert.throws(() => draftStep(loaded, 2026, act));
});

test('得点判定に失敗した場合も全イベントが未確定の状態のまま残る', async () => {
  const { blocks } = await playDay(createCareer('finish-061', 20261227, 'club-h', 'pennant'));
  const game = blocks
    .map((b) => b.record)
    .find((g) => g.events.filter((e) => e.runDecisions.length).length >= 2)!;
  const fixture = activeFixture(game, game.fielders!);
  assert.ok(Object.isFrozen(fixture.players));
  assert.ok(Object.isFrozen(fixture.players[0]!.fieldingRange));
  const original = structuredClone(game);
  game.result = null;
  game.kind = 'running-game-prototype-v11';
  delete game.earnedRunEvaluation;
  const runs = game.events.flatMap((e) => e.runDecisions);
  const last = runs.at(-1)!;
  const originalPitcher = last.responsiblePitcherId;
  last.responsiblePitcherId = 'missing-pitcher';
  const before = structuredClone(game);
  assert.throws(() => finalizeGame(game), /責任投手/);
  assert.deepEqual(game, before);
  last.responsiblePitcherId = originalPitcher;
  for (const event of game.events)
    event.credits = event.credits.filter((c) => c.metricCode !== 'earnedRuns');
  finalizeGame(game);
  assert.deepEqual(game, original);
});
