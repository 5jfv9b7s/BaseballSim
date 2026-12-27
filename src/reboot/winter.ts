import { ensure } from '../engine/validation.ts';
import type { Career, CareerPlayer } from './types.ts';
import type { Bid, Declaration, Terms } from './market-types.ts';
import { canField, retained, playingStrength, potential } from './draft.ts';
import { countsForeign, drawFor, rights } from './service.ts';
import {
  assessment,
  checkTerms,
  club,
  guaranteed,
  members,
  move,
  note,
  player,
  post,
  reserved,
  salary,
  volume,
} from './transfers.ts';
import { scoreOffer } from './scouting.ts';

export function limit(c: Career) {
  const m = c.market!;
  return m.rules.fa.limits.find((t) => t.min <= m.winter!.declarations.length)!.count;
}
export function rank(c: Career, p: CareerPlayer): Declaration['rank'] {
  const r = c.market!.rules.fa;
  const order = members(c, p.clubId!)
    .filter((q) => !countsForeign(c, q))
    .sort((a, b) => salary(b) - salary(a) || a.playerId.localeCompare(b.playerId));
  const n = order.indexOf(p) + 1;
  return !n ? 'C' : n <= r.rankA ? 'A' : n <= r.rankB ? 'B' : 'C';
}
export function startWinter(c: Career) {
  const m = c.market!,
    r = m.rules.fa;
  ensure(c.season.draft?.stage === 'ready' && !m.winter, '入団契約を先に確定してください。');
  const declarations: Declaration[] = [];
  for (const t of c.clubs)
    for (const p of retained(c, t.clubId)) {
      if (rights(c, p).left || guaranteed(p, c.season.year + 1)) continue;
      const use = c.season.exitLog?.usage[p.playerId] ?? 0;
      const chance =
        r.declare +
        (1 - use) * r.opportunity -
        r.loyalty * p.service!.loyalty +
        r.pay * (assessment(c, p).wish / salary(p) - 1);
      if (drawFor(c, 'declare/' + p.playerId) < chance)
        declarations.push({
          from: t.clubId,
          id: p.playerId,
          rank: rank(c, p),
          salary: salary(p),
          repeat: p.service!.exercises > 0,
        });
    }
  m.winter = {
    declarations,
    bids: [],
    cursor: 0,
    destinations: {},
    rounds: {},
    terms: {},
    done: false,
  };
  note(c, 'FA宣言 ' + declarations.length + '人　交渉解禁');
}
export function compensation(c: Career, d: Declaration, human: boolean) {
  return Math.floor(
    (d.salary * c.market!.rules.fa[human ? 'player' : 'cash'][d.rank]) / (d.repeat ? 200 : 100),
  );
}
function picks(c: Career, id: string) {
  const d = c.season.draft!;
  return d.picks
    .filter((p) => p.signed && p.clubId === id)
    .map((p) => d.pool.find((x) => p.playerId === x.playerId)!);
}
export function returning(c: Career, id: string) {
  const w = c.market!.winter;
  if (!w) return retained(c, id);
  const away = new Set([...c.season.retiringIds, ...c.season.draft!.releases]);
  return c.players.filter(
    (p) => !away.has(p.playerId) && (w.destinations[p.playerId] ?? p.clubId) === id,
  );
}
export function nextRoster(c: Career, id: string) {
  return [...returning(c, id), ...picks(c, id)];
}
export function renewalCost(c: Career, p: CareerPlayer) {
  const deal = c.market!.winter?.terms[p.playerId];
  return deal
    ? volume(deal)
    : guaranteed(p, c.season.year + 1)
      ? reserved(p, c.season.year)
      : c.market!.rules.pay.min;
}
export function headroom(c: Career, id: string) {
  return (
    club(c, id).cashYen -
    returning(c, id).reduce((n, p) => n + renewalCost(c, p), 0) -
    picks(c, id).reduce((n, p) => n + p.askingYen, 0)
  );
}
export function admissible(c: Career, d: Declaration, b: Bid) {
  const w = c.market!.winter!;
  if (b.club === d.from) return volume(b) <= headroom(c, b.club) + renewalCost(c, player(c, d.id));
  if (
    d.rank !== 'C' &&
    w.declarations.filter((q) => q.rank !== 'C' && q.target === b.club && q.from !== q.target)
      .length >= limit(c)
  )
    return false;
  if (
    nextRoster(c, b.club).length >= c.draftConfig!.limits.roster ||
    headroom(c, b.club) < volume(b) + compensation(c, d, false)
  )
    return false;
  return canField(
    returning(c, d.from).filter((p) => p.playerId !== d.id),
    c.draftConfig!.limits,
  );
}
export function bidFA(c: Career, id: string, t: Terms) {
  const w = c.market!.winter!,
    club = c.controlledClubId,
    d = w.declarations.find((d) => d.id === id);
  ensure(d && !w.pending && !w.cursor && !w.done, 'FA交渉期間外です。');
  checkTerms(c, t);
  ensure(t.salaryYen <= d.salary, 'FA初年度の提示年俸は前年までです。');
  const b = { ...t, id, club };
  ensure(admissible(c, d, b), '支配下人数・補償を含む予算・獲得上限を確認してください。');
  w.bids = [...w.bids.filter((v) => v.id !== id), b];
  note(c, 'FA条件を提示しました。');
}
export function protectable(c: Career, d: Declaration, to: string) {
  const w = c.market!.winter!;
  return returning(c, to)
    .filter(
      (p) =>
        !countsForeign(c, p) &&
        !w.declarations.some((v) => v.id === p.playerId && (!v.target || v.id === d.id)),
    )
    .sort(
      (a, b) =>
        playingStrength(c, b) +
        potential(b) * c.market!.rules.release.upside -
        playingStrength(c, a) -
        potential(a) * c.market!.rules.release.upside,
    );
}
export function unprotected(c: Career) {
  const w = c.market!.winter!,
    v = w.pending!,
    d = w.declarations[w.cursor]!,
    to = v.offer.club;
  return protectable(c, d, to).filter(
    (p) =>
      !v.protected.includes(p.playerId) &&
      headroom(c, d.from) + renewalCost(c, player(c, d.id)) + compensation(c, d, true) >=
        renewalCost(c, p) &&
      canField(
        returning(c, to).filter((q) => q !== p),
        c.draftConfig!.limits,
      ),
  );
}
function award(c: Career, d: Declaration, b: Bid, human?: CareerPlayer) {
  const w = c.market!.winter!,
    p = player(c, d.id);
  const cost = b.club === d.from ? 0 : compensation(c, d, !!human);
  if (b.club !== d.from) {
    if (human) w.destinations[human.playerId] = d.from;
    w.destinations[p.playerId] = b.club;
    post(c, b.club, -cost, 'compensation');
    post(c, d.from, cost, 'compensation');
  }
  d.target = b.club;
  d.cost = cost;
  if (human) d.compensation = human.playerId;
  w.terms[p.playerId] = { salaryYen: b.salaryYen, years: b.years, bonusYen: b.bonusYen };
  p.service!.exercises++;
  p.service!.days = 0;
  w.cursor++;
  delete w.pending;
  note(c, p.familyName + '　' + (b.club === d.from ? 'FA残留' : club(c, b.club).name + 'へFA移籍'));
}
export function settleFA(c: Career, decision?: string[] | string | null) {
  const m = c.market!,
    w = m.winter!,
    own = c.controlledClubId,
    r = m.rules.fa;
  ensure(!w.done, 'FA交渉は終了しました。');
  if (w.pending) {
    const d = w.declarations[w.cursor]!,
      to = w.pending.offer.club;
    if (to === own && !m.auto) {
      const pool = protectable(c, d, to);
      ensure(
        Array.isArray(decision) &&
          decision.length === Math.min(r.protection, pool.length) &&
          new Set(decision).size === decision.length &&
          decision.every((id) => pool.some((p) => p.playerId === id)),
        'プロテクト対象を28人選んでください。',
      );
      w.pending.protected = [...decision];
    } else if (d.from === own && !m.auto)
      ensure(
        decision === null || typeof decision === 'string',
        '人的・金銭補償を指定してください。',
      );
  } else ensure(decision === undefined, '補償の対象がありません。');
  while (w.cursor < w.declarations.length) {
    const d = w.declarations[w.cursor]!,
      p = player(c, d.id);
    if (!w.pending) {
      const bids = w.bids.filter((t) => t.id === d.id);
      for (const t of c.clubs) {
        if ((t.clubId === own && !m.auto) || bids.some((b) => b.club === t.clubId)) continue;
        if (t.clubId !== d.from && drawFor(c, t.clubId + d.id) > r.move) continue;
        bids.push({
          club: t.clubId,
          id: d.id,
          salaryYen: d.salary,
          years: 1,
          bonusYen:
            t.clubId === d.from ? 0 : Math.floor(d.salary * drawFor(c, 'bonus/' + t.clubId + d.id)),
        });
      }
      const value = (b: Bid) =>
        scoreOffer(c, p, b, d.salary) + (b.club === d.from ? p.service!.loyalty * r.stay : 0);
      const best = bids
        .filter((b) => admissible(c, d, b))
        .map((b) => ({ b, v: value(b) }))
        .sort((a, b) => b.v - a.v)[0];
      if (!best || best.v < m.rules.pay.accept) {
        // 他球団と合意できなければ通常更改へ。行使済みの再取得日数を記録。
        d.target = d.from;
        p.service!.exercises++;
        p.service!.days = 0;
        w.cursor++;
        continue;
      }
      const b = best.b;
      if (b.club === d.from || d.rank === 'C') {
        award(c, d, b);
        continue;
      }
      w.pending = {
        offer: b,
        protected: protectable(c, d, b.club)
          .slice(0, r.protection)
          .map((q) => q.playerId),
      };
      if (!m.auto && (b.club === own || d.from === own)) return;
    }
    const choices = unprotected(c);
    let human: CareerPlayer | undefined;
    if (d.from === own && !m.auto) {
      if (typeof decision === 'string') {
        human = choices.find((v) => v.playerId === decision);
        ensure(human, '補償対象外の選手です。');
      }
    } else if (
      choices[0] &&
      playingStrength(c, choices[0]) / 100000 >
        r.compensate * (1 + salary(choices[0]) / club(c, d.from).cashYen)
    )
      human = choices[0];
    award(c, d, w.pending.offer, human);
    decision = undefined;
  }
  note(c, 'FA交渉終了　移籍 ' + w.declarations.filter((d) => d.target !== d.from).length + '人');
  w.done = true;
}
export function negotiateSalary(c: Career, id: string, t: Terms) {
  const w = c.market!.winter!,
    r = c.market!.rules.pay;
  ensure(
    w.done && returning(c, c.controlledClubId).some((p) => p.playerId === id),
    '契約更改の対象外です。',
  );
  const p = player(c, id);
  ensure(!guaranteed(p, c.season.year + 1) && !w.terms[id], '契約済みです。');
  checkTerms(c, t);
  ensure(!t.bonusYen, '通常更改に契約金は付けられません。');
  ensure(
    volume(t) <= headroom(c, c.controlledClubId) + renewalCost(c, p),
    '翌年以降の支払額が予算を超えます。',
  );
  const tries = w.rounds[id] ?? 0;
  ensure(tries < r.maxRounds, '手動交渉は終了しました。おまかせで調整できます。');
  const a = assessment(c, p);
  if (
    t.salaryYen >= a.old * r.minimumRatio &&
    t.salaryYen * (1 + r.term * (t.years - 1)) >= a.wish * r.accept
  ) {
    w.terms[id] = t;
    note(c, p.familyName + '　契約合意');
  } else {
    w.rounds[id] = tries + 1;
    note(c, p.familyName + (tries + 1 === r.maxRounds ? '　不成立・調整へ' : '　再交渉を希望'));
  }
}
export function finishRenewals(c: Career) {
  const m = c.market!,
    w = m.winter!;
  ensure(w.done && !w.pending, 'FA交渉・補償を完了してください。');
  for (const t of c.clubs) {
    const open = returning(c, t.clubId).filter(
      (p) => !guaranteed(p, c.season.year + 1) && !w.terms[p.playerId],
    );
    const room = headroom(c, t.clubId);
    ensure(room >= 0, '来季の最低給与予算が不足しています。');
    const r = m.rules.pay;
    const amounts = open.map((p) => Math.min(r.autoMax, assessment(c, p).wish));
    const extra = amounts.reduce((s, y) => s + y - r.min, 0);
    const ratio = extra ? Math.min(1, room / extra) : 1;
    open.forEach((p, i) => {
      w.terms[p.playerId] = {
        salaryYen: r.min + Math.floor((amounts[i]! - r.min) * ratio),
        years: 1,
        bonusYen: 0,
      };
    });
  }
  c.season.winter = w;
}
export function applyRights(c: Career) {
  for (const [id, to] of Object.entries(c.season.winter!.destinations)) {
    const p = player(c, id);
    if (p.clubId !== to)
      move(
        c,
        p,
        to,
        c.season.winter!.declarations.some((d) => d.id === id) ? 'fa' : 'compensation',
      );
  }
}
export function honor(c: Career, p: CareerPlayer, year: number) {
  const t = c.season.winter!.terms[p.playerId];
  if (t) {
    p.deal = { ...t, year };
    post(c, p.clubId!, -t.bonusYen, 'bonus');
  }
  ensure(guaranteed(p, year), '契約の確定が必要です。');
  p.contracts.push({
    year,
    clubId: p.clubId!,
    salaryYen: p.deal!.salaryYen,
    effectiveOn: year + '-02-01',
    throughYear: p.deal!.year + p.deal!.years - 1,
    bonusYen: t?.bonusYen ?? 0,
    origin: 'negotiated',
  });
}
