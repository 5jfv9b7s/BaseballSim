import { ensure } from '../engine/validation.ts';
import { marketRules } from '../../config/reboot/market.ts';
import type { Career } from './types.ts';
import type { MarketCommand } from './market-types.ts';
import { currentDate } from './management.ts';
import { move, player, guaranteed, fix, note } from './transfers.ts';
import { attemptTrade, cpuTrade, openMarket, deadline, evaluate } from './trade.ts';
import { discover, internationalPool, marketDate, offer, unemployed } from './scouting.ts';
import { bidFA, negotiateSalary, startWinter, settleFA, finishRenewals } from './winter.ts';
import { validateCareer, rollover } from './career.ts';

export function newMarket(c: Career) {
  ensure(
    !c.market && c.draftConfig && c.season.dayIndex === 0 && !c.archives.length,
    '新規の通常日程専用です。',
  );
  c.market = {
    rules: structuredClone(marketRules),
    auto: false,
    history: [],
    log: [],
    flags: {},
    attempts: [],
    known: [],
    overseas: [],
    offers: [],
  };
  resetMarket(c);
  return c;
}
export function resetMarket(c: Career) {
  const m = c.market!;
  delete m.winter;
  delete m.interrupt;
  delete m.search;
  delete m.proposal;
  m.attempts = [];
  m.offers = [];
  m.known = [];
  m.overseas = internationalPool(c);
  for (const p of c.players) if (p.service) p.service.thisYear = 0;
}
export function onDate(c: Career) {
  if (!c.market || c.season.phase !== 'regular') return;
  if (c.season.calendar && currentDate(c) < c.season.calendar.opening) return;
  marketDate(c);
  const m = c.market!;
  if (openMarket(c) && c.season.dayIndex % m.rules.calendar.cpuEvery === 0) cpuTrade(c);
  if (currentDate(c) === deadline(c)) note(c, '本日がトレード・新規契約の最終日です。', true);
}
export function closeMarketDay(c: Career) {
  if (currentDate(c) === deadline(c)) {
    marketDate(c);
    delete c.market!.proposal;
  }
  unemployed(c);
}
export function command(current: Career, a: MarketCommand): Career {
  ensure(current.market, 'この保存では補強を利用できません。');
  // 取引は独立した編成・契約上で検査し、成功時だけWorkerの正本に採用する。
  const { archives, season, ...body } = current;
  const c: Career = {
    ...structuredClone(body),
    archives,
    season: { ...season, transfers: [...(season.transfers ?? [])] },
  };
  const m = c.market!,
    own = c.controlledClubId;
  if (a.kind === 'auto') m.auto = a.enabled;
  else if (a.kind === 'ack') delete m.interrupt;
  else if (a.kind === 'policy') {
    ensure(
      player(c, a.id).clubId === own && ['normal', 'block', 'list'].includes(a.value),
      '放出方針を指定できません。',
    );
    m.flags[a.id] = a.value;
  } else if (a.kind === 'accept' || a.kind === 'reject') {
    const v = m.proposal;
    ensure(v && currentDate(c) <= v.expires, '有効な提案がありません。');
    if (a.kind === 'accept') attemptTrade(c, own, v.trade, true);
    else {
      m.attempts.push(
        JSON.stringify([
          own,
          v.trade.other,
          [...v.trade.send].sort(),
          [...v.trade.receive].sort(),
          v.trade.cashYen,
        ]),
      );
      delete m.proposal;
      note(c, 'トレードを見送りました。');
    }
    delete m.interrupt;
  } else if (a.kind === 'trade') {
    evaluate(c, own, a.trade);
    attemptTrade(c, own, a.trade);
  } else if (a.kind === 'release') {
    const p = player(c, a.id);
    ensure(
      openMarket(c) &&
        p.clubId === own &&
        !guaranteed(p, c.season.year + 1) &&
        m.flags[a.id] !== 'block',
      '契約中の放出不可選手です。',
    );
    move(c, p, null, 'release');
    fix(c, [own]);
    note(c, p.familyName + ' を自由契約にしました。');
  } else if (a.kind === 'scout') discover(c, a.filter);
  else if (a.kind === 'sign') offer(c, a.id, a.terms);
  else if (a.kind === 'startWinter') startWinter(c);
  else {
    ensure(m.winter, 'FA公示を確認してください。');
    if (a.kind === 'bidFA') bidFA(c, a.id, a.terms);
    else if (a.kind === 'settleFA') settleFA(c);
    else if (a.kind === 'protect') settleFA(c, a.ids);
    else if (a.kind === 'compensate') settleFA(c, a.id);
    else if (a.kind === 'renew') negotiateSalary(c, a.id, a.terms);
    else if (a.kind === 'finishRenewals') {
      finishRenewals(c);
      return rollover(c, c.season.year, {});
    }
  }
  validateCareer(c);
  return c;
}
