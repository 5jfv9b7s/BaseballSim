import { ensure } from '../engine/validation.ts';
import { injured } from './management.ts';
import type { Career, CareerPlayer, RebootCommand } from './types.ts';

export function recommendedTraining(c: Career, p: CareerPlayer): CareerPlayer['training'] {
  const pos = p.profile.primaryPosition;
  if (
    injured(c, p.playerId) ||
    (c.management && p.energyMilli < c.management.config.restEnergyMilli)
  )
    return 'rest';
  if (p.pitches.length) return 'pitching';
  if (
    pos !== 'DH' &&
    p.development.positionSkills[pos].familiarity.valueMilli <
      (c.pennant?.config.aiFieldingTargetMilli ?? 50000)
  )
    return 'fielding';
  return 'batting';
}

export function assignTraining(
  c: Career,
  request: Extract<RebootCommand, { kind: 'training' }>,
): Career {
  const ids = 'playerIds' in request ? request.playerIds : [request.playerId];
  const selected = new Set(ids);
  const training = request.training;
  ensure(
    ['batting', 'pitching', 'fielding', 'rest', 'auto'].includes(training),
    '練習を選択してください。',
  );
  ensure(ids.length > 0 && selected.size === ids.length, '対象選手を確認してください。');
  const players = c.players.map((p) => {
    if (!selected.delete(p.playerId)) return p;
    ensure(
      p.clubId === c.controlledClubId && !p.retiredOn,
      '操作球団の現役選手を選択してください。',
    );
    return {
      ...p,
      autoTraining: training === 'auto',
      training: training === 'auto' ? recommendedTraining(c, p) : training,
    };
  });
  ensure(!selected.size, '選手が見つかりません。');
  return { ...c, players };
}
