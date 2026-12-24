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
  for (const club of c.clubs) {
    const rotation = club.pitcherIds.slice(0, 3);
    const relief = club.pitcherIds.slice(3, 7).map((id, index) => {
      const role = (['relief', 'setup', 'closer', 'longRelief'] as const)[index]!;
      return {
        playerId: id,
        role,
        priority: index + 1,
        conditions: structuredClone(reliefConfig.templates[role]),
      };
    });
    m.clubs[club.clubId] = { rotation, rotationCursor: 0, relief, autoRest: true };
    const firstPitchers = [...rotation, ...relief.map((r) => r.playerId)];
    // 初期の野手12人と投手7人だけが一軍。二軍は独立した同球団の名簿。
    const batters = c.players.filter(
      (p) => p.clubId === club.clubId && !club.pitcherIds.includes(p.playerId),
    );
    const first = new Set([...batters.slice(0, 12).map((p) => p.playerId), ...firstPitchers]);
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
    rotation: m.clubs[clubId]!.rotation,
    relief: m.clubs[clubId]!.relief,
    autoRest: m.clubs[clubId]!.autoRest,
  });
}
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
    d.lineup.every((s) => d.firstIds.includes(s.playerId) && !club.pitcherIds.includes(s.playerId)),
    '理想オーダーには一軍野手を配置してください。二軍へ移した選手の打順も変更してください。',
  );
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
  ensure(typeof d.autoRest === 'boolean', '自動休養の指定が不正です。');
}
export function currentDate(c: Career) {
  return c.season.dates[c.season.dayIndex] ?? `${c.season.year}-11-30`;
}
/** 編成退出時の最終差分だけで登録履歴と10日の待機を作る。 */
export function commitFormation(career: Career, draft: FormationDraft) {
  ensure(
    career.management && career.season.phase === 'regular',
    'この保存では編成の確定に対応していません。',
  );
  validateFormation(career, career.controlledClubId, draft);
  const c = structuredClone(career),
    m = c.management!,
    date = currentDate(c);
  const club = c.clubs.find((v) => v.clubId === c.controlledClubId)!;
  const plan = m.clubs[club.clubId]!;
  const oldNext = plan.rotation[plan.rotationCursor % plan.rotation.length];
  for (const p of c.players.filter((p) => p.clubId === club.clubId && !p.retiredOn)) {
    const u = m.players[p.playerId]!,
      level = draft.firstIds.includes(p.playerId) ? 'first' : 'farm';
    if (u.level !== level) {
      u.level = level;
      u.eligibleOn = level === 'farm' ? dateAfter(date, m.config.reentryDays) : null;
      m.registrationLog.push({ playerId: p.playerId, date, level, eligibleOn: u.eligibleOn });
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
  plan.autoRest = draft.autoRest;
  return c;
}
function fieldingFit(
  p: CareerPlayer,
  position: CareerClub['lineup'][number]['position'],
  c: Career,
) {
  const cfg = c.management!.config;
  const skill = position === 'DH' ? null : p.development.positionSkills[position];
  return (
    (p.abilities['batting.contactVsRight'].valueMilli +
      p.abilities['batting.powerVsRight'].valueMilli) *
      cfg.battingAbilityWeight +
    p.abilities['fielding.range'].valueMilli * cfg.fieldingAbilityWeight +
    (skill?.aptitudeMilli ?? 0) * cfg.aptitudeWeight +
    (skill?.familiarity.valueMilli ?? 0) * cfg.familiarityWeight
  );
}
function needsRest(c: Career, p: CareerPlayer) {
  const cfg = c.management!.config;
  const reasons = [];
  if (p.energyMilli < cfg.restEnergyMilli) reasons.push('体力低下');
  if (p.fatigueMilli >= cfg.restFatigueMilli) reasons.push('疲労');
  if (c.management!.players[p.playerId]!.condition.conditionMilli < cfg.restConditionMilli)
    reasons.push('調子低下');
  return reasons.join('・');
}
export function selectTeam(c: Career, clubId: string, date: string): GameSelection {
  const club = c.clubs.find((v) => v.clubId === clubId)!,
    m = c.management!,
    cfg = m.config,
    plan = m.clubs[clubId]!;
  const roster = c.players.filter((p) => p.clubId === clubId && !p.retiredOn);
  const first = roster.filter((p) => m.players[p.playerId]!.level === 'first');
  const firstIds = new Set(first.map((p) => p.playerId));
  const get = (id: string) => roster.find((p) => p.playerId === id)!;
  const order = [
    ...plan.rotation.slice(plan.rotationCursor),
    ...plan.rotation.slice(0, plan.rotationCursor),
  ].filter((id) => firstIds.has(id));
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
  const starterId = order.find(rested) ?? order[0];
  ensure(starterId, '一軍に先発候補がいません。');
  const starterReason =
    starterId === order[0]
      ? rested(starterId)
        ? 'ローテーション順'
        : '先発候補全員が休養基準未達のため、登録内の予定先発を起用'
      : '予定先発を登板間隔・体力・疲労・調子で休養し、次の候補を起用';
  const changes: GameSelection['changes'] = [];
  const notices: NonNullable<GameSelection['notices']> = [];
  const lineup = structuredClone(club.lineup);
  const used = new Set(lineup.map((s) => s.playerId));
  for (const [index, slot] of lineup.entries()) {
    const ideal = get(slot.playerId);
    const reason = !firstIds.has(slot.playerId)
      ? '一軍登録外'
      : plan.autoRest
        ? needsRest(c, ideal)
        : '';
    if (!reason) continue;
    const candidates = first.filter(
      (p) => !club.pitcherIds.includes(p.playerId) && !used.has(p.playerId),
    );
    candidates.sort(
      (a, b) =>
        Number(!!needsRest(c, a)) - Number(!!needsRest(c, b)) ||
        fieldingFit(b, slot.position, c) - fieldingFit(a, slot.position, c) ||
        a.playerId.localeCompare(b.playerId),
    );
    const next = candidates.find((p) => !needsRest(c, p));
    if (next) {
      used.delete(slot.playerId);
      used.add(next.playerId);
      changes.push({ slot: index, idealId: slot.playerId, actualId: next.playerId, reason });
      slot.playerId = next.playerId;
    } else {
      ensure(firstIds.has(slot.playerId), '出場可能な野手が不足しています。');
      notices.push({
        playerId: slot.playerId,
        reason: `${reason}ですが、休養可能な控えがいないため理想オーダーを維持`,
      });
    }
  }
  const excluded: GameSelection['excluded'] = [];
  const relief = plan.relief.filter((r) => firstIds.has(r.playerId)).map((r) => r.playerId);
  const availableRelief = relief.filter((id) => {
    const p = get(id);
    if (p.energyMilli < cfg.reliefMinEnergyMilli || p.fatigueMilli >= cfg.reliefMaxFatigueMilli) {
      excluded.push({ playerId: id, reason: '救援の体力・疲労によるベンチ外' });
      return false;
    }
    return true;
  });
  for (const id of plan.rotation.filter((id) => id !== starterId && firstIds.has(id)))
    excluded.push({ playerId: id, reason: '先発ローテーションの休養日' });
  const benchIds = [
    ...new Set([
      ...lineup.map((s) => s.playerId),
      starterId,
      ...availableRelief,
      ...first.filter((p) => !club.pitcherIds.includes(p.playerId)).map((p) => p.playerId),
    ]),
  ].slice(0, cfg.benchLimit);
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
      return [id, Math.max(starter ? cfg.minimumStarterPitches : cfg.minimumReliefPitches, limit)];
    }),
  );
  return {
    clubId,
    playerNames: Object.fromEntries(
      roster.map((p) => [p.playerId, `${p.familyName} ${p.givenName}`]),
    ),
    starterId,
    starterReason,
    rotationNext: (plan.rotation.indexOf(starterId) + 1) % plan.rotation.length,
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
) {
  const m = c.management!;
  fixture.pitcherUsage = {
    version: 'pitcher-usage-v1',
    roleHandover: true,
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
            reliefRoles: plan.relief.filter((r) => ids.includes(r.playerId)),
            restPriority: Object.fromEntries(
              ids.map((id) => {
                const p = c.players.find((p) => p.playerId === id)!,
                  u = m.players[id]!;
                return [
                  id,
                  p.fatigueMilli >= m.config.restFatigueMilli ||
                  (!!u.lastPitchedOn &&
                    daysBetween(u.lastPitchedOn, currentDate(c)) === 1 &&
                    u.consecutiveDays >= m.config.preferredConsecutiveReliefDays)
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
export function recordUsage(c: Career, record: GameRecord) {
  const m = c.management!;
  const date = record.performance!.date;
  for (const side of ['away', 'home'] as const) {
    const selection = record.selection!.teams[side],
      clubId = selection.clubId;
    m.clubs[clubId]!.rotationCursor = selection.rotationNext;
    for (const p of c.players.filter((p) => p.clubId === clubId && !p.retiredOn)) {
      const u = m.players[p.playerId]!;
      if (u.level === 'first')
        u.conditionSamples = [
          ...u.conditionSamples,
          { gameId: record.state.gameId, date, valueMilli: u.condition.conditionMilli },
        ].slice(-10);
    }
    for (const slot of record.fixture.teams[side].lineup) {
      if (slot.position === 'DH') continue;
      const p = c.players.find((p) => p.playerId === slot.playerId)!,
        skill = p.development.positionSkills[slot.position];
      skill.familiarity.valueMilli = Math.min(
        skill.familiarity.ceilingMilli,
        skill.familiarity.valueMilli +
          m.config.familiarityGainMilli +
          Math.round((m.config.familiarityAptitudeWeightMilli * skill.aptitudeMilli) / 120000),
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
          m.config.familiarityGainMilli +
          Math.round((m.config.familiarityAptitudeWeightMilli * skill.aptitudeMilli) / 120000),
      );
    }
  }
}
export function advanceUsageConditions(c: Career, date: string) {
  for (const p of c.players.filter((p) => !p.retiredOn)) {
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
    ensure(['auto', 'first', 'farm'].includes(u.pin), '登録固定が不正です。');
    ensure(
      u.eligibleOn === null || /^\d{4}-\d{2}-\d{2}$/.test(u.eligibleOn),
      '再登録日が不正です。',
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
