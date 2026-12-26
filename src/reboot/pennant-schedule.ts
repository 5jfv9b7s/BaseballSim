import { pennantConfig } from '../../config/reboot/pennant.ts';
import type { Career, CareerGame } from './types.ts';

/** 同リーグ25試合×5、交流戦3試合×6。全チーム143試合、週1日の休養日を含む。 */
export function pennantSchedule(c: Career, year: number) {
  const cfg = c.pennant?.config ?? pennantConfig;
  const leagues = ['east', 'west'].map((id) =>
    c.clubs.filter((club) => club.leagueId === id).map((club) => club.clubId),
  );
  const rounds: [string, string][][] = [];
  const circle = (ids: string[]) => {
    const rotating = ids.slice(1);
    const out: [string, string][][] = [];
    for (let r = 0; r < ids.length - 1; r++) {
      const order = [ids[0]!, ...rotating];
      out.push(
        Array.from({ length: ids.length / 2 }, (_, pair) => {
          const a = order[pair]!,
            b = order[order.length - 1 - pair]!;
          return (pair === 0 && r % 2 ? [b, a] : [a, b]) as [string, string];
        }),
      );
      rotating.unshift(rotating.pop()!);
    }
    return out;
  };
  const pairings = leagues.map(circle);
  for (let cycle = 0; cycle < cfg.leagueGamesPerOpponent; cycle++) {
    // 60試合を消化して交流戦18試合へ。順序は年度間で同じ、ホーム側は毎年反転。
    if (cycle === 12) {
      for (let r = 0; r < 6; r++)
        for (let game = 0; game < cfg.interleagueGamesPerOpponent; game++)
          rounds.push(
            leagues[0]!.map((id, i) => {
              const other = leagues[1]![(i + r) % 6]!;
              return (r % 2 ? [id, other] : [other, id]) as [string, string];
            }),
          );
    }
    for (let r = 0; r < 5; r++)
      rounds.push(
        pairings
          .flatMap((league) => league[r]!)
          .map(([a, b]) => (cycle % 2 ? [b, a] : [a, b]) as [string, string]),
      );
  }
  const dates: string[] = [],
    games: CareerGame[] = [];
  const day = new Date(`${year}-${c.rules.startMonthDay}T00:00:00Z`);
  let played = 0;
  for (const pairs of rounds) {
    if (played && played % cfg.playingDaysPerWeek === 0) {
      dates.push(day.toISOString().slice(0, 10));
      day.setUTCDate(day.getUTCDate() + 1);
    }
    const date = day.toISOString().slice(0, 10);
    dates.push(date);
    for (const [index, pair] of pairs.entries()) {
      const [homeClubId, awayClubId] = (year - c.rules.startYear) % 2 ? [...pair].reverse() : pair;
      games.push({
        gameId: `reboot-S${year}-D${dates.length}-G${index + 1}`,
        date,
        homeClubId: homeClubId!,
        awayClubId: awayClubId!,
        result: null,
        recordRef: null,
      });
    }
    played++;
    day.setUTCDate(day.getUTCDate() + 1);
  }
  if (cfg.version !== 'reboot-pennant-v6') return { dates, games };
  const farmGames: CareerGame[] = [];
  const farmDates = dates.filter((_, i) => i % (cfg.playingDaysPerWeek + 1) < cfg.farm.daysPerWeek);
  for (let cycle = 0; cycle < cfg.farm.gamesPerOpponent; cycle++) {
    for (let round = 0; round < 5; round++) {
      const date = farmDates[cycle * 5 + round];
      if (!date) throw new Error('二軍日程が共通のシーズン期間を超えています。');
      const reverse = (cycle + year - c.rules.startYear) % 2;
      for (const [i, [a, b]] of pairings.flatMap((league) => league[round]!).entries()) {
        farmGames.push({
          gameId: `reboot-F${year}-D${dates.indexOf(date) + 1}-G${i + 1}`,
          date,
          competition: 'farm',
          homeClubId: reverse ? b : a,
          awayClubId: reverse ? a : b,
          result: null,
          recordRef: null,
        });
      }
    }
  }
  return { dates, games, farmGames };
}
