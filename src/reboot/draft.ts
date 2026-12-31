import { guaranteed, vacancyTarget } from './transfers.ts';
import { review, negotiate, requestStay } from './retirement.ts';
import type { Career, CareerPlayer } from './types.ts';
import type { DraftAction, DraftState, Prospect } from './draft-types.ts';
import type { DraftRules } from '../../config/reboot/draft.ts';
import { ensure } from '../engine/validation.ts';
import { FIELD_POSITIONS } from '../players/abilities.ts';
import { fnv1a32 } from '../world/identity.ts';
import { ageOn } from './age.ts';
import { standings } from './stats.ts';
import { generateProspects, draw } from './prospects.ts';
import { fielderValue, pitcherValue } from './selection.ts';

export function draftOrder(c: Career) {
  const rows = standings(c, c.season);
  const [a, b] = (
    (c.season.year - c.rules.startYear) % 2 ? ['west', 'east'] : ['east', 'west']
  ).map((league) =>
    rows
      .filter((r) => r.leagueId === league)
      .sort(
        (x, y) =>
          (x.percentage ?? 0) - (y.percentage ?? 0) ||
          x.wins - y.wins ||
          x.clubId.localeCompare(y.clubId),
      ),
  );
  return a!.flatMap((r, i) => [r.clubId, b![i]!.clubId]);
}
export function playingStrength(c: Career, p: CareerPlayer) {
  const cfg = c.pennant!.config;
  ensure(cfg.version === 'reboot-pennant-v6', 'ドラフトの評価設定がありません。');
  const pos = p.profile.primaryPosition;
  return pos === 'P'
    ? Math.max(pitcherValue(p, true, cfg), pitcherValue(p, false, cfg))
    : fielderValue(p, pos, null);
}
export function potential(p: CareerPlayer) {
  const a = Object.values(p.abilities);
  return a.reduce((n, v) => n + v.ceilingMilli - v.valueMilli, 0) / a.length;
}
export function canField(players: CareerPlayer[], limits: DraftRules['limits']) {
  const arms = players.filter((p) => p.pitches.length).length;
  return (
    arms >= limits.arms &&
    players.length - arms >= limits.bats &&
    FIELD_POSITIONS.every(
      (pos) =>
        pos === 'P' ||
        players.filter((p) => p.profile.primaryPosition === pos).length >= limits.perPosition,
    )
  );
}
function seasonUsage(c: Career) {
  const cfg = c.draftConfig!.exits;
  const use = new Map<string, number>();
  const add = (id: string, n: number) => use.set(id, (use.get(id) ?? 0) + n);
  const regular = c.season.dates
    .slice(0, c.season.post?.regularDays ?? c.season.dates.length)
    .filter(
      (d) =>
        !c.season.calendar ||
        (d >= c.season.calendar.opening &&
          (d < c.season.calendar.breakStart || d > c.season.calendar.breakEnd)),
    );
  const recent = new Set(regular.slice(-Math.ceil(regular.length / 2)));
  for (const games of [c.season.games, c.season.farmGames!]) {
    for (const g of games)
      if (g.result) {
        const weight =
          (games === c.season.games ? 1 : cfg.farmWeight) *
          (recent.has(g.date) ? cfg.recentWeight : cfg.earlyWeight);
        for (const b of g.result.batting)
          add(b.playerId, (b.plateAppearances * weight) / cfg.fullPA);
        for (const p of g.result.pitching)
          add(p.playerId, (p.outsRecorded * weight) / cfg.fullOuts);
      }
  }
  return use;
}
export function startOffseason(c: Career) {
  ensure(
    c.draftConfig && c.season.phase === 'offseason' && !c.season.draft,
    'この年度の候補は生成できません。',
  );
  const rules = c.draftConfig!,
    e = rules.exits,
    year = c.season.year;
  const usage = seasonUsage(c);
  const releases: string[] = [];
  const activity = (p: CareerPlayer) => Math.min(1, usage.get(p.playerId) ?? 0);
  const age = (p: CareerPlayer) => ageOn(p, year + '-11-30');
  const rules061 = c.retirementRules;
  if (rules061)
    c.season.exitLog = {
      usage: Object.fromEntries(
        c.players.filter((p) => p.clubId).map((p) => [p.playerId, activity(p)]),
      ),
      requests: [],
    };
  for (const club of c.clubs) {
    let roster = c.players.filter((p) => p.clubId === club.clubId);
    const remove = (p: CareerPlayer, ids: string[]) => {
      const left = roster.filter((q) => q !== p);
      if (!canField(left, rules.limits)) return;
      ids.push(p.playerId);
      roster = left;
    };
    for (const p of [...roster].sort((a, b) => age(b) - age(a))) {
      const injuries = c.pennant!.injuries.filter(
        (i) => i.playerId === p.playerId && i.occurredOn.startsWith(String(year)),
      );
      const days = injuries.reduce(
        (s, i) => s + (Date.parse(i.recoverOn) - Date.parse(i.occurredOn)) / 86400000,
        0,
      );
      const decline =
        Object.entries(p.abilities).reduce(
          (n, [key, a]) =>
            n +
            Math.max(
              0,
              ...p.history.map((h) => h.abilities[key as keyof typeof p.abilities] - a.valueMilli),
            ),
          0,
        ) / Object.keys(p.abilities).length;
      const chance =
        e.base +
        Math.max(0, age(p) - e.startAge) * e.perYear +
        Math.max(0, age(p) - e.oldAge) * e.late +
        Math.min(1, decline / e.declinePoints) * e.decline +
        Math.min(1, days / e.injuryDays) * e.injury +
        (age(p) >= e.lowUseAge ? (1 - activity(p)) * e.inactivity : 0);
      const roll = draw(c);
      if (!rules061) {
        if (roll < Math.min(1, chance)) remove(p, c.season.retiringIds);
        continue;
      }
      const request = review(c, p, decline, roll);
      if (roll >= request.chance) continue;
      c.season.exitLog!.requests.push(request);
      if (club.clubId !== c.controlledClubId) {
        if (activity(p) >= rules061.cpuActive) negotiate(c, request);
        else request.outcome = 'retired';
        if (request.outcome === 'stayed') continue;
      }
      remove(p, c.season.retiringIds);
      if (!c.season.retiringIds.includes(p.playerId)) request.outcome = 'protected';
    }
    const vacancies = c.market ? vacancyTarget(c, roster, club.clubId) : e.reviewCount;
    const value = (p: CareerPlayer) =>
      playingStrength(c, p) +
      activity(p) * e.cutActivity -
      Math.max(0, age(p) - e.cutAge) * e.cutAgePenalty;
    // 自軍分は提案。確定前に入れ替えられる。
    for (const p of [...roster].sort((a, b) => value(a) - value(b))) {
      if (roster.length <= rules.limits.roster - vacancies) break;
      if (
        (!c.market || !guaranteed(p, year + 1)) &&
        c.management!.players[p.playerId]!.pin === 'auto' &&
        !c.season.exitLog?.requests.some((r) => r.playerId === p.playerId)
      )
        remove(p, releases);
    }
  }
  c.season.draft = {
    year,
    stage: 'departures',
    pool: generateProspects(c),
    order: draftOrder(c),
    releases,
    picks: [],
    ended: [],
    round: 1,
    attempt: 1,
    cursor: 0,
  };
}
export function retained(c: Career, club: string, release = c.season.draft!.releases) {
  const gone = new Set([...c.season.retiringIds, ...release]);
  return c.players.filter((p) => p.clubId === club && !gone.has(p.playerId));
}
export function draftBudget(c: Career, club: string) {
  const d = c.season.draft!;
  return (
    c.clubs.find((t) => t.clubId === club)!.cashYen -
    retained(c, club).reduce((n, p) => n + p.contracts.at(-1)!.salaryYen, 0) -
    d.picks
      .filter((p) => p.clubId === club && p.signed !== false)
      .reduce((n, p) => n + d.pool.find((q) => q.playerId === p.playerId)!.askingYen, 0)
  );
}
export function currentBidder(d: DraftState) {
  return d.order[d.round % 2 ? d.order.length - 1 - d.cursor : d.cursor]!;
}
function remaining(d: DraftState) {
  const taken = new Set(d.picks.map((p) => p.playerId));
  return d.pool.filter((p) => !taken.has(p.playerId));
}
// この関数への入力は公開済みの状態と球団IDだけ。手動の指名入力は受け取らない。
function cpuChoice(c: Career, club: string, pool: Prospect[], forecast?: Map<string, number>) {
  const d = c.season.draft!,
    rules = c.draftConfig!,
    s = rules.scouting;
  const picks = d.picks.filter((p) => p.clubId === club);
  const squad = retained(c, club).concat(
    picks.map((p) => d.pool.find((q) => q.playerId === p.playerId)!),
  );
  const budget = draftBudget(c, club);
  if (
    d.round > 1 &&
    (squad.length >= rules.limits.roster ||
      (squad.length >= s.preferredSize && picks.length >= s.minPicks) ||
      (c.market && squad.length >= rules.limits.roster - 1 && picks.length >= 1))
  )
    return null;
  const date = d.year + 1 + '-04-01';
  const arms = squad.filter((p) => p.pitches.length).length;
  const needs = new Map(
    FIELD_POSITIONS.map((pos) => {
      const members = squad.filter((p) => p.profile.primaryPosition === pos);
      const old = members.filter((p) => ageOn(p, date) >= s.oldAge).length;
      const target = pos === 'P' ? s.targetArms : s.targetPosition;
      const gap = pos === 'P' ? target - arms : arms - s.targetArms;
      const strength =
        members.reduce((n, p) => n + playingStrength(c, p), 0) / Math.max(1, members.length);
      return [
        pos,
        Math.max(-s.maxGap, Math.min(s.maxGap, gap)) * s.shortage +
          ((target - members.length) / target) * s.thinPosition +
          (s.ageNeed * old) / Math.max(1, members.length) -
          s.weakness * strength,
      ];
    }),
  );
  let best: Prospect | null = null,
    score = -Infinity;
  for (const p of pool) {
    if (budget < p.askingYen && d.round > 1) continue;
    const evaluation =
      playingStrength(c, p) * s.ready +
      potential(p) * s.potential +
      p.development.growthProfile.talentMilli * s.talent +
      needs.get(p.profile.primaryPosition as (typeof FIELD_POSITIONS)[number])! -
      (p.askingYen / c.rules.salaryYen) *
        s.costWeight *
        (1 + s.referenceCash / Math.max(budget, c.rules.salaryYen));
    if (forecast) {
      forecast.set(p.playerId, evaluation);
      continue;
    }
    const rank =
      evaluation + (fnv1a32(c.seed + '/' + club + '/' + p.playerId) / 4294967296) * s.preference;
    if (rank > score) {
      score = rank;
      best = p;
    }
  }
  return best;
}
// 公開情報による需要順。非公開の好みと手動の指名を使わず、抽選用乱数にも触れない。
export function scoutInterest(c: Career) {
  const d = c.season.draft!,
    pool = remaining(d);
  const result = new Map<string, string[]>();
  for (const club of d.order) {
    if (
      club === c.controlledClubId ||
      d.ended.includes(club) ||
      (d.round === 1 && d.picks.some((p) => p.clubId === club))
    )
      continue;
    const scores = new Map<string, number>();
    cpuChoice(c, club, pool, scores);
    for (const [id] of [...scores].sort((a, b) => b[1] - a[1]).slice(0, 5))
      result.set(id, [...(result.get(id) ?? []), club]);
  }
  return result;
}
function firstBallot(c: Career, manual?: string) {
  const d = c.season.draft!,
    pool = remaining(d);
  const eligible = d.order.filter((id) => !d.picks.some((p) => p.clubId === id));
  const ballots = new Map<string, string>();
  for (const club of eligible) ballots.set(club, cpuChoice(c, club, pool)!.playerId);
  if (manual !== undefined) {
    ensure(
      eligible.includes(c.controlledClubId) && pool.some((p) => p.playerId === manual),
      'この候補には入札できません。',
    );
    ballots.set(c.controlledClubId, manual);
  }
  for (const playerId of new Set(ballots.values())) {
    const bidders = eligible.filter((id) => ballots.get(id) === playerId);
    const clubId =
      bidders.length === 1 ? bidders[0]! : bidders[Math.floor(draw(c) * bidders.length)]!;
    d.picks.push({ playerId, clubId, bidders, round: 1, attempt: d.attempt, signed: null });
  }
  if (d.picks.length === d.order.length) {
    d.round = 2;
    d.attempt = 1;
  } else d.attempt++;
}
function meeting(c: Career, input: DraftAction) {
  const d = c.season.draft!,
    limits = c.draftConfig!.limits,
    own = c.controlledClubId;
  const manual = input.kind !== 'auto';
  while (d.round === 1) {
    const mustBid = manual && !d.picks.some((p) => p.clubId === own);
    if (mustBid) {
      if (input.kind === 'bid') {
        firstBallot(c, input.playerId);
        input = { kind: 'auto' };
        continue;
      }
      return;
    }
    firstBallot(c);
  }
  const counted = new Set(
    d.pool.filter((p) => p.profile.background !== 'independent').map((p) => p.playerId),
  );
  while (
    d.ended.length < d.order.length &&
    d.picks.filter((p) => counted.has(p.playerId)).length < limits.overall
  ) {
    const clubId = currentBidder(d);
    if (!d.ended.includes(clubId)) {
      const ownTurn = manual && clubId === own;
      const extra =
        d.round > limits.standard &&
        !d.ended.some((club) => d.picks.filter((p) => p.clubId === club).length < limits.standard);
      if (ownTurn && input.kind === 'auto' && !extra) return;
      const pool = remaining(d);
      const selected = input.kind === 'bid' ? input.playerId : null;
      const pick = extra
        ? null
        : ownTurn
          ? selected === null
            ? null
            : pool.find((p) => p.playerId === selected)
          : cpuChoice(c, clubId, pool);
      ensure(pick !== undefined, 'すでに交渉権が確定した候補です。');
      if (!pick) d.ended.push(clubId);
      else
        d.picks.push({
          clubId,
          playerId: pick.playerId,
          round: d.round,
          attempt: 1,
          bidders: [clubId],
          signed: null,
        });
      if (ownTurn) input = { kind: 'auto' };
    }
    d.cursor++;
    if (d.cursor === d.order.length) {
      d.cursor = 0;
      d.round++;
    }
  }
  d.stage = 'contracts';
}
/** 画面操作ごとに新しい年度スナップショットを返す。再開時は候補と抽選用乱数を保存から復元する。 */
export function draftStep(current: Career, year: number, input: DraftAction): Career {
  const prior = current.season.draft;
  ensure(
    current.draftConfig && current.season.phase === 'offseason' && prior?.year === year,
    'ドラフトの年度が一致しません。',
  );
  const d = { ...prior, picks: structuredClone(prior.picks), ended: [...prior.ended] };
  const c = { ...current, season: { ...current.season, draft: d } };
  const own = c.controlledClubId,
    limits = c.draftConfig!.limits;
  if (input.kind === 'reveal') {
    const show = d.presentation;
    ensure(show, '発表中の指名はありません。');
    if (input.ticket !== undefined) {
      const pick = d.picks.slice(show.start).find((v) => v.bidders.includes(own));
      ensure(
        pick?.round === 1 &&
          pick.bidders.includes(own) &&
          pick.bidders.length > 1 &&
          show.ticket === undefined,
        'くじを選べません。',
      );
      ensure(
        Number.isInteger(input.ticket) && input.ticket >= 0 && input.ticket < pick.bidders.length,
        'くじの番号が不正です。',
      );
      d.presentation = { ...show, ticket: input.ticket };
    } else delete d.presentation;
    return c;
  }
  ensure(!d.presentation, '指名の発表を完了してください。');
  if (input.kind === 'retain') {
    requestStay(c, input.playerId);
  } else if (input.kind === 'begin') {
    ensure(d.stage === 'departures', '退団者は確定済みです。');
    const ids = new Set(c.players.filter((p) => p.clubId === own).map((p) => p.playerId));
    ensure(
      new Set(input.releases).size === input.releases.length &&
        input.releases.every(
          (id) =>
            ids.has(id) &&
            !c.season.retiringIds.includes(id) &&
            (!c.market ||
              !guaranteed(
                c.players.find((p) => p.playerId === id)!,
                year + 1,
              )),
        ),
      '自由契約の対象が不正です。',
    );
    d.releases = [...d.releases.filter((id) => !ids.has(id)), ...input.releases];
    const squad = retained(c, own);
    ensure(canField(squad, limits), '残留する投手・野手または守備位置の人数が足りません。');
    ensure(squad.length < limits.roster, '入団枠を1人以上空けてください。');
    if (c.season.exitLog) {
      const log = c.season.exitLog;
      ensure(
        !log.requests.some((r) => r.outcome === 'stayed' && d.releases.includes(r.playerId)),
        '残留承諾後に自由契約にはできません。',
      );
      c.season.exitLog = {
        ...log,
        requests: log.requests.map((r) =>
          r.outcome === 'requested' ? { ...r, outcome: 'retired' } : r,
        ),
      };
    }
    d.stage = 'meeting';
  } else if (input.kind === 'contract') {
    ensure(d.stage === 'contracts', '指名が終了していません。');
    const ids = new Set(input.ids);
    ensure(
      ids.size === input.ids.length &&
        input.ids.every((id) => d.picks.some((p) => p.clubId === own && p.playerId === id)),
      '自軍に交渉権がありません。',
    );
    for (const club of c.clubs) {
      let room = limits.roster - retained(c, club.clubId).length;
      let cash =
        club.cashYen -
        retained(c, club.clubId).reduce((n, p) => n + p.contracts.at(-1)!.salaryYen, 0);
      for (const pick of d.picks.filter((p) => p.clubId === club.clubId)) {
        const salary = d.pool.find((p) => p.playerId === pick.playerId)!.askingYen;
        pick.signed = club.clubId === own ? ids.has(pick.playerId) : room > 0 && cash >= salary;
        if (pick.signed) {
          room--;
          cash -= salary;
        }
      }
      // 残留選手の前年俸が残高を超える場合は、次の契約更新で減額できるようにする。
      const renewalOnly = club.clubId === own && !ids.size;
      ensure(room >= 0 && (cash >= 0 || renewalOnly), '所属上限または契約予算を超えています。');
    }
    d.stage = 'ready';
  } else {
    ensure(
      d.stage === 'meeting' && (input.kind !== 'end' || d.round > 1),
      '現在はその指名操作ができません。',
    );
    meeting(c, input);
    if (input.kind !== 'auto' && input.present && prior.picks.length < d.picks.length) {
      const start = prior.picks.length;
      d.presentation = { start };
    }
  }
  return c;
}
export function autoOffseason(current: Career, stopAtContracts = false) {
  const d = current.season.draft!,
    own = current.controlledClubId;
  let c = current;
  if (d.stage === 'departures')
    c = draftStep(c, d.year, {
      kind: 'begin',
      releases: d.releases.filter((id) => c.players.find((p) => p.playerId === id)!.clubId === own),
    });
  if (c.season.draft!.stage === 'meeting') c = draftStep(c, d.year, { kind: 'auto' });
  if (!stopAtContracts && c.season.draft!.stage === 'contracts')
    c = draftStep(c, d.year, {
      kind: 'contract',
      ids: c.season.draft!.picks.filter((p) => p.clubId === own).map((p) => p.playerId),
    });
  return c;
}
