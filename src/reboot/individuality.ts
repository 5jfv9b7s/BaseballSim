import type { Career, CareerPlayer, UsagePlayer } from './types.ts';
import type { PitchTypeCode } from '../data/pitch-types/index.ts';
import type { FieldPosition } from '../players/abilities.ts';
import type { IndividualityRules } from '../../config/reboot/individuality.ts';
import { individualityRules } from '../../config/reboot/individuality.ts';
import { fnv1a32 } from '../world/identity.ts';
import { ensure } from '../engine/validation.ts';

export type Focus = { position: FieldPosition } | { code: PitchTypeCode; progress: number };
export const zones = [
  'S_HL',
  'S_HC',
  'S_HR',
  'S_ML',
  'S_MC',
  'S_MR',
  'S_LL',
  'S_LC',
  'S_LR',
  'B_N',
  'B_NE',
  'B_E',
  'B_SE',
  'B_S',
  'B_SW',
  'B_W',
  'B_NW',
] as const;
export function enableIndividuality(c: Career) {
  if (c.balance && !c.individuality) c.individuality = structuredClone(individualityRules);
}

// 架空の傾向。球団・登録・表示順・日付・試合乱数から独立。IDとモデル版から復元する。
export function signature(p: CareerPlayer, r: IndividualityRules) {
  const bias = (key: string) => (fnv1a32(key + ':' + p.playerId + ':traits1') % 2001) / 1000 - 1;
  const a = p.abilities;
  const style = bias('swing');
  return {
    style: style < -0.42 ? -1 : style > 0.42 ? 1 : 0,
    aggression: Math.max(
      0,
      Math.min(
        100000,
        p.swingAggressionMilli + Math.round(100000 * r.aggressionSpread * bias('chase')),
      ),
    ),
    pull: bias('pull'),
    daring: bias('run'),
    corners: bias('edge'),
    courses: zones.map((z) => Math.round(2 * bias(z)) + 0),
    frame: a['catching.framing'].valueMilli,
    block: a['catching.blocking'].valueMilli,
    call: a['catching.gameCalling'].valueMilli,
    weights: Object.fromEntries(
      p.pitches.map((q) => [q.pitchId, Math.exp(bias(q.pitchId) * r.pitchSpread)]),
    ),
  };
}
export type Signature = ReturnType<typeof signature>;

export function pitchMix(c: Career, p: CareerPlayer, t: Signature) {
  const weights = p.pitches.map((q) =>
    q.acquisitionProgressMilli === 100000
      ? (c.pitchProfiles.profiles.find((v) => v.code === q.pitchTypeCode)?.selection.baseWeight ??
          0) * t.weights[q.pitchId]!
      : 0,
  );
  const total = weights.reduce((a, b) => a + b, 0);
  return weights.map((w) => (total ? w / total : 0));
}
export function lessons(c: Career, p: CareerPlayer) {
  if (!c.individuality || !p.pitches.length || p.pitches.length >= c.individuality.maxPitches)
    return [];
  return c.pitchProfiles.profiles.filter(
    (v) => v.code !== 'fastball' && !p.pitches.some((q) => q.pitchTypeCode === v.code),
  );
}
export function practice(c: Career, p: CareerPlayer, talent: number, ambition: number) {
  const r = c.individuality;
  if (!r) return;
  // 一軍・二軍とも通常練習の成功日にだけ実行。習得途中の球は試合・評価に渡さない。
  if (
    !p.focus &&
    p.clubId !== c.controlledClubId &&
    p.training === 'pitching' &&
    p.pitches.length < 4
  ) {
    const options = lessons(c, p);
    const option = options[fnv1a32('pitch' + p.playerId) % options.length];
    if (option) p.focus = { code: option.code, progress: 0 };
  }
  const target = p.focus;
  if (!target) return;
  if ('position' in target && p.training === 'fielding') {
    const skill = p.development.positionSkills[target.position],
      v = skill.familiarity;
    v.valueMilli = Math.min(
      v.ceilingMilli,
      v.valueMilli +
        Math.round(r.conversionGain * (0.5 + skill.aptitudeMilli / 120000) * (0.5 + talent)),
    );
  } else if ('code' in target && p.training === 'pitching') {
    const progress =
      target.progress + Math.round(r.learnMilli * (0.5 + talent) * (0.75 + 0.5 * ambition));
    if (progress < 100000) {
      p.focus = { ...target, progress };
      return;
    }
    const source = p.pitches[0]!;
    const rate = ['cutter', 'twoSeamer', 'shuuto'].includes(target.code)
      ? 0.96
      : ['curve', 'slowCurve', 'changeup'].includes(target.code)
        ? 0.82
        : 0.9;
    const fastest = Math.max(...p.pitches.map((q) => q.velocity.typicalCentiKph));
    const speed = Math.max(5000, Math.round(fastest * rate));
    const initial = (v: typeof source.control) => ({
      ...v,
      valueMilli: Math.round(v.valueMilli * r.newControl),
    });
    p.pitches.push({
      playerId: p.playerId,
      pitchId: p.playerId + '-learn-' + target.code,
      pitchTypeCode: target.code,
      acquisitionProgressMilli: 100000,
      control: initial(source.control),
      repeatability: initial(source.repeatability),
      velocity: {
        ...source.velocity,
        typicalCentiKph: speed,
        maxCentiKph: Math.min(20000, speed + 420),
      },
    });
    delete p.focus;
  }
}
export function checkIndividuality(c: Career) {
  const r = c.individuality;
  if (!r) return;
  ensure(
    !!c.balance &&
      r.version === individualityRules.version &&
      Object.values(r).length === Object.keys(individualityRules).length &&
      Object.entries(individualityRules).every(([k, v]) => r[k as keyof typeof r] === v),
    '選手特性のモデル版・設定が不正です。',
  );
  for (const p of c.players) {
    const f = p.focus;
    if (f)
      ensure(
        'position' in f
          ? Object.hasOwn(p.development.positionSkills, f.position)
          : Number.isInteger(f.progress) &&
              f.progress >= 0 &&
              f.progress < 100000 &&
              lessons(c, p).some((v) => v.code === f.code),
        '個別練習の設定が不正です。',
      );
  }
}
export function dayGap(from: string, to: string) {
  return (Date.parse(to) - Date.parse(from)) / 86400000;
}
export function health(u: UsagePlayer | undefined, date: string) {
  const i = u?.injury;
  if (i && date < i.recoverOn) return i.rehabOn && date >= i.rehabOn ? 'リハビリ' : '療養';
  return u?.cautionUntil && date < u.cautionUntil ? '復帰直後' : '通常';
}
