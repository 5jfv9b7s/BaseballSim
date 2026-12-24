import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { sha256 } from '../src/storage/canonical.ts';
import { scheduleBoard } from '../src/reboot/schedule.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCareer, fixtureFor, playDay, rollover, closeSeason } from '../src/reboot/career.ts';
import { formationDraft, commitFormation, selectTeam, injured } from '../src/reboot/management.ts';
import { autoManageClub } from '../src/reboot/pennant-management.ts';
import { saveCareer, loadCareer, prepareGames, readGame } from '../src/reboot/storage.ts';

const create = (id = 'pennant-test') => createCareer(id, 20261224, 'club-h', 'pennant');
test('12球団・2リーグ・各70人、143試合、対戦25/3、ホーム71/72、休養日', () => {
  const c = create();
  assert.equal(c.players.length, 840);
  assert.equal(c.clubs.length, 12);
  assert.equal(c.season.games.length, 858);
  assert.ok(c.season.dates.length > 143);
  for (const club of c.clubs) {
    assert.equal(c.players.filter((p) => p.clubId === club.clubId).length, 70);
    assert.equal(club.pitcherIds.length, 35);
    const games = c.season.games.filter((g) => [g.homeClubId, g.awayClubId].includes(club.clubId));
    assert.equal(games.length, 143);
    assert.ok([71, 72].includes(games.filter((g) => g.homeClubId === club.clubId).length));
    for (const other of c.clubs.filter((v) => v.clubId !== club.clubId))
      assert.equal(
        games.filter((g) => [g.homeClubId, g.awayClubId].includes(other.clubId)).length,
        club.leagueId === other.leagueId ? 25 : 3,
      );
    assert.equal(c.management!.clubs[club.clubId]!.rotation.length, 6);
  }
});
test('投手昇格は役割未設定のまま確定させず、指定後は一軍・先発・当日名簿に残る', () => {
  const c = create();
  const d = formationDraft(c);
  const club = c.clubs.find((v) => v.clubId === c.controlledClubId)!;
  const id = club.pitcherIds.find((id) => !d.firstIds.includes(id))!;
  const out = d.relief.at(-1)!.playerId;
  d.firstIds = d.firstIds.filter((v) => v !== out);
  d.firstIds.push(id);
  assert.throws(() => commitFormation(c, d), /役割/);
  d.rotation.unshift(id);
  const next = commitFormation(c, d),
    usage = selectTeam(next, club.clubId, next.season.dates[0]!);
  assert.equal(next.management!.players[id]!.level, 'first');
  assert.equal(usage.starterId, id);
  assert.ok(usage.benchIds.includes(id));
  assert.ok(!usage.benchIds.includes(out));
});
test('怪我は自動休養OFFでも除外。CPUは登録待ち・二軍固定を守り自軍設定を勝手に変更しない', () => {
  const c = create(),
    d = formationDraft(c),
    club = c.clubs.find((v) => v.clubId === c.controlledClubId)!;
  const batter = club.lineup[0]!.playerId,
    starter = d.rotation[0]!;
  for (const id of [batter, starter])
    c.management!.players[id]!.injury = { occurredOn: '2026-03-31', recoverOn: '2026-04-20' };
  c.management!.clubs[club.clubId]!.autoRest = false;
  const selected = selectTeam(c, club.clubId, c.season.dates[0]!);
  assert.ok(!selected.lineup.some((s) => s.playerId === batter));
  assert.notEqual(selected.starterId, starter);
  assert.ok(!selected.benchIds.includes(batter));
  const ownBefore = structuredClone(formationDraft(c));
  autoManageClub(c, club.clubId);
  assert.deepEqual(formationDraft(c), ownBefore);
  const cpu = c.clubs[0]!,
    farm = c.players.filter(
      (p) => p.clubId === cpu.clubId && c.management!.players[p.playerId]!.level === 'farm',
    );
  c.management!.players[farm[0]!.playerId]!.pin = 'farm';
  c.management!.players[farm[1]!.playerId]!.eligibleOn = '2026-04-11';
  autoManageClub(c, cpu.clubId);
  assert.equal(c.management!.players[farm[0]!.playerId]!.level, 'farm');
  assert.equal(c.management!.players[farm[1]!.playerId]!.level, 'farm');
});
test('習熟は実効守備へ、適性は習熟速度へ分離。習熟0でも基礎守備70%を残す', () => {
  const c = create(),
    g = c.season.games[0]!,
    id = c.clubs.find((v) => v.clubId === g.homeClubId)!.lineup[0]!.playerId;
  const p = c.players.find((v) => v.playerId === id)!,
    pos = c.clubs.find((v) => v.clubId === g.homeClubId)!.lineup[0]!.position;
  assert.notEqual(pos, 'DH');
  if (pos === 'DH') return;
  p.development.positionSkills[pos].familiarity.valueMilli = 0;
  const base = p.abilities['fielding.range'].valueMilli;
  const fixture = fixtureFor(c, g),
    actual = fixture.players.find((v) => v.playerId === id)!;
  assert.equal(actual.fieldingRange.valueMilli, Math.round(base * 0.7));
  assert.equal(p.abilities['fielding.range'].valueMilli, base);
  p.development.positionSkills[pos].familiarity.valueMilli = 120000;
  p.development.positionSkills[pos].familiarity.ceilingMilli = 120000;
  assert.equal(
    fixtureFor(c, g).players.find((v) => v.playerId === id)!.fieldingRange.valueMilli,
    base,
  );
});
test('実1日6試合：前状態不変・原記録圧縮・年度分割保存・再開一致・過去原記録閲覧', async () => {
  const initial = create('pennant-save-test'),
    before = JSON.stringify(initial);
  const first = await saveCareer(initial, [], 0, 'auto');
  const { career, blocks } = await playDay(first.career);
  assert.equal(JSON.stringify(initial), before);
  assert.equal(blocks.length, 6);
  for (const block of blocks) {
    for (const p of block.record.fixture.players) assert.ok(!injured(first.career, p.playerId));
    assert.equal(block.record.state.phase, 'gameComplete');
  }
  const packed = await prepareGames(career.careerId, blocks);
  const saved = await saveCareer(career, packed, first.revision, 'auto');
  const loaded = await loadCareer(career.careerId, 'auto');
  assert.deepEqual(loaded.career, saved.career);
  assert.deepEqual((await loadCareer(career.careerId, 'previousAuto')).career, initial);
  assert.deepEqual(
    await readGame(loaded.career, blocks[0]!.gameId),
    JSON.parse(JSON.stringify(blocks[0]!.record)),
  );
  assert.throws(() => rollover(loaded.career, 2026, {}), /年度/);
  const broken = structuredClone(saved.career);
  broken.season.games.find((g) => g.result)!.recordRef = 'missing-game-block';
  await assert.rejects(saveCareer(broken, [], saved.revision, 'auto'), /参照が欠け/);
  assert.deepEqual((await loadCareer(career.careerId, 'auto')).career, saved.career);
});

test('2リーグの順位・ゲーム差は各6球団で計算し、休養日も進行表示で扱える', () => {
  const c = create();
  for (const game of c.season.games.filter((g) => g.date === c.season.dates[0]))
    game.result = { winner: 'home', score: { home: 1, away: 0 } } as NonNullable<
      typeof game.result
    >;
  c.season.dayIndex = 1;
  const board = scheduleBoard(c);
  assert.equal(board.rows.length, 12);
  for (const leagueId of ['east', 'west']) {
    const rows = board.rows.filter((r) => r.leagueId === leagueId);
    assert.equal(rows.length, 6);
    assert.ok(rows.every((r) => r.rank !== null && r.rank <= 6));
    assert.equal(rows[0]!.rank, 1);
    assert.equal(rows[0]!.gamesBehind, 0);
  }
});
test('旧R2の単一世界ブロックを読み、新方式へ保存した後も直前枠をそのまま復元できる', async () => {
  const c = createCareer('old-r2-format-test', 111, 'club-h', 'managed');
  const text = JSON.stringify(c),
    digest = await sha256(text),
    ref = `${c.careerId}:career:${digest}`;
  const payload = await new Response(
    new Blob([text]).stream().pipeThrough(new CompressionStream('gzip')),
  ).blob();
  const db = new Dexie('baseball-sim-reboot-r1');
  db.version(1).stores({
    local_worlds: 'careerId',
    save_slots: 'key,careerId',
    save_snapshots: 'snapshotId,careerId',
    save_blocks: 'blockId,careerId',
  });
  try {
    await db.table('local_worlds').put({ careerId: c.careerId, revision: 1, label: '旧R2' });
    await db.table('save_blocks').put({
      blockId: ref,
      careerId: c.careerId,
      kind: 'career',
      digest,
      byteLength: new TextEncoder().encode(text).length,
      payload,
    });
    const snapshotId = `${c.careerId}:snapshot:1`;
    await db
      .table('save_snapshots')
      .put({ snapshotId, careerId: c.careerId, stateRef: ref, blockRefs: [ref] });
    await db.table('save_slots').put({
      key: `${c.careerId}:auto`,
      careerId: c.careerId,
      slot: 'auto',
      snapshotId,
      year: 2026,
      date: '2026-04-01',
      savedAt: '2026-12-24T00:00:00Z',
    });
  } finally {
    db.close();
  }
  const old = await loadCareer(c.careerId, 'auto');
  assert.deepEqual(old.career, c);
  assert.equal(old.career.pennant, undefined);
  const saved = await saveCareer(old.career, [], old.revision, 'auto');
  assert.deepEqual((await loadCareer(c.careerId, 'auto')).career, saved.career);
  assert.deepEqual((await loadCareer(c.careerId, 'previousAuto')).career, c);
});

test('通常日程v2は成長の年間予算を暦日へ配分し、旧v1の保存の成長量は維持する', async () => {
  const c = create('development-budget-test');
  // 育成だけを検査する休養日fixture。試合を計算した結果として数えない。
  c.season.games = [];
  const p = c.players.find((p) => p.clubId === c.controlledClubId && !p.pitches.length)!;
  p.profile.birthDate = '2007-01-01';
  p.development.growthProfile.ambitionMilli = 120000;
  p.development.growthProfile.talentMilli = 0;
  p.training = 'batting';
  const code = 'batting.contactVsRight',
    base = p.abilities[code].valueMilli;
  const modern = await playDay(c);
  assert.equal(
    modern.career.players.find((v) => v.playerId === p.playerId)!.abilities[code].valueMilli - base,
    Math.round((c.pennant!.config.annualGrowthBudgetMilli / c.season.dates.length) * 0.5 * 1.5),
  );
  const old = structuredClone(c);
  old.pennant!.config.version = 'reboot-pennant-v1';
  const legacy = await playDay(old);
  assert.equal(
    legacy.career.players.find((v) => v.playerId === p.playerId)!.abilities[code].valueMilli - base,
    Math.round(c.rules.dailyGrowthMilli * 0.5 * 1.5),
  );
});
test('個人の持ち球の制球・再現性も成長ピークを守り、年度更新では上限を保って衰退する', async () => {
  const c = create('pitch-aging-test');
  c.season.games = [];
  const p = c.players.find((p) => p.clubId === c.controlledClubId && p.pitches.length)!;
  p.profile.birthDate = '1992-01-01';
  p.growthPeaks.technique = 25;
  p.training = 'pitching';
  p.development.growthProfile.ambitionMilli = 120000;
  const before = structuredClone(p.pitches);
  const day = await playDay(c);
  assert.deepEqual(day.career.players.find((v) => v.playerId === p.playerId)!.pitches, before);
  c.season.phase = 'offseason';
  c.season.dayIndex = c.season.dates.length;
  const salaries = Object.fromEntries(
    c.players
      .filter((v) => v.clubId === c.controlledClubId)
      .map((v) => [v.playerId, v.contracts.at(-1)!.salaryYen]),
  );
  const next = rollover(c, 2026, salaries),
    after = next.players.find((v) => v.playerId === p.playerId)!;
  assert.ok(after.pitches[0]!.control.valueMilli < before[0]!.control.valueMilli);
  assert.ok(after.pitches[0]!.repeatability.valueMilli < before[0]!.repeatability.valueMilli);
  assert.equal(after.pitches[0]!.control.ceilingMilli, before[0]!.control.ceilingMilli);
});

test('新しい選手IDには引退者の個人固定・休養指定を引き継がない', () => {
  const c = create('rookie-intent-test');
  const p = c.players.find((v) => v.clubId === c.controlledClubId && !v.pitches.length)!;
  p.profile.birthDate = '1980-01-01';
  p.training = 'rest';
  c.management!.players[p.playerId]!.pin = 'first';
  // 年次人事だけのfixture。実試合結果として扱わない。
  c.season.games = [];
  c.season.dayIndex = c.season.dates.length;
  closeSeason(c);
  const rookie = c.season.recruits.find((v) => v.draft.templateId === p.playerId)!;
  assert.equal(rookie.training, 'batting');
  const salaries = Object.fromEntries(
    c.players
      .filter((v) => v.clubId === c.controlledClubId && !c.season.retiringIds.includes(v.playerId))
      .map((v) => [v.playerId, v.contracts.at(-1)!.salaryYen]),
  );
  const next = rollover(c, 2026, salaries);
  assert.equal(next.management!.players[rookie.playerId]!.pin, 'auto');
  assert.equal(next.players.find((v) => v.playerId === p.playerId)!.retiredOn, '2026-11-30');
});
