import { countsForeign } from './service.ts';
import { springBonus } from './events.ts';
import { farmLines, promotionBonus } from './farm.ts';
import { usesSelection } from '../../config/reboot/pennant.ts';
import { applyFormation, currentDate, daysBetween, formationDraft, injured } from './management.ts';
import {
  assignRoles,
  fielderValue,
  pitcherValue,
  type BatPosition,
  type Role,
} from './selection.ts';
import type { Career, CareerPlayer, RegistrationReason } from './types.ts';
import type { SelectionConfig } from '../../config/reboot/pennant.ts';

export const registrationLabels: Record<RegistrationReason, string> = {
  manual: '手動編成',
  injury: '怪我の補充',
  slump: '継続的な不調',
  ability: '戦力差',
  position: '守備位置の補充',
  role: '投手の役割補充',
  vacancy: '空き枠の補充',
};

function roleValue(p: CareerPlayer, role: Role, cfg: SelectionConfig) {
  return role === 'starter' || role === 'reliever'
    ? pitcherValue(p, role === 'starter', cfg)
    : fielderValue(p, role, null);
}

export function sustainedSlump(c: Career, p: CareerPlayer, cfg: SelectionConfig) {
  const samples = c.management!.players[p.playerId]!.formWindow ?? [];
  if (samples.length !== cfg.slumpWindowDays) return false;
  const recent = samples.slice(-7);
  return (
    samples.filter((v) => v < cfg.slumpThresholdMilli).length >= cfg.slumpDays &&
    recent.reduce((n, v) => n + v, 0) < cfg.slumpThresholdMilli * recent.length
  );
}

/** 登録の見直し。単日の体力・疲労・調子・対戦相手は評価に入れない。 */
export function reviewRoster(c: Career, clubId: string, cfg: SelectionConfig) {
  const m = c.management!,
    plan = m.clubs[clubId]!;
  const own = clubId === c.controlledClubId;
  if (own && !plan.autoRegister) return;
  const date = currentDate(c);
  const regular = date === c.season.calendar?.opening || c.season.dayIndex % cfg.reviewDays === 0;
  let eligible = c.players.filter((p) => {
    if (p.retiredOn || p.clubId !== clubId) return false;
    const u = m.players[p.playerId]!;
    return (
      u.level === 'first' ||
      (u.pin !== 'farm' && (!u.eligibleOn || u.eligibleOn <= date) && !injured(c, p.playerId, date))
    );
  });
  const first = (p: CareerPlayer) => m.players[p.playerId]!.level === 'first';
  const unavailable = (p: CareerPlayer) => injured(c, p.playerId, date);
  const longInjury = (p: CareerPlayer) =>
    unavailable(p) &&
    daysBetween(date, m.players[p.playerId]!.injury!.recoverOn) >= m.config.reentryDays;
  if (c.market) {
    const foreign = eligible
      .filter((p) => countsForeign(c, p))
      .sort((a, b) => Number(first(b)) - Number(first(a)));
    if (foreign.length > c.market.rules.registration.foreign) {
      const skip = new Set(foreign.slice(c.market.rules.registration.foreign));
      eligible = eligible.filter((p) => !skip.has(p));
    }
  }
  const registered = eligible.filter(first);
  const batters = registered.filter((p) => !p.pitches.length);
  const pitchers = registered.filter((p) => p.pitches.length);
  const healthyBatters = batters.filter((p) => !unavailable(p)).length;
  const rotation = plan.rotation.filter((id) => pitchers.some((p) => p.playerId === id));
  const starterGap = !rotation.some((id) => !injured(c, id, date));
  const reliefGap = !plan.relief.some(
    (r) => m.players[r.playerId]!.level === 'first' && !injured(c, r.playerId, date),
  );
  const urgent = healthyBatters < 9 || starterGap || reliefGap;
  if (
    !regular &&
    !urgent &&
    !registered.some(longInjury) &&
    registered.length === m.config.firstLimit
  )
    return;
  const d = formationDraft(c, clubId);
  const farm = cfg.version === 'reboot-pennant-v6' ? farmLines(c.season, cfg.farm).season : null;
  const rating = (p: CareerPlayer, role: Role) =>
    roleValue(p, role, cfg) +
    springBonus(c, p) +
    (!first(p) && farm && cfg.version === 'reboot-pennant-v6'
      ? promotionBonus(farm.get(p.playerId), !!p.pitches.length, cfg.farm)
      : 0);
  const reasons = new Map<string, RegistrationReason>();
  const pinned = (p: CareerPlayer) => m.players[p.playerId]!.pin === 'first';
  const rolePlayers = (role: Role) =>
    role === 'starter' || role === 'reliever' ? pitchers : batters;
  const fits = (p: CareerPlayer, role: Role) => {
    if (role === 'starter' || role === 'reliever') {
      const a = p.development.pitchingAptitudes;
      if (first(p) && rotation.includes(p.playerId) !== (role === 'starter')) return false;
      return (role === 'starter' ? a.starterMilli : a.relieverMilli) >= cfg.minimumPositionMilli;
    }
    if (role === 'DH') return true;
    const skill = p.development.positionSkills[role];
    return (skill.aptitudeMilli + skill.familiarity.valueMilli) / 2 >= cfg.minimumPositionMilli;
  };

  // 自軍は既存の健康な選手と理想オーダーを保護。空き枠と怪我の代替だけを扱う。
  if (own) {
    const ideal = new Set(d.lineup.map((s) => s.playerId));
    const ids = new Set(d.firstIds);
    const add = (role: Role, out?: CareerPlayer) => {
      const pitching = role === 'starter' || role === 'reliever';
      const next = eligible
        .filter((p) => {
          if (!!p.pitches.length !== pitching || first(p) || ids.has(p.playerId)) return false;
          // 二軍に残した手動の役割は維持し、欠員と逆の役割の投手は補充候補にしない。
          if (role === 'starter') return !d.relief.some((r) => r.playerId === p.playerId);
          return role !== 'reliever' || !d.rotation.includes(p.playerId);
        })
        .sort((a, b) => rating(b, role) - rating(a, role))[0];
      if (!next) return false;
      if (out) {
        ids.delete(out.playerId);
        reasons.set(out.playerId, 'injury');
      }
      const id = next.playerId;
      ids.add(id);
      reasons.set(id, out ? 'injury' : 'vacancy');
      if (pitching && !d.rotation.includes(id) && !d.relief.some((r) => r.playerId === id)) {
        if (role === 'starter') d.rotation.push(id);
        else
          d.relief.push({
            playerId: id,
            role: 'relief',
            priority: d.relief.length + 1,
            conditions: structuredClone(m.reliefConfig.templates.relief),
          });
      }
      return true;
    };
    for (const p of registered) {
      if (pinned(p) || ideal.has(p.playerId) || !unavailable(p)) continue;
      const starter = rotation.includes(p.playerId);
      if (
        !longInjury(p) &&
        !(p.pitches.length ? (starter ? starterGap : reliefGap) : healthyBatters < 9)
      )
        continue;
      add(
        p.pitches.length
          ? starter
            ? 'starter'
            : 'reliever'
          : p.profile.primaryPosition === 'P'
            ? 'DH'
            : p.profile.primaryPosition,
        p,
      );
    }
    for (let i = batters.length; i < cfg.firstBatters && ids.size < m.config.firstLimit; i++)
      if (!add('DH')) break;
    for (let i = pitchers.length; i < cfg.firstPitchers && ids.size < m.config.firstLimit; i++)
      if (!add('reliever')) break;
    if (!reasons.size) return;
    d.firstIds = [...ids];
  } else {
    // 同一の選手で複数の穴を埋めたことにしない。控えの守備枠も含めて同時に割り当てる。
    const positions = d.lineup.map((s) => s.position);
    const reserve: BatPosition[] = ['C', 'SS', 'CF', '3B', 'RF', 'DH', 'DH'];
    const fields: Role[] = [...positions, ...reserve].slice(0, cfg.firstBatters);
    const arms: Role[] = Array.from({ length: cfg.firstPitchers }, (_, i) =>
      i < cfg.rotationSize ? 'starter' : 'reliever',
    );
    const choose = (roles: Role[], pool: CareerPlayer[]) => {
      const current = rolePlayers(roles[0]!);
      const shortage = (role: Role) => !current.some((p) => !unavailable(p) && fits(p, role));
      const gaps = new Set(roles.filter(shortage));
      // 先発は一人でも適任者がいれば充足という扱いにはしない。
      if (
        roles.includes('starter') &&
        current.filter((p) => !unavailable(p) && fits(p, 'starter')).length < cfg.rotationSize
      )
        gaps.add('starter');
      const slumps = new Set(pool.filter((p) => sustainedSlump(c, p, cfg)));
      const selected = assignRoles(roles, pool, (p, role) => {
        // 固定、短期離脱、定期外の健康な現メンバーは原則維持。
        const hold = first(p) && !regular && !unavailable(p);
        const keep = pinned(p) || hold || (unavailable(p) && !longInjury(p) && !urgent);
        const bonus = keep ? 2_000_000 : first(p) ? cfg.registrationMarginMilli : 0;
        const penalty = unavailable(p) ? 500_000 : slumps.has(p) ? cfg.slumpPenaltyMilli : 0;
        const cover = gaps.has(role) && fits(p, role) ? cfg.registrationMarginMilli : 0;
        return rating(p, role) + bonus + cover - penalty;
      });
      const outgoing = current.filter((p) => !selected.includes(p));
      // 直接の交換でない複数枠の割当では、離脱・不調・不足枠の順に主因を記録する。
      for (const [index, p] of selected.entries()) {
        if (first(p)) continue;
        const role = roles[index]!;
        const out =
          outgoing.find(unavailable) ?? outgoing.find((v) => slumps.has(v)) ?? outgoing[0];
        const reason: RegistrationReason = !out
          ? 'vacancy'
          : unavailable(out)
            ? 'injury'
            : slumps.has(out)
              ? 'slump'
              : gaps.has(role) && fits(p, role)
                ? p.pitches.length
                  ? 'role'
                  : 'position'
                : 'ability';
        if (out) {
          reasons.set(out.playerId, reason);
          outgoing.splice(outgoing.indexOf(out), 1);
        }
        reasons.set(p.playerId, reason);
      }
      return selected;
    };
    const selected = choose(
      fields,
      eligible.filter((p) => !p.pitches.length),
    );
    const staff = choose(
      arms,
      eligible.filter((p) => p.pitches.length > 0),
    );
    d.firstIds = [...selected, ...staff].map((p) => p.playerId);
    d.lineup.forEach((s, i) => {
      s.playerId = selected[i]!.playerId;
    });
    const starters = staff.slice(0, cfg.rotationSize).map((p) => p.playerId);
    const newcomers = starters.filter((id) => !rotation.includes(id));
    d.rotation = rotation
      .map((id) => (starters.includes(id) ? id : newcomers.shift()!))
      .concat(newcomers);
    d.relief = staff
      .slice(cfg.rotationSize)
      .sort((a, b) => pitcherValue(b, false, cfg) - pitcherValue(a, false, cfg))
      .map((p, i) => {
        const role = (['closer', 'setup', 'longRelief'] as const)[i] ?? 'relief';
        return {
          playerId: p.playerId,
          role,
          priority: i + 1,
          conditions: structuredClone(m.reliefConfig.templates[role]),
        };
      });
  }
  const cursor = plan.rotationCursor;
  applyFormation(c, clubId, d, reasons);
  // 交代があっても次の順番を先頭に巻き戻さない。
  plan.rotationCursor = cursor % plan.rotation.length;
}

/** 当日の登録だけを作業用コピーに反映。起用見込みの閲覧で本体や履歴を更新しない。 */
export function previewRegistration(c: Career): Career {
  const cfg = c.pennant?.config;
  if (!usesSelection(cfg) || !c.management || c.season.phase !== 'regular') return c;
  const date = currentDate(c);
  const game = c.season.games.find(
    (g) => g.date === date && [g.awayClubId, g.homeClubId].includes(c.controlledClubId),
  );
  if (!game) return c;
  const m = c.management;
  const copy: Career = {
    ...c,
    clubs: structuredClone(c.clubs),
    management: {
      ...m,
      clubs: structuredClone(m.clubs),
      registrationLog: [],
      players: Object.fromEntries(Object.entries(m.players).map(([id, u]) => [id, { ...u }])),
    },
  };
  for (const id of [game.awayClubId, game.homeClubId]) reviewRoster(copy, id, cfg);
  return copy;
}
