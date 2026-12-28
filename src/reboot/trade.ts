import { ensure, integer } from '../engine/validation.ts';
import { ageOn } from './age.ts';
import { canField, playingStrength, potential } from './draft.ts';
import { currentDate, dateAfter } from './management.ts';
import type { Career, CareerPlayer } from './types.ts';
import type { Proposal } from './market-types.ts';
import { drawFor } from './service.ts';
import {
  budget,
  club,
  fix,
  members,
  move,
  note,
  post,
  reserved,
  salary,
  share,
} from './transfers.ts';

export function swap(t: Proposal, other: string): Proposal {
  return { other, send: t.receive, receive: t.send, cashYen: -t.cashYen };
}
function keyFor(id: string, t: Proposal) {
  return JSON.stringify([id, t.other, [...t.send].sort(), [...t.receive].sort(), t.cashYen]);
}
export function targetValue(c: Career, p: CareerPlayer, roster: CareerPlayer[]) {
  const rule = c.market!.rules.trade;
  const peers = roster.filter((q) => q.profile.primaryPosition === p.profile.primaryPosition);
  const old = peers.filter((q) => ageOn(q, currentDate(c)) >= rule.old).length;
  const target = p.pitches.length ? rule.rotation : rule.depth;
  const need = Math.min(2, Math.max(-2, target - peers.length + old / 2));
  const age = ageOn(p, currentDate(c));
  const score = (playingStrength(c, p) + rule.upside * potential(p)) / 1000;
  const expense =
    ((p.contracts.length ? salary(p) : (p as import('./market-types.ts').International).askingYen) *
      rule.pay +
      reserved(p, c.season.year) * rule.term) /
    rule.perPointYen;
  return {
    value: Math.max(1, score * (1 + rule.need * need - rule.age * (age - rule.prime)) - expense),
    need,
    expense,
  };
}
export function evaluate(c: Career, id: string, t: Proposal) {
  const m = c.market!,
    r = m.rules.trade;
  ensure(id !== t.other && club(c, id) && club(c, t.other), '他球団を指定してください。');
  integer(t.cashYen, -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, '金銭');
  ensure(
    t.send.length <= r.slots &&
      t.receive.length <= r.slots &&
      t.send.length + t.receive.length > 0 &&
      (t.send.length || t.cashYen > 0) &&
      (t.receive.length || t.cashYen < 0),
    '両側に選手または金銭が必要です。',
  );
  const ids = [...t.send, ...t.receive];
  ensure(new Set(ids).size === ids.length, '同じ選手は重複指定できません。');
  const own = members(c, id),
    other = members(c, t.other);
  const incoming = own.filter((p) => t.send.includes(p.playerId)),
    out = other.filter((p) => t.receive.includes(p.playerId));
  ensure(
    incoming.length === t.send.length && out.length === t.receive.length,
    '移籍元の所属が変わりました。',
  );
  ensure(
    ids.every((k) => m.flags[k] !== 'block'),
    '放出不可の選手が含まれています。',
  );
  const a = own.filter((p) => !t.send.includes(p.playerId)).concat(out);
  const b = other.filter((p) => !t.receive.includes(p.playerId)).concat(incoming);
  const { limits } = c.draftConfig!;
  for (const [team, owner] of [
    [a, id],
    [b, t.other],
  ] as const)
    ensure(
      team.length + m.offers.filter((bid) => bid.club === owner).length <= limits.roster &&
        canField(team, limits),
      '支配下枠または一・二軍の守備人数が不足します。',
    );
  const cost = (list: CareerPlayer[]) =>
    list.reduce(
      (n, p) => n + share(c.season.year, currentDate(c), salary(p)) + reserved(p, c.season.year),
      0,
    );
  const net = t.cashYen + cost(out) - cost(incoming);
  const ownBudget = budget(c, id).available - net,
    otherBudget = budget(c, t.other).available + net;
  ensure(ownBudget >= 0 && otherBudget >= 0, '移籍金・残り年俸・将来の確約額が予算を超えます。');
  const values = incoming.map((p) => targetValue(c, p, other)),
    sent = out.map((p) => targetValue(c, p, other));
  const surplus =
    values.reduce((n, x) => n + x.value, 0) -
    sent.reduce((n, x) => n + x.value, 0) +
    t.cashYen / r.perPointYen;
  const listed = out.filter((p) => m.flags[p.playerId] === 'list').length;
  const chance = Math.max(
    0,
    Math.min(r.max, Math.round(r.base + surplus * r.sensitivity + listed * r.listed)),
  );
  const key = keyFor(id, t);
  const reasons = [
    values.some((v) => v.need > 0) ? '薄い守備位置を補強' : '年齢構成・将来性を査定',
    '戦力差と金銭 ' + (surplus >= 0 ? '+' : '') + surplus.toFixed(1),
    net > 0 ? '相手の補強余力増' : net < 0 ? '相手の補強余力減' : '予算変動なし',
    ...(listed ? ['放出候補を含む'] : []),
  ];
  return {
    chance,
    key,
    reasons,
    ownBudget,
    otherBudget,
    surplus,
    attempted: m.attempts.includes(key),
  };
}
export function deadline(c: Career) {
  return c.season.year + '-' + c.market!.rules.calendar.deadline;
}
export function openMarket(c: Career) {
  return (
    c.season.phase === 'regular' &&
    (!c.season.calendar || currentDate(c) >= c.season.calendar.opening) &&
    currentDate(c) <= deadline(c)
  );
}
export function attemptTrade(c: Career, id: string, t: Proposal, offered = false) {
  ensure(openMarket(c), 'トレード期間外です。');
  const m = c.market!,
    v = evaluate(c, id, t);
  ensure(!v.attempted, '同じ条件は今季すでに交渉済みです。');
  m.attempts.push(v.key, keyFor(t.other, swap(t, id)));
  const own = id === c.controlledClubId;
  if (!offered && drawFor(c, 'trade/' + v.key) * 100 >= v.chance) {
    if (own) {
      const r = m.rules.trade;
      const proposed = {
        ...t,
        cashYen: t.cashYen + Math.ceil(Math.max(1, -v.surplus) * r.counter) * r.perPointYen,
      };
      delete m.proposal;
      try {
        const counter = evaluate(c, id, proposed);
        if (!counter.attempted && counter.chance >= r.base)
          m.proposal = { trade: proposed, expires: expiry(c), counter: true };
      } catch {
        /* 予算や人数に収まらない対案は出さない */
      }
      note(
        c,
        m.proposal
          ? '交渉不成立。相手から金銭条件の対案が届きました。'
          : 'トレードは不成立でした。',
      );
    }
    return false;
  }
  // 交換全体で精算。片側だけを先に計上して一時的な残高不足を起こさない。

  const left = club(c, id),
    right = club(c, t.other);
  const players = [
    ...members(c, id).filter((p) => t.send.includes(p.playerId)),
    ...members(c, t.other).filter((p) => t.receive.includes(p.playerId)),
  ];
  const settle = (list: string[]) =>
    players
      .filter((p) => list.includes(p.playerId))
      .reduce((n, p) => n + share(c.season.year, currentDate(c), salary(p)), 0);
  const diff = settle(t.send) - settle(t.receive);
  for (const p of players) move(c, p, p.clubId === id ? t.other : id, 'trade');
  for (const [team, sign] of [
    [id, 1],
    [t.other, -1],
  ] as const) {
    const cash = -sign * t.cashYen;
    if (cash > 0) post(c, team, cash, 'trade');
    post(c, team, sign * diff, 'settlement');
    if (cash < 0) post(c, team, cash, 'trade');
  }
  fix(c, [id, t.other]);
  if (own) delete m.proposal;
  note(
    c,
    left.name +
      ' ⇄ ' +
      right.name +
      '　トレード成立　' +
      players.map((p) => p.familyName).join('・') +
      '　金銭 ' +
      (t.cashYen / 10000).toLocaleString('ja-JP', { maximumFractionDigits: 4 }) +
      '万円',
  );
  return true;
}
function expiry(c: Career) {
  const x = dateAfter(currentDate(c), c.market!.rules.calendar.proposalDays);
  return x < deadline(c) ? x : deadline(c);
}
export function cpuTrade(c: Career) {
  const m = c.market!,
    own = c.controlledClubId;
  const teams = c.clubs.filter((t) => t.clubId !== own).map((t) => t.clubId);
  const n = Math.floor(c.season.dayIndex / m.rules.calendar.cpuEvery);
  const propose = (id: string, other: string, offer: boolean) => {
    const pool = (team: string) =>
      members(c, team).filter(
        (p) =>
          m.flags[p.playerId] !== 'block' &&
          c.management!.players[p.playerId]!.pin === 'auto' &&
          !c.management!.players[p.playerId]!.injury,
      );
    const a = pool(id),
      b = pool(other);
    for (let i = 0; i < a.length; i++) {
      const p = a[(n + i) % a.length]!;
      const q = b
        .filter((s) => s.profile.primaryPosition === p.profile.primaryPosition)
        .sort(
          (s, t) => Number(m.flags[t.playerId] === 'list') - Number(m.flags[s.playerId] === 'list'),
        )[0];
      if (!q) continue;
      const t = { other, send: [p.playerId], receive: [q.playerId], cashYen: 0 };
      try {
        const v = evaluate(c, id, t),
          reverse = evaluate(c, other, swap(t, id));
        if (v.attempted || reverse.chance < m.rules.trade.base) continue;
        if (offer) {
          m.proposal = { trade: t, expires: expiry(c), counter: false };
          note(c, club(c, other).name + 'からトレードの打診', true);
        } else attemptTrade(c, id, t);
        return;
      } catch (e) {
        if (m.attempts.includes(keyFor(id, t))) throw e;
      }
    }
  };
  propose(teams[n % teams.length]!, teams[(n + 1) % teams.length]!, false);
  if (!m.proposal && n % 2 === 1) propose(own, teams[(n + 2) % teams.length]!, !m.auto);
}
