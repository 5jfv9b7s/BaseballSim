import type { Career } from './types.ts';
import type { GameRecord } from '../game/types.ts';
import { drawFor } from './service.ts';

// 打席の継続中に単独二盗を試みる。三死で打席を打ち切る走塁は対象外。
export function trySteal(c: Career, record: GameRecord) {
  const event = record.events.at(-1)!;
  if (
    !event.pitch ||
    event.outcome ||
    event.before.outs >= 2 ||
    !event.before.baseOccupants[0] ||
    event.before.baseOccupants[1] ||
    event.before.baseOccupants[2]
  )
    return;
  const state = record.state;
  const runner = state.baseOccupants[0]!;
  const field = event.defensiveAlignment!;
  const catcher = field.find((v) => v.position === 'C')!;
  const short = field.find((v) => v.position === 'SS')!;
  const cfg = c.annual!.steal;
  const key = event.gameId + '/' + event.eventSeq;
  const run = c.players.find((p) => p.playerId === runner.currentRunnerId)!;
  const skill =
    (run.abilities['running.stealing'].valueMilli + run.abilities['running.speed'].valueMilli) /
    2000;
  if (drawFor(c, 'attempt/' + key) >= cfg.attempt + (cfg.speedWeight * (skill - 60)) / 60) return;
  const arm =
    c.players.find((p) => p.playerId === catcher.playerId)!.abilities['fielding.throwing']
      .valueMilli / 1000;
  const quick =
    c.players.find((p) => p.playerId === event.pitch!.pitcherId)!.abilities[
      'pitching.quickDelivery'
    ].valueMilli / 1000;
  const chance = Math.min(
    cfg.max,
    Math.max(
      cfg.min,
      cfg.success + (skill - 60) * cfg.runner - (arm - 60) * cfg.arm - (quick - 60) * cfg.quick,
    ),
  );
  const safe = drawFor(c, 'steal/' + key) < chance;
  event.steal = {
    playerId: runner.currentRunnerId,
    runInstanceId: runner.runInstanceId,
    safe,
    chance,
  };
  state.baseOccupants[0] = null;
  if (safe) state.baseOccupants[1] = runner;
  else {
    state.outs++;
    const clubId = record.fixture.teams[event.before.half === 'top' ? 'home' : 'away'].clubId;
    event.outDecisions.push({
      kind: 'caughtStealing',
      playerId: runner.currentRunnerId,
      creditedPitcherId: event.pitch.pitcherId,
      runInstanceId: runner.runInstanceId,
      atBase: 2,
      countsTowardInning: true,
    });
    const credit = (id: string, code: string, position?: typeof short.position) => {
      event.credits.push({
        creditId: event.gameId + ':credit:' + event.eventSeq + ':' + (event.credits.length + 1),
        playerId: id,
        clubId,
        category: position ? 'fielding' : 'pitching',
        ...(position ? { position } : {}),
        metricCode: code,
        amount: 1,
        sourceEventSeq: event.eventSeq,
        ruleRef: event.rulesetVersion,
      });
    };
    credit(event.pitch.pitcherId, 'outsRecorded');
    for (const d of field) credit(d.playerId, 'fieldingOuts', d.position);
    credit(catcher.playerId, 'assists', 'C');
    credit(short.playerId, 'putouts', 'SS');
    event.fieldingActions!.push(
      { ...catcher, actionSeq: 1, kind: 'throw', targetBase: 2, assistedOutIndices: [0] },
      { ...short, actionSeq: 2, kind: 'putout', targetBase: 2, outDecisionIndex: 0 },
    );
  }
  event.after.outs = state.outs;
  event.after.baseOccupants = structuredClone(state.baseOccupants);
}
