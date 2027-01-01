import { springBonus } from './events.ts';
import { farmPlan, farmRelief, farmLines, experiencePriority, pitchLoad } from './farm.ts';
import type { Competition } from './types.ts';
import { defaultTactics } from '../game/fielder-types.ts';
import { usesSelection, usesSubstitutions } from '../../config/reboot/pennant.ts';
import { assignRoles, fielderValue, pitcherValue, dailyAdjustment } from './selection.ts';
import type { RegistrationReason } from './types.ts';
import { ensure, integer } from '../engine/validation.ts';
import { fnv1a32 } from '../world/identity.ts';
import { advanceConditionState } from '../world/condition.ts';
import { FIELD_POSITIONS } from '../players/abilities.ts';
import { validateReliefConfig, validateReliefRules } from '../game/relief.ts';
import { reliefConfig } from '../../config/relief.ts';
import { managementConfig, conditionConfig } from '../../config/reboot/management.ts';
import type {
  Career,
  CareerClub,
  CareerPlayer,
  FormationDraft,
  UsagePlayer,
  GameSelection,
} from './types.ts';
import type { GameFixture, GameRecord, TeamSide } from '../game/types.ts';

export function dateAfter(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
export function usagePlayer(c: Career, p: CareerPlayer, date: string, first: boolean): UsagePlayer {
  const wave = c.management?.conditionConfig ?? conditionConfig;
  const spread =
    c.management?.config.initialConditionSpreadMilli ??
    managementConfig.initialConditionSpreadMilli;
  const seed = fnv1a32(`condition-seed-v1:${c.seed}:${p.playerId}`) || 1;
  return {
    level: first ? 'first' : 'farm',
    pin: 'auto',
    eligibleOn: null,
    lastPitchedOn: null,
    recentPitches: 0,
    consecutiveDays: 0,
    conditionSamples: [],
    condition: {
      conditionMilli: 50000,
      lastUpdatedOn: date,
      conditionModelVersion: 'condition-smooth-v1',
      conditionModelState: {
        modelId: 'condition-smooth',
        version: 'condition-smooth-v1',
        schemaId: 'condition-smooth-state-v1',
        state: {
          fromMilli: 50000,
          targetMilli: 50000 - spread + (seed % (spread * 2 + 1)),
          elapsedDays: 0,
          durationDays:
            wave.minSegmentDays + (seed % (wave.maxSegmentDays - wave.minSegmentDays + 1)),
          rng: {
            streamId: `condition-${p.playerId}`,
            algorithmVersion: 'xorshift32-v1',
            fullState: { word: seed },
            drawCount: 0,
          },
        },
      },
    },
  };
}
export function initializeManagement(c: Career) {
  c.management = {
    version: 'reboot-management-v1',
    reliefConfig: structuredClone(reliefConfig),
    config: structuredClone(managementConfig),
    conditionConfig: structuredClone(conditionConfig),
    players: {},
    clubs: {},
    registrationLog: [],
  };
  const m = c.management;
  if (c.pennant) m.config.starterRestDays = c.pennant.config.starterRestDays;
  for (const club of c.clubs) {
    const rotation = club.pitcherIds.slice(0, c.pennant?.config.rotationSize ?? 3);
    const relief = club.pitcherIds
      .slice(rotation.length, c.pennant?.config.firstPitchers ?? 7)
      .map((id, index) => {
        const role = (['relief', 'setup', 'closer', 'longRelief'] as const)[index % 4]!;
        return {
          playerId: id,
          role,
          priority: index + 1,
          conditions: structuredClone(reliefConfig.templates[role]),
        };
      });
    m.clubs[club.clubId] = {
      rotation,
      rotationCursor: 0,
      relief,
      autoRest: true,
      ...(usesSubstitutions(c.pennant?.config) ? { tactics: { ...defaultTactics } } : {}),
      ...(c.pennant ? { autoRegister: club.clubId !== c.controlledClubId } : {}),
    };
    const firstPitchers = [...rotation, ...relief.map((r) => r.playerId)];
    // R2は野手12・投手7、R3は開始時設定の人数を一軍へ。残りは同球団の二軍名簿。
    const batters = c.players.filter(
      (p) => p.clubId === club.clubId && !club.pitcherIds.includes(p.playerId),
    );
    const first = new Set([
      ...batters.slice(0, c.pennant?.config.firstBatters ?? 12).map((p) => p.playerId),
      ...firstPitchers,
    ]);
    for (const p of c.players.filter((p) => p.clubId === club.clubId))
      m.players[p.playerId] = usagePlayer(c, p, c.season.dates[0]!, first.has(p.playerId));
  }
}
export function formationDraft(c: Career, clubId = c.controlledClubId): FormationDraft {
  const club = c.clubs.find((v) => v.clubId === clubId)!;
  const m = c.management!;
  const own = c.players.filter((p) => p.clubId === clubId && !p.retiredOn);
  return structuredClone({
    firstIds: own.filter((p) => m.players[p.playerId]!.level === 'first').map((p) => p.playerId),
    pins: Object.fromEntries(own.map((p) => [p.playerId, m.players[p.playerId]!.pin])),
    lineup: club.lineup,
    ...(c.flex && { dh: m.clubs[clubId]!.dh ?? { mode: 'standard' } }),
    rotation: m.clubs[clubId]!.rotation,
    relief: m.clubs[clubId]!.relief,
    autoRest: m.clubs[clubId]!.autoRest,
    ...(usesSubstitutions(c.pennant?.config) && m.clubs[clubId]!.tactics
      ? { tactics: m.clubs[clubId]!.tactics }
      : {}),
    ...(m.clubs[clubId]!.autoRegister !== undefined
      ? { autoRegister: m.clubs[clubId]!.autoRegister }
      : {}),
  });
}
import { countsForeign } from './service.ts';
export function validateFormation(c: Career, clubId: string, d: FormationDraft) {
  const club = c.clubs.find((v) => v.clubId === clubId)!;
  const m = c.management!;
  const own = c.players.filter((p) => p.clubId === clubId && !p.retiredOn);
  const owned = new Set(own.map((p) => p.playerId));
  ensure(
    Array.isArray(d.firstIds) &&
      new Set(d.firstIds).size === d.firstIds.length &&
      d.firstIds.every((id) => owned.has(id)),
    '一軍登録に重複・他球団選手があります。',
  );
  if (c.market)
    ensure(
      own.filter((p) => d.firstIds.includes(p.playerId) && countsForeign(c, p)).length <=
        c.market.rules.registration.foreign,
      '外国人の一軍登録は5人までです。',
    );
  ensure(d.firstIds.length <= m.config.firstLimit, `一軍登録は${m.config.firstLimit}人までです。`);
  ensure(
    Object.keys(d.pins).length === own.length &&
      own.every((p) => ['auto', 'first', 'farm'].includes(d.pins[p.playerId]!)),
    '所属全選手の固定指定が必要です。',
  );
  for (const p of own) {
    const first = d.firstIds.includes(p.playerId),
      u = m.players[p.playerId]!;
    ensure(d.pins[p.playerId] !== 'first' || first, `${p.familyName}は一軍固定です。`);
    ensure(d.pins[p.playerId] !== 'farm' || !first, `${p.familyName}は二軍固定です。`);
    ensure(
      !first || u.level === 'first' || !u.eligibleOn || u.eligibleOn <= currentDate(c),
      `${p.familyName}は${u.eligibleOn}まで再登録できません。`,
    );
  }
  ensure(
    d.lineup.length === 9 &&
      new Set(d.lineup.map((s) => s.playerId)).size === 9 &&
      new Set(d.lineup.map((s) => s.position)).size === 9,
    '打順・守備位置は9枠を重複なく指定してください。',
  );
  ensure(
    d.lineup.every(
      (s) => d.firstIds.includes(s.playerId) && (!!c.flex || !club.pitcherIds.includes(s.playerId)),
    ),
    '理想オーダーには一軍野手を配置してください。二軍へ移した選手の打順も変更してください。',
  );
  if (d.dh) {
    ensure(
      c.flex && ['standard', 'dual', 'none'].includes(d.dh.mode),
      'このセーブでは選択できないDH設定です。',
    );
    if (d.dh.cancelFrom !== undefined) {
      ensure(d.dh.mode !== 'none', 'DHなしでは解除できません。');
      integer(d.dh.cancelFrom, 2, 12, 'DH解除回');
    }
  }
  const positions = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'];
  ensure(
    d.lineup.every((s) => positions.includes(s.position)),
    '守備位置が不正です。',
  );
  ensure(
    d.rotation.length > 0 &&
      new Set(d.rotation).size === d.rotation.length &&
      d.rotation.every((id) => club.pitcherIds.includes(id) && owned.has(id)),
    '先発ローテーションを重複なく設定してください。',
  );
  ensure(
    d.rotation.some((id) => d.firstIds.includes(id)),
    '一軍に先発候補が必要です。',
  );
  validateReliefRules(d.relief, club.pitcherIds);
  ensure(
    d.relief.every((r) => owned.has(r.playerId) && !d.rotation.includes(r.playerId)) &&
      new Set(d.relief.map((r) => r.playerId)).size === d.relief.length,
    '先発と救援の役割を重複させないでください。',
  );
  ensure(
    d.relief.some((r) => d.firstIds.includes(r.playerId)),
    '一軍に救援候補が必要です。',
  );
  ensure(
    own
      .filter((p) => d.firstIds.includes(p.playerId) && club.pitcherIds.includes(p.playerId))
      .every(
        (p) => d.rotation.includes(p.playerId) || d.relief.some((r) => r.playerId === p.playerId),
      ),
    '一軍投手全員に先発または救援の役割を設定してください。',
  );
  ensure(
    d.autoRegister === undefined || typeof d.autoRegister === 'boolean',
    '登録自動化の指定が不正です。',
  );
  if (usesSubstitutions(c.pennant?.config)) {
    const tactics = d.tactics;
    ensure(
      tactics &&
        (['hit', 'run', 'defense'] as const).every((k) =>
          ['active', 'normal', 'cautious'].includes(tactics[k]),
        ),
      '野手の自動采配方針が不正です。',
    );
  } else ensure(!d.tactics, '旧プレイの選考方式は変更できません。');
  ensure(typeof d.autoRest === 'boolean', '自動休養の指定が不正です。');
}
export function currentDate(c: Career) {
  return c.season.dates[c.season.dayIndex] ?? `${c.season.year}-11-30`;
}
/** 保存済みの編成との差分。登録順や編集中の往復は登録変更に数えない。 */
export function formationChanges(saved: FormationDraft, draft: FormationDraft) {
  const before = new Set(saved.firstIds);
  const after = new Set(draft.firstIds);
  const promoted = draft.firstIds.filter((id) => !before.has(id));
  const demoted = saved.firstIds.filter((id) => !after.has(id));
  const registration = promoted.length > 0 || demoted.length > 0;
  const key = (d: FormationDraft) => JSON.stringify({ ...d, firstIds: [...d.firstIds].sort() });
  return { promoted, demoted, registration, dirty: registration || key(saved) !== key(draft) };
}

/** 確定された最終差分だけで登録履歴と再登録待機を作る。 */
export function commitFormation(career: Career, draft: FormationDraft) {
  ensure(
    career.management && career.season.phase === 'regular',
    'この保存では編成の確定に対応していません。',
  );
  const c = {
    ...career,
    clubs: structuredClone(career.clubs),
    management: structuredClone(career.management),
  };
  applyFormation(c, career.controlledClubId, draft);
  return c;
}
/** 所有者が管理する日次候補だけを変更。人間とCPUで同じ登録検査・履歴を使う。 */
export function applyFormation(
  c: Career,
  clubId: string,
  draft: FormationDraft,
  reasons?: ReadonlyMap<string, RegistrationReason>,
) {
  validateFormation(c, clubId, draft);
  const m = c.management!,
    date = currentDate(c);
  const club = c.clubs.find((v) => v.clubId === clubId)!;
  const plan = m.clubs[club.clubId]!;
  const oldNext = plan.rotation[plan.rotationCursor % plan.rotation.length];
  for (const p of c.players.filter((p) => p.clubId === club.clubId && !p.retiredOn)) {
    const u = m.players[p.playerId]!,
      level = draft.firstIds.includes(p.playerId) ? 'first' : 'farm';
    if (u.level !== level) {
      u.level = level;
      u.eligibleOn = level === 'farm' ? dateAfter(date, m.config.reentryDays) : null;
      m.registrationLog.push({
        playerId: p.playerId,
        date,
        level,
        eligibleOn: u.eligibleOn,
        ...(usesSelection(c.pennant?.config)
          ? { clubId, reason: reasons?.get(p.playerId) ?? ('manual' as const) }
          : {}),
      });
    }
    u.pin = draft.pins[p.playerId]!;
  }
  club.lineup = structuredClone(draft.lineup);
  plan.rotationCursor =
    JSON.stringify(plan.rotation) !== JSON.stringify(draft.rotation)
      ? 0
      : Math.max(0, draft.rotation.indexOf(oldNext!));
  plan.rotation = [...draft.rotation];
  plan.relief = structuredClone(draft.relief);
  if (c.flex) plan.dh = { ...(draft.dh ?? { mode: 'standard' }) };
  plan.autoRest = draft.autoRest;
  if (draft.tactics) plan.tactics = { ...draft.tactics };
  if (draft.autoRegister !== undefined) plan.autoRegister = draft.autoRegister;
}
export function fieldingFit(
  p: CareerPlayer,
  position: CareerClub['lineup'][number]['position'],
  c: Career,
) {
  if (usesSelection(c.pennant?.config)) return fielderValue(p, position, null);
  const cfg = c.management!.config;
  const skill = position === 'DH' ? null : p.development.positionSkills[position];
  const batting =
    (p.abilities['batting.contactVsRight'].valueMilli +
      p.abilities['batting.powerVsRight'].valueMilli) *
    cfg.battingAbilityWeight;
  if (position === 'DH' && c.pennant?.config.version === 'reboot-pennant-v3') return batting;
  return (
    batting +
    p.abilities['fielding.range'].valueMilli * cfg.fieldingAbilityWeight +
    (skill?.aptitudeMilli ?? 0) * cfg.aptitudeWeight +
    (skill?.familiarity.valueMilli ?? 0) * cfg.familiarityWeight
  );
}
export function injured(c: Career, id: string, date = currentDate(c)) {
  const injury = c.management?.players[id]?.injury;
  return !!injury && injury.recoverOn > date;
}
function needsRest(c: Career, p: CareerPlayer) {
  const cfg = c.management!.config;
  const reasons = [];
  if (
    c.individuality &&
    (c.management!.players[p.playerId]?.cautionUntil ?? '') > currentDate(c) &&
    p.energyMilli < c.individuality.returnRestMilli
  )
    reasons.push('復帰直後');
  if (injured(c, p.playerId)) reasons.push('怪我');
  if (p.energyMilli < cfg.restEnergyMilli) reasons.push('体力低下');
  if (p.fatigueMilli >= cfg.restFatigueMilli) reasons.push('疲労');
  if (c.management!.players[p.playerId]!.condition.conditionMilli < cfg.restConditionMilli)
    reasons.push('調子低下');
  return reasons.join('・');
}
function starterPlan(c: Career, clubId: string, date: string, level: Competition) {
  const policy = c.pennant?.config;
  const club = c.clubs.find((v) => v.clubId === clubId)!,
    m = c.management!,
    cfg = m.config;
  const roster = c.players.filter((p) => p.clubId === clubId && !p.retiredOn);
  const first = roster.filter((p) => m.players[p.playerId]!.level === level);
  const plan =
    level === 'farm' && policy?.version === 'reboot-pennant-v6'
      ? farmPlan(
          c,
          first.filter((p) => !injured(c, p.playerId, date)),
          date,
          policy,
        )
      : m.clubs[clubId]!;
  const firstIds = new Set(first.map((p) => p.playerId));
  const get = (id: string) => roster.find((p) => p.playerId === id)!;
  const order = [
    ...plan.rotation.slice(plan.rotationCursor),
    ...plan.rotation.slice(0, plan.rotationCursor),
  ].filter((id) => firstIds.has(id) && !injured(c, id, date));
  const rested = (id: string) => {
    const p = get(id),
      u = m.players[id]!;
    return (
      (!u.lastPitchedOn || daysBetween(u.lastPitchedOn, date) > cfg.starterRestDays) &&
      p.energyMilli >= cfg.starterMinEnergyMilli &&
      p.fatigueMilli < cfg.starterMaxFatigueMilli &&
      u.condition.conditionMilli >= cfg.restConditionMilli
    );
  };
  const emergency = first
    .filter((p) => club.pitcherIds.includes(p.playerId) && !injured(c, p.playerId, date))
    .sort(
      (a, b) =>
        (usesSelection(policy)
          ? pitcherValue(b, true, policy) - pitcherValue(a, true, policy)
          : b.development.pitchingAptitudes.starterMilli -
            a.development.pitchingAptitudes.starterMilli) || a.playerId.localeCompare(b.playerId),
    )[0]?.playerId;
  const starterId = order.find(rested) ?? order[0] ?? emergency;
  ensure(starterId, '一軍に先発候補がいません。');
  const starterReason = !order.includes(starterId)
    ? '登録内の健康な救援投手を緊急先発に起用'
    : starterId === order[0]
      ? rested(starterId)
        ? 'ローテーション順'
        : '先発候補全員が休養基準未達のため、登録内の予定先発を起用'
      : '予定先発を登板間隔・体力・疲労・調子で休養し、次の候補を起用';
  return { starterId, starterReason, club, m, cfg, plan, roster, first, firstIds, get };
}
export function selectTeam(
  c: Career,
  clubId: string,
  date: string,
  level: Competition = 'first',
): GameSelection {
  const farm = level === 'farm';
  ensure(
    !farm || (c.pennant?.config.version === 'reboot-pennant-v6' && c.season.farmGames),
    'この保存に二軍の日程はありません。',
  );
  const { starterId, starterReason, club, m, cfg, plan, roster, first, firstIds, get } =
    starterPlan(c, clubId, date, level);
  const policy = c.pennant?.config;
  const current = usesSelection(policy) ? policy : null;
  const game = current
    ? (farm ? c.season.farmGames! : c.season.games).find(
        (g) => g.date === date && (g.awayClubId === clubId || g.homeClubId === clubId),
      )
    : undefined;
  const opponent = game ? (game.homeClubId === clubId ? game.awayClubId : game.homeClubId) : null;
  const other = opponent ? starterPlan(c, opponent, date, level) : null;
  const hand = other ? other.get(other.starterId).throwingHand : null;
  const priorities = new Map<string, number>();
  if (farm && current?.version === 'reboot-pennant-v6') {
    const recent = farmLines(c.season, current.farm).recent;
    for (const p of first) priorities.set(p.playerId, experiencePriority(p, recent, current.farm));
    first.sort((a, b) => priorities.get(b.playerId)! - priorities.get(a.playerId)!);
  }
  const score = (p: CareerPlayer, pos: CareerClub['lineup'][number]['position']) =>
    current
      ? fielderValue(p, pos, hand) +
        (farm ? 0 : springBonus(c, p)) +
        dailyAdjustment(p, m.players[p.playerId]!, current) +
        (priorities.get(p.playerId) ?? 0)
      : fieldingFit(p, pos, c);
  const changes: GameSelection['changes'] = [];
  const notices: NonNullable<GameSelection['notices']> = [];
  const lineup = structuredClone(club.lineup);
  if (current && (farm || clubId !== c.controlledClubId)) {
    const pool = first.filter((p) => !p.pitches.length && !injured(c, p.playerId, date));
    ensure(
      pool.length >= 9,
      farm
        ? '二軍の健康な野手が9人に満たないため進行できません。'
        : '健康な一軍野手が不足しています。編成で登録を変更してください。',
    );
    const daily = assignRoles(
      lineup,
      pool,
      (p, slot) => score(p, slot.position) - (plan.autoRest && needsRest(c, p) ? 1_000_000 : 0),
    );
    lineup.forEach((slot, i) => {
      const ideal = get(slot.playerId),
        next = daily[i]!;
      if (farm) {
        slot.playerId = next.playerId;
        return;
      }
      if (ideal === next) return;
      changes.push({
        slot: i,
        idealId: ideal.playerId,
        actualId: next.playerId,
        reason:
          needsRest(c, ideal) ||
          `${hand === 'L' ? '対左' : hand === 'R' ? '対右' : '両打席'}・守備配置・状態を考慮`,
      });
      slot.playerId = next.playerId;
    });
  } else {
    const used = new Set(lineup.map((s) => s.playerId));
    for (const [index, slot] of lineup.entries()) {
      const ideal = get(slot.playerId);
      const reason = injured(c, slot.playerId, date)
        ? '怪我'
        : !firstIds.has(slot.playerId)
          ? '一軍登録外'
          : plan.autoRest
            ? needsRest(c, ideal)
            : '';
      if (!reason) continue;
      const candidates = first.filter(
        (p) =>
          !club.pitcherIds.includes(p.playerId) &&
          !used.has(p.playerId) &&
          !injured(c, p.playerId, date),
      );
      candidates.sort(
        (a, b) =>
          Number(!!needsRest(c, a)) - Number(!!needsRest(c, b)) ||
          score(b, slot.position) - score(a, slot.position) ||
          a.playerId.localeCompare(b.playerId),
      );
      const next =
        candidates.find((p) => !needsRest(c, p)) ??
        (injured(c, ideal.playerId, date) ? candidates[0] : undefined);
      if (next) {
        used.delete(slot.playerId);
        used.add(next.playerId);
        changes.push({ slot: index, idealId: slot.playerId, actualId: next.playerId, reason });
        slot.playerId = next.playerId;
      } else {
        ensure(
          firstIds.has(slot.playerId) && !injured(c, slot.playerId, date),
          '健康な一軍野手が不足しています。編成で登録を変更してください。',
        );
        notices.push({
          playerId: slot.playerId,
          reason: `${reason}ですが、休養可能な控えがいないため理想オーダーを維持`,
        });
      }
    }
  }
  // 打順内のDHは投手打順の位置も示す。投手ローテーション自体には書き戻さない。
  const manual = !farm && clubId === c.controlledClubId;
  const dh: GameSelection['dh'] = c.flex
    ? { ...(manual && plan.dh ? plan.dh : { mode: 'standard' as const }) }
    : undefined;
  if (dh && c.flex) {
    const slot = lineup.find((s) => s.position === 'DH')!;
    const starting = lineup.find((s) => s.playerId === starterId);
    if (starting && starting !== slot) {
      // 同時に他の守備にはつけない。投手指定が優先。
      const next = first
        .filter(
          (p) =>
            !p.pitches.length &&
            !injured(c, p.playerId, date) &&
            !lineup.some((s) => s.playerId === p.playerId),
        )
        .sort((a, b) => score(b, starting.position) - score(a, starting.position))[0];
      ensure(next, '先発と守備位置が重複しています。控え野手を登録してください。');
      changes.push({
        slot: lineup.indexOf(starting),
        idealId: starterId,
        actualId: next.playerId,
        reason: '本日は先発登板のため守備を交代',
      });
      starting.playerId = next.playerId;
    }
    if (!manual) {
      // 他の投手を野手に回すのは、救援の選択肢を残せて打守の改善が見込める場合だけ。
      let best = c.flex.cpuMargin,
        swap: { id: string; slot: typeof slot } | undefined;
      const arms = first.filter(
        (p) => p.pitches.length && !injured(c, p.playerId, date) && !needsRest(c, p),
      );
      for (const p of arms) {
        const starter = p.playerId === starterId;
        if (
          !starter &&
          (!plan.relief.some((r) => r.playerId === p.playerId) ||
            arms.length <= c.flex.minReserveArms + 1)
        )
          continue;
        for (const dest of lineup) {
          if (starter && dest !== slot) continue;
          const gain = score(p, dest.position) - score(get(dest.playerId), dest.position);
          if (gain > best) {
            best = gain;
            swap = { id: p.playerId, slot: dest };
          }
        }
      }
      if (swap) {
        changes.push({
          slot: lineup.indexOf(swap.slot),
          idealId: swap.slot.playerId,
          actualId: swap.id,
          reason: '投手の打撃・守備と当日の体力を評価',
        });
        swap.slot.playerId = swap.id;
      }
    }
    if (slot.playerId === starterId && dh.mode === 'standard') dh.mode = 'dual';
    if (dh.mode !== 'standard' && slot.playerId !== starterId) {
      changes.push({
        slot: lineup.indexOf(slot),
        idealId: slot.playerId,
        actualId: starterId,
        reason: dh.mode === 'none' ? 'DHなし' : '先発投手兼DH',
      });
      slot.playerId = starterId;
    }
  }
  const excluded: GameSelection['excluded'] = [];
  const relief = plan.relief.filter((r) => firstIds.has(r.playerId)).map((r) => r.playerId);
  const availableRelief = relief.filter((id) => {
    const p = get(id);
    if (id === starterId || lineup.some((s) => s.playerId === id)) return false;
    if (injured(c, id, date)) {
      excluded.push({ playerId: id, reason: '怪我によるベンチ外' });
      return false;
    }
    if (p.energyMilli < cfg.reliefMinEnergyMilli || p.fatigueMilli >= cfg.reliefMaxFatigueMilli) {
      excluded.push({ playerId: id, reason: '救援の体力・疲労によるベンチ外' });
      return false;
    }
    return true;
  });
  for (const id of plan.rotation.filter(
    (id) => id !== starterId && firstIds.has(id) && !lineup.some((s) => s.playerId === id),
  ))
    excluded.push({ playerId: id, reason: '先発ローテーションの休養日' });
  // 登録5人のうち当日4人まで。先発を残し、必要なら同じ打順の控えと交代する。
  const limited = (id: string) => !farm && !!c.market && countsForeign(c, get(id));
  const cap = c.market?.rules.registration.bench ?? Infinity;
  if (!farm && c.market) {
    let count = Number(limited(starterId));
    for (const [i, slot] of lineup.entries()) {
      if (slot.playerId === starterId || !limited(slot.playerId) || ++count <= cap) continue;
      const replacement = first
        .filter(
          (p) =>
            !p.pitches.length &&
            !limited(p.playerId) &&
            !injured(c, p.playerId, date) &&
            !lineup.some((x) => x.playerId === p.playerId),
        )
        .sort((a, b) => score(b, slot.position) - score(a, slot.position))[0];
      ensure(replacement, '外国人ベンチ枠のため野手の入れ替えが必要です。');
      changes.push({
        slot: i,
        idealId: slot.playerId,
        actualId: replacement.playerId,
        reason: '外国人ベンチ枠',
      });
      slot.playerId = replacement.playerId;
    }
  }
  let usedForeign = 0;
  const benchIds = [
    ...new Set([
      ...lineup.map((s) => s.playerId),
      starterId,
      ...availableRelief,
      ...first
        .filter((p) => !club.pitcherIds.includes(p.playerId) && !injured(c, p.playerId, date))
        .map((p) => p.playerId),
    ]),
  ]
    .filter((id) => !limited(id) || ++usedForeign <= cap)
    .slice(0, cfg.benchLimit);
  for (const p of first)
    if (!benchIds.includes(p.playerId) && !excluded.some((x) => x.playerId === p.playerId))
      excluded.push({ playerId: p.playerId, reason: 'ベンチ枠外' });
  const pitchLimits = Object.fromEntries(
    [starterId, ...availableRelief.filter((id) => benchIds.includes(id))].map((id) => {
      const p = get(id),
        starter = id === starterId;
      const aptitude = p.development.pitchingAptitudes[starter ? 'starterMilli' : 'relieverMilli'];
      const scale = (base: number, value: number, max: number) =>
        (base + ((1000 - base) * value) / max) / 1000;
      const condition = m.players[id]!.condition.conditionMilli;
      const limit = Math.round(
        (starter ? cfg.starterBasePitches : cfg.reliefBasePitches) *
          scale(cfg.capacityBasePermille, p.abilities['physical.stamina'].valueMilli, 120000) *
          scale(cfg.aptitudeBasePermille, aptitude, 120000) *
          scale(cfg.energyBasePermille, p.energyMilli, 100000) *
          (1 + (((condition - 50000) / 50000) * cfg.conditionSwingPermille) / 1000),
      );
      const recent = m.players[id]!;
      const repeated =
        !starter &&
        c.reliefLoad &&
        recent.lastPitchedOn &&
        daysBetween(recent.lastPitchedOn, date) === 1;
      return [
        id,
        Math.max(
          starter ? cfg.minimumStarterPitches : cfg.minimumReliefPitches,
          repeated ? Math.round((limit * c.reliefLoad!.repeatLimitPercent) / 100) : limit,
        ),
      ];
    }),
  );
  return {
    clubId,
    playerNames: Object.fromEntries(
      roster.map((p) => [p.playerId, `${p.familyName} ${p.givenName}`]),
    ),
    starterId,
    ...(dh && { dh }),
    starterReason: farm
      ? '二軍自動選考・登板間隔、状態、投球能力、直近の球数を考慮'
      : starterReason,
    rotationNext: plan.rotation.includes(starterId)
      ? (plan.rotation.indexOf(starterId) + 1) % plan.rotation.length
      : plan.rotationCursor,
    lineup,
    changes,
    notices,
    benchIds,
    excluded,
    pitchLimits,
  };
}
export function attachUsageFixture(
  c: Career,
  fixture: GameFixture,
  teams: Record<TeamSide, GameSelection>,
  level: Competition = 'first',
) {
  const m = c.management!;
  fixture.pitcherUsage = {
    version: 'pitcher-usage-v1',
    roleHandover: true,
    ...(c.reliefLoad && { load: { ...c.reliefLoad } }),
    limits: { ...teams.away.pitchLimits, ...teams.home.pitchLimits },
  };
  fixture.reliefPolicy = {
    version: 'conditional-relief-v1',
    roleOrder: [...m.reliefConfig.roleOrder],
    teams: Object.fromEntries(
      (['away', 'home'] as const).map((side) => {
        const team = teams[side],
          plan = m.clubs[team.clubId]!,
          ids = fixture.teams[side].pitcherIds;
        return [
          side,
          {
            policyRevision: 1,
            reliefRoles:
              level === 'farm'
                ? farmRelief(m, ids.slice(1))
                : plan.relief.filter((r) => ids.includes(r.playerId)),
            restPriority: Object.fromEntries(
              ids.map((id) => {
                const p = c.players.find((p) => p.playerId === id)!,
                  u = m.players[id]!;
                return [
                  id,
                  p.fatigueMilli >= m.config.restFatigueMilli ||
                  (!!u.lastPitchedOn &&
                    daysBetween(u.lastPitchedOn, currentDate(c)) === 1 &&
                    u.consecutiveDays >= m.config.preferredConsecutiveReliefDays &&
                    !(
                      c.reliefLoad &&
                      u.consecutiveDays < c.reliefLoad.consecutiveMaxDays &&
                      u.recentPitches <= c.reliefLoad.previousMaxPitches &&
                      p.energyMilli >= m.config.restEnergyMilli &&
                      plan.relief.some(
                        (r) => r.playerId === id && (r.role === 'setup' || r.role === 'closer'),
                      )
                    ))
                    ? 2
                    : u.condition.conditionMilli < m.config.restConditionMilli
                      ? 1
                      : 0,
                ];
              }),
            ),
          },
        ];
      }),
    ) as NonNullable<GameFixture['reliefPolicy']>['teams'],
  };
}
export function recordUsage(c: Career, record: GameRecord, special = false) {
  const m = c.management!;
  const date = record.performance!.date;
  for (const side of ['away', 'home'] as const) {
    const selection = record.selection!.teams[side],
      clubId = selection.clubId;
    if (!special && record.competition !== 'farm')
      m.clubs[clubId]!.rotationCursor = selection.rotationNext;
    for (const p of c.players.filter((p) => p.clubId === clubId && !p.retiredOn)) {
      const u = m.players[p.playerId]!;
      if (
        !special &&
        (!c.individuality ||
          record.result!.batting.some(
            (b) => b.playerId === p.playerId && (b.plateAppearances || b.starts || b.substitutions),
          ) ||
          record.result!.pitching.some((q) => q.playerId === p.playerId && q.pitches)) &&
        u.level === (record.competition ?? 'first')
      )
        u.conditionSamples = [
          ...u.conditionSamples,
          { gameId: record.state.gameId, date, valueMilli: u.condition.conditionMilli },
        ].slice(-10);
    }
    const defenders = record.fielders
      ? record.result!.fielding!.filter(
          (f) =>
            f.position !== 'P' &&
            record.fixture.clubs.find((t) => t.clubId === clubId)!.playerIds.includes(f.playerId),
        )
      : record.fixture.teams[side].lineup;
    for (const slot of defenders) {
      if (slot.position === 'DH') continue;
      const p = c.players.find((p) => p.playerId === slot.playerId)!,
        skill = p.development.positionSkills[slot.position];
      skill.familiarity.valueMilli = Math.min(
        skill.familiarity.ceilingMilli,
        skill.familiarity.valueMilli +
          Math.round(
            (m.config.familiarityGainMilli +
              Math.round(
                (m.config.familiarityAptitudeWeightMilli * skill.aptitudeMilli) / 120000,
              )) *
              ('fieldingOuts' in slot
                ? slot.fieldingOuts / record.fielders!.settings.regulationOuts
                : 1),
          ),
      );
    }
    for (const id of record.state.usedPitcherIds![side]) {
      const u = m.players[id]!;
      u.consecutiveDays =
        u.lastPitchedOn && daysBetween(u.lastPitchedOn, date) === 1 ? u.consecutiveDays + 1 : 1;
      u.lastPitchedOn = date;
      u.recentPitches = record.state.pitcherPitchCounts[id] ?? 0;
      const skill = c.players.find((p) => p.playerId === id)!.development.positionSkills.P;
      skill.familiarity.valueMilli = Math.min(
        skill.familiarity.ceilingMilli,
        skill.familiarity.valueMilli +
          Math.round(
            (m.config.familiarityGainMilli +
              Math.round(
                (m.config.familiarityAptitudeWeightMilli * skill.aptitudeMilli) / 120000,
              )) *
              (c.pennant?.config.version === 'reboot-pennant-v6'
                ? pitchLoad(u.recentPitches, c.pennant.config.farm) / 1000
                : 1),
          ),
      );
    }
  }
}
export function advanceUsageConditions(c: Career, date: string) {
  for (const p of c.players.filter((p) => !p.retiredOn && !p.releasedOn)) {
    const u = c.management!.players[p.playerId]!;
    while (u.condition.lastUpdatedOn < date)
      u.condition = advanceConditionState(
        u.condition,
        c.management!.conditionConfig,
        dateAfter(u.condition.lastUpdatedOn, 1),
      );
  }
}
export function validateManagement(c: Career) {
  if (!c.management) return;
  const m = c.management;
  ensure(
    m.version === 'reboot-management-v1' && m.config.version === 'reboot-usage-v1',
    '起用モデルの版が不正です。',
  );
  for (const [key, value] of Object.entries(m.config))
    if (key !== 'version') integer(value as number, 0, 120000, key);
  integer(m.config.firstLimit, 10, 31, '一軍上限');
  integer(m.config.benchLimit, 10, 26, 'ベンチ上限');
  integer(m.config.reentryDays, 0, 365, '再登録日数');
  validateReliefConfig(m.reliefConfig);
  integer(m.config.initialConditionSpreadMilli, 0, 50000, '初期調子の振幅');
  for (const [key, value] of Object.entries(m.config))
    if (key.endsWith('Permille')) integer(value as number, 0, 1000, key);
  for (const key of [
    'starterBasePitches',
    'reliefBasePitches',
    'minimumStarterPitches',
    'minimumReliefPitches',
  ] as const)
    integer(m.config[key], 5, 200, key);
  ensure(
    m.config.minimumStarterPitches <= m.config.starterBasePitches &&
      m.config.minimumReliefPitches <= m.config.reliefBasePitches,
    '球数の下限が基準値を超えています。',
  );
  ensure(
    m.conditionConfig.version === 'condition-smooth-v1' && m.conditionConfig.neutralMilli === 50000,
    '調子モデルが不正です。',
  );
  integer(m.conditionConfig.minSegmentDays, 2, 365, '調子の最短区間');
  integer(
    m.conditionConfig.maxSegmentDays,
    m.conditionConfig.minSegmentDays,
    365,
    '調子の最長区間',
  );
  integer(m.conditionConfig.targetSpreadMilli, 0, 100000, '調子の振幅');
  integer(m.conditionConfig.reversionPermille, 0, 1000, '調子の中立復帰');
  ensure(m.conditionConfig.stageBoundariesMilli.length === 4, '調子の表示境界が不足しています。');
  let previous = 0;
  for (const value of m.conditionConfig.stageBoundariesMilli) {
    integer(value, previous + 1, 99999, '調子の表示境界');
    previous = value;
  }

  for (const p of c.players) {
    const u = m.players[p.playerId];
    ensure(u, '選手の登録・状態がありません。');
    ensure(['first', 'farm'].includes(u.level), '登録が不正です。');
    integer(u.condition.conditionMilli, 0, 100000, '調子');
    if (u.formWindow !== undefined) {
      ensure(
        usesSelection(c.pennant?.config) &&
          Array.isArray(u.formWindow) &&
          u.formWindow.length <= c.pennant.config.slumpWindowDays,
        '調子の履歴が不正です。',
      );
      for (const value of u.formWindow) integer(value, 0, 100000, '調子の履歴');
    }
    ensure(['auto', 'first', 'farm'].includes(u.pin), '登録固定が不正です。');
    ensure(
      u.eligibleOn === null || /^\d{4}-\d{2}-\d{2}$/.test(u.eligibleOn),
      '再登録日が不正です。',
    );
    if (u.injury)
      ensure(
        /^\d{4}-\d{2}-\d{2}$/.test(u.injury.occurredOn) && u.injury.recoverOn > u.injury.occurredOn,
        '怪我の復帰日が不正です。',
      );
    integer(u.recentPitches, 0, 10000, '直近球数');
    integer(u.consecutiveDays, 0, 365, '連投日数');
    const wave = u.condition.conditionModelState.state;
    integer(wave.fromMilli, 0, 100000, '調子の始点');
    integer(wave.targetMilli, 0, 100000, '調子の終点');
    integer(wave.durationDays, 2, 365, '調子の区間');
    integer(wave.elapsedDays, 0, wave.durationDays - 1, '調子の経過');
    for (const pos of FIELD_POSITIONS) {
      const skill = p.development.positionSkills[pos];
      ensure(skill, '守備適性がありません。');
      integer(skill.aptitudeMilli, 0, 120000, '守備適性');
      integer(skill.familiarity.valueMilli, 0, skill.familiarity.ceilingMilli, '習熟');
    }
    integer(p.development.pitchingAptitudes.starterMilli, 0, 120000, '先発適性');
    integer(p.development.pitchingAptitudes.relieverMilli, 0, 120000, '救援適性');
  }
  for (const club of c.clubs) {
    validateFormation(c, club.clubId, formationDraft(c, club.clubId));
    integer(
      m.clubs[club.clubId]!.rotationCursor,
      0,
      m.clubs[club.clubId]!.rotation.length - 1,
      'ローテーション位置',
    );
  }
}
