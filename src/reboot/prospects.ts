import type { Career, CareerPlayer } from './types.ts';
import type { Prospect } from './draft-types.ts';
import { FIELD_POSITIONS, type FieldPosition } from '../players/abilities.ts';
import { nextRandom } from '../engine/rng.ts';
import { ensure } from '../engine/validation.ts';

const family =
  '相沢 浅野 阿部 石橋 上野 江口 大野 小川 加藤 金子 木村 黒田 小林 斉藤 坂本 清水 杉浦 高橋 田中 塚本 中村 西村 野村 原田 福田 本田 松岡 三浦 森山 山本 吉岡 渡辺 飯田 川口 安藤 秋元 藤井 竹内 神田 林 岩井 河野 土屋'.split(
    ' ',
  );
const given =
  '颯太 大樹 雅也 翔太 健司 光輝 陽向 拓真 隆平 蓮 大智 翔 駿介 直也 航平 悠斗 奏太 隼人 拓海 亮太 健 太一 蒼介 優也 大和 陸 誠 悠生 一真 和真 晴人 直人 哲平 海斗 亮 陽介 聡 直輝 陽平 敦 涼'.split(
    ' ',
  );
const clamp = (n: number) => Math.round(Math.min(120000, Math.max(0, n)));
export function draw(c: Career) {
  const r = nextRandom(c.generationRng);
  c.generationRng = r.state;
  return r.value;
}
export function generateProspects(c: Career): Prospect[] {
  const rules = c.draftConfig!,
    g = rules.generation,
    year = c.season.year;
  const choose = <T>(items: readonly T[]) => items[Math.floor(draw(c) * items.length)]!;
  const shift = (span: number) => Math.round((draw(c) * 2 - 1) * span);
  const positions = FIELD_POSITIONS.flatMap((pos) =>
    Array<FieldPosition>(rules.minimum[pos]).fill(pos),
  );
  ensure(positions.length <= rules.candidates, '候補の最低人数が総人数を超えています。');
  const weights = [...positions];
  while (positions.length < rules.candidates) positions.push(choose(weights));
  for (let i = positions.length - 1; i > 0; i--) {
    const j = Math.floor(draw(c) * (i + 1));
    [positions[i], positions[j]] = [positions[j]!, positions[i]!];
  }
  const origins = (Object.keys(rules.origins) as (keyof typeof rules.origins)[]).flatMap((k) =>
    Array<typeof k>(rules.origins[k].weight).fill(k),
  );
  // 初年度から保存されている投球フォームと持ち球の構成だけを雛形に使う。
  const base = c.players.filter((p) => p.draft.year === null);
  const arms = base.filter((p) => p.pitches.length),
    bats = base.filter((p) => !p.pitches.length);
  const names = new Set<string>();
  return positions.map((pos, i) => {
    const pitcher = pos === 'P',
      t = choose(pitcher ? arms : bats);
    const id = `draft-${year}-${String(i + 1).padStart(3, '0')}`,
      background = choose(origins),
      origin = rules.origins[background];
    const age = origin.min + Math.floor(draw(c) * (origin.max - origin.min + 1));
    const quality = (draw(c) + draw(c) + draw(c) - 1.5) * g.qualitySpan;
    const current = quality + origin.ready;
    const style = choose(
      pitcher
        ? ['本格派', '技巧派', '先発型', '救援型']
        : ['長距離型', '守備型', '巧打型', '俊足型'],
    );
    const talent = clamp(g.talentBase + origin.upside + shift(g.talentSpan));
    const ability = (value: number) => {
      const valueMilli = clamp(value);
      return {
        valueMilli,
        ceilingMilli: clamp(
          valueMilli + Math.max(0, g.headroom + origin.upside + shift(g.ceilingSpan)),
        ),
      };
    };
    let familyName = choose(family),
      givenName = choose(given);
    while (names.has(familyName + givenName)) {
      familyName = choose(family);
      givenName = choose(given);
    }
    names.add(familyName + givenName);
    const abilities = structuredClone(t.abilities);
    for (const key of Object.keys(abilities) as (keyof typeof abilities)[]) {
      const focus =
        style === '長距離型'
          ? key.includes('power')
          : style === '守備型'
            ? key.startsWith('fielding') || key.startsWith('catching')
            : style === '巧打型'
              ? key.includes('contact')
              : style === '俊足型'
                ? key.startsWith('running')
                : style === '先発型'
                  ? key === 'physical.stamina'
                  : style === '救援型'
                    ? key === 'physical.recovery'
                    : key.startsWith('pitching');
      abilities[key] = ability(
        g.base + current + shift(g.attributeSpan) + (focus ? g.styleBonus : 0),
      );
    }
    const development = structuredClone(t.development);
    development.growthProfile = {
      talentMilli: talent,
      ambitionMilli: clamp(g.talentBase + shift(g.ambitionSpan)),
    };
    const role = () => g.roleBase + shift(g.roleSpan);
    development.pitchingAptitudes = {
      starterMilli: pitcher ? clamp(role() + (style === '先発型' ? g.styleBonus : 0)) : 0,
      relieverMilli: pitcher ? clamp(role() + (style === '救援型' ? g.styleBonus : 0)) : 0,
    };
    const secondary = choose(FIELD_POSITIONS.filter((v) => v !== pos && v !== 'P'));
    for (const at of FIELD_POSITIONS) {
      const main = at === pos,
        sub = !pitcher && at === secondary;
      const aptitudeMilli = clamp(
        (main ? g.primaryAptitude : sub ? g.secondaryAptitude : g.otherAptitude) +
          shift(g.aptitudeSpan),
      );
      const valueMilli = clamp(
        (main
          ? g.primaryExperience + origin.ready
          : sub
            ? g.secondaryExperience
            : g.otherExperience) + shift(g.skillSpan),
      );
      development.positionSkills[at] = {
        aptitudeMilli,
        familiarity: {
          valueMilli,
          ceilingMilli: clamp(
            Math.max(
              valueMilli,
              g.skillCeiling + aptitudeMilli * g.familiarityCapFactor + shift(g.skillSpan),
            ),
          ),
        },
      };
    }
    const velocity =
      shift(g.velocitySpan) +
      Math.round(current / g.velocityPoints) +
      (style === '本格派' ? g.velocitySpan : 0);
    const pitches = t.pitches.map((source, j) => {
      const p = structuredClone(source);
      p.playerId = id;
      p.pitchId = id + '-pitch-' + (j + 1);
      p.acquisitionProgressMilli =
        j === 0 ? 100000 : Math.min(100000, clamp(g.pitchLearning + current + shift(g.skillSpan)));
      p.control = ability(
        g.pitchSkill + current + shift(g.attributeSpan) + (style === '技巧派' ? g.styleBonus : 0),
      );
      p.repeatability = ability(g.pitchSkill + current + shift(g.attributeSpan));
      const delta = Math.min(velocity, g.maxCentiKph - p.velocity.maxCentiKph);
      p.velocity.typicalCentiKph += delta;
      p.velocity.maxCentiKph += delta;
      if (p.delivery)
        p.delivery.spinRateRpm = Math.max(
          p.delivery.spinSpreadRpm,
          p.delivery.spinRateRpm + shift(g.spinSpan),
        );
      return p;
    });
    const peak = (n: number) => n + Math.floor(draw(c) * g.peakSpan);
    const prospect: CareerPlayer = {
      playerId: id,
      familyName,
      givenName,
      throwingHand: t.throwingHand,
      battingHand: choose(bats).battingHand,
      swingAggressionMilli: t.swingAggressionMilli,
      profile: {
        ...structuredClone(t.profile),
        playerId: id,
        displayName: null,
        primaryPosition: pos,
        birthDate: `${year + 1 - age}-0${1 + Math.floor(draw(c) * 3)}-01`,
        firstProYear: null,
        firstJapanSeasonId: null,
        careerStage: 'candidate',
        background,
        generationBatchId: 'draft-' + year,
      },
      development,
      abilities,
      pitches,
      clubId: null,
      retiredOn: null,
      training: pitcher ? 'pitching' : 'batting',
      energyMilli: 100000,
      fatigueMilli: 0,
      growthPeaks: {
        physical: peak(g.peaks.physical),
        technique: peak(g.peaks.technique),
        judgment: peak(g.peaks.judgment),
      },
      draft: { origin: 'draft', year, round: null, templateId: t.playerId },
      memberships: [],
      contracts: [],
      history: [],
    };
    return {
      ...prospect,
      style,
      askingYen: Math.max(
        g.minimumSalary,
        g.salaryBase + Math.round(current / g.salaryPoints) * g.salaryStep,
      ),
    };
  });
}
