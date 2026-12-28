import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { annualRules } from '../config/reboot/annual.ts';
import { createCareer, playDay } from '../src/reboot/career.ts';
import { command, newMarket } from '../src/reboot/market.ts';
import { startCycle, springBatch } from '../src/reboot/cycle.ts';
import { changeCamp } from '../src/reboot/camp.ts';
import { openMarket } from '../src/reboot/trade.ts';
import { saveCareer, loadCareer, prepareGames } from '../src/reboot/storage.ts';
import { AnalysisCache } from '../src/reboot/analysis-cache.ts';
import {
  summary,
  queryFor,
  extract,
  group,
  counts,
  zoneOrder,
  ratio,
  lane,
  pitchingMetrics,
  fipConstant,
  totalRows,
  type Ref,
} from '../src/reboot/analysis.ts';
test('春は初日前だけ設定可。中断済みの旧保存も残日数を一括処理し、開幕まで補強しない', async () => {
  let c = newMarket(createCareer('spring9', 811, 'club-h', 'pennant'));
  c.annual = structuredClone(annualRules);
  startCycle(c);
  assert.equal(springBatch(c.season)?.days, 28);
  c = changeCamp(c, { auto: true });
  const before = c.players.map((x) => x.clubId);
  assert.throws(() =>
    command(c, {
      kind: 'release',
      id: c.players.find((p) => p.clubId === c.controlledClubId)!.playerId,
    }),
  );
  for (let day = 0; day < 59; day++) {
    assert.equal(openMarket(c), false);
    const batch = springBatch(c.season)!;
    assert.equal(batch.days, day < 28 ? 28 - day : 59 - day);
    c = (await playDay(c)).career;
    assert.throws(() => changeCamp(c, { auto: true }));
  }
  assert.equal(springBatch(c.season), null);
  assert.equal(openMarket(c), true);
  assert.equal(c.season.calendar!.games.filter((g) => g.result).length, 96);
  assert.deepEqual(
    c.players.map((p) => p.clubId),
    before,
  );
  assert.ok(!c.market!.log.some((m) => m.date < '2026-04-01'));
});
test('捕手視点の内外角と未計測値を維持する', () => {
  assert.equal(lane('S_HL', 'R'), '内角');
  assert.equal(lane('B_SW', 'L'), '外角');
  assert.equal(lane('B_NE', 'L'), '内角');
  assert.equal(lane('S_MC', 'L'), '中央');
  assert.equal(zoneOrder.length, 17);
  assert.equal(counts.length, 12);
  assert.equal(summary([]).avg, null);
  assert.equal(summary([]).whiff, null);
  assert.equal(pitchingMetrics([], null).fip, null);
  assert.equal(fipConstant([]), null);
});
test('0.8.0構造の保存と一球記録から全打者・投手を再集計し、最終球・各分母・区分・キャッシュを検証', async () => {
  let c = newMarket(createCareer('old9', 812, 'club-h', 'pennant'));
  c.annual = structuredClone(annualRules);
  const cache = new AnalysisCache();
  let selected = '';
  let rev = 0,
    checks = 0;
  for (let day = 0; day < 3; day++) {
    const next = await playDay(c);
    for (const b of next.blocks) {
      const r = b.record,
        result = r.result!;
      const ref: Ref = {
        date: r.performance!.date,
        gameId: r.state.gameId,
        ref: '',
        awayClubId: r.fixture.teams.away.clubId,
        homeClubId: r.fixture.teams.home.clubId,
      };
      for (const a of result.batting) {
        const g = extract(r, ref, a.playerId);
        if (!g) {
          assert.equal(a.plateAppearances, 0);
          continue;
        }
        const pitches = g.pitches.filter((x) => x.role === 'bat');
        const v = summary(pitches);
        assert.equal(v.ab, a.atBats);
        assert.equal(v.pa, a.plateAppearances);
        assert.equal(v.h, a.hits);
        assert.equal(v.k, a.strikeouts);
        assert.equal(v.bb, a.walks);
        assert.equal(v.n, r.events.filter((e) => e.pitch?.batterId === a.playerId).length);
        assert.equal(v.swing, v.contact + v.miss);
        assert.equal(v.whiff, ratio(v.miss, v.n));
        assert.equal(v.missSwing, ratio(v.miss, v.swing));
        assert.equal(v.outside, ratio(v.chase, v.out));
        assert.equal(v.touch, ratio(v.contact, v.swing));
        assert.ok(pitches.every((x) => zoneOrder.includes(x.zone) && counts.includes(x.count)));
        for (const key of ['zone', 'count', 'key', 'vs', 'inning', 'bases'] as const) {
          const rows = group(pitches, (p) => String(p[key])).map(([, v]) => summary(v));
          assert.equal(
            rows.reduce((n, t) => n + t.ab, 0),
            a.atBats,
          );
          assert.equal(
            rows.reduce((n, t) => n + t.h, 0),
            a.hits,
          );
        }
        if (a.plateAppearances && r.competition !== 'farm' && !selected) selected = a.playerId;
        checks++;
      }
      for (const a of result.pitching.filter((t) => t.pitches)) {
        const g = extract(r, ref, a.playerId)!;
        const v = summary(g.pitches.filter((x) => x.role === 'arm'));
        assert.equal(v.n, a.pitches);
        assert.equal(v.k, a.strikeouts);
        assert.equal(v.h, a.hitsAllowed);
        assert.equal(v.pa, a.battersFaced);
        const m = pitchingMetrics([g], 3);
        assert.equal(m.k9, ratio(a.strikeouts * 27, a.outsRecorded));
        assert.equal(
          m.quality,
          a.starts ? Number(a.outsRecorded >= 18 && a.earnedRuns <= 3) : null,
        );
      }
    }
    const saved = await saveCareer(
      next.career,
      await prepareGames(c.careerId, next.blocks, c),
      rev,
      'auto',
    );
    rev = saved.revision;
    c = (await loadCareer(c.careerId, 'auto', true)).career;
    const control = day === 0 ? structuredClone(c) : null;
    const q = queryFor(c, selected, 'career', 'first');
    const first = (await cache.load(q))!;
    assert.equal(first.decoded, q.refs.filter((r) => r.date === c.season.dates[day]).length);
    assert.equal((await cache.load(q))?.decoded, 0);
    assert.deepEqual(q.refs, queryFor(c, selected, 2026, 'first').refs);
    assert.equal(queryFor(c, selected, 2026, 'stars').refs.length, 0);
    assert.equal(queryFor(c, selected, 2026, 'open').refs.length, 0);
    const all = totalRows(c, 'career', 'first').get(selected)!.totals.batting!;
    assert.equal(summary(first.games.flatMap((x) => x.pitches)).pa, all.plateAppearances);
    assert.equal(summary(first.games.flatMap((x) => x.pitches)).ab, all.atBats);
    await assert.rejects(cache.load({ ...q, missing: 1 }));
    if (control) assert.deepEqual((await playDay(c)).blocks, (await playDay(control)).blocks);
  }
  assert.ok(checks > 100);
});
