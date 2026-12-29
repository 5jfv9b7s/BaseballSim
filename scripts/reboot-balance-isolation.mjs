// 開幕時点の同一カードを同じ乱数で反復。試合間の疲労・登録再評価を入れず各群だけを戻す。
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createCareer, playGame } from '../src/reboot/career.ts';
import { newMarket } from '../src/reboot/market.ts';
import { enableBalance } from '../src/reboot/balance.ts';
import { annualRules } from '../config/reboot/annual.ts';

const root = '.tmp/reboot-qa/balance/';
await mkdir(root, { recursive: true });
const results = [];
const seeds = [911, 912, 913];
const group = [
  '旧版',
  '新版',
  'スイング・コンタクト',
  '3ボール時の狙い',
  '打球初速・角度・抗力',
  '守備到達・捕球',
  '進塁判断・併殺・盗塁',
  '長打の塁・送球・走塁判断',
];
for (const label of group) {
  let n = 0,
    ab = 0,
    h = 0,
    hr = 0,
    bb = 0,
    pa = 0,
    k = 0,
    scored = 0,
    second = 0,
    tr = 0,
    d = 0,
    runs = 0,
    dp = 0,
    err = 0;
  for (const seed of seeds) {
    const old = newMarket(createCareer('isolate-' + seed, seed, 'club-h', 'pennant'));
    old.annual = structuredClone(annualRules);
    const c = structuredClone(old);
    if (label !== '旧版') enableBalance(c);
    function reset(section, pattern) {
      for (const key of Object.keys(c.matchConfig[section]))
        if (pattern.test(key)) c.matchConfig[section][key] = old.matchConfig[section][key];
    }
    switch (group.indexOf(label)) {
      case 2:
        reset('pitch', /^(swing|contact)/);
        break;
      case 3:
        reset('pitch', /^threeBall/);
        break;
      case 4:
        reset('battedBall', /^(exitSpeed|angle|airborne)/);
        break;
      case 5:
        reset('battedBall', /^fielder/);
        c.balance.errors.first = c.errorConfig.baseProbability;
        c.balance.errors.scale = c.errorConfig.inabilityProbability;
        break;
      case 6:
        c.matchConfig.running = old.matchConfig.running;
        c.matchConfig.plays = old.matchConfig.plays;
        c.annual.steal = old.annual.steal;
        break;
      case 7:
        // 別モデルを使う時も、失策の係数は新版のままにする。
        c.errorConfig = {
          ...c.errorConfig,
          baseProbability: c.balance.errors.first,
          inabilityProbability: c.balance.errors.scale,
        };
        delete c.balance;
        break;
    }
    const first = c.season.games.filter((g) => g.date === c.season.games[0].date);
    assert.equal(first.length, 6);
    for (let i = 0; i < 12; i++)
      for (const fixture of first) {
        const { record } = await playGame(c, {
          ...fixture,
          gameId: fixture.gameId + '-isolate-' + i,
        });
        for (const a of record.result.batting) {
          ab += a.atBats;
          h += a.hits;
          hr += a.homeRuns;
          d += a.doubles;
          tr += a.triples;
          bb += a.walks;
          pa += a.plateAppearances;
          k += a.strikeouts;
          dp += a.groundedIntoDoublePlays;
          runs += a.runs;
        }
        for (const f of record.result.fielding) err += f.errors;
        for (const e of record.events)
          if (e.outcome === 'single' && e.before.baseOccupants[1]) {
            second++;
            if (e.runnerActions.some((x) => x.from === 2 && x.to === 'home')) scored++;
          }
        n += 2;
      }
  }
  results.push({ label, n, ab, h, hr, d, tr, bb, pa, k, dp, runs, second, scored, err });
  console.log(label, n, runs / n, h / ab, hr / n, scored / second);
  await writeFile(root + 'isolation.json', JSON.stringify(results, null, 2));
}
