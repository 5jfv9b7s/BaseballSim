import { ensure } from '../engine/validation.ts';
import { ageOn } from './age.ts';
import type { Career, CareerPlayer } from './types.ts';
import type { Scout, Terms, Bid, International } from './market-types.ts';
import { generateProspects, draw as generateSeed } from './prospects.ts';
import { drawFor } from './service.ts';
import { currentDate, dateAfter } from './management.ts';
import { deadline, openMarket, targetValue } from './trade.ts';
import {
  members,
  move,
  fix,
  budget,
  checkTerms,
  volume,
  salary,
  club,
  note,
  logMove,
} from './transfers.ts';

export const nations = {
  US: 'アメリカ',
  DO: 'ドミニカ',
  VE: 'ベネズエラ',
  TW: '台湾',
  KR: '韓国',
  CU: 'キューバ',
};
const surnames = [
  'アッシュ ベール カーク ブライス コール リード',
  'サントス ロハス モラ パレス ベガ ソリア',
  'ブランコ レオン リベラ ラモス ペレス ゴメス',
  '林 高 楊 謝 徐 王',
  '金 朴 崔 文 李 張',
  'ロペス カノ マルテ ルイス オルテガ プラド',
];
export function internationalPool(c: Career) {
  const cfg = c.market!.rules.foreign;
  const source = { ...c, generationRng: structuredClone(c.generationRng) };
  // ドラフトの乱数を進めず、専用の候補を作る。
  for (let i = 0; i < cfg.count; i++) generateSeed(source);
  return generateProspects(source)
    .slice(0, cfg.count)
    .map((p, i) => {
      const id = (p.playerId = 'int-' + c.season.year + '-' + i);
      const k = Math.floor(drawFor(c, id + 'kind') * 4);
      const country = Math.floor(drawFor(c, id + 'area') * surnames.length);
      const countryCode = Object.keys(nations)[country]!;
      p.familyName = surnames[country]!.split(' ')[Math.floor(drawFor(c, id + 'name') * 6)]!;
      const given =
        country === 3
          ? '志明 家豪 宏宇 正杰 俊廷 文龍'
          : country === 4
            ? '俊成 仁浩 志勲 大賢 秀明 東哲'
            : 'レオ アレン エリオ ダニエル エリック リオ';
      p.givenName = given.split(' ')[Math.floor(drawFor(c, id + 'given') * 6)]!;
      const age = cfg.startingAges[k]! + Math.floor(drawFor(c, id + 'age') * cfg.ageSpread);
      p.profile = {
        ...p.profile,
        playerId: id,
        birthDate: c.season.year - age + '-02-01',
        birthplace: { countryCode, regionId: null },
        background: 'overseas',
        generationBatchId: 'international-' + c.season.year,
      };
      p.pitches.forEach((q, j) => {
        q.playerId = id;
        q.pitchId = id + '-pitch-' + j;
      });
      p.foreign = true;
      p.draft = { ...p.draft, origin: 'international', year: null };
      const bonus = k === 1 ? -cfg.boost : cfg.boost;
      for (const a of [
        ...Object.values(p.abilities),
        ...p.pitches.flatMap((q) => [q.control, q.repeatability]),
      ]) {
        a.valueMilli = Math.max(0, Math.min(120000, a.valueMilli + bonus));
        a.ceilingMilli = Math.min(
          120000,
          Math.max(a.valueMilli, a.ceilingMilli + (k === 1 ? cfg.project : 0)),
        );
      }
      p.style = ['即戦力', '素材型', '専門型', 'ベテラン'][k] + '・' + p.style;
      p.askingYen += k === 1 ? 0 : cfg.baseYen;
      return p;
    });
}
export function matches(c: Career, q: International, f: Scout) {
  const age = ageOn(q, currentDate(c));
  return (
    (!f.nation || f.nation === q.profile.birthplace.countryCode) &&
    (!f.pos || f.pos === q.profile.primaryPosition) &&
    (!f.throws || q.throwingHand === f.throws) &&
    (!f.bats || q.battingHand === f.bats) &&
    age >= (f.min ?? 0) &&
    age <= (f.max ?? Infinity) &&
    q.askingYen <= (f.budget ?? Infinity) &&
    (!f.ability || q.abilities[f.ability].valueMilli >= (f.floor ?? 0) * 1000)
  );
}
export function discover(c: Career, filter: Scout) {
  const m = c.market!,
    date = dateAfter(currentDate(c), m.rules.calendar.scoutDays);
  ensure(
    openMarket(c) && !m.search && date <= deadline(c),
    '調査中または調査完了日が期限を過ぎています。',
  );
  m.search = { date, filter };
  note(c, date + ' に海外調査完了予定');
}
export function candidates(c: Career) {
  return [
    ...c.players.filter((p) => p.releasedOn && !p.retiredOn && !p.clubId),
    ...c.market!.overseas,
  ];
}
export function asking(p: CareerPlayer) {
  return p.releasedOn ? salary(p) : (p as International).askingYen;
}
export function scoreOffer(c: Career, p: CareerPlayer, b: Bid, wish: number) {
  const r = c.market!.rules.pay;
  const peers = members(c, b.club).filter(
    (q) => q.profile.primaryPosition === p.profile.primaryPosition && q !== p,
  );
  const opportunity =
    1 -
    peers.filter((q) => targetValue(c, q, peers).value > targetValue(c, p, peers).value).length /
      Math.max(1, peers.length);
  return (
    (b.salaryYen + (r.bonus * b.bonusYen) / b.years) / wish +
    r.term * (b.years - 1) +
    r.opportunity * opportunity
  );
}
export function canAdd(c: Career, id: string, b: Terms) {
  return (
    members(c, id).length + c.market!.offers.filter((q) => q.club === id).length <
      c.draftConfig!.limits.roster && budget(c, id).available >= volume(b)
  );
}
export function offer(c: Career, id: string, t: Terms) {
  const m = c.market!,
    own = c.controlledClubId;
  checkTerms(c, t);
  const p = candidates(c).find((p) => p.playerId === id);
  ensure(
    openMarket(c) && p && (p.releasedOn || m.known.includes(id)),
    '未発見または交渉できない選手です。',
  );
  ensure(!m.offers.some((x) => x.id === id), '回答待ちです。');
  ensure(canAdd(c, own, t), '支配下枠または契約予算が不足しています。');
  const date = dateAfter(currentDate(c), m.rules.calendar.offerDays);
  m.offers.push({ ...t, club: own, id, date: date > deadline(c) ? deadline(c) : date });
  note(c, p.familyName + ' に条件を提示しました。');
}
function resolve(c: Career, p: CareerPlayer, bids: Bid[]) {
  const m = c.market!,
    own = c.controlledClubId,
    wish = asking(p);
  const teams = c.clubs
    .filter((t) => t.clubId !== own || m.auto)
    .filter((t) => !bids.some((b) => b.club === t.clubId));
  const cpu = teams
    .flatMap((t) => {
      const temp = { club: t.clubId, id: p.playerId, salaryYen: wish, years: 1, bonusYen: 0 };
      if (!canAdd(c, t.clubId, temp)) return [];
      const fit = targetValue(c, p, members(c, t.clubId));
      if (fit.need < 0 && drawFor(c, p.playerId + t.clubId) > m.rules.fa.move) return [];
      return [
        { ...temp, value: fit.value + drawFor(c, t.clubId + p.playerId) * m.rules.trade.listed },
      ];
    })
    .sort((a, b) => b.value - a.value)
    .slice(0, 2);
  const order = [...bids, ...cpu]
    .filter((b) => canAdd(c, b.club, b))
    .map((b) => ({ b, value: scoreOffer(c, p, b, wish) }))
    .sort((a, b) => b.value - a.value);
  const win = order[0];
  if (!win || win.value < m.rules.pay.accept) {
    if (bids.length)
      note(c, p.familyName + ' は提示を保留しました。条件を見直してください。', true);
    return;
  }
  const b = win.b,
    international = !p.releasedOn;
  ensure(!p.clubId && !p.retiredOn, '契約可能な選手ではありません。');
  if (international) {
    ensure(
      m.overseas.some((candidate) => candidate === p) &&
        !c.players.some((q) => q.playerId === p.playerId),
      '海外候補の所属が不正です。',
    );
    m.overseas = m.overseas.filter((q) => q !== p);
    p.profile.careerStage = 'active';
    p.profile.firstJapanSeasonId = c.season.seasonId;
    p.profile.firstProYear = c.season.year;
    p.history.push({
      year: c.season.year,
      date: currentDate(c),
      reason: 'joined',
      abilities: Object.fromEntries(
        Object.entries(p.abilities).map(([k, a]) => [k, a.valueMilli]),
      ) as CareerPlayer['history'][number]['abilities'],
    });
    c.players.push(p);
  }
  move(c, p, b.club, international ? 'foreign' : 'free', {
    years: b.years,
    salaryYen: b.salaryYen,
    bonusYen: b.bonusYen,
  });
  fix(c, [b.club]);
  note(
    c,
    p.familyName +
      ' は' +
      club(c, b.club).name +
      'と契約' +
      (order.length > 1 ? '（' + order.length + '球団競合）' : ''),
    !!bids.length,
  );
}
export function marketDate(c: Career) {
  const m = c.market!,
    date = currentDate(c);
  if (m.search && m.search.date <= date) {
    const ids = m.overseas.filter((q) => matches(c, q, m.search!.filter)).map((q) => q.playerId);
    m.known = [...new Set([...m.known, ...ids])];
    delete m.search;
    note(c, '海外調査完了　条件一致 ' + ids.length + '人', true);
  }
  if (m.proposal?.expires === date) note(c, '本日がトレード打診の回答期限です。', true);
  if (m.proposal && m.proposal.expires < date) {
    delete m.proposal;
    note(c, 'トレードの回答期限を過ぎました。');
  }
  for (const b of m.offers.filter((b) => b.date <= date)) {
    m.offers = m.offers.filter((v) => v !== b);
    const p = candidates(c).find((q) => q.playerId === b.id);
    if (p) resolve(c, p, [b]);
  }
  if (!openMarket(c) || c.season.dayIndex % m.rules.calendar.cpuEvery !== 0) return;
  const pool = candidates(c).filter((p) => !m.offers.some((x) => x.id === p.playerId));
  // 契約時に releasedOn が消える。両市場を先に確定し、再契約した選手を海外枠で二重に抽選しない。
  const freeAgents = pool.filter((p) => !!p.releasedOn);
  const international = pool.filter((p) => !p.releasedOn);
  for (const foreign of [false, true]) {
    const list = foreign ? international : freeAgents;
    const target = list[Math.floor(drawFor(c, date + foreign) * list.length)];
    if (target) resolve(c, target, []);
  }
}
export function unemployed(c: Career) {
  const date = currentDate(c),
    r = c.market!.rules.release;
  for (const p of c.players) {
    if (!p.releasedOn || p.retiredOn) continue;
    p.energyMilli = Math.min(100000, p.energyMilli + r.recovery);
    p.fatigueMilli = Math.max(0, p.fatigueMilli - r.recovery);
    const idle = Math.floor((Date.parse(date) - Date.parse(p.releasedOn)) / 86400000);
    if (idle >= 30 && idle % 30 === 0)
      for (const a of Object.values(p.abilities))
        a.valueMilli = Math.max(0, a.valueMilli - r.monthlyLoss);
    if (
      idle >= r.unemployedDays &&
      date === deadline(c) &&
      drawFor(c, p.playerId + 'retire') <
        r.retire + Math.max(0, ageOn(p, date) - r.old) * r.ageFactor
    ) {
      p.retiredOn = date;
      p.profile.careerStage = 'retired';
      delete p.releasedOn;
      logMove(c, p, null, null, 'retire', date);
    }
  }
}
