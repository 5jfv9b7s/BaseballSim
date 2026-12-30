import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { scheduleStops } from '../src/reboot/annual-calendar.ts';
import { beginAdvance } from '../src/reboot/schedule.ts';
import { annualRules } from '../config/reboot/annual.ts';
import { createCareer, playDay, validateCareer } from '../src/reboot/career.ts';
import { newMarket } from '../src/reboot/market.ts';
import { loadCareer, saveCareer } from '../src/reboot/storage.ts';
import { currentDate, dateAfter } from '../src/reboot/management.ts';
import { startCycle, stage, validateCycle } from '../src/reboot/cycle.ts';
import {
  changeCamp,
  trainCamp,
  growthTotal,
  seasonAwakenings,
  recommend,
} from '../src/reboot/camp.ts';
import { eventSeason, selectStars } from '../src/reboot/events.ts';
import { seasonRecords } from '../src/reboot/records.ts';

function create(id = 'cycle', enabled = true) {
  const c = newMarket(createCareer(id, 811, 'club-h', 'pennant'));
  c.annual = structuredClone(annualRules);
  c.market!.auto = true;
  if (enabled) startCycle(c);
  return c;
}

test('日程スキップは交流戦の初戦を残し、最終戦を含める。終了した目標だけを消す', () => {
  const c = create();
  const s = c.season;
  const labels = () => scheduleStops(c).map((v) => v.label);
  const stars = ['球宴選考日まで', '球宴第1戦まで', '球宴終了まで'];
  assert.deepEqual(labels(), ['キャンプ終了まで']);
  s.dayIndex += scheduleStops(c)[0]!.days;
  assert.deepEqual(labels(), ['オープン戦終了まで']);
  s.dayIndex += scheduleStops(c)[0]!.days;

  assert.deepEqual(labels(), ['交流戦前', '交流戦後', ...stars]);
  const before = scheduleStops(c)[0]!;
  assert.equal(beginAdvance(c, before.days).targetDate, '2026-06-09');
  s.dayIndex += before.days - 1;
  assert.equal(scheduleStops(c)[0]!.days, 1);
  s.dayIndex++;
  assert.equal(currentDate(c), '2026-06-10');
  assert.deepEqual(labels(), ['交流戦後', ...stars]);
  const after = scheduleStops(c)[0]!;
  assert.equal(beginAdvance(c, after.days).targetDate, '2026-06-29');
  s.dayIndex += after.days - 1;
  assert.equal(scheduleStops(c)[0]!.days, 1);
  s.dayIndex++;
  assert.equal(currentDate(c), '2026-06-30');
  assert.deepEqual(labels(), stars);
});

test('年間行事のない旧日程も対戦カードから交流戦を判断し、短縮日程には表示しない', () => {
  const c = create('legacy-interleague', false);
  assert.deepEqual(
    scheduleStops(c).map((v) => v.label),
    ['交流戦前', '交流戦後'],
  );
  assert.deepEqual(scheduleStops(createCareer('short', 811, 'club-h')), []);
});

test('春の16試合は全12球団、球宴の前後を含む4日間は一軍・二軍とも休止', () => {
  const c = create(),
    s = c.season,
    a = s.calendar!;
  assert.equal(currentDate(c), '2026-02-01');
  assert.equal(stage(s), 'camp');
  assert.equal(a.games.length, 98);
  for (const { clubId: id } of c.clubs) {
    const games = a.games.filter((g) => g.awayClubId === id || g.homeClubId === id);
    assert.equal(games.length, 16);
    assert.equal(new Set(games.map((g) => g.date)).size, 16);
  }
  assert.deepEqual(
    a.games.filter((g) => g.event === 'stars').map((g) => g.date),
    [1, 2].map((n) => dateAfter(a.breakStart, n)),
  );
  validateCycle(c);
  s.farmGames![0]!.date = a.breakEnd;
  assert.throws(() => validateCycle(c), /重複/);
});
test('0.8.0の保存は4月開始のまま。起動後の行事の後付けを防ぐ', async () => {
  const c = create('old-calendar', false);
  await saveCareer(c, [], 0, 'auto');
  const loaded = (await loadCareer('old-calendar', 'auto', true)).career;
  assert.equal(loaded.cycle, undefined);
  assert.equal(currentDate(loaded), '2026-04-01');
  assert.equal(stage(loaded.season), 'regular');
  assert.throws(() => changeCamp(loaded, { auto: true }));
  const tomorrow = (await playDay(loaded)).career;
  assert.throws(() => startCycle(tomorrow));
});
test('重点練習の変更は自軍だけ。通常練習と元データを保持し、休養・負傷・低体力を優先', () => {
  const c = create(),
    own = c.players.filter((p) => p.clubId === c.controlledClubId);
  const [p, q, r] = own.slice(0, 3) as [
    (typeof own)[number],
    (typeof own)[number],
    (typeof own)[number],
  ];
  const id = p.playerId,
    plan = { target: 'physical.recovery', intensity: 'rest' as const };
  const next = changeCamp(c, { id, plan });
  assert.equal(c.season.calendar!.plans[id], undefined);
  assert.deepEqual(changeCamp(next, { auto: true }).season.calendar!.plans[id], recommend(p));
  assert.throws(() =>
    changeCamp(c, { id: c.players.find((x) => x.clubId !== p.clubId)!.playerId, plan }),
  );
  assert.throws(() => changeCamp(c, { id, plan: { ...plan, target: 'pitch:unknown' } }));
  const original = p.training;
  const used = new Map<string, number>();
  q.energyMilli = 1;
  next.management!.players[r.playerId]!.injury = {
    occurredOn: '2026-02-01',
    recoverOn: '2026-02-05',
  };
  trainCamp(next, used);
  for (const v of [p, q, r]) {
    assert.equal(used.has(v.playerId), false);
    assert.equal(next.season.calendar!.training[v.playerId]!.rest, 1);
  }
  assert.equal(p.training, original);
  next.season.dayIndex = 28;
  assert.throws(() => changeCamp(next, { id, plan }));
});
test('守備習熟度・個別球種は22能力の外。成長爆発でも上限超過・再抽選なし', () => {
  const c = create(),
    a = c.season.calendar!,
    rules = c.cycle!;
  c.season.dayIndex = 22;
  rules.camp.opportunity = 1;
  rules.awakening.camp.chance = 100000;
  const pitcher = c.players.find((p) => p.pitches.length)!;
  const fielder = c.players.find((p) => !p.pitches.length)!;
  const pitch = pitcher.pitches[0]!;
  for (const [p, target] of [
    [pitcher, 'pitch:' + pitch.pitchId],
    [fielder, 'position:SS'],
  ] as const) {
    a.plans[p.playerId] = { target, intensity: 'normal' };
  }
  const ability = fielder.development.positionSkills.SS.familiarity;
  ability.valueMilli = ability.ceilingMilli - 1;
  const energy = c.players.find((p) => p !== pitcher && p !== fielder)!;
  a.plans[energy.playerId] = { target: 'physical.recovery', intensity: 'hard' };
  const value = energy.abilities['physical.recovery'];
  value.valueMilli = value.ceilingMilli - 500;
  trainCamp(c, new Map());
  assert.equal(ability.valueMilli, ability.ceilingMilli);
  assert.equal(value.valueMilli, value.ceilingMilli);
  for (const p of [pitcher, fielder]) {
    const changes = a.training[p.playerId]!.changes;
    assert.ok(changes.length);
    assert.equal(growthTotal(changes), 0);
  }
  assert.equal(growthTotal(a.training[energy.playerId]!.changes), 500);
  assert.ok(a.awakenings.some((m) => m.id === energy.playerId));
  const logs = structuredClone(a.awakenings);
  a.plans[energy.playerId] = { target: 'group:batting', intensity: 'normal' };
  c.season.dayIndex++;
  trainCamp(c, new Map());
  assert.deepEqual(a.awakenings, logs);
});
test('新人・移籍覚醒はCPUと自軍で共通、移籍の待機期間と年度内の抽選回数を守る', () => {
  const c = create(),
    a = c.season.calendar!,
    cfg = c.cycle!.awakening;
  cfg.rookie.chance = 100;
  cfg.transfer.chance = 100;
  const p = c.players.find((x) => x.clubId === c.controlledClubId)!;
  const q = c.players.find((x) => x.clubId !== c.controlledClubId)!;
  p.profile.firstProYear = c.season.year;
  c.market!.log.push({
    date: a.opening,
    reason: 'trade',
    playerId: q.playerId,
    from: p.clubId,
    to: q.clubId,
    shareYen: 0,
  });
  seasonAwakenings(c, dateAfter(a.opening, cfg.transferDelay - 1));
  assert.deepEqual(a.draws, {});
  for (const n of [cfg.transferDelay, cfg.rookieDay, cfg.rookieDay, cfg.rookieDay + 1])
    seasonAwakenings(c, dateAfter(a.opening, n));
  assert.equal(a.awakenings.filter((x) => x.id === p.playerId && x.kind === 'rookie').length, 1);
  assert.equal(a.awakenings.filter((x) => x.id === q.playerId && x.kind === 'transfer').length, 1);
});
test('キャンプ途中の保存・再開で成長量と抽選が一致', async () => {
  const c = create('split-training');
  c.season.dayIndex = 21;
  await saveCareer(c, [], 0, 'auto');
  let resumed = (await loadCareer('split-training', 'auto', true)).career;
  let direct = c;
  for (let day = 0; day < 7; day++) {
    direct = (await playDay(direct)).career;
    resumed = (await playDay(resumed)).career;
  }
  assert.deepEqual(direct.season.calendar, resumed.season.calendar);
  assert.deepEqual(
    direct.players.map((p) => p.abilities),
    resumed.players.map((p) => p.abilities),
  );
  assert.deepEqual(
    direct.players.map((p) => p.training),
    c.players.map((p) => p.training),
  );
  assert.equal(stage(direct.season), 'open');
  validateCareer(resumed);
});
test('実戦でオープン戦と球宴を公式記録から隔離し、辞退の補充後も実所属・契約を維持', async () => {
  let c = create();
  while (stage(c.season) !== 'regular') c = (await playDay(c)).career;
  const service = () => c.players.reduce((s, p) => s + (p.service?.thisYear ?? 0), 0);
  assert.equal(service(), 0);
  assert.equal(seasonRecords(c.season).completedGames, 0);
  assert.equal(seasonRecords(eventSeason(c.season, 'open')).completedGames, 96);
  for (let i = 0; i < 3; i++) c = (await playDay(c)).career;
  const count = service(),
    regular = seasonRecords(c.season);
  const a = c.season.calendar!;
  c.season.dayIndex = c.season.dates.indexOf(a.breakStart);
  selectStars(c);
  const first = a.stars.find((x) => !x.withdrawn)!;
  c.management!.players[first.id]!.injury = {
    occurredOn: a.breakStart,
    recoverOn: dateAfter(a.breakEnd, 2),
  };
  selectStars(c);
  assert.ok(first.withdrawn);
  assert.ok(a.stars.some((x) => x.replaces === first.id));
  const ids = () => c.players.map((p) => [p.playerId, p.clubId, p.contracts]);
  const before = structuredClone(ids());
  for (let i = 0; i < 4; i++) c = (await playDay(c)).career;
  assert.deepEqual(ids(), before);
  assert.equal(service(), count);
  assert.deepEqual(seasonRecords(c.season), regular);
  const event = c.season.calendar!;
  assert.equal(Object.keys(event.mvp).length, 2);
  const winner = Object.values(event.mvp)[0]!;
  const s = {
    ...c.season,
    transfers: [
      {
        playerId: winner,
        date: a.opening,
        reason: 'trade' as const,
        from: 'a',
        to: 'b',
        shareYen: 0,
      },
    ],
  };
  const history = seasonRecords(eventSeason(s, 'stars'));
  assert.equal(history.completedGames, 2);
  assert.ok(history.rows.has(winner));
  assert.equal(history.rows.get(first.id)?.totals.batting?.plateAppearances ?? 0, 0);
});
