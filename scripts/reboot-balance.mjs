// 長期検証専用。ゲームの乱数・集計を変更せず、保存の圧縮・I/Oを計時から除く。
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createCareer, playDay, validateCareer } from '../src/reboot/career.ts';
import { newMarket, command } from '../src/reboot/market.ts';
import { startCycle } from '../src/reboot/cycle.ts';
import { qualify } from '../src/reboot/awards.ts';
import { annualRules } from '../config/reboot/annual.ts';
import { autoOffseason } from '../src/reboot/draft.ts';
import { standings } from '../src/reboot/stats.ts';
import { ageOn } from '../src/reboot/age.ts';
import { seasonRecords } from '../src/reboot/records.ts';
import { allGames } from '../src/reboot/competition.ts';
import { hallClass } from '../src/reboot/memorial.ts';
import { compact, prepareGames } from '../src/reboot/storage.ts';

const seed = Number(process.argv[2]),
  years = Number(process.argv[3] ?? 1),
  version = process.argv[4] ?? 'base';
assert.ok(
  Number.isSafeInteger(seed) && seed > 0 && seed <= 0xffffffff,
  '乱数シードを指定してください',
);
assert.ok(Number.isSafeInteger(years) && years > 0, '進行年数が不正です');
assert.ok(
  [
    'base',
    'calibrated',
    'relief',
    'sample',
    'r924',
    'r925',
    'roster925',
    'final925',
    'traits927',
  ].includes(version),
  'base、calibrated、relief、sample、r924、r925、roster925 または final925 を指定してください',
);
const root = '.tmp/reboot-qa/balance/';
await mkdir(root, { recursive: true });
const output = root + (process.env.REBOOT_REPLAY === '1' ? 'replay-' : '') + version + '-' + seed;
const modern = ['r924', 'r925', 'roster925', 'final925', 'traits927'].includes(version);
const measurePayload = modern && process.env.MEASURE_PAYLOAD === '1';
// 旧名簿の差分だけを検証時に履歴から読む。製品に旧名簿を同梱しない。
const previous =
  version === 'r924'
    ? JSON.parse(
        execFileSync(
          'git',
          [
            '-c',
            'safe.directory=' + process.cwd().replaceAll('\\', '/'),
            'show',
            '6e1f041:src/data/reboot/initial-2026/club-h.json',
          ],
          { encoding: 'utf8' },
        ),
      )
    : undefined;
const roster = modern
  ? (await import('../src/data/reboot/initial-2026/index.ts')).assessedRoster(
      previous ? { 'club-h': previous } : {},
    )
  : undefined;
if (previous) for (const p of roster.players) p.profile.generationBatchId = 'season-2026-r1';
let c = newMarket(
  createCareer('balance-' + seed, seed, 'club-h', 'pennant', undefined, true, roster),
);
if (modern) c.flex = structuredClone((await import('../config/reboot/flex.ts')).flexRules);
const shared = new Set();
let compressed = 0;
c.annual = structuredClone(annualRules);
if (version !== 'base') {
  const { enableBalance } = await import('../src/reboot/balance.ts');
  const { balanceRules925 } = await import('../config/reboot/balance.ts');
  // r925 は第1案。最終版と同じ名簿・育成条件で捕球と送球の効果を比較する。
  const trial = structuredClone(balanceRules925);
  trial.battedBall.fielderReactionBaseSeconds = 0.471;
  Object.assign(trial.farm, {
    fielderReactionBaseSeconds: 0.495,
    airborneDragFactor: 0.757,
    pivotSeconds: 0.36,
  });
  trial.running.runnerLeadMeters = 5.35;
  trial.plays.transferSeconds = 0.49;
  trial.plays.pivotSeconds = 0.36;
  trial.field.tripleLeadSeconds = 0.61;
  trial.usage.starterBasePitches = 124;
  enableBalance(
    c,
    version === 'final925' || version === 'traits927'
      ? balanceRules925
      : version === 'r925'
        ? trial
        : undefined,
  );
  if (version === 'relief' || modern)
    c.reliefLoad = structuredClone((await import('../config/reboot/relief-load.ts')).reliefLoad);
}
if (version === 'traits927')
  (await import('../src/reboot/individuality.ts')).enableIndividuality(c);
startCycle(c);
c.market.auto = true;
c.management.clubs[c.controlledClubId].autoRegister = true;
const sum = (a) => a.reduce((n, v) => n + v, 0);
const values = (p) => Object.values(p.abilities);
const score = (p) => sum(values(p).map((x) => x.valueMilli)) / 22000;
const inc = (obj, k, n = 1) => (obj[k] = (obj[k] ?? 0) + Number(n));
const freq = (a) => a.reduce((o, k) => (inc(o, k), o), {});
const peak = (a, k) => (a.length ? Math.max(...a.map((x) => x[k] ?? 0)) : null);
const round = (n) => Math.round(n * 10000) / 10000;
const rate = (a, b) => (b ? round(a / b) : null);
const data = [];
function sample() {
  return { t: {}, score: {}, axes: {}, arms: {}, bases: {}, pitchers: {}, roles: {} };
}
function add(s, r, date) {
  const { t, axes } = s,
    res = r.result;
  inc(t, 'games');
  for (const v of Object.values(res.score)) {
    inc(s.score, v);
    inc(t, 'zero', v === 0);
  }
  inc(t, 'extra', res.innings.away.length > 9);
  inc(t, 'draw', res.winner === 'draw');
  for (const a of res.batting)
    for (const [key, v] of Object.entries(a)) if (typeof v === 'number') inc(t, key, v);
  for (const a of res.fielding ?? []) inc(t, 'err', a.errors ?? 0);
  const innings = new Map();
  for (const e of r.events) {
    const p = e.pitch,
      b = e.battedBall;
    if (!p) continue;
    if (!innings.has(p.pitcherId)) innings.set(p.pitcherId, new Set());
    innings.get(p.pitcherId).add(e.before.inning);
    const swing = p.action === 'swing',
      miss = swing && p.contact === 'none';
    const cols = {
      p: 1,
      swing: +swing,
      miss: +miss,
      chase: +(swing && p.zoneCode.startsWith('B')),
      outside: +p.zoneCode.startsWith('B'),
    };
    if (e.outcome)
      for (const x of e.credits)
        if (x.category === 'batting' && x.playerId === p.batterId)
          inc(cols, x.metricCode, x.amount);
    for (const k of ['p', 'swing', 'miss', 'chase', 'outside']) inc(t, k, cols[k]);
    for (const k of [
      p.pitchTypeCode,
      p.zoneCode,
      p.countBefore.balls + '-' + p.countBefore.strikes,
    ]) {
      const bin = (axes[k] ??= {});
      for (const key in cols) inc(bin, key, cols[key]);
    }
    if (b) {
      inc(t, 'balls');
      inc(t, 'velo', b.exitVelocityCentiKph / 100);
      inc(t, 'angle', b.launchAngleCentiDegree / 100);
      inc(t, 'distance', b.distanceMm / 1000);
      inc(t, b.type);
      inc(t, b.directionCode);
      for (const [key, v, width] of [
        ['kmh', b.exitVelocityCentiKph / 100, 10],
        ['degrees', b.launchAngleCentiDegree / 100, 10],
        ['m', b.distanceMm / 1000, 10],
      ])
        inc(s.bases, key + Math.floor(v / width) * width);
    }
    if (e.outcome) {
      inc(t, 'basesPA', e.before.baseOccupants.filter(Boolean).length);
      inc(t, 'loadedPA', e.before.baseOccupants.some(Boolean));
      if (e.outcome === 'single') {
        inc(t, 'singles2', !!e.before.baseOccupants[1]);
        inc(
          t,
          'scored2',
          e.runnerActions.some((x) => x.from === 2 && x.to === 'home'),
        );
      }
    }
  }
  assert.equal(res.totalPitches, r.events.filter((e) => e.pitch).length);
  for (const a of res.pitching) {
    if (!a.pitches) continue;
    const arm = (s.pitchers[a.playerId] ??= { dates: [], starts: [] });
    const day = Date.parse(date) / 86400000;
    if (a.starts) {
      const gap = day - arm.starts.at(-1);
      if (Number.isFinite(gap)) inc(s.arms, 'gap' + gap);
      arm.starts.push(day);
      inc(t, 'startP', a.pitches);
      inc(t, 'startO', a.outsRecorded);
      inc(t, 'GS');
    } else {
      const rule = Object.values(r.fixture.reliefPolicy?.teams ?? {})
        .flatMap((team) => team.reliefRoles)
        .find((x) => x.playerId === a.playerId);
      const role = (s.roles[rule?.role ?? 'other'] ??= {});
      inc(role, 'games');
      inc(role, 'pitches', a.pitches);
      inc(role, 'outs', a.outsRecorded);
      inc(role, 'repeated', day - arm.dates.at(-1) === 1);
      inc(role, 'spans', innings.get(a.playerId)?.size > 1);
      inc(t, 'RP');
      inc(t, 'multi', innings.get(a.playerId)?.size > 1);
      inc(t, 'consecutive', day - arm.dates.at(-1) === 1);
    }
    arm.dates.push(day);
    for (const k of [
      'outsRecorded',
      'earnedRuns',
      'saves',
      'holds',
      'completeGames',
      'shutouts',
      'perfectGames',
      'noHitters',
    ])
      inc(t, k, a[k] ?? 0);
  }
}
function finish(s, season) {
  const t = s.t,
    ab = t.atBats,
    h = t.hits,
    pa = t.plateAppearances,
    bb = t.walks,
    hbp = t.hitByPitch,
    k = t.strikeouts,
    hr = t.homeRuns,
    sf = t.sacrificeFlies,
    o = t.outsRecorded;
  const obp = (h + bb + hbp) / (ab + bb + hbp + sf),
    slg = (h + t.doubles + 2 * t.triples + 3 * hr) / ab;
  const rows = [...seasonRecords(season).rows.values()];
  const bats = rows.map((r) => r.totals.batting).filter(Boolean),
    arms = rows.map((r) => r.totals.pitching).filter(Boolean);
  assert.equal(sum(bats.map((x) => x.hits)), h);
  assert.equal(sum(arms.map((x) => x.pitches)), t.p);
  assert.equal(sum(arms.map((x) => x.runsAllowed)), t.runs);
  const quota = qualify(c, season.games.length / 6, season.games.length === 858 ? 'first' : 'farm');
  const qualified = bats.filter((b) => b.plateAppearances >= quota.pa);
  const q = arms.filter((a) => a.outsRecorded >= quota.outs);
  const a = {
    avg: rate(h, ab),
    obp: round(obp),
    slg: round(slg),
    ops: round(obp + slg),
    babip: rate(h - hr, ab - k - hr + sf),
    r: rate(t.runs, t.games * 2),
    h: rate(h, t.games * 2),
    hr: rate(hr, t.games * 2),
    k: rate(k, pa),
    bb: rate(bb, pa),
    hbp: rate(hbp, pa),
    swing: rate(t.swing, t.p),
    miss: rate(t.miss, t.p),
    contact: rate(t.swing - t.miss, t.swing),
    chase: rate(t.chase, t.outside),
    era: rate(27 * t.earnedRuns, o),
    whip: rate(3 * (bb + h), o),
    rawFip: rate(3 * (13 * hr + 3 * (bb + hbp) - 2 * k), o),
    sb: rate(t.steals, t.caughtStealing + t.steals),
    draw: rate(t.draw, t.games),
    sp: rate(t.startP, t.GS),
    ip: rate(t.startO, 3 * t.GS),
    velo: rate(t.velo, t.balls),
    angle: rate(t.angle, t.balls),
    distance: rate(t.distance, t.balls),
    dp: rate(t.groundedIntoDoublePlays, t.games * 2),
    err: rate(t.err, t.games * 2),
  };
  const top = {
    avg: qualified.length ? round(Math.max(...qualified.map((x) => x.hits / x.atBats))) : null,
    hr: peak(bats, 'homeRuns'),
    rbi: peak(bats, 'runsBattedIn'),
    era: q.length ? round(Math.min(...q.map((x) => (27 * x.earnedRuns) / x.outsRecorded))) : null,
    w: peak(arms, 'wins'),
    k: peak(arms, 'strikeouts'),
    sv: peak(arms, 'saves'),
    hold: peak(arms, 'holds'),
    apps: Math.max(...Object.values(s.pitchers).map((x) => x.dates.length)),
  };
  delete s.pitchers;
  return { ...s, a, top };
}
const originals = new Set(c.players.map((p) => p.playerId));
for (let i = 0; i < years; i++) {
  const payloadStart = compressed;
  let packingMs = 0;
  const start = performance.now(),
    first = sample(),
    farm = sample(),
    before = new Map(c.players.map((p) => [p.playerId, score(p)]));
  const y = c.season.year;
  const pitchRate = (p) =>
    p.pitches.length
      ? round(
          sum(p.pitches.map((x) => x.control.valueMilli + x.repeatability.valueMilli)) /
            2000 /
            p.pitches.length,
        )
      : null;
  const byGroup = (p, keys) =>
    round(sum(keys.map((k) => p.abilities[k].valueMilli)) / 1000 / keys.length);
  const groups = [
    ['physical.stamina', 'physical.recovery', 'running.speed', 'fielding.armStrength'],
    ['batting.contactVsRight', 'batting.powerVsRight', 'fielding.catching', 'fielding.throwing'],
    ['fielding.positioning', 'batting.plateDiscipline', 'catching.gameCalling'],
  ];
  const detail = (p) => ({
    pitch: pitchRate(p),
    groups: groups.map((keys) => byGroup(p, keys)),
    talent: p.development.growthProfile.talentMilli,
    effort: p.development.growthProfile.ambitionMilli,
    ceiling: round(sum(values(p).map((x) => x.ceilingMilli)) / 22000),
    peak: p.growthPeaks,
  });
  const initial = new Map(c.players.filter((p) => p.clubId).map((p) => [p.playerId, detail(p)]));
  const camp = new Map();
  const promotionsById = new Set();
  const counters = {};
  let promotions = 0,
    drops = 0;
  while (c.season.phase === 'regular') {
    const day = c.season.dates[c.season.dayIndex];
    const next = await playDay(c);
    if (measurePayload) {
      const tick = performance.now();
      for (const game of await prepareGames(c.careerId, next.blocks, c)) {
        compressed += game.block.payload.size;
        if (game.shared && !shared.has(game.shared.blockId)) {
          shared.add(game.shared.blockId);
          compressed += game.shared.payload.size;
        }
      }
      packingMs += performance.now() - tick;
    }
    for (const { record: r } of next.blocks) {
      const g = c.season.games.find((g) => g.gameId === r.state.gameId);
      if (g && version === 'traits927')
        for (const e of r.events) {
          if (e.block) inc(counters, e.block.held ? 'held' : 'passed');
          if (e.pitchDecision?.frame) inc(counters, 'frames');
          if (e.battedBall?.opportunity) inc(counters, 'field');
          if (e.stealOpportunity) inc(counters, 'stealChances');
          if (e.fieldingEvaluation?.play === 'tagUp') inc(counters, 'tags');
        }
      if (g || r.competition === 'farm') add(g ? first : farm, r, day);
    }
    for (const id in next.career.management.players) {
      const prev = c.management.players[id]?.level,
        now = next.career.management.players[id].level;
      if (prev && prev !== now) {
        if (now === 'first') {
          promotions++;
          promotionsById.add(id);
        } else drops++;
      }
    }
    c = next.career;
    if (c.season.dayIndex === 28)
      for (const p of c.players) if (p.clubId) camp.set(p.playerId, score(p));
    const days = Number(process.argv[5] ?? 0);
    if (days && c.season.dayIndex === c.season.dates.indexOf(c.season.calendar.opening) + days) {
      const firstStats = finish(first, c.season),
        farmStats = finish(farm, { ...c.season, games: c.season.farmGames });
      await writeFile(output + '.json', JSON.stringify([{ first: firstStats, farm: farmStats }]));
      console.log('sample', firstStats.a, farmStats.a);
      process.exit(0);
    }
    if (c.season.dayIndex % 60 === 0) console.log(y, day, first.t.games, first.t.runs, farm.t.runs);
  }
  const s = c.season,
    fs = { ...s, games: s.farmGames };
  assert.ok(s.post.champion && allGames(s).every((g) => g.result));
  assert.equal(first.t.games, 858);
  assert.equal(farm.t.games, 720);
  const f = seasonRecords(s).rows,
    d = seasonRecords(fs).rows;
  const members = c.players.filter((x) => x.clubId);
  assert.equal(new Set(members.map((x) => x.playerId)).size, members.length);
  const players = members.map((p) => {
    const id = p.playerId,
      b = f.get(id)?.totals,
      u = d.get(id)?.totals;
    return {
      id,
      club: p.clubId,
      bg: p.profile.background,
      source: p.draft.origin,
      injured: c.pennant.injuries.some(
        (x) => x.playerId === id && x.occurredOn.startsWith(String(y)),
      ),
      promoted: promotionsById.has(id),
      ...(modern
        ? {
            first: b && [b.batting, b.pitching, b.fielding],
            farm: u && [u.batting, u.pitching, u.fielding],
          }
        : {}),
      prior: initial.get(id),
      end: detail(p),
      camp: camp.has(id) && before.has(id) ? round(camp.get(id) - before.get(id)) : null,
      salary: p.contracts.at(-1)?.salaryYen / 1e4,
      apps: b?.pitchingGames ?? 0,
      gs: b?.pitching?.starts ?? 0,
      starts: b?.batting?.starts ?? 0,
      power: byGroup(p, ['batting.powerVsRight', 'batting.powerVsLeft']),
      hr: b?.batting?.homeRuns ?? 0,
      hits: b?.batting?.hits ?? 0,
      w: b?.pitching?.wins ?? 0,
      sv: b?.pitching?.saves ?? 0,
      k: b?.pitching?.strikeouts ?? 0,
      pos: p.profile.primaryPosition,
      age: ageOn(p, s.calendar.opening),
      ability: round(score(p)),
      growth: before.has(id) ? round(score(p) - before.get(id)) : null,
      initial: originals.has(id),
      draft: p.draft.year,
      pa: b?.batting?.plateAppearances ?? 0,
      outs: b?.pitching?.outsRecorded ?? 0,
      farmPa: u?.batting?.plateAppearances ?? 0,
      farmOuts: u?.pitching?.outsRecorded ?? 0,
    };
  });
  const clubs = standings(c, s).map((t) => ({
    ...t,
    cash: c.clubs.find((x) => x.clubId === t.clubId).cashYen / 1e4,
    roster: players.filter((p) => p.club === t.clubId).length,
  }));
  const result = {
    year: y,
    first: finish(first, s),
    farm: finish(farm, fs),
    games: allGames(s).length,
    players,
    clubs,
    champ: s.post.champion,
    promotions,
    drops,
    awards: s.awards.map(({ title, league, value, id }) => ({ title, league, value, id })),
    injuries: c.pennant.injuries.filter((x) => x.occurredOn.startsWith(String(y))).length,
    marks: freq(s.memory.marks.map((x) => x.kind)),
  };
  console.log(
    y,
    JSON.stringify(result.first.a),
    JSON.stringify(result.first.top),
    JSON.stringify(result.farm.a),
  );
  c = autoOffseason(c);
  c = command(c, { kind: 'startWinter' });
  c = command(c, { kind: 'settleFA' });
  c = command(c, { kind: 'finishRenewals' });
  validateCareer(c);
  const old = c.archives.at(-1);
  result.exit = {
    draft: old.draft.picks.filter((x) => x.signed).length,
    retired: old.retiringIds.length,
    release: old.draft.releases.length,
  };
  result.exit.moves = freq(
    c.market.log.filter((m) => m.date.startsWith(String(y))).map((m) => m.reason),
  );
  result.exit.retirementAges = old.retiringIds
    .map((id) => members.find((p) => p.playerId === id))
    .filter(Boolean)
    .map((p) => ageOn(p, s.calendar.opening));
  result.exit.nextCash = c.clubs.map((t) => t.cashYen / 1e4);
  result.exit.signed = old.draft.picks
    .filter((x) => x.signed)
    .map((pick) => {
      const p = old.draft.pool.find((p) => p.playerId === pick.playerId);
      return {
        id: p.playerId,
        bg: p.profile.background,
        ability: score(p),
        cap: detail(p).ceiling,
      };
    });
  if (modern) {
    result.retired = old.retiringIds.map((id) => {
      const p = c.players.find((q) => q.playerId === id);
      return [id, p && ageOn(p, s.calendar.opening), p?.draft?.year, p?.draft?.origin];
    });
    result.retired = result.retired.filter((r) => r[1]);
    result.market = c.market.log.filter((m) => m.date.startsWith(String(y)));
    result.rosters = c.clubs.map((club) => [
      club.clubId,
      c.players.filter((p) => p.clubId === club.clubId).length,
    ]);
  }
  result.hall = hallClass(c).length;
  result.streaks = {};
  for (const m of s.memory.marks)
    if (m.group === '連続') result.streaks[m.kind] = Math.max(result.streaks[m.kind] ?? 0, m.value);
  // 検証中の過年度は実際の遅延読込と同じ表示用集計に縮約。DB・既存の保存には書き込まない。
  c.archives[c.archives.length - 1] = compact(old, 'bench-' + y);
  result.seconds = round((performance.now() - start) / 1000);
  if (modern) {
    if (version === 'traits927')
      result.traits = {
        ...counters,
        learned: c.players.flatMap((p) => p.pitches).filter((q) => q.pitchId.includes('-learn-'))
          .length,
      };
    result.maxRssKiB = process.resourceUsage().maxRSS;
    result.heapBytes = process.memoryUsage().heapUsed;
    if (measurePayload)
      result.payload = {
        games: compressed - payloadStart,
        total: compressed,
        seconds: round(packingMs / 1000),
      };
    await writeFile(output + '-' + y + '.json', JSON.stringify(result));
  } else {
    data.push(result);
    await writeFile(output + '.json', JSON.stringify(data));
  }
  console.log(y, result.exit.draft, result.exit.retired, result.seconds);
}
