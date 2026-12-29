import type { Career, CareerPlayer } from './types.ts';
import type { Terms, Reason, Movement } from './market-types.ts';
import { winterDates } from './service.ts';
import { ensure, integer } from '../engine/validation.ts';
import { canField, playingStrength, potential } from './draft.ts';
import { repair } from './draft-roster.ts';
import { usagePlayer, currentDate, validateFormation, formationDraft } from './management.ts';
import { recordIndex } from './records.ts';
import { ageOn } from './age.ts';

export const salary = (p: CareerPlayer) => p.contracts.at(-1)!.salaryYen;
export const members = (c: Career, id: string) => c.players.filter((p) => p.clubId === id);
export const club = (c: Career, id: string) => {
  const t = c.clubs.find((t) => t.clubId === id);
  ensure(t, '球団が存在しません。');
  return t;
};
export const player = (c: Career, id: string) => {
  const t = c.players.find((t) => t.playerId === id);
  ensure(t, '選手が存在しません。');
  return t;
};
export function note(c: Career, text: string, stop = false) {
  const dates = c.season.phase === 'offseason' ? winterDates(c) : undefined;
  const w = c.market!.winter;
  const date = dates
    ? w?.done
      ? dates.renew
      : w?.cursor
        ? dates.close
        : dates.open
    : currentDate(c);
  c.market!.history.push({ date, text });
  if (stop && !c.market!.auto) c.market!.interrupt = text;
}
export const guaranteed = (p: CareerPlayer, year: number) =>
  !!p.deal && p.deal.year + p.deal.years > year;
export function checkTerms(c: Career, t: Terms) {
  const cfg = c.market!.rules.pay;
  integer(t.salaryYen, cfg.min, Number.MAX_SAFE_INTEGER, '年俸');
  integer(t.years, 1, cfg.maxYears, '契約年数');
  integer(t.bonusYen, 0, Number.MAX_SAFE_INTEGER, '契約金');
  ensure(Number.isSafeInteger(t.salaryYen * t.years + t.bonusYen), '契約総額が大きすぎます。');
}
export const volume = (t: Terms) => t.salaryYen * t.years + t.bonusYen;
export function reserved(p: CareerPlayer, year: number) {
  return p.deal ? Math.max(0, p.deal.year + p.deal.years - year - 1) * p.deal.salaryYen : 0;
}
export function budget(c: Career, id: string) {
  const cash = club(c, id).cashYen,
    year = c.season.year;
  const paid = c.transactions
    .filter((x) => x.clubId === id && x.year === year && x.amountYen < 0)
    .reduce((s, x) => s - x.amountYen, 0);
  const locked = members(c, id).reduce((s, p) => s + reserved(p, year), 0);
  const pending =
    c.market?.offers.filter((b) => b.club === id).reduce((s, b) => s + volume(b), 0) ?? 0;
  return { cash, paid, locked, pending, available: cash - locked - pending };
}
export function post(
  c: Career,
  id: string,
  amount: number,
  kind: Career['transactions'][number]['kind'],
) {
  if (!amount) return;
  const t = club(c, id);
  integer(t.cashYen + amount, 0, Number.MAX_SAFE_INTEGER, '移籍後の現金');
  t.cashYen += amount;
  c.transactions.push({ clubId: id, year: c.season.year, kind, amountYen: amount });
}
// 開幕一括払い済みの年俸。移籍日から11月末までの負担を新球団から旧球団へ移す。
export function share(year: number, date: string, pay: number) {
  const end = Date.parse(year + '-12-01');
  return Math.round(pay * ((end - Date.parse(date)) / (end - Date.parse(year + '-02-01'))));
}
export function assessment(c: Career, p: CareerPlayer) {
  const cfg = c.market!.rules.pay;
  const t = recordIndex(c).seasons.get(c.season.year)?.rows.get(p.playerId)?.totals;
  const b = t?.batting,
    a = t?.pitching;
  const use = Math.min(1, (b?.plateAppearances ?? 0) / cfg.pa + (a?.outsRecorded ?? 0) / cfg.outs);
  const result =
    ((b?.hits ?? 0) / cfg.pa) * cfg.hit + ((a?.strikeouts ?? 0) / cfg.outs) * cfg.strikeout;
  const old = salary(p);
  const round = (n: number) => Math.max(cfg.min, Math.round(n / cfg.increment) * cfg.increment);
  const f = c.balance?.finance;
  let recommended = round(old * (1 - cfg.cut + use * cfg.raise + result));
  if (f) {
    const skill = Math.max(0, playingStrength(c, p) - f.skillReference) * f.skillStep;
    const age = ageOn(p, currentDate(c));
    const ageFactor = 1 - Math.min(f.ageDiscount, Math.max(0, age - f.ageStart) * f.veteranRate);
    const output = p.pitches.length
      ? (a?.strikeouts ?? 0) * f.so +
        (a?.saves ?? 0) * f.save +
        (a?.holds ?? 0) * f.hold +
        (((a?.outsRecorded ?? 0) * f.expectedEra) / 27 - (a?.earnedRuns ?? 0)) * f.runPrevented
      : b
        ? (b.hits + b.doubles + 2 * b.triples + 3 * b.homeRuns) * f.totalBase +
          (b.runs + b.runsBattedIn) * f.run +
          b.walks * f.walk
        : 0;
    const target = f.base + skill * ageFactor + use * f.work + output;
    recommended = round(
      Math.max(old * cfg.minimumRatio, old * f.continuity + target * (1 - f.continuity)),
    );
  }
  return {
    old,
    recommended,
    wish: round(recommended * (1 + cfg.hope * use)),
    reason:
      (f ? '前年年俸・実力・年齢・貢献度 ／ ' : '') +
      (p.pitches.length
        ? (a?.outsRecorded ?? 0) + 'アウト・' + (a?.strikeouts ?? 0) + '奪三振'
        : (b?.plateAppearances ?? 0) + '打席・' + (b?.hits ?? 0) + '安打'),
  };
}
export function vacancyTarget(c: Career, roster: CareerPlayer[], id: string) {
  const r = c.market!.rules.release;
  const need = roster.filter(
    (p) =>
      !guaranteed(p, c.season.year + 1) &&
      ((playingStrength(c, p) + potential(p) * r.upside < r.weak &&
        ageOn(p, currentDate(c)) >= r.old) ||
        (salary(p) > r.expensive && playingStrength(c, p) < r.weak)),
  ).length;
  const thin = new Set(
    roster
      .filter(
        (p) =>
          roster.filter((q) => q.profile.primaryPosition === p.profile.primaryPosition).length <
          r.thin,
      )
      .map((p) => p.profile.primaryPosition),
  ).size;
  return Math.min(
    r.maxVacancies,
    r.minVacancies + need + Number(thin > 0) + Number(club(c, id).cashYen < r.lowCash),
  );
}
export function logMove(
  c: Career,
  p: CareerPlayer,
  from: string | null,
  to: string | null,
  reason: Reason,
  date: string,
  shareYen = 0,
  lastLevel = c.management?.players[p.playerId]?.level,
) {
  const x: Movement = {
    ...(c.cycle && lastLevel && from && !to ? { lastLevel } : {}),
    playerId: p.playerId,
    name: p.familyName + ' ' + p.givenName,
    from,
    to,
    date,
    reason,
    shareYen,
  };
  c.market!.log.push(x);
  if (c.season.phase === 'regular') (c.season.transfers ??= []).push(x);
}
export function move(c: Career, p: CareerPlayer, to: string | null, reason: Reason, terms?: Terms) {
  const year = c.season.year,
    off = c.season.phase === 'offseason';
  const date = off ? winterDates(c).close : currentDate(c),
    from = p.clubId;
  ensure(!p.retiredOn && from !== to, '所属が一致しません。');
  const m = c.management!,
    u = (m.players[p.playerId] ??= usagePlayer(c, p, date, false));
  let due = 0;
  if (from) {
    const last = p.memberships.at(-1)!;
    ensure(last.clubId === from && last.untilYear === null, '所属履歴が不正です。');
    last.untilYear = year;
    if (u.level === 'first')
      m.registrationLog.push({
        clubId: from,
        playerId: p.playerId,
        level: 'farm',
        date,
        eligibleOn: u.eligibleOn,
        reason: 'vacancy',
      });
  }
  const previousLevel = u.level;
  p.clubId = to;
  u.level = 'farm';
  u.pin = 'auto';
  delete c.market!.flags[p.playerId];
  if (to) {
    p.memberships.push({ clubId: to, fromYear: off ? year + 1 : year, untilYear: null });
    delete p.releasedOn;
    if (!off) {
      const pay = terms?.salaryYen ?? salary(p);
      due = share(year, date, pay);
      if (!from) post(c, to, -due, 'settlement');
      if (terms) {
        p.deal = { ...terms, year };
        post(c, to, -terms.bonusYen, 'bonus');
      }
      p.contracts.push({
        year,
        clubId: to,
        salaryYen: pay,
        effectiveOn: date,
        throughYear: p.deal ? p.deal.year + p.deal.years - 1 : year,
        bonusYen: terms?.bonusYen ?? 0,
        origin: terms ? 'negotiated' : 'transfer',
      });
    }
  } else {
    p.releasedOn = date;
    delete p.deal;
  }
  logMove(c, p, from, to, reason, date, due, previousLevel);
}
export function fix(c: Career, ids: string[]) {
  for (const id of new Set(ids)) {
    const t = club(c, id);
    repair(c, t, currentDate(c));
    validateFormation(c, id, formationDraft(c, id));
    ensure(budget(c, id).available >= 0, '確定した将来負担と提示中の金額が残高を超えます。');
  }
}
export function validateMarket(c: Career) {
  if (!c.market) return;
  ensure(c.market.rules.version === 'hot-stove-v1' && c.draftConfig, '未対応の補強形式です。');
  const clubs = new Set(c.clubs.map((t) => t.clubId));
  for (const p of c.players) {
    const open = p.memberships.filter((x) => x.untilYear === null);
    ensure(
      p.clubId
        ? clubs.has(p.clubId) &&
            !p.retiredOn &&
            !p.releasedOn &&
            open.length === 1 &&
            open[0]!.clubId === p.clubId
        : !open.length,
      '重複所属または所属履歴の不一致です。',
    );
    if (p.deal) checkTerms(c, p.deal);
    if (p.clubId && c.season.phase === 'regular')
      ensure(
        p.contracts.at(-1)?.clubId === p.clubId && p.contracts.at(-1)?.year === c.season.year,
        '現所属と年俸契約が一致しません。',
      );
  }
  for (const t of c.clubs) {
    const r = members(c, t.clubId);
    ensure(
      r.length + c.market.offers.filter((b) => b.club === t.clubId).length <=
        c.draftConfig.limits.roster && canField(r, c.draftConfig.limits),
      '支配下人数・守備位置の制約を満たしません。',
    );
    ensure(budget(c, t.clubId).available >= 0, '将来の支払額が予算を超えます。');
  }
}
