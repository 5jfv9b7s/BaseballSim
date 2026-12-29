import type { Career, CareerPlayer } from './types.ts';
import { applyRights } from './winter.ts';
import { logMove } from './transfers.ts';
import { ensure } from '../engine/validation.ts';
import { countsForeign } from './service.ts';
import { canField, playingStrength } from './draft.ts';
import { usagePlayer } from './management.ts';
import { assignRoles, fielderValue } from './selection.ts';

// 年度末の登録を土台に、退団で空いた枠を補う。手動の固定・投手の役割は残す。
export function repair(c: Career, club: Career['clubs'][number], date?: string) {
  const m = c.management!,
    plan = m.clubs[club.clubId]!,
    cfg = c.pennant!.config;
  const players = c.players.filter((p) => p.clubId === club.clubId);
  ensure(
    players.length <= c.draftConfig!.limits.roster && canField(players, c.draftConfig!.limits),
    '来季の所属人数・守備位置が不足しています。',
  );
  club.pitcherIds = players.filter((p) => p.pitches.length).map((p) => p.playerId);
  const first = (p: CareerPlayer) => m.players[p.playerId]!.level === 'first';
  const staff = players.filter((p) => p.pitches.length && first(p)),
    bats = players.filter((p) => !p.pitches.length && first(p));
  const fill = (list: CareerPlayer[], arms: boolean, target: number) => {
    const pool = players.filter(
      (p) =>
        !!p.pitches.length === arms &&
        !first(p) &&
        m.players[p.playerId]!.pin !== 'farm' &&
        (!date || !m.players[p.playerId]!.eligibleOn || m.players[p.playerId]!.eligibleOn! <= date),
    );
    pool.sort((a, b) => playingStrength(c, b) - playingStrength(c, a));
    for (const p of pool) {
      if (list.length >= target || bats.length + staff.length >= m.config.firstLimit) break;
      if (
        c.market &&
        countsForeign(c, p) &&
        [...staff, ...bats].filter((v) => countsForeign(c, v)).length >=
          c.market.rules.registration.foreign
      )
        continue;
      const u = m.players[p.playerId]!;
      u.level = 'first';
      u.eligibleOn = null;
      list.push(p);
      m.registrationLog.push({
        playerId: p.playerId,
        level: 'first',
        date: date ?? c.season.year + 1 + '-04-01',
        eligibleOn: null,
        clubId: club.clubId,
        reason: 'vacancy',
      });
    }
  };
  fill(bats, false, 9);
  fill(staff, true, 2);
  fill(bats, false, cfg.firstBatters);
  fill(staff, true, cfg.firstPitchers);
  ensure(staff.length >= 2 && bats.length >= 9, '二軍固定を解除して一軍の欠員を補ってください。');
  const vacant = club.lineup.filter(
    (s) =>
      !bats.some((p) => p.playerId === s.playerId) &&
      !(c.flex && staff.some((p) => p.playerId === s.playerId)),
  );
  const pool = bats.filter((p) => !club.lineup.some((s) => s.playerId === p.playerId));
  const replacements = assignRoles(vacant, pool, (p, s) => fielderValue(p, s.position, null));
  vacant.forEach((slot, i) => {
    slot.playerId = replacements[i]!.playerId;
  });
  plan.rotation = plan.rotation.filter((id) => club.pitcherIds.includes(id));
  plan.relief = plan.relief.filter((r) => club.pitcherIds.includes(r.playerId));
  const active = (id: string) => staff.some((p) => p.playerId === id);
  const available = staff.filter(
    (p) =>
      !plan.rotation.includes(p.playerId) && !plan.relief.some((r) => r.playerId === p.playerId),
  );
  for (const p of available) {
    if (plan.rotation.filter(active).length < Math.min(cfg.rotationSize, staff.length - 1))
      plan.rotation.push(p.playerId);
    else
      plan.relief.push({
        playerId: p.playerId,
        role: 'relief',
        priority: plan.relief.length + 1,
        conditions: structuredClone(m.reliefConfig.templates.relief),
      });
  }
  if (!plan.rotation.some(active)) {
    const i = plan.relief.findIndex((r) => active(r.playerId));
    plan.rotation.push(plan.relief.splice(i, 1)[0]!.playerId);
  }
  if (!plan.relief.some((r) => active(r.playerId))) {
    const i = plan.rotation.findIndex(active);
    plan.relief.push({
      playerId: plan.rotation.splice(i, 1)[0]!,
      role: 'relief',
      priority: 1,
      conditions: structuredClone(m.reliefConfig.templates.relief),
    });
  }
  plan.rotationCursor = date ? plan.rotationCursor % plan.rotation.length : 0;
}
export function applyDraft(c: Career) {
  const d = c.season.draft!,
    year = c.season.year;
  ensure(d?.stage === 'ready', 'ドラフトと契約を確定してください。');
  for (const id of [...c.season.retiringIds, ...d.releases]) {
    const p = c.players.find((p) => p.playerId === id)!;
    ensure(p?.clubId, '退団者が重複しています。');
    if (c.market) {
      logMove(
        c,
        p,
        p.clubId,
        null,
        d.releases.includes(id) ? 'release' : 'retire',
        year + '-11-30',
      );
      delete p.deal;
    }
    p.memberships.at(-1)!.untilYear = year;
    p.clubId = null;
    if (d.releases.includes(id)) p.releasedOn = year + '-11-30';
    else {
      p.retiredOn = year + '-11-30';
      p.profile.careerStage = 'retired';
    }
    const u = c.management!.players[id]!;
    u.level = 'farm';
    u.pin = 'auto';
  }
  for (const pick of d.picks.filter((p) => p.signed)) {
    const p = structuredClone(d.pool.find((p) => p.playerId === pick.playerId)!);
    p.clubId = pick.clubId;
    p.profile.careerStage = 'active';
    p.profile.firstProYear = year + 1;
    p.profile.firstJapanSeasonId = 'reboot-S' + (year + 1);
    p.draft.round = pick.round;
    p.memberships = [{ clubId: pick.clubId, fromYear: year + 1, untilYear: null }];
    p.contracts = [
      { year: year + 1, clubId: pick.clubId, salaryYen: p.askingYen, origin: 'prototype-rookie' },
    ];
    c.players.push(p);
    c.management!.players[p.playerId] = usagePlayer(
      c,
      p,
      year + 1 + '-' + c.rules.startMonthDay,
      false,
    );
  }
  if (c.market) applyRights(c);
  for (const club of c.clubs) repair(c, club);
}
export function validateDraft(c: Career) {
  const d = c.season.draft;
  if (!c.draftConfig) {
    ensure(!d, 'ドラフト設定がありません。');
    return;
  }
  ensure(
    c.draftConfig.version === 'reboot-draft-v1' &&
      c.pennant?.config.version === 'reboot-pennant-v6',
    '未対応のドラフト形式です。',
  );
  // 過年度は保存済みの指名と実際の入団記録を照合する。退団後も追跡できる。
  const historical = new Map(c.players.map((p) => [p.playerId, p]));
  for (const s of c.archives) {
    const old = s.draft;
    ensure(old?.year === s.year && old.stage === 'ready', '過年度の指名記録がありません。');
    const ids = new Set(old.pool.map((p) => p.playerId));
    ensure(
      ids.size === c.draftConfig.candidates &&
        new Set(old.picks.map((p) => p.playerId)).size === old.picks.length &&
        old.picks.every((p) => {
          if (!ids.has(p.playerId) || typeof p.signed !== 'boolean') return false;
          const player = historical.get(p.playerId);
          if (!p.signed) return !player;
          return (
            player?.draft.year === s.year &&
            player.draft.round === p.round &&
            player.memberships[0]?.clubId === p.clubId &&
            player.contracts[0]?.year === s.year + 1
          );
        }),
      '過年度の指名・入団記録が一致しません。',
    );
  }
  if (!d) {
    ensure(c.season.phase === 'regular', 'ドラフト候補の記録がありません。');
    return;
  }
  const pool = new Set(d.pool.map((p) => p.playerId));
  const teams = new Set(c.clubs.map((t) => t.clubId));
  const players = new Set(c.players.map((p) => p.playerId));
  ensure(
    c.season.phase === 'offseason' &&
      d.year === c.season.year &&
      d.pool.length === c.draftConfig.candidates &&
      pool.size === d.pool.length &&
      d.pool.every(
        (p) => !players.has(p.playerId) && !p.clubId && p.profile.careerStage === 'candidate',
      ) &&
      d.order.length === teams.size &&
      new Set(d.order).size === teams.size &&
      d.order.every((id) => teams.has(id)),
    '年度・候補・指名順が不正です。',
  );
  const leaving = [...d.releases, ...c.season.retiringIds];
  ensure(
    new Set(leaving).size === leaving.length &&
      leaving.every((id) => historical.get(id)?.clubId) &&
      ['departures', 'meeting', 'contracts', 'ready'].includes(d.stage) &&
      d.cursor >= 0 &&
      d.cursor < teams.size &&
      Number.isInteger(d.cursor) &&
      d.ended.every((id) => teams.has(id)) &&
      new Set(d.ended).size === d.ended.length &&
      (d.stage !== 'departures' || d.picks.length === 0),
    '退団者または会議の進行状態が不正です。',
  );
  ensure(
    new Set(d.picks.map((p) => p.playerId)).size === d.picks.length &&
      new Set(d.picks.map((p) => p.clubId + '/' + p.round)).size === d.picks.length &&
      ((d.round === 1 && d.stage !== 'contracts' && d.stage !== 'ready') ||
        d.picks.filter((p) => p.round === 1).length === teams.size) &&
      d.picks.every(
        (p) =>
          pool.has(p.playerId) &&
          teams.has(p.clubId) &&
          p.bidders.includes(p.clubId) &&
          p.bidders.every((id) => teams.has(id)) &&
          new Set(p.bidders).size === p.bidders.length &&
          (d.stage === 'ready' ? typeof p.signed === 'boolean' : p.signed === null),
      ),
    '交渉権の重複または不正な契約です。',
  );
}
