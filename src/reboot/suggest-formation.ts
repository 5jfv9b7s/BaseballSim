import type { Career, CareerPlayer, FormationDraft } from './types.ts';
import { currentDate, injured, validateFormation } from './management.ts';
import { usesSelection } from '../../config/reboot/pennant.ts';
import {
  assignRoles,
  dailyAdjustment,
  fielderValue,
  pitcherValue,
  type Role,
} from './selection.ts';
import { countsForeign } from './service.ts';

/** 一回だけの提案。登録日・履歴・継続自動化・世界の乱数には触らない。 */
export function suggestFormation(
  c: Career,
  source: FormationDraft,
  mode: 'batters' | 'pitchers',
  both: boolean,
) {
  const cfg = c.pennant?.config,
    m = c.management!;
  if (!usesSelection(cfg)) throw new Error('このプレイでは自動編成を利用できません。');
  const d = structuredClone(source),
    date = currentDate(c);
  const own = c.players.filter((p) => p.clubId === c.controlledClubId && !p.retiredOn);
  const registered = (p: CareerPlayer) => d.firstIds.includes(p.playerId);
  const eligible = own.filter((p) => {
    const u = m.players[p.playerId]!;
    return both
      ? d.pins[p.playerId] !== 'farm' &&
          (u.level === 'first' || !u.eligibleOn || u.eligibleOn <= date)
      : registered(p);
  });
  const health = (p: CareerPlayer) =>
    dailyAdjustment(p, m.players[p.playerId]!, cfg) - (injured(c, p.playerId, date) ? 500000 : 0);
  const value = (p: CareerPlayer, role: Role) =>
    health(p) +
    (role === 'starter' || role === 'reliever'
      ? pitcherValue(p, role === 'starter', cfg)
      : (fielderValue(p, role, 'R') + fielderValue(p, role, 'L')) / 2);
  // 登録枠は一人一枠。野手オーダーに入っている投手は投手側の自動抹消から保護する。
  const pitching = mode === 'pitchers';
  const staffIds = new Set(c.clubs.find((club) => club.clubId === c.controlledClubId)!.pitcherIds);
  const target = (p: CareerPlayer) => staffIds.has(p.playerId) === pitching;
  const other = own.filter((p) => !target(p) && registered(p));
  const side = pitching ? '野手' : '投手';
  const locked = new Set(d.lineup.map((slot) => slot.playerId));
  const protect = (p: CareerPlayer) =>
    d.pins[p.playerId] === 'first' || (pitching && locked.has(p.playerId));
  const pool = eligible.filter(target);
  const count = both
    ? Math.min(
        pitching ? cfg.firstPitchers : cfg.firstBatters,
        m.config.firstLimit - other.length,
        pool.length,
      )
    : pool.length;
  const positions = d.lineup.map((s) => s.position);
  if (count < (pitching ? 2 : 9))
    throw new Error(
      side + 'の登録を維持すると必要な人数を確保できません。登録枠を確認してください。',
    );
  const roles: Role[] = Array.from({ length: count }, (_, i) =>
    i < Math.min(count - 1, cfg.rotationSize) ? 'starter' : 'reliever',
  );
  if (both) {
    const needs: Role[] = pitching
      ? roles
      : ([...positions, 'C', 'SS', 'CF', '3B', 'RF', ...Array<Role>(count).fill('DH')].slice(
          0,
          count,
        ) as Role[]);
    let candidates = pool;
    for (;;) {
      if (candidates.length < count)
        throw new Error(side + 'の登録を維持したまま外国人枠を満たせません。');
      const next = assignRoles(
        needs,
        candidates,
        (p, r) => value(p, r) + (protect(p) ? 2000000 : 0),
      );
      const all = [...other, ...next];
      if (
        !c.market ||
        all.filter((p) => countsForeign(c, p)).length <= c.market.rules.registration.foreign
      ) {
        d.firstIds = all.map((p) => p.playerId);
        break;
      }
      const priority = (p: CareerPlayer) => value(p, pitching ? 'reliever' : 'DH');
      const drop = next
        .filter((p) => countsForeign(c, p) && !protect(p))
        .sort((a, b) => priority(a) - priority(b))[0];
      if (!drop) throw new Error('一軍固定・打順を維持すると外国人枠を超えます。');
      candidates = candidates.filter((p) => p !== drop);
    }
  }
  if (!pitching) {
    const fields = pool;

    const field = assignRoles(
      positions,
      fields.filter((p) => registered(p) && !injured(c, p.playerId, date)),
      value,
    );
    d.lineup.forEach((s, i) => (s.playerId = field[i]!.playerId));
  }
  if (pitching) {
    const arms = pool,
      n = count;
    if (n < 2) throw new Error('先発と救援が必要です。');
    const staff = assignRoles(roles, arms.filter(registered), value);
    const starters = roles.filter((r) => r === 'starter').length;
    d.rotation = staff.slice(0, starters).map((p) => p.playerId);
    d.relief = staff
      .slice(starters)
      .sort((a, b) => value(b, 'reliever') - value(a, 'reliever'))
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
  try {
    validateFormation(c, c.controlledClubId, d);
  } catch (e) {
    throw new Error(
      side +
        '側は変更しません。' +
        (e instanceof Error ? e.message : '登録状況を確認してください。'),
    );
  }
  return d;
}
