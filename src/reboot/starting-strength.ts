import { pennantConfig } from '../../config/reboot/pennant.ts';
import { defenseValue, pitcherValue } from './selection.ts';
import type { Career } from './types.ts';

function mean<T>(items: T[], get: (item: T) => number) {
  if (!items.length) throw new Error('初期オーダーの対象選手がいません。');
  // 1000倍で保持する能力を、小数第1位の表示値に揃える。
  return Math.round(items.reduce((sum, item) => sum + get(item), 0) / items.length / 100) / 10;
}

/** ゲーム開始直後の理想オーダーと投手の役割から、試合前の状態補正を除いて比較する。 */
export function startingStrength(c: Career) {
  const players = new Map(c.players.map((p) => [p.playerId, p]));
  const player = (id: string) => players.get(id)!;
  return Object.fromEntries(
    c.clubs.map((club) => {
      const { rotation, relief } = c.management!.clubs[club.clubId]!;
      const lineup = club.lineup.map((s) => player(s.playerId).abilities);
      const defense = club.lineup.flatMap(({ playerId, position }) =>
        position === 'DH' ? [] : [defenseValue(player(playerId), position)],
      );
      return [
        club.clubId,
        {
          contact: mean(
            lineup,
            (a) =>
              (a['batting.contactVsRight'].valueMilli + a['batting.contactVsLeft'].valueMilli) / 2,
          ),
          power: mean(
            lineup,
            (a) => (a['batting.powerVsRight'].valueMilli + a['batting.powerVsLeft'].valueMilli) / 2,
          ),
          running: mean(
            lineup,
            (a) =>
              (a['running.speed'].valueMilli +
                a['running.stealing'].valueMilli +
                a['running.baserunning'].valueMilli) /
              3,
          ),
          defense: mean(defense, (value) => value),
          relief: mean(relief, ({ playerId }) =>
            pitcherValue(player(playerId), false, pennantConfig),
          ),
          starter: mean(rotation, (id) => pitcherValue(player(id), true, pennantConfig)),
        },
      ] as const;
    }),
  );
}
