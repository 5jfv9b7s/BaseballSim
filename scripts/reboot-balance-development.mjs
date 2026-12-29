// 同じ選手・乱数で日別成長と負傷だけを観察。試合やユーザーの保存には触れない。
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createCareer, growDaily } from '../src/reboot/career.ts';
import { finishPennantDay } from '../src/reboot/pennant-management.ts';
import { startCycle, stage } from '../src/reboot/cycle.ts';
import { newMarket } from '../src/reboot/market.ts';
import { enableBalance } from '../src/reboot/balance.ts';
import { annualRules } from '../config/reboot/annual.ts';
const root = '.tmp/reboot-qa/balance/';
await mkdir(root, { recursive: true });
const template = newMarket(createCareer('development-91', 911, 'club-h', 'pennant'));
template.annual = structuredClone(annualRules);
enableBalance(template);
startCycle(template);
const days = template.season.dates.filter((d) => stage(template.season, d) === 'regular');
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const profile = (opts = {}) => {
  const {
    ability = 55000,
    ambition = 60000,
    talent = 60000,
    injured = 0,
    load = 0,
    room = 30000,
  } = opts;
  const c = structuredClone(template);
  const loads = new Map();
  const sample = [];
  for (const p of c.players) {
    p.profile.birthDate = '2006-01-01';
    p.training = p.pitches.length ? 'pitching' : 'batting';
    p.development.growthProfile.ambitionMilli = ambition;
    p.development.growthProfile.talentMilli = talent;
    const a = p.pitches.length ? p.pitches[0].control : p.abilities['batting.contactVsRight'];
    a.valueMilli = ability;
    a.ceilingMilli = ability + room;
    sample.push([!!p.pitches.length, a]);
    if (load) loads.set(p.playerId, load);
    if (injured)
      c.management.players[p.playerId].injury = { occurredOn: days[0], recoverOn: days[injured] };
  }
  for (const date of days) growDaily(c, date, [], loads);
  for (const [, v] of sample) assert.ok(v.valueMilli <= v.ceilingMilli);
  const gain = (arm) =>
    mean(
      sample
        .filter(([isPitcher]) => arm === isPitcher)
        .map(([, a]) => (a.valueMilli - ability) / 1000),
    );
  return { bat: gain(false), arm: gain(true) };
};
const scenarios = {
  practice: {},
  workload: { load: 1000 },
  injured: { injured: 60 },
  talentLow: { talent: 40000 },
  talentHigh: { talent: 80000 },
  effortLow: { ambition: 40000 },
  effortHigh: { ambition: 80000 },
  limited: { room: 300 },
  advanced: { ability: 80000 },
};
const rates = Object.fromEntries(Object.entries(scenarios).map(([k, v]) => [k, profile(v)]));
assert.ok(rates.workload.bat > rates.practice.bat);
assert.ok(rates.practice.arm > rates.injured.arm);
assert.ok(rates.talentHigh.bat > rates.talentLow.bat && rates.effortHigh.arm > rates.effortLow.arm);
function risk(resistance, fatigue) {
  const c = structuredClone(template);
  const load = new Map();
  for (const p of c.players) {
    load.set(p.playerId, 1000);
    p.abilities['physical.injuryResistance'].valueMilli = resistance;
    p.fatigueMilli = fatigue;
  }
  // 各曝露の前に負傷中フラグを外し、前回の離脱期間による母数変化を避ける。
  for (const d of days) {
    for (const u of Object.values(c.management.players)) delete u.injury;
    finishPennantDay(c, d, [], load);
  }
  return c.pennant.injuries.length;
}
const injuries = [0, 60000].flatMap((fatigue) =>
  [40000, 80000].map((resistance) => ({ fatigue, resistance, events: risk(resistance, fatigue) })),
);
assert.ok(injuries[0].events > injuries[1].events && injuries[2].events > injuries[3].events);
const output = { days: days.length, n: template.players.length, rates, injuries };
await writeFile(root + 'development.json', JSON.stringify(output, null, 2));
console.log(output);
