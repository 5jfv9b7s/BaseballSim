import { playerEdits } from './player-edits.ts';
import { initialData } from '../../reboot/data.ts';
import { pennantClubs } from './clubs.ts';
import { pennantConfig, pennantRules } from '../../../config/reboot/pennant.ts';
import { fnv1a32 } from '../../world/identity.ts';
import type { CareerClub, CareerPlayer } from '../../reboot/types.ts';

/** 既存の能力・個人持ち球をテンプレートとして使う。追加選手は独立IDで区別する。 */
export function initialPennantData() {
  const base = initialData(true);
  const players: CareerPlayer[] = [],
    clubs: CareerClub[] = [];
  for (const [clubIndex, definition] of pennantClubs.entries()) {
    const source = base.clubs[clubIndex % base.clubs.length]!;
    const pool = base.players.filter((p) => p.clubId === source.clubId);
    const own = clubIndex < 4 ? structuredClone(pool) : [];
    for (const pitcher of [false, true]) {
      const templates = pool.filter((p) => !!p.pitches.length === pitcher);
      const target = pitcher
        ? pennantConfig.pitchersPerClub
        : pennantConfig.rosterSize - pennantConfig.pitchersPerClub;
      const existing = own.filter((p) => !!p.pitches.length === pitcher).length;
      for (let index = existing; index < target; index++) {
        const template = templates[index % templates.length]!;
        const p = structuredClone(template);
        const id = `reboot-${definition.clubId}-${pitcher ? 'p' : 'b'}-${index + 1}`;
        const h = fnv1a32(id);
        p.playerId = id;
        p.familyName = ['春野', '夏川', '秋山', '冬木', '白石', '朝日', '風間', '高森'][h % 8]!;
        p.givenName = ['悠真', '蒼', '樹', '湊', '陽介', '蓮', '拓海', '直人'][(h >>> 8) % 8]!;
        p.profile.playerId = id;
        p.profile.birthDate = `${pennantRules.startYear - pennantConfig.initialAgeMinimum - ((index + clubIndex * 3) % pennantConfig.initialAgeRange)}-06-01`;
        p.profile.firstProYear =
          pennantRules.startYear -
          Math.max(0, ((index + clubIndex * 3) % pennantConfig.initialAgeRange) - 1);
        p.profile.generationBatchId = 'reboot-pennant-roster-v1';
        p.draft = {
          year: null,
          round: null,
          origin: 'prototype-roster-extension',
          templateId: template.playerId,
        };
        for (const [code, a] of Object.entries(p.abilities)) {
          const shift =
            (fnv1a32(id + code) % (pennantConfig.rosterVariationMilli * 2 + 1)) -
            pennantConfig.rosterVariationMilli;
          a.valueMilli = Math.max(0, Math.min(a.ceilingMilli, a.valueMilli + shift));
        }
        p.pitches = p.pitches.map((pitch, n) => ({
          ...pitch,
          playerId: id,
          pitchId: `${id}-pitch-${n + 1}`,
        }));
        p.history = [];
        own.push(p);
      }
    }
    for (const p of own) {
      p.clubId = definition.clubId;
      p.memberships = [
        { clubId: definition.clubId, fromYear: pennantRules.startYear, untilYear: null },
      ];
      p.contracts = [
        {
          year: pennantRules.startYear,
          clubId: definition.clubId,
          salaryYen: pennantRules.salaryYen,
          origin: 'prototype-initial',
        },
      ];
    }
    const lineup = source.lineup.map((slot) => ({
      ...slot,
      playerId:
        clubIndex < 4
          ? slot.playerId
          : own.find((p) => p.draft.templateId === slot.playerId)!.playerId,
    }));
    clubs.push({
      ...definition,
      cashYen: pennantRules.initialCashYen,
      lineup,
      pitcherIds: own.filter((p) => p.pitches.length).map((p) => p.playerId),
    });
    players.push(...own);
  }
  for (const [id, edit] of Object.entries(playerEdits)) {
    const p = players.find((p) => p.playerId === id);
    if (!p) throw new Error(`個人上書きの選手IDが名簿にありません: ${id}`);
    if (edit.familyName !== undefined) p.familyName = edit.familyName;
    if (edit.givenName !== undefined) p.givenName = edit.givenName;
    if (edit.birthDate !== undefined) p.profile.birthDate = edit.birthDate;
    for (const [code, ability] of Object.entries(edit.abilities ?? {}))
      p.abilities[code as keyof typeof p.abilities] = structuredClone(ability);
    for (const [position, skill] of Object.entries(edit.positionSkills ?? {}))
      p.development.positionSkills[position as keyof typeof p.development.positionSkills] =
        structuredClone(skill);
    if (edit.pitches) {
      if (
        !!edit.pitches.length !== !!p.pitches.length ||
        edit.pitches.some((v) => v.playerId !== id)
      )
        throw new Error(`持ち球の選手IDまたは投手区分が不正です: ${id}`);
      p.pitches = structuredClone(edit.pitches);
    }
  }
  return { clubs, players };
}
