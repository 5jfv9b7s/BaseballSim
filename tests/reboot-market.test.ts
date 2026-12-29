import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCareer, playDay, validateCareer } from '../src/reboot/career.ts';
import { marketRules } from '../config/reboot/market.ts';
import { members, move, fix, share, salary } from '../src/reboot/transfers.ts';
import { attemptTrade, evaluate } from '../src/reboot/trade.ts';
import { seasonRecords } from '../src/reboot/records.ts';
import { teamRecords } from '../src/reboot/team-records.ts';
import { discover, internationalPool, marketDate, offer } from '../src/reboot/scouting.ts';
import { formationDraft, validateFormation } from '../src/reboot/management.ts';
import { rights, registrationDay } from '../src/reboot/service.ts';
import { startOffseason, autoOffseason, retained } from '../src/reboot/draft.ts';
import {
  startWinter,
  bidFA,
  settleFA,
  unprotected,
  protectable,
  limit,
  compensation,
  nextRoster,
  negotiateSalary,
  finishRenewals,
  headroom,
} from '../src/reboot/winter.ts';
import { command } from '../src/reboot/market.ts';
import { saveCareer, loadCareer } from '../src/reboot/storage.ts';
import { budget } from '../src/reboot/transfers.ts';
import type { Declaration } from '../src/reboot/market-types.ts';
import { selectTeam, currentDate } from '../src/reboot/management.ts';
import { winterDates } from '../src/reboot/service.ts';
import { onDate, closeMarketDay, newMarket } from '../src/reboot/market.ts';

function initial() {
  const c = createCareer('market', 71711, 'club-h', 'pennant');
  c.market = {
    rules: structuredClone(marketRules),
    auto: false,
    flags: {},
    log: [],
    history: [],
    attempts: [],
    overseas: [],
    known: [],
    offers: [],
  };
  return c;
}
test('複数選手と金銭を同日に交換。移籍前の出場を旧球団に残し再抽選しない', async () => {
  const c = (await playDay(initial())).career;
  const a = c.clubs.find((t) => t.clubId === c.controlledClubId)!,
    b = c.clubs.find((t) => t !== a)!;
  const pair = (t: typeof a) => [t.lineup[0]!.playerId, t.pitcherIds[0]!];
  const tr = { other: b.clubId, send: pair(a), receive: pair(b), cashYen: 2500000 };
  const before = structuredClone(c);
  const sum = a.cashYen + b.cashYen;
  const p = members(c, a.clubId).find((p) => p.playerId === tr.send[0])!;
  const days = share(2026, '2026-04-02', salary(p));
  assert.ok(days > 0 && days < salary(p));
  assert.ok(evaluate(c, a.clubId, tr).chance > 0);
  attemptTrade(c, a.clubId, tr, true);
  validateCareer(c);
  assert.equal(a.cashYen + b.cashYen, sum);
  assert.equal(p.clubId, b.clubId);
  assert.equal(c.market!.log.length, 4);
  assert.throws(() => attemptTrade(c, a.clubId, tr));
  const stats = (x: typeof c) =>
    teamRecords(x, 2026).map(({ club, ...totals }) => ({ ...totals, id: club.clubId }));
  assert.deepEqual(stats(c), stats(before));
  const after = (await playDay(c)).career;
  const row = seasonRecords(after.season).rows.get(p.playerId)!;
  assert.equal(
    row.byClub![a.clubId]!.batting!.plateAppearances,
    seasonRecords(before.season).rows.get(p.playerId)!.totals.batting!.plateAppearances,
  );
  assert.equal(
    row.totals.batting!.plateAppearances,
    Object.values(row.byClub!).reduce((n, v) => n + (v.batting?.plateAppearances ?? 0), 0),
  );
});
test('自由契約からの復帰で同一人物・能力・契約と怪我を保持', () => {
  const c = initial(),
    id = c.controlledClubId,
    p = members(c, id).find((p) => p.pitches.length)!;
  const data = structuredClone(p.abilities);
  const injury = { occurredOn: '2026-04-01', recoverOn: '2026-04-10' };
  c.management!.players[p.playerId]!.injury = { ...injury };
  const old = structuredClone(p.contracts[0]);
  move(c, p, null, 'release');
  fix(c, [id]);
  move(c, p, id, 'free', { salaryYen: 900000, bonusYen: 100000, years: 2 });
  fix(c, [id]);
  validateCareer(c);
  assert.equal(c.players.filter((q) => q.playerId === p.playerId).length, 1);
  assert.equal(p.deal?.years, 2);
  assert.equal(p.contracts.at(-1)?.bonusYen, 100000);
  assert.equal(p.contracts.at(-1)?.throughYear, 2027);
  assert.equal(p.memberships.length, 2);
  assert.deepEqual(p.abilities, data);
  assert.deepEqual(c.management!.players[p.playerId]!.injury, injury);
  assert.deepEqual(p.contracts[0], old);
});

test('調査完了前は獲得不可、強い提示で獲得し、登録上限と資格公示翌年を区別', () => {
  const c = initial(),
    m = c.market!,
    own = c.controlledClubId;
  m.overseas = internationalPool(c);
  const p = m.overseas[0]!,
    terms = { years: 2, salaryYen: p.askingYen * 2, bonusYen: 0 };
  discover(c, { nation: p.profile.birthplace.countryCode });
  assert.throws(() => offer(c, p.playerId, terms));
  const cut = members(c, own).find((q) => q.pitches.length)!;
  move(c, cut, null, 'release');
  fix(c, [own]);
  c.season.dayIndex = 7;
  marketDate(c);
  offer(c, p.playerId, terms);
  c.season.dayIndex = 9;
  marketDate(c);
  assert.equal(p.clubId, own);
  validateCareer(c);
  const d = formationDraft(c);
  const six = members(c, own)
    .filter((x) => d.firstIds.includes(x.playerId))
    .slice(0, 6);
  for (const x of six) x.foreign = true;
  assert.throws(() => validateFormation(c, own, d), /外国人/);
  const first = six[0]!;
  first.service = { days: 8 * 145 - 1, thisYear: 0, loyalty: 0, exercises: 0 };
  registrationDay(c);
  assert.equal(rights(c, first).left, 0);
  assert.equal(first.exemptYear, 2027);
});

function winterCase(outgoing = false) {
  const current = initial();
  current.season.phase = 'offseason';
  startOffseason(current);
  const c = autoOffseason(current);
  startWinter(c);
  const own = c.controlledClubId,
    other = c.clubs.find((t) => t.clubId !== own)!.clubId;
  const [from, to] = outgoing ? ([own, other] as const) : ([other, own] as const);
  const p = retained(c, from).find((v) => v.pitches.length)!;
  p.service = { days: 1160, thisYear: 145, exercises: 0, loyalty: 0 };
  const d: Declaration = { id: p.playerId, from, rank: 'A', salary: salary(p), repeat: false };
  const w = c.market!.winter!;
  w.declarations.push(d);
  const terms = { salaryYen: d.salary, years: 2, bonusYen: 5000000 };
  assert.ok(nextRoster(c, to).length < 70);
  return { c, w, p, d, from, to, terms };
}
test('FA公示後に提示して28人の保護名簿を保存・再開。二重選択を拒否', async () => {
  const { c, p, d, to, terms } = winterCase();
  bidFA(c, d.id, terms);
  settleFA(c);
  const list = c.market!.winter!.pending!.protected;
  assert.equal(new Set(list).size, 28);
  assert.equal(p.clubId, d.from);
  await saveCareer(c, [], 0, 'auto');
  const { career } = await loadCareer(c.careerId, 'auto');
  assert.deepEqual(career.market!.winter, c.market!.winter);
  assert.throws(
    () => command(career, { kind: 'protect', ids: list.map(() => list[0]!) }),
    /プロテクト/,
  );
  const edited = protectable(c, d, to)
    .slice(1, 29)
    .map((q) => q.playerId);
  const after = command(career, { kind: 'protect', ids: edited });
  const w = after.market!.winter!;
  assert.ok(w.done);
  assert.equal(w.destinations[d.id], to);
  assert.equal(w.terms[d.id]?.years, 2);
  assert.ok(!edited.includes(w.declarations[0]!.compensation ?? ''));
  assert.equal(after.players.find((v) => v.playerId === d.id)!.service!.days, 0);
});
test('FA流出の人的・金銭補償、再行使の減額、上限例外とCランク', () => {
  for (const human of [true, false]) {
    const { c, w, d, from, to, terms } = winterCase(true);
    const cash = c.clubs.find((t) => t.clubId === from)!.cashYen;
    w.pending = {
      offer: { ...terms, club: to, id: d.id },
      protected: protectable(c, d, to)
        .slice(0, 28)
        .map((q) => q.playerId),
    };
    const choice = unprotected(c)[0]!.playerId;
    assert.throws(() => settleFA(c, w.pending!.protected[0]!), /対象外/);
    settleFA(c, human ? choice : null);
    assert.equal(w.destinations[choice], human ? from : undefined);
    assert.equal(c.clubs.find((t) => t.clubId === from)!.cashYen - cash, human ? 500000 : 800000);
    assert.equal(
      compensation(c, { ...d, rank: 'B', repeat: true }, human),
      human ? 200000 : 300000,
    );
    assert.equal(compensation(c, { ...d, rank: 'C' }, human), 0);
    for (const [n, cap] of [
      [20, 2],
      [21, 3],
      [31, 4],
      [41, 5],
    ] as const) {
      w.declarations = Array.from({ length: n }, () => d);
      assert.equal(limit(c), cap);
    }
  }
});
test('契約更改の再交渉・不成立・複数年負担と自動更改予算', () => {
  const { c, w, from } = winterCase(true);
  w.declarations = [];
  settleFA(c);
  const [a, b] = retained(c, from);
  const low = { salaryYen: 500000, years: 1, bonusYen: 0 };
  for (let i = 0; i < 3; i++) negotiateSalary(c, a!.playerId, low);
  assert.throws(() => negotiateSalary(c, a!.playerId, low), /手動交渉/);
  const room = headroom(c, from);
  negotiateSalary(c, b!.playerId, { ...low, salaryYen: 1200000, years: 3 });
  assert.equal(headroom(c, from), room - 3100000);
  assert.throws(() => negotiateSalary(c, b!.playerId, low), /契約済/);
  finishRenewals(c);
  assert.equal(w.terms[b!.playerId]!.years, 3);
  assert.ok(w.terms[a!.playerId]);
  assert.ok(c.clubs.every((t) => headroom(c, t.clubId) >= 0));
});
test('同条件は並べ替えや復元後も再抽選不可。金銭のみ対価、放出不可と提示中の枠を検査', async () => {
  const c = initial(),
    own = c.controlledClubId,
    other = c.clubs.find((t) => t.clubId !== own)!.clubId;
  const pair = (id: string) =>
    members(c, id)
      .filter((p) => p.pitches.length)
      .slice(0, 2)
      .map((p) => p.playerId);
  const trade = { other, send: pair(own), receive: pair(other), cashYen: -20000000 };
  assert.equal(evaluate(c, own, trade).chance, 0);
  c.careerId = 'replay-trade';
  const rejected = command(c, { kind: 'trade', trade });
  await saveCareer(rejected, [], 0, 'manual');
  const { career } = await loadCareer(c.careerId, 'manual');
  assert.throws(
    () => command(career, { kind: 'trade', trade: { ...trade, send: [...trade.send].reverse() } }),
    /交渉済/,
  );
  const id = trade.send[0]!;
  const single = { other, send: [id], receive: [], cashYen: -1000000 };
  assert.throws(() => evaluate(c, own, single), /支配下/);
  const cut = members(c, other).find((q) => q.pitches.length)!;
  move(c, cut, null, 'release');
  fix(c, [other]);
  c.market!.offers.push({
    id: cut.playerId,
    club: other,
    date: '2026-04-03',
    years: 1,
    salaryYen: 1000000,
    bonusYen: 0,
  });
  assert.throws(() => evaluate(c, own, single), /支配下/);
  c.market!.offers = [];
  const blocked = command(c, { kind: 'policy', id, value: 'block' });
  assert.throws(() => evaluate(blocked, own, single), /放出不可/);
  const before = budget(c, own).cash;
  attemptTrade(c, own, single, true);
  assert.equal(budget(c, own).cash - before, 1000000 + share(2026, '2026-04-01', 1000000));
  validateCareer(c);
});

test('投打配分制限なしで5人登録・当日4人。免除年の選手は枠外', () => {
  const c = initial(),
    id = c.controlledClubId;
  const date = currentDate(c);
  const selected = selectTeam(c, id, date);
  const ids = selected.lineup.slice(0, 5).map((s) => s.playerId);
  const foreign = members(c, id).filter((p) => ids.includes(p.playerId));
  assert.equal(foreign.length, 5);
  for (const p of foreign) p.foreign = true;
  validateFormation(c, id, formationDraft(c));
  const game = selectTeam(c, id, date);
  assert.equal(game.benchIds.filter((q) => ids.includes(q)).length, 4);
  assert.equal(new Set(game.lineup.map((x) => x.playerId)).size, 9);
  assert.ok(game.lineup.every((x) => game.benchIds.includes(x.playerId)));
  foreign[0]!.exemptYear = c.season.year;
  assert.equal(selectTeam(c, id, date).benchIds.filter((q) => ids.includes(q)).length, 5);
});
test('一軍日数の年上限と7年・8年・9年・再取得4年、宣言日程', () => {
  const c = initial();
  const p = members(c, c.controlledClubId).find(
    (q) => c.management!.players[q.playerId]!.level === 'first',
  )!;
  p.service = { days: 145 * 7, thisYear: 145, exercises: 0, loyalty: 0 };
  registrationDay(c);
  assert.equal(rights(c, p).left, 145);
  p.draft = { ...p.draft, origin: 'draft', year: 2024 };
  p.profile.background = 'university';
  assert.equal(rights(c, p).left, 0);
  assert.equal(rights(c, p).overseas, false);
  p.service.days = 145 * 9;
  assert.ok(rights(c, p).overseas);
  p.service.days = 0;
  p.service.exercises++;
  assert.equal(rights(c, p).left, 145 * 4);
  assert.deepEqual(winterDates(c), {
    declareBy: '2026-12-09',
    notice: '2026-12-10',
    open: '2026-12-11',
    close: '2026-12-15',
    renew: '2027-01-31',
  });
});
test('トレード回答期限と7月31日で停止し、最終日の契約回答を確定。旧保存は補強を追加しない', async () => {
  const c = initial(),
    own = c.controlledClubId;
  c.market!.proposal = {
    trade: {
      other: c.clubs.find((q) => q.clubId !== own)!.clubId,
      send: [],
      receive: [],
      cashYen: 0,
    },
    expires: '2026-04-07',
    counter: false,
  };
  c.season.dayIndex = 6;
  onDate(c);
  assert.match(c.market!.interrupt!, /回答期限/);
  c.season.dayIndex = c.season.dates.indexOf('2026-07-31');
  onDate(c);
  assert.match(c.market!.interrupt!, /最終日/);
  const p = members(c, own).find((p) => p.pitches.length)!;
  move(c, p, null, 'release');
  fix(c, [own]);
  offer(c, p.playerId, { salaryYen: 4000000, years: 1, bonusYen: 0 });
  closeMarketDay(c);
  assert.equal(c.market!.offers.length, 0);
  assert.equal(p.clubId, own);
  c.season.dayIndex++;
  assert.throws(() => discover(c, {}));
  const old = createCareer('old-without-market', 1029, 'club-h', 'pennant');
  await saveCareer(old, [], 0, 'auto');
  const { career } = await loadCareer(old.careerId, 'auto');
  assert.equal(career.market, undefined);
  assert.throws(() => command(career, { kind: 'auto', enabled: true }));
  const opted = newMarket(career);
  assert.ok(opted.market);
});

test('同日の自由契約選手の再契約で、本人を海外候補として再度獲得しない', () => {
  const c = initial(),
    m = c.market!,
    id = c.controlledClubId;
  m.auto = true;
  m.rules.pay.accept = 0;
  m.rules.fa.move = 1;
  const free = members(c, id)
    .filter((p) => p.pitches.length && c.management!.players[p.playerId]!.level === 'farm')
    .slice(0, 2);
  assert.equal(free.length, 2);
  for (const p of free) move(c, p, null, 'release');
  fix(c, [id]);
  assert.equal(m.overseas.length, 0);
  marketDate(c);
  assert.equal(m.log.filter((v) => v.reason === 'free').length, 1);
  assert.equal(m.log.filter((v) => v.reason === 'foreign').length, 0);
  assert.equal(free.filter((p) => p.clubId === id).length, 1);
  assert.equal(new Set(c.players.map((p) => p.playerId)).size, c.players.length);
  validateCareer(c);
});
