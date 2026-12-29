// 一度に一属性だけを変え、両チームで同じ打順・投手・乱数列から対照試合を開始する。
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createCareer, fixtureFor, playDay } from '../src/reboot/career.ts';
import { newMarket } from '../src/reboot/market.ts';
import { enableBalance } from '../src/reboot/balance.ts';
import { annualRules } from '../config/reboot/annual.ts';
import { COMMON_ABILITIES } from '../src/players/abilities.ts';
import { selectTeam } from '../src/reboot/management.ts';
import { defenseValue, pitcherValue } from '../src/reboot/selection.ts';
import { trySteal } from '../src/reboot/official.ts';
import { stepRecord, createGame } from '../src/game/engine.ts';
import { finalizeGame } from '../src/game/results.ts';
import { scheduledSeed } from '../src/world/identity.ts';

const N = Number(process.argv[2] ?? 80);
const c = newMarket(createCareer('paired', 915, 'club-h', 'pennant'));
c.annual = structuredClone(annualRules);
enableBalance(c);
const g = c.season.games[0];
const teams = Object.fromEntries(
  ['away', 'home'].map((s) => [s, selectTeam(c, g[s + 'ClubId'], g.date)]),
);
const keys = [
  ...Object.keys(COMMON_ABILITIES),
  'control',
  'repeatability',
  'velocity',
  'spin',
  'aptitude',
  'familiarity',
];
const output = '.tmp/reboot-qa/balance/';
await mkdir(output, { recursive: true });
const results = {};
const ratio = (a, b) => (b ? +(a / b).toFixed(6) : null);
async function run(key, high) {
  const n = high ? 80000 : 40000;
  const local = structuredClone(c);
  for (const p of local.players) {
    const change = (a) => {
      a.valueMilli = n;
      a.ceilingMilli = Math.max(n, a.ceilingMilli);
    };
    if (key in p.abilities) change(p.abilities[key]);
    if (key.endsWith('Right') || key.endsWith('Left'))
      p.throwingHand = key.endsWith('Right') ? 'R' : 'L';
    for (const x of Object.values(p.development.positionSkills)) {
      if (key === 'aptitude') x.aptitudeMilli = n;
      if (key === 'familiarity') change(x.familiarity);
    }
    for (const pitch of p.pitches) {
      if (key === 'control' || key === 'repeatability') change(pitch[key]);
      if (key === 'velocity') {
        const delta = high ? 450 : -450;
        pitch.velocity.typicalCentiKph += delta;
        pitch.velocity.maxCentiKph += delta;
      }
      if (key === 'spin') {
        const delivery =
          pitch.delivery ??
          structuredClone(
            local.pitchProfiles.profiles.find((x) => x.code === pitch.pitchTypeCode).delivery,
          );
        delivery.spinRateRpm = high ? 2600 : 1600;
        pitch.delivery = delivery;
      }
    }
  }
  const selected = selectTeam(local, g.homeClubId, g.date);
  const starter = local.players.find((p) => p.playerId === selected.starterId);
  const catcher = local.players.find(
    (p) => p.playerId === teams.home.lineup.find((l) => l.position === 'C').playerId,
  );
  const short = local.players.find(
    (p) => p.playerId === teams.home.lineup.find((l) => l.position === 'SS').playerId,
  );
  const detail = {
    limit: selected.pitchLimits[selected.starterId],
    armRating: pitcherValue(starter, true, c.pennant.config) / 1000,
    catchRating: defenseValue(catcher, 'C') / 1000,
    shortRating: defenseValue(short, 'SS') / 1000,
  };
  if (key.startsWith('physical.')) {
    const t = structuredClone(local);
    for (const p of t.players) p.energyMilli = 65000;
    const next = (await playDay(t)).career;
    detail.recovery = ratio(
      next.players.reduce((s, p) => s + p.energyMilli - 65000, 0),
      next.players.length * 1000,
    );
    detail.injuries = next.pennant.injuries.length;
  }
  // 選考経路だけの項目でも同条件で少数の固定オーダー試合を再実行する。
  const direct =
    !key.startsWith('catching.') &&
    !key.startsWith('physical.') &&
    !['batting.bunting', 'fielding.positioning', 'pitching.pickoff'].includes(key);
  const trials = direct ? N : Math.min(6, N);
  const fixture = fixtureFor(local, g, teams);
  let pitches = 0,
    hits = 0,
    ab = 0,
    tb = 0,
    walks = 0,
    pa = 0,
    k = 0,
    hr = 0,
    errors = 0,
    attempt = 0,
    steals = 0,
    chase = 0,
    balls = 0,
    swing = 0,
    contact = 0,
    miss = 0,
    spread = 0,
    velocity = 0,
    movement = 0,
    location = 0,
    fielded = 0,
    ground = 0,
    time = 0,
    outs = 0,
    baseHits = 0;
  const gameLines = [];
  for (let i = 0; i < trials; i++) {
    const seed = scheduledSeed(915, 'pair-' + i);
    const r = createGame(seed, structuredClone(fixture), 'game-prototype-v11', local.matchConfig, {
      ...c.errorConfig,
      baseProbability: c.balance.errors.first,
      inabilityProbability: c.balance.errors.scale,
    });
    r.state.gameId = 'pair-' + i;
    r.state.rng.streamId = r.state.gameId + ':attempt:1';
    while (r.state.phase !== 'gameComplete') {
      assert.ok(r.events.length < 12000 && r.state.phase !== 'aborted');
      stepRecord(r);
      trySteal(local, r);
    }
    finalizeGame(r, true);
    const t = r.result;
    const sum = (key) => t.batting.reduce((n, b) => n + b[key], 0);
    const n = sum('hits'),
      total = n + sum('doubles') + 2 * sum('triples') + 3 * sum('homeRuns');
    gameLines.push([
      sum('plateAppearances'),
      sum('atBats'),
      n,
      total,
      sum('walks'),
      sum('strikeouts'),
      sum('homeRuns'),
      sum('runs'),
      t.totalPitches,
    ]);
    pa += sum('plateAppearances');
    ab += sum('atBats');
    hits += n;
    tb += total;
    walks += sum('walks');
    k += sum('strikeouts');
    hr += sum('homeRuns');
    errors += t.fielding.reduce((s, v) => s + v.errors, 0);
    attempt += sum('steals') + sum('caughtStealing');
    steals += sum('steals');
    for (const e of r.events) {
      const p = e.pitch,
        b = e.battedBall;
      if (!p) continue;
      pitches++;
      const out = p.zoneCode.startsWith('B');
      if (out) balls++;
      if (p.action === 'swing') {
        swing++;
        if (out) chase++;
        if (p.contact === 'none') miss++;
        else contact++;
      }
      if (b) {
        fielded += +(b.projectedBases === 0);
        if (b.type === 'ground' && b.fieldingTimeMs !== null) {
          time += b.fieldingTimeMs;
          ground++;
        }
        outs++;
        baseHits += +(b.projectedBases >= 2);
      }
      const pitch = fixture.pitches.find((q) => q.pitchId === p.pitchId);
      velocity += p.velocityCentiKph / 100;
      spread += Math.abs(p.velocityCentiKph - pitch.velocity.typicalCentiKph) / 100;
      movement += Math.hypot(p.measurement.horizontalBreakMm, p.measurement.verticalBreakMm);
      location += Math.hypot(
        p.actualLocation.xMm - p.intendedLocation.xMm,
        p.actualLocation.zMm - p.intendedLocation.zMm,
      );
    }
  }
  return {
    trials,
    pa,
    ab,
    pitches,
    avg: ratio(hits, ab),
    slg: ratio(tb, ab),
    k: ratio(k, pa),
    bb: ratio(walks, pa),
    hr,
    errors,
    attempt,
    steals,
    sb: ratio(steals, attempt),
    swing: ratio(swing, pitches),
    contact: ratio(contact, swing),
    miss: ratio(miss, pitches),
    chase: ratio(chase, balls),
    velocity: ratio(velocity, pitches),
    spread: ratio(spread, pitches),
    movement: ratio(movement, pitches),
    location: ratio(location, pitches),
    range: ratio(fielded, outs),
    time: ratio(time, ground),
    xbh: ratio(baseHits, outs),
    ...detail,
    gameLines,
  };
}
for (const key of keys) {
  const a = await run(key, false),
    b = await run(key, true);
  const equal = a.gameLines.filter(
    (x, i) => JSON.stringify(x) === JSON.stringify(b.gameLines[i]),
  ).length;
  results[key] = { low: a, high: b, equal };
  console.log(key, a.avg, b.avg, a.bb, b.bb, equal);
  await writeFile(output + 'effects-' + N + '.json', JSON.stringify(results));
}
