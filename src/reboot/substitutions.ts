import { usesSubstitutions } from '../../config/reboot/pennant.ts';
import { defaultTactics } from '../game/fielder-types.ts';
import { ensure, integer } from '../engine/validation.ts';
import type { GameRecord, TeamSide } from '../game/types.ts';
import type { FielderState } from '../game/fielder-types.ts';
import { battingValue, defenseValue, dailyAdjustment } from './selection.ts';
import type { Career, GameBlock } from './types.ts';
import { substitutionConfig, type SubstitutionConfig } from '../../config/reboot/substitutions.ts';

export function validateSubstitutionConfig(cfg: SubstitutionConfig) {
  ensure(!!cfg, '野手交代設定がありません。');
  for (const key of Object.keys(substitutionConfig) as (keyof SubstitutionConfig)[]) {
    integer(cfg[key], 0, key.endsWith('Permille') ? 1000 : 120000, key);
  }
  integer(cfg.firstInning, 2, 12, '交代開始回');
  integer(cfg.regulationOuts, 1, 36, '基準守備アウト');
  integer(cfg.fullBattingTurns, 1, 12, '基準打席');
}

export function positionFactor(
  floor: number,
  familiarity: number,
  aptitude: number,
  settings?: SubstitutionConfig,
) {
  // 旧保存では0.5境界の丸めまで合わせるため乗除の順序を維持。
  if (!settings) return floor + Math.round(((1000 - floor) * familiarity) / 120000);
  const fraction = familiarity / 120000;
  // 両端の70%・100%を保ち、位置に慣れる途中は適性差も反映。
  const adjustment =
    (settings.aptitudeSharePermille / 1000) * (aptitude / 120000 - 0.5) * fraction * (1 - fraction);
  return floor + Math.round((1000 - floor) * (fraction + adjustment));
}

export function initializeFielders(c: Career, record: GameRecord) {
  const cfg = c.pennant?.config;
  if (!usesSubstitutions(cfg)) return;
  const m = c.management!;
  const values: FielderState['values'] = {};
  const team = (side: TeamSide) => {
    const t = record.fixture.teams[side];
    const bench = t.dh ? [...t.reserveIds!, ...t.pitcherIds.slice(1)] : t.reserveIds!;
    const daily = record.selection!.teams[side].benchIds;
    for (const id of [...t.lineup.map((s) => s.playerId), ...bench]) {
      const p = c.players.find((v) => v.playerId === id)!;
      ensure(
        daily.includes(id) && p.clubId === t.clubId && (!!t.dh || !p.pitches.length),
        '当日の野手名簿が不正です。',
      );
      const state = dailyAdjustment(p, m.players[id]!, cfg);
      const data: FielderState['values'][string] = {
        hit: {
          L: Math.round(battingValue(p, 'L') + state),
          R: Math.round(battingValue(p, 'R') + state),
        },
        rest:
          (record.competition === 'farm' || !!m.clubs[t.clubId]!.autoRest) &&
          (p.energyMilli < m.config.restEnergyMilli ||
            p.fatigueMilli >= m.config.restFatigueMilli ||
            m.players[id]!.condition.conditionMilli < m.config.restConditionMilli),
        running: Math.round(p.abilities['running.speed'].valueMilli + state),
        range: p.abilities['fielding.range'].valueMilli,
        catching: p.abilities['fielding.catching'].valueMilli,
        defense: {},
        factors: {},
      };
      for (const { position: pos } of t.lineup) {
        if (pos === 'DH') continue;
        const skill = p.development.positionSkills[pos];
        data.defense[pos] = Math.round(defenseValue(p, pos) + state);
        data.factors[pos] = positionFactor(
          cfg.positionExperienceFloorPermille,
          skill.familiarity.valueMilli,
          skill.aptitudeMilli,
          cfg.substitutions,
        );
      }
      values[id] = data;
    }
    return {
      ...(t.dh && {
        arm: {
          reserve: c.flex!.minReserveArms,
          margin: c.flex!.pinchMargin,
          current: t.pitcherIds[0]!,
          unused: t.pitcherIds.slice(1),
          noDh: t.dh.mode === 'none',
          dhFaced: false,
          ...(t.dh.cancelFrom && { cancelFrom: t.dh.cancelFrom }),
        },
      }),
      order: structuredClone(t.lineup),
      bench: [...bench],
      removed: [],
    };
  };
  const tactics = (side: TeamSide) =>
    structuredClone(
      record.competition === 'farm'
        ? defaultTactics
        : m.clubs[record.fixture.teams[side].clubId]!.tactics!,
    );
  record.fielders = {
    version: 'fielder-usage-v1',
    settings: structuredClone(cfg.substitutions),
    tactics: { home: tactics('home'), away: tactics('away') },
    values,
    teams: { home: team('home'), away: team('away') },
    changes: [],
  };
}

/**
 * 1日分の出場負荷（千分率）。試合前名簿と区別し、体力・疲労・傷病・練習で共有。
 * 通常v5は守備に就かなかった代打とDHを明示的に区別する。
 */
export function workload(blocks: GameBlock[]) {
  const loads = new Map<string, number>();
  for (const { record: r } of blocks) {
    if (!r.selection) {
      for (const p of r.fixture.players) loads.set(p.playerId, 1000);
      continue;
    }
    for (const id of Object.values(r.state.usedPitcherIds ?? {}).flat()) loads.set(id, 1000);
    const result = r.result!;
    if (!r.fielders) {
      for (const line of result.batting) loads.set(line.playerId, 1000);
      continue;
    }
    const cfg = r.fielders.settings;
    const dh = new Set(
      Object.values(r.fixture.teams).flatMap((t) =>
        t.lineup.filter((s) => s.position === 'DH').map((s) => s.playerId),
      ),
    );
    for (const m of r.fielders.changes) if (m.position === 'DH') dh.add(m.inId);
    const outs = new Map<string, number>();
    for (const f of result.fielding!)
      outs.set(f.playerId, (outs.get(f.playerId) ?? 0) + f.fieldingOuts);
    for (const line of result.batting) {
      const hitting = Math.min(
        1,
        (line.plateAppearances + (line.pinchRuns ?? 0)) / cfg.fullBattingTurns,
      );
      const fielding = Math.min(1, (outs.get(line.playerId) ?? 0) / cfg.regulationOuts);
      const share = dh.has(line.playerId) ? 1000 : cfg.offenseSharePermille;
      const load = hitting * share + fielding * (1000 - share);
      loads.set(line.playerId, Math.max(cfg.minimumLoadPermille, Math.round(load)));
    }
  }
  return loads;
}
