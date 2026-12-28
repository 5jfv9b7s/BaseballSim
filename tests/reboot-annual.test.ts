import test from 'node:test';
import assert from 'node:assert/strict';
import { annualRules } from '../config/reboot/annual.ts';
import { advanceGameEvent } from '../src/game/engine.ts';
import type { GameRecord, GameState } from '../src/game/types.ts';
import { createCareer, playDay } from '../src/reboot/career.ts';
import type { Career, CareerSeason } from '../src/reboot/types.ts';
import { newMarket } from '../src/reboot/market.ts';
import { winterDates } from '../src/reboot/service.ts';
import {
  tally,
  makeSeries,
  verdict,
  japanHome,
  japanTravel,
  type Tournament,
} from '../src/reboot/postseason.ts';
import { memorial } from '../src/reboot/memorial.ts';
import { decisions } from '../src/game/decisions.ts';
import { aggregateResult } from '../src/game/results.ts';
import { recordIndex } from '../src/reboot/records.ts';
import { hallClass } from '../src/reboot/memorial.ts';
import { annualCalendar } from '../src/reboot/annual-calendar.ts';
import { qualify, gamesFor, awardSeason } from '../src/reboot/awards.ts';

const career = () => ({
  ...newMarket(createCareer('annual-test', 819, 'club-h', 'pennant')),
  annual: structuredClone(annualRules),
});
test('CSは同数以上確定で上位が進出。下位の勝ち越しとアドバンテージを区別する', () => {
  const result = (
    stage: 'first' | 'final' | 'japan',
    wins: number,
    losses: number,
    draws: number,
  ) => {
    const s = makeSeries(stage, 'high', 'low');
    return verdict(s, {
      high: wins + s.advantage,
      low: losses,
      draws,
      played: wins + losses + draws,
    });
  };
  assert.equal(result('first', 1, 0, 0), undefined);
  assert.equal(result('first', 1, 0, 1), 'high');
  assert.equal(result('first', 1, 1, 1), 'high');
  assert.equal(result('first', 0, 1, 2), 'low');
  assert.equal(result('first', 0, 0, 3), 'high');
  assert.equal(result('final', 3, 0, 0), 'high');
  assert.equal(result('final', 2, 3, 1), 'high');
  assert.equal(result('final', 1, 3, 2), 'low');
  assert.equal(result('final', 0, 4, 0), 'low');
  assert.equal(result('japan', 3, 3, 1), undefined);
  assert.equal(result('japan', 3, 2, 3), undefined);
  assert.equal(result('japan', 3, 4, 1), 'low');
  assert.deepEqual(tally({ games: [] } as unknown as Tournament, makeSeries('final', 'a', 'b')), {
    high: 1,
    low: 0,
    draws: 0,
    played: 0,
  });
});
test('日本シリーズ第8戦は移動なし。第9戦前は移動日', () => {
  const rounds = Array.from({ length: 9 }, (_, i) => i + 1);
  assert.deepEqual(rounds.filter(japanHome), [1, 2, 6, 7, 8]);
  assert.deepEqual(rounds.filter(japanTravel), [3, 6, 9]);
});
test('日本一決定日の翌日から土日を除き7日でFA宣言期限。移籍しても規定は二重加算しない', () => {
  const c = career();
  c.season.post = { endedOn: '2026-10-30' } as Tournament;
  assert.equal(winterDates(c).declareBy, '2026-11-10');
  assert.equal(winterDates(c).open, '2026-11-12');
  const n = gamesFor(
    { clubIds: ['a', 'b'] } as Parameters<typeof gamesFor>[0],
    new Map([
      ['a', 140],
      ['b', 143],
    ]),
  );
  assert.deepEqual(qualify(c, n), { pa: 443, outs: 429 });
  assert.deepEqual(qualify(c, 120, 'farm'), { pa: 324, outs: 288 });
  assert.deepEqual(qualify(c, 121, 'farm'), { pa: 327, outs: 290 });
});
test('旧モデルは未取得。新モデルは原記録と盗塁・盗塁死が一致し、CSと日本シリーズで延長を切り替える', async () => {
  const old = createCareer('annual-old', 819, 'club-h', 'pennant');
  const legacy = (await playDay(old)).blocks[0]!.record.result!;
  assert.equal(legacy.pitching[0]!.wins, undefined);
  assert.equal(legacy.batting[0]!.steals, undefined);
  const { blocks, career: c } = await playDay(career());
  let attempts = 0;
  for (const { record: r } of blocks) {
    assert.deepEqual(aggregateResult(r), r.result);
    const events = r.events.filter((e) => e.steal);
    attempts += events.length;
    assert.equal(
      r.result!.batting.reduce((n, b) => n + b.steals! + b.caughtStealing!, 0),
      events.length,
    );
    for (const e of events) {
      assert.equal(e.after.baseOccupants[0], null);
      if (e.steal!.safe) assert.deepEqual(e.after.baseOccupants[1], e.before.baseOccupants[0]);
      else {
        assert.equal(e.after.outs, e.before.outs + 1);
        assert.equal(e.outDecisions[0]!.kind, 'caughtStealing');
        assert.equal(e.credits.filter((k) => k.metricCode === 'fieldingOuts').length, 9);
      }
    }
  }
  assert.ok(attempts > 0);
  const record = blocks[0]!.record;
  function end(half: GameState['half'], extraRule?: GameState['extraRule']) {
    const state: GameState = {
      ...record.state,
      phase: 'halfComplete',
      outs: 3,
      half,
      inning: 12,
      score: { home: 1, away: 1 },
    };
    if (extraRule) state.extraRule = extraRule;
    return advanceGameEvent(state, record.fixture).state;
  }
  assert.equal(end('top', 'csDrawAdvances').phase, 'gameComplete');
  assert.equal(end('top').half, 'bottom');
  assert.equal(end('bottom').phase, 'gameComplete');
  assert.equal(end('bottom', 'decisive').inning, 13);
  const awards = awardSeason(c);
  for (const league of ['east', 'west']) {
    const selected = awards.filter((a) => a.league === league);
    assert.equal(selected.filter((a) => a.title === 'MVP').length, 1);
    for (const title of ['ベストナイン', 'ゴールデングラブ']) {
      const ids = selected.filter((a) => a.title === title).map((a) => a.id);
      assert.equal(ids.length, 9);
      assert.equal(new Set(ids).size, 9);
    }
  }
});
test('決勝点の責任投手は交代前の投手。先発勝、ホールド、セーブを重複させない', () => {
  const event = (pitcherId: string, half: 'top' | 'bottom', away: number, run?: string) => ({
    pitch: { pitcherId },
    before: { score: { away, home: 0 }, half, baseOccupants: [null, null, null] },
    after: { score: { away: away + Number(!!run), home: 0 } },
    runDecisions: run ? [{ responsiblePitcherId: run }] : [],
    outDecisions: [],
  });
  const pitching = ['starter', 'setup', 'closer', 'loser', 'relief'].map((playerId, i) => ({
    playerId,
    pitches: 10,
    outsRecorded: [18, 6, 3, 18, 9][i],
    runsAllowed: +(i === 3),
    hitsAllowed: 1,
    walks: 0,
  }));
  const record = {
    fixture: {
      teams: {
        away: { pitcherIds: ['starter', 'setup', 'closer'] },
        home: { pitcherIds: ['loser', 'relief'] },
      },
    },
    events: [
      event('loser', 'top', 0),
      event('starter', 'bottom', 0),
      event('relief', 'top', 0, 'loser'),
      event('setup', 'bottom', 1),
      event('closer', 'bottom', 1),
    ],
    result: { winner: 'away', batting: [], pitching },
  } as unknown as GameRecord;
  decisions(record);
  assert.deepEqual(
    record.result!.pitching.map((b) => [b.wins, b.losses, b.holds, b.saves]),
    [
      [1, 0, 0, 0],
      [0, 0, 1, 0],
      [0, 0, 0, 1],
      [0, 1, 0, 0],
      [0, 0, 0, 0],
    ],
  );
});
test('年度またぎの連続記録、勝敗なし、サイクル、完全試合、無失点の中断', () => {
  const make = (year: number, second: boolean) =>
    ({
      year,
      rosterAtStart: [{ playerId: 'x', clubId: 'a' }],
      games: [
        {
          date: year + '-05-03',
          gameId: 'game' + year,
          result: {
            batting: [
              {
                playerId: 'x',
                plateAppearances: 4,
                atBats: 4,
                hits: second ? 1 : 4,
                doubles: +!second,
                triples: +!second,
                homeRuns: +!second,
                walks: 0,
                hitByPitch: 0,
              },
            ],
            pitching: [
              {
                playerId: 'x',
                pitches: 90,
                wins: +!second,
                outsRecorded: 27,
                runsAllowed: +second,
                noHitters: +!second,
                perfectGames: +!second,
                beforeRunOuts: 3,
                afterRunOuts: 4,
              },
            ],
          },
        },
      ],
    }) as unknown as CareerSeason;
  const first = make(2026, false),
    second = make(2027, true);
  first.memory = memorial({ archives: [] } as unknown as Career, first);
  assert.deepEqual(
    first.memory.marks.filter((x) => x.group === '達成').map((x) => x.kind),
    ['サイクル安打', 'ノーヒットノーラン', '完全試合'],
  );
  const { marks, carry } = memorial({ archives: [first] } as Career, second);
  assert.equal(carry.x!.連勝!.value, 1);
  assert.equal(carry.x!.連続試合安打!.value, 2);
  assert.equal(carry.x!.連続試合本塁打, undefined);
  assert.equal(marks.find((x) => x.kind === '連続無失点')?.value, 30);
  assert.equal(carry.x!.連続無失点!.value, 4);
});
test('単独完投で打者全員をアウトにした場合だけ完全試合。四球なら無安打無得点まで', () => {
  const fixture = { teams: { away: { pitcherIds: ['a'] }, home: { pitcherIds: ['b'] } } };
  const events = Array.from({ length: 27 }, (_, i) => ({
    pitch: { pitcherId: 'b', batterId: 'h' + i },
    before: { half: 'top', score: { home: 1, away: 0 }, baseOccupants: [null, null, null] },
    after: { score: { home: 1, away: 0 } },
    outcome: 'battedOut',
    outDecisions: [{ playerId: 'h' + i }],
    runDecisions: [],
  }));
  for (const walk of [true, false]) {
    const pitching = ['a', 'b'].map((playerId, i) => ({
      playerId,
      outsRecorded: i ? 27 : 24,
      runsAllowed: 1 - i,
      hitsAllowed: 1 - i,
      pitches: 90,
    }));
    const record = {
      fixture,
      events: [
        {
          pitch: { pitcherId: 'a' },
          before: {
            half: 'bottom',
            score: { home: 0, away: 0 },
            baseOccupants: [null, null, null],
          },
          after: { score: { home: 1, away: 0 } },
          runDecisions: [{ responsiblePitcherId: 'a' }],
          outDecisions: [],
        },
        ...(walk ? [{ ...events[0], outcome: 'walk', outDecisions: [] }] : []),
        ...events,
      ],
      result: { winner: 'home', batting: [], pitching },
    } as unknown as GameRecord;
    decisions(record);
    const p = record.result!.pitching[1]!;
    assert.equal(p.completeGames, 1);
    assert.equal(p.shutouts, 1);
    assert.equal(p.noHitters, 1);
    assert.equal(p.perfectGames ?? 0, +!walk);
  }
});

test('春季や球宴の行事は公式戦日程を変更しない。殿堂は引退時に判定する', async () => {
  const { career: c } = await playDay(career());
  const dates = [...c.season.dates];
  const cal = annualCalendar(c, c.season, [
    { kind: 'camp', date: '2026-02-01' },
    { kind: 'exhibition', date: '2026-03-10' },
    { kind: 'allStar', date: '2026-07-15' },
  ]);
  assert.equal(cal[0]!.label, '春季キャンプ');
  assert.ok(cal.some((v) => v.label === 'オールスター'));
  assert.deepEqual(dates, c.season.dates);
  const first = recordIndex(c).career;
  const line = [...first.values()].find((x) => x.totals.batting?.hits)!;
  const player = c.players.find((p) => p.playerId === line.playerId)!;
  const hits = annualRules.hall.hits;
  line.totals.batting!.hits = hits;
  assert.equal(hallClass(c).length, 0);
  player.retiredOn = '2026-11-30';
  assert.deepEqual(hallClass(c), [{ id: line.playerId, year: 2026, reasons: ['安打 ' + hits] }]);
  line.totals.batting!.hits--;
  assert.equal(hallClass(c).length, 0);
});
