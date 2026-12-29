import type { Career, CareerPlayer, FormationDraft } from './types.ts';
import { currentDate, injured } from './management.ts';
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
  const arms = eligible.filter((p) => p.pitches.length),
    fields = eligible.filter((p) => !p.pitches.length);
  const positions = d.lineup.map((s) => s.position);
  const n = both ? cfg.firstPitchers : arms.length;
  const roles: Role[] = Array.from({ length: n }, (_, i) =>
    i < Math.min(n - 1, cfg.rotationSize) ? 'starter' : 'reliever',
  );
  const select = (pool: CareerPlayer[], needs: Role[]) =>
    assignRoles(
      needs,
      pool,
      (p, r) => value(p, r) + (both && d.pins[p.playerId] === 'first' ? 2000000 : 0),
    );
  if (both) {
    const needs: Role[] = [
      ...positions,
      'C',
      'SS',
      'CF',
      '3B',
      'RF',
      ...Array<Role>(cfg.firstBatters).fill('DH'),
    ].slice(0, cfg.firstBatters) as Role[];
    let candidates = eligible.slice();
    for (;;) {
      const next = [
        ...select(
          candidates.filter((p) => !p.pitches.length),
          needs,
        ),
        ...select(
          candidates.filter((p) => p.pitches.length),
          roles,
        ),
      ];
      const overseas = c.market ? next.filter((p) => countsForeign(c, p)) : [];
      if (!c.market || overseas.length <= c.market.rules.registration.foreign) {
        d.firstIds = next.map((p) => p.playerId);
        break;
      }
      const drop = overseas
        .filter((p) => d.pins[p.playerId] !== 'first')
        .sort(
          (a, b) =>
            value(a, a.pitches.length ? 'reliever' : 'DH') -
            value(b, b.pitches.length ? 'reliever' : 'DH'),
        )[0];
      if (!drop) throw new Error('外国人枠と一軍固定を確認してください。');
      candidates = candidates.filter((p) => p !== drop);
    }
    if (own.some((p) => d.pins[p.playerId] === 'first' && !registered(p)))
      throw new Error('一軍固定の人数と再登録期限を確認してください。');
  }
  if (both || mode === 'batters') {
    const field = assignRoles(
      positions,
      fields.filter((p) => registered(p) && !injured(c, p.playerId, date)),
      value,
    );
    d.lineup.forEach((s, i) => (s.playerId = field[i]!.playerId));
  }
  if (both || mode === 'pitchers') {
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
  return d;
}
