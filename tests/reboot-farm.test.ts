import { autoManageClub } from '../src/reboot/pennant-management.ts';
import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { farmConfig } from '../config/reboot/farm.ts';
import { pennantV5Config } from '../config/reboot/pennant.ts';
import { createCareer, playDay, validateCareer } from '../src/reboot/career.ts';
import { allGames, competitionView } from '../src/reboot/competition.ts';
import {
  checkAppearances,
  experiencePriority,
  farmLines,
  pitchLoad,
  promotionBonus,
} from '../src/reboot/farm.ts';
import { formationDraft, commitFormation, selectTeam } from '../src/reboot/management.ts';
import { recordIndex, performanceSeries, annualRecords } from '../src/reboot/records.ts';
import { teamRecords } from '../src/reboot/team-records.ts';
import { scheduleBoard } from '../src/reboot/schedule.ts';
import { loadCareer, saveCareer, readGame } from '../src/reboot/storage.ts';
import { workload } from '../src/reboot/substitutions.ts';

const make = (id: string) => createCareer('farm-test-' + id, 20261224, 'club-h', 'pennant');

test('同一暦に一軍143・二軍120。二軍は同一リーグ各24、主催60、重複なし', () => {
  const c = make('schedule');
  const s = c.season;
  assert.equal(s.games.length, 858);
  assert.equal(s.farmGames!.length, 720);
  assert.equal(new Set(allGames(s).map((g) => g.gameId)).size, 1578);
  for (const club of c.clubs) {
    const games = s.farmGames!.filter((g) => [g.awayClubId, g.homeClubId].includes(club.clubId));
    assert.equal(games.length, 120);
    assert.equal(new Set(games.map((g) => g.date)).size, 120);
    assert.ok(games.every((g) => s.dates.includes(g.date)));
    for (const b of c.clubs) {
      const expected = club !== b && club.leagueId === b.leagueId ? 12 : 0;
      assert.equal(
        games.filter((g) => g.homeClubId === club.clubId && g.awayClubId === b.clubId).length,
        expected,
      );
    }
  }
  s.farmGames!.pop();
  assert.throws(() => validateCareer(c), /日程/);
});
test('昇格評価は少数打数・少数アウトを縮小し、二軍選考は同じ選手なら実戦不足を優先', () => {
  const c = make('rates');
  const p = c.players.find((p) => !p.pitches.length)!;
  const sample = { games: 1, pa: 1, ab: 1, hits: 1, outs: 1, earned: 0, pitches: 4, strikeouts: 1 };
  const full = { ...sample, pa: 150, ab: 150, hits: 70, outs: 150 };
  for (const pitcher of [true, false]) {
    assert.equal(promotionBonus(undefined, pitcher, farmConfig), 0);
    assert.ok(promotionBonus(sample, pitcher, farmConfig) > 0);
    assert.ok(
      promotionBonus(sample, pitcher, farmConfig) < promotionBonus(full, pitcher, farmConfig) / 20,
    );
    assert.ok(promotionBonus(full, pitcher, farmConfig) < farmConfig.promotionCapMilli);
    assert.ok(promotionBonus({ ...full, hits: 0, earned: 80 }, pitcher, farmConfig) < 0);
  }
  assert.ok(
    experiencePriority(p, new Map(), farmConfig) >
      experiencePriority(p, new Map([[p.playerId, full]]), farmConfig),
  );
  assert.ok(pitchLoad(10, farmConfig) < pitchLoad(60, farmConfig));
});
test('自軍手動登録と待機日を維持。怪我人は除外し、一軍と二軍のベンチも重ならない', () => {
  const c = make('manual'),
    id = c.controlledClubId,
    d = formationDraft(c);
  const active = d.firstIds.find(
    (i) =>
      !d.lineup.some((s) => s.playerId === i) &&
      !c.players.find((p) => p.playerId === i)!.pitches.length,
  )!;
  const reserve = c.players.find(
    (p) => p.clubId === id && !p.pitches.length && !d.firstIds.includes(p.playerId),
  )!;
  d.firstIds = d.firstIds.filter((i) => i !== active).concat(reserve.playerId);
  d.pins[active] = 'farm';
  d.pins[reserve.playerId] = 'first';
  const next = commitFormation(c, d);
  const date = c.season.dates[0]!;
  const farmArm = selectTeam(next, id, date, 'farm').starterId;
  next.management!.players[farmArm]!.injury = { occurredOn: date, recoverOn: '2026-04-12' };
  const a = selectTeam(next, id, date),
    b = selectTeam(next, id, date, 'farm');
  assert.ok(!b.benchIds.includes(farmArm));
  assert.ok(!b.benchIds.some((i) => a.benchIds.includes(i)));
  assert.equal(next.management!.players[active]!.eligibleOn, '2026-04-11');
  const actual = formationDraft(next);
  assert.deepEqual(
    { ...actual, firstIds: actual.firstIds.sort() },
    { ...d, firstIds: d.firstIds.sort() },
  );
});
test('両軍12試合の出場・負荷・習熟・記録を照合。両軍を一括保存して復元し、原記録を読み分ける', async () => {
  const before = make('day');
  const own = before.controlledClubId;
  const config = before.pennant!.config;
  assert.equal(config.version, 'reboot-pennant-v6');
  config.injuryBaseChance = 0;
  config.injuryFatigueChance = 0;
  for (const p of before.players.filter((p) => p.clubId === own && !p.pitches.length))
    p.training = 'fielding';
  const { career: c, blocks } = await playDay(before);
  assert.equal(blocks.length, 12);
  assert.equal(before.season.dayIndex, 0);
  assert.ok(!allGames(before.season).some((g) => g.result));
  assert.equal(c.season.dayIndex, 1);
  assert.deepEqual(formationDraft(c), formationDraft(before));
  checkAppearances(c, blocks);
  assert.throws(() => checkAppearances(c, [blocks[0]!, blocks[0]!]), /同一選手/);
  const farm = competitionView(c, 'farm');
  const saved = await saveCareer(c, blocks, 0, 'auto');
  const loaded = (await loadCareer(c.careerId, 'auto')).career;
  assert.deepEqual(loaded, saved.career);
  assert.equal(allGames(loaded.season).filter((g) => g.recordRef).length, 12);
  assert.ok(allGames(c.season).every((g) => !g.recordRef));
  const recent = farmLines(loaded.season, config.farm).recent;
  const m = c.management!;
  for (const level of ['first', 'farm'] as const) {
    const view = competitionView(loaded, level);
    assert.equal(scheduleBoard(view).completedGames, 6);
    const team = teamRecords(view, 2026);
    assert.equal(team.length, 12);
    assert.ok(team.every((t) => t.games === 1));
    const game = view.season.games.find(
      (g) => g.result && [g.homeClubId, g.awayClubId].includes(own),
    )!;
    const raw = await readGame(loaded, game.gameId);
    assert.equal(raw.competition ?? 'first', level);
    assert.deepEqual(raw.result, game.result);
    assert.ok(raw.fielders);
    const side = game.homeClubId === own ? 'home' : 'away';
    const lineup = raw.fixture.teams[side].lineup;
    const t = team.find((t) => t.club.clubId === own)!;
    assert.equal(t.runs, game.result!.score[side]);
    assert.equal(t.earned, game.result!.teamStats![side].earnedRuns);
    const starter = raw.selection!.teams[side].starterId;
    if (level === 'first')
      assert.equal(m.clubs[own]!.rotationCursor, raw.selection!.teams[side].rotationNext);
    const pitches = raw.state.pitcherPitchCounts[starter]!;
    assert.equal(m.players[starter]!.recentPitches, pitches);
    assert.equal(m.players[starter]!.lastPitchedOn, game.date);
    if (level === 'farm') assert.equal(recent.get(starter)!.pitches, pitches);
    const loads = workload(blocks);
    const id = lineup[0]!.playerId;
    assert.equal(m.players[id]!.level, level);
    assert.equal(m.players[id]!.conditionSamples.length, 1);
    assert.equal(performanceSeries(view, id, 2026).length, 1);
    assert.equal(performanceSeries(level === 'farm' ? c : farm, id, 2026).length, 0);
    const b = raw.result!.batting.find((b) => b.playerId === id)!;
    assert.equal(annualRecords(view, id)[0]!.totals.batting!.plateAppearances, b.plateAppearances);
    if (level === 'farm') assert.equal(recent.get(id)!.pa, b.plateAppearances);
    for (const pid of [id, starter]) {
      const p = before.players.find((p) => p.playerId === pid)!,
        after = c.players.find((p) => p.playerId === pid)!;
      const used: number =
        pid === starter
          ? Math.round((c.rules.energyUseMilli * pitchLoad(pitches, config.farm)) / 1000) +
            pitches * c.rules.pitchEnergyUseMilli
          : Math.round((config.batterEnergyUseMilli * loads.get(id)!) / 1000);
      assert.equal(
        after.energyMilli,
        Math.min(
          100000,
          p.energyMilli -
            used +
            Math.round(
              c.rules.dailyRecoveryMilli *
                (0.5 + p.abilities['physical.recovery'].valueMilli / 120000),
            ),
        ),
      );
      assert.equal(
        after.fatigueMilli,
        Math.max(0, p.fatigueMilli + Math.floor(used / 3) - c.rules.dailyFatigueRecoveryMilli),
      );
    }
    for (const slot of lineup) {
      if (slot.position === 'DH') continue;
      const old = before.players.find((p) => p.playerId === slot.playerId)!.development
        .positionSkills[slot.position];
      const line = raw.result!.fielding!.find(
        (f) => f.position === slot.position && f.playerId === slot.playerId,
      );
      const actual = c.players.find((p) => p.playerId === slot.playerId)!.development
        .positionSkills[slot.position];
      const gain = Math.round(
        ((m.config.familiarityGainMilli +
          Math.round((m.config.familiarityAptitudeWeightMilli * old.aptitudeMilli) / 120000)) *
          (line?.fieldingOuts ?? 0)) /
          raw.fielders.settings.regulationOuts,
      );
      assert.equal(
        actual.familiarity.valueMilli,
        Math.min(old.familiarity.ceilingMilli, old.familiarity.valueMilli + gain),
      );
    }
    assert.equal(recordIndex(view).career.get(id)!.totals.batting!.hits, b.hits);
  }
  const resumed = await playDay(loaded);
  const unsaved = await playDay(c);
  assert.deepEqual(resumed.blocks, unsaved.blocks);
});
test('v5の実保存は旧モデルのまま再開し、二軍を追加しない', async () => {
  const c = createCareer('old-farm', 20261224, 'club-h', 'pennant', pennantV5Config);
  await saveCareer(c, [], 0, 'auto');
  const loaded = (await loadCareer(c.careerId, 'auto')).career;
  assert.equal(loaded.pennant!.config.version, 'reboot-pennant-v5');
  assert.ok(!('farmGames' in loaded.season));
  const day = await playDay(loaded);
  assert.equal(day.blocks.length, 6);
  assert.ok(day.blocks.every((b) => !b.record.competition));
});

// 発生率と成長抽選をテスト用に固定して、日次処理の重複を検出する。
test('成長は実戦負荷か練習の1回分。負傷の対象は両軍の実出場者のみ', async () => {
  const c = make('gain');
  const cfg = c.pennant!.config;
  assert.equal(cfg.version, 'reboot-pennant-v6');
  cfg.injuryBaseChance = 1;
  cfg.injuryFatigueChance = 0;
  c.rules = { ...c.rules, growthChanceMinimum: 1, growthChanceAmbitionWeight: 0 };
  const own = c.players.filter((p) => p.clubId === c.controlledClubId && !p.pitches.length);
  for (const p of own) {
    p.training = 'fielding';
    p.growthPeaks.technique = 50;
  }
  const { career: next, blocks } = await playDay(c);
  const loads = workload(blocks);
  const injured = next.pennant!.injuries.map((i) => i.playerId);
  assert.equal(new Set(injured).size, injured.length);
  assert.ok(injured.every((id) => loads.has(id)));
  const verified = new Set<string>();
  for (const p of own) {
    const id = p.playerId,
      load = loads.get(id) ?? 0;
    const after = next.players.find((q) => q.playerId === id)!;
    if (load === 1000) assert.ok(injured.includes(id));
    if (!load) assert.ok(!injured.includes(id));
    const skill = p.abilities['fielding.range'];
    const base = cfg.annualGrowthBudgetMilli / c.season.dates.length;
    const gain = Math.round(
      base *
        (1 + (load * cfg.farm.gameGrowthBonusPermille) / 1_000_000) *
        (0.5 + p.development.growthProfile.talentMilli / 120000) *
        1.5,
    );
    assert.equal(
      after.abilities['fielding.range'].valueMilli,
      Math.min(skill.ceilingMilli, skill.valueMilli + gain),
    );
    verified.add(load ? c.management!.players[id]!.level : 'practice');
  }
  assert.equal(verified.size, 3);
});

test('登録自動化ONの欠員補充は同能力なら二軍の確定成績を評価し、二軍固定は優先する', async () => {
  const original = make('promotion');
  const { career: c } = await playDay(original);
  const club = c.controlledClubId;
  const farmGame = c.season.farmGames!.find(
    (g) => g.result && [g.homeClubId, g.awayClubId].includes(club),
  )!;
  const d = formationDraft(c);
  d.autoRegister = true;
  const out = d.firstIds.find(
    (id) =>
      !d.lineup.some((s) => s.playerId === id) &&
      !c.players.find((p) => p.playerId === id)!.pitches.length,
  )!;
  d.firstIds = d.firstIds.filter((id) => id !== out);
  const candidates = c.players.filter(
    (p) => p.clubId === club && farmGame.result!.batting.some((b) => b.playerId === p.playerId),
  );
  const [one, two, locked] = candidates;
  assert.ok(one && two && locked);
  for (const p of c.players.filter((p) => p.clubId === club && !d.firstIds.includes(p.playerId)))
    d.pins[p.playerId] = p === one || p === two ? 'auto' : 'farm';
  for (const p of [one, two, locked]) {
    p.abilities = structuredClone(one.abilities);
    p.battingHand = one.battingHand;
  }
  for (const best of [one, two]) {
    const next = structuredClone(commitFormation(c, d));
    const game = next.season.farmGames!.find((g) => g.gameId === farmGame.gameId)!;
    for (const line of game.result!.batting) {
      // 昇格候補の打率だけを入れ替え、二軍固定の選手に最大値を与える。
      line.atBats = 5;
      line.hits = line.playerId === locked.playerId ? 5 : line.playerId === best.playerId ? 3 : 0;
    }
    autoManageClub(next, club);
    assert.equal(next.management!.players[best.playerId]!.level, 'first');
    assert.equal(next.management!.players[locked.playerId]!.level, 'farm');
    assert.equal(next.management!.players[out]!.level, 'farm');
  }
});
