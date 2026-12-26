import type { FarmConfig } from '../../config/reboot/farm.ts';
import type { pennantConfig } from '../../config/reboot/pennant.ts';
import { ensure } from '../engine/validation.ts';
import { defaultTactics } from '../game/fielder-types.ts';
import { dailyAdjustment, pitcherValue } from './selection.ts';
import type {
  Career,
  CareerSeason,
  CareerManagement,
  CareerPlayer,
  UsageClub,
  GameBlock,
} from './types.ts';

function emptyLine() {
  return { games: 0, pa: 0, ab: 0, hits: 0, outs: 0, earned: 0, pitches: 0, strikeouts: 0 };
}
type FarmLine = ReturnType<typeof emptyLine>;
type Lines = Map<string, FarmLine>;
const cache = new WeakMap<CareerSeason, { day: number; season: Lines; recent: Lines }>();
/** 当日分は全試合終了まで対象外。直近は球団の直近N試合（欠場日を含む）。 */
export function farmLines(s: CareerSeason, cfg: FarmConfig) {
  const saved = cache.get(s);
  if (saved && saved.day === s.dayIndex) return saved;
  const data = {
    day: s.dayIndex,
    season: new Map<string, FarmLine>(),
    recent: new Map<string, FarmLine>(),
  };
  const played = new Map<string, number>();
  const today = s.dates[s.dayIndex];
  for (let i = (s.farmGames?.length ?? 0) - 1; i >= 0; i--) {
    const game = s.farmGames![i]!;
    const r = game.result;
    if (!r || (today && game.date >= today)) continue;
    // 同一リーグ全チームが同じ日に1試合ずつ行う。
    const n = (played.get(game.homeClubId) ?? 0) + 1;
    played.set(game.homeClubId, n);
    played.set(game.awayClubId, (played.get(game.awayClubId) ?? 0) + 1);
    for (const map of n <= cfg.recentGames ? [data.season, data.recent] : [data.season]) {
      const line = (id: string) => {
        const row = map.get(id) ?? emptyLine();
        if (!map.has(id)) map.set(id, row);
        row.games++;
        return row;
      };
      for (const b of r.batting) {
        const row = line(b.playerId);
        row.pa += b.plateAppearances;
        row.ab += b.atBats;
        row.hits += b.hits;
      }
      for (const p of r.pitching) {
        if (!p.pitches && !p.outsRecorded && !p.battersFaced) continue;
        const row = line(p.playerId);
        row.outs += p.outsRecorded;
        row.earned += p.earnedRuns;
        row.pitches += p.pitches;
        row.strikeouts += p.strikeouts;
      }
    }
  }
  cache.set(s, data);
  return data;
}
export function promotionBonus(line: FarmLine | undefined, pitcher: boolean, cfg: FarmConfig) {
  if (!line) return 0;
  const sample = pitcher ? line.outs : line.ab;
  if (!sample) return 0;
  const deviation = pitcher
    ? (cfg.referenceEraMilli - (27000 * line.earned) / sample) / cfg.eraSpreadMilli
    : ((1000 * line.hits) / sample - cfg.referenceAvgMilli) / cfg.avgSpreadMilli;
  const weight = sample / (sample + (pitcher ? cfg.priorOuts : cfg.priorAtBats));
  return Math.round(Math.max(-1, Math.min(1, deviation)) * weight * cfg.promotionCapMilli);
}
export function experiencePriority(p: CareerPlayer, recent: Lines, cfg: FarmConfig) {
  const r = recent.get(p.playerId);
  const exposure = p.pitches.length
    ? (r?.pitches ?? 0) / cfg.targetPitches
    : (r?.pa ?? 0) / cfg.targetTurns;
  const abilities = Object.values(p.abilities);
  const potential =
    abilities.reduce((n, a) => n + a.ceilingMilli - a.valueMilli, 0) / (120000 * abilities.length);
  return Math.round(
    Math.max(0, 1 - exposure) * cfg.opportunityMilli + potential * cfg.potentialMilli,
  );
}

export function farmRelief(m: CareerManagement, ids: string[]): UsageClub['relief'] {
  return ids.map((playerId, i) => {
    const role = (['closer', 'setup', 'longRelief'] as const)[i] ?? 'relief';
    return {
      playerId,
      role,
      priority: i + 1,
      conditions: structuredClone(m.reliefConfig.templates[role]),
    };
  });
}
/** 試合専用。登録・一軍のローテ順・手動の役割を変更しない。 */
export function farmPlan(
  c: Career,
  healthy: CareerPlayer[],
  date: string,
  cfg: typeof pennantConfig,
): UsageClub {
  const m = c.management!,
    recent = farmLines(c.season, cfg.farm).recent;
  const arms = healthy.filter((p) => p.pitches.length);
  ensure(arms.length > 0, '二軍に健康な投手がいません。');
  const rated = arms.map((p) => {
    const id = p.playerId,
      u = m.players[id]!;
    const adjusted = dailyAdjustment(p, u, cfg) + experiencePriority(p, recent, cfg.farm);
    const rest = u.lastPitchedOn
      ? (Date.parse(date) - Date.parse(u.lastPitchedOn)) / 86400000
      : Infinity;
    const ready =
      rest > m.config.starterRestDays &&
      p.energyMilli >= m.config.starterMinEnergyMilli &&
      p.fatigueMilli < m.config.starterMaxFatigueMilli &&
      u.condition.conditionMilli >= m.config.restConditionMilli;
    return {
      id,
      ready,
      rest,
      starter: pitcherValue(p, true, cfg) + adjusted,
      relief: pitcherValue(p, false, cfg) + adjusted,
    };
  });
  rated.sort(
    (a, b) =>
      Number(b.ready) - Number(a.ready) ||
      (!a.ready ? b.rest - a.rest : 0) ||
      b.starter - a.starter,
  );
  const starter = rated.shift()!;
  const ids = rated
    .sort((a, b) => b.relief - a.relief)
    .slice(0, cfg.farm.reliefSpots)
    .map((a) => a.id);
  return {
    rotation: [starter.id],
    rotationCursor: 0,
    autoRest: true,
    relief: farmRelief(m, ids),
    tactics: { ...defaultTactics },
  };
}

export function pitchLoad(pitches: number, cfg: FarmConfig) {
  return Math.min(
    1000,
    Math.max(cfg.minimumPitchLoadPermille, Math.round((1000 * pitches) / cfg.fullPitchLoad)),
  );
}
/** 当日の登録と実出場を照合。違反時は日付も結果も確定しない。 */
export function checkAppearances(c: Career, blocks: GameBlock[]) {
  const seen = new Set<string>();
  for (const { record: r } of blocks) {
    const ids = new Set([
      ...r.result!.batting.map((b) => b.playerId),
      ...Object.values(r.state.usedPitcherIds!).flat(),
      ...(r.result!.fielding ?? []).map((f) => f.playerId),
    ]);
    for (const id of ids) {
      ensure(!seen.has(id), '同一選手が同日に複数試合へ出場しています。');
      ensure(
        c.management!.players[id]?.level === (r.competition ?? 'first'),
        '登録と出場区分が異なります。',
      );
      seen.add(id);
    }
  }
}
