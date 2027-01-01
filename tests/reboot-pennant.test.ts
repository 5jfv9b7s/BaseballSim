import { pennantV5Config } from '../config/reboot/pennant.ts';
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { sha256 } from '../src/storage/canonical.ts';
import { scheduleBoard } from '../src/reboot/schedule.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCareer, fixtureFor, playDay, rollover, closeSeason } from '../src/reboot/career.ts';
import { formationDraft, commitFormation, selectTeam, injured } from '../src/reboot/management.ts';
import { pennantV2Config } from '../config/reboot/pennant.ts';
import { fieldingFit } from '../src/reboot/management.ts';
import { autoManageClub, finishPennantDay } from '../src/reboot/pennant-management.ts';
import {
  saveCareer,
  loadCareer,
  prepareGames,
  readGame,
  listSaved,
  resumeSlot,
} from '../src/reboot/storage.ts';

const create = (id = 'pennant-test') =>
  createCareer(id, 20261224, 'club-h', 'pennant', pennantV5Config);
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
  // CPUは習熟0の選手を外せる。手動の理想オーダーを使って同じ守備位置の補正を比較する。
  const c = create();
  const own = c.clubs.find((v) => v.clubId === c.controlledClubId)!;
  const g = c.season.games.find((v) => [v.awayClubId, v.homeClubId].includes(own.clubId))!;
  const { playerId: id, position: pos } = own.lineup[0]!;
  const p = c.players.find((v) => v.playerId === id)!;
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
  // 他の自動保存がすでにある場合は、日時に従い旧枠が番号付き手動枠へ移る。
  const previous = (await listSaved()).find((p) => p.careerId === c.careerId)!;
  assert.equal(previous.slots.length, 1);
  const slot = previous.slots[0]!;
  assert.equal(slot.snapshotId, c.careerId + ':snapshot:1');
  const old = await resumeSlot(c.careerId, slot.slot);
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
  old.pennant!.config = { ...pennantV2Config, version: 'reboot-pennant-v1' };
  for (const plan of Object.values(old.management!.clubs)) delete plan.tactics;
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

test('通常v3は野手の連戦で疲労が蓄積し自動休養へ。旧保存・投手の負荷は維持', async () => {
  const c = create('workload');
  const club = c.clubs.find((v) => v.clubId === c.controlledClubId)!;
  const id = club.lineup[0]!.playerId;
  const batter = c.players.find((v) => v.playerId === id)!;
  batter.fatigueMilli = 44_000;
  c.pennant!.config.injuryBaseChance = 0;
  c.pennant!.config.injuryFatigueChance = 0;
  const legacy = structuredClone(c);
  legacy.pennant!.config = { ...pennantV2Config, injuryBaseChance: 0, injuryFatigueChance: 0 };
  const v2 = await playDay(legacy);
  const v3 = await playDay(c);
  const after = v3.career;
  assert.equal(after.players.find((p) => p.playerId === id)!.fatigueMilli, 45_500);
  assert.equal(v2.career.players.find((p) => p.playerId === id)!.fatigueMilli, 44_000);
  assert.equal(batter.fatigueMilli, 44_000);
  const rest = selectTeam(after, club.clubId, after.season.dates[1]!);
  assert.ok(rest.changes.some((s) => s.idealId === id && s.reason.includes('疲労')));
  assert.ok(!rest.lineup.some((s) => s.playerId === id));
  assert.equal(after.clubs.find((v) => v.clubId === club.clubId)!.lineup[0]!.playerId, id);
  const day2 = await playDay(after);
  const played = day2.blocks.find((b) =>
    Object.values(b.record.fixture.teams).some((t) => t.clubId === club.clubId),
  )!;
  assert.ok(!played.record.result!.batting.some((l) => l.playerId === id && l.plateAppearances));
  const sub = rest.changes.find((s) => s.idealId === id)!.actualId;
  assert.ok(played.record.result!.batting.some((l) => l.playerId === sub && l.plateAppearances));
  assert.equal(day2.career.players.find((p) => p.playerId === id)!.fatigueMilli, 42_500);
  for (const line of played.record.result!.pitching.filter((l) => l.pitches > 0)) {
    const p = after.players.find((v) => v.playerId === line.playerId)!;
    const end = day2.career.players.find((v) => v.playerId === line.playerId)!;
    const use = c.rules.energyUseMilli + line.pitches * c.rules.pitchEnergyUseMilli;
    assert.equal(
      end.fatigueMilli,
      Math.max(0, p.fatigueMilli + Math.floor(use / 3) - c.rules.dailyFatigueRecoveryMilli),
    );
  }
});

test('通常v3の控えは非出場の基礎練習と守備集中を分離し、怪我・休養・個別上限を尊重', () => {
  const c = create('reserve-development');
  const p = c.players.find((p) => !p.pitches.length && p.profile.primaryPosition === 'CF')!;
  const skill = p.development.positionSkills.CF;
  const u = c.management!.players[p.playerId]!;
  const day = () => finishPennantDay(c, '2026-04-01', []);
  u.level = 'first';
  skill.aptitudeMilli = 60_000;
  skill.familiarity.valueMilli = 40_000;
  p.training = 'batting';
  day();
  assert.equal(skill.familiarity.valueMilli, 40_050);
  u.level = 'farm';
  p.training = 'fielding';
  day();
  assert.equal(skill.familiarity.valueMilli, 40_150);
  p.training = 'rest';
  day();
  p.training = 'fielding';
  u.injury = { occurredOn: '2026-03-31', recoverOn: '2026-04-02' };
  day();
  assert.equal(skill.familiarity.valueMilli, 40_150);
  delete u.injury;
  skill.familiarity.ceilingMilli = 40_160;
  day();
  assert.equal(skill.familiarity.valueMilli, 40_160);
  assert.equal(skill.aptitudeMilli, 60_000);
  assert.ok(c.season.games.every((g) => !g.result));
});

test('通常v3の新人野手は初期の特徴・上限を保持。補正を次世代へ累積せず旧版の乱数消費も維持', () => {
  const c = create('replacement-baseline');
  const retired = c.players.find((p) => !p.pitches.length && p.clubId === c.controlledClubId)!;
  retired.profile.birthDate = '1980-01-01';
  const key = 'batting.contactVsRight';
  const initial = retired.history[0]!.abilities[key];
  retired.abilities[key].valueMilli = 10;
  c.rules = { ...c.rules, rookieVariationMilli: 0 };
  c.season.games = [];
  c.season.dayIndex = c.season.dates.length;
  const old = structuredClone(c);
  old.pennant!.config = structuredClone(pennantV2Config);
  closeSeason(old);
  closeSeason(c);
  const recruit = c.season.recruits.find((v) => v.draft.templateId === retired.playerId)!;
  assert.equal(recruit.abilities[key].valueMilli, initial - 4000);
  assert.equal(recruit.abilities[key].ceilingMilli, retired.abilities[key].ceilingMilli);
  assert.equal(
    old.season.recruits.find((v) => v.draft.templateId === retired.playerId)!.abilities[key]
      .valueMilli,
    50000,
  );
  assert.deepEqual(c.generationRng, old.generationRng);
  assert.deepEqual(
    c.season.recruits.filter((v) => v.pitches.length),
    old.season.recruits.filter((v) => v.pitches.length),
  );
  const salaries = Object.fromEntries(
    c.players
      .filter((p) => p.clubId === c.controlledClubId && !c.season.retiringIds.includes(p.playerId))
      .map((p) => [p.playerId, p.contracts[0]!.salaryYen]),
  );
  const next = rollover(c, 2026, salaries);
  const player = next.players.find((p) => p.playerId === recruit.playerId)!;
  player.profile.birthDate = '1981-01-01';
  next.season.games = [];
  next.season.dayIndex = next.season.dates.length;
  closeSeason(next);
  assert.equal(
    next.season.recruits.find((v) => v.draft.templateId === player.playerId)!.abilities[key]
      .valueMilli,
    initial - 4000,
  );
});

test('通常v3のDHは守備範囲で加点せず、旧保存は既存評価を再現する', () => {
  const c = create('dh-evaluation');
  const p = c.players.find((v) => !v.pitches.length)!;
  const before = fieldingFit(p, 'DH', c);
  const defense = fieldingFit(p, 'CF', c);
  p.abilities['fielding.range'].valueMilli += 1000;
  assert.equal(fieldingFit(p, 'DH', c), before);
  assert.ok(fieldingFit(p, 'CF', c) > defense);
  c.pennant!.config = structuredClone(pennantV2Config);
  assert.ok(fieldingFit(p, 'DH', c) > before);
});
