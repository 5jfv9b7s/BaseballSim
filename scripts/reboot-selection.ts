import { pennantV5Config } from '../config/reboot/pennant.ts';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createCareer, playDay } from '../src/reboot/career.ts';
import { pennantV3Config, pennantV4Config } from '../config/reboot/pennant.ts';
import { injured } from '../src/reboot/management.ts';
import { standings } from '../src/reboot/stats.ts';

const version = process.argv[2];
assert.ok(version === 'v3' || version === 'v4', 'Specify v3 or v4');
const dir = '.tmp/reboot-qa/selection';
await mkdir(dir, { recursive: true });
for (const seed of [20261224, 20261225, 311001]) {
  const start = performance.now();
  let c = createCareer('cpu-evaluation', seed, 'club-h', 'pennant', pennantV5Config);
  c.pennant!.config = structuredClone(version === 'v3' ? pennantV3Config : pennantV4Config);
  for (const plan of Object.values(c.management!.clubs)) delete plan.tactics;
  assert.equal(c.pennant!.config.version, 'reboot-pennant-' + version);
  const cpu = c.clubs.filter((t) => t.clubId !== c.controlledClubId);
  const stats = new Map(
    cpu.map((t) => [
      t.clubId,
      {
        hitters: new Set<string>(),
        pitchers: new Set<string>(),
        starters: new Set<string>(),
        tired: 0,
        changes: 0,
        vsLeft: 0,
        vsRight: 0,
        splitGain: 0,
        starts: 0,
        outs: 0,
        pa: 0,
        startsById: new Map<string, number>(),
      },
    ]),
  );
  const reasons: Record<string, number> = {};
  let games = 0,
    shortReturns = 0,
    availableDrops = 0,
    injuries = 0,
    afterOpening = 0;
  const lastDrop = new Map<string, string>();
  while (c.season.phase === 'regular') {
    const prev = c;
    const { career, blocks } = await playDay(prev);
    c = career;
    const players = new Map(prev.players.map((p) => [p.playerId, p]));
    const m = c.management!;
    for (const log of m.registrationLog.slice(prev.management!.registrationLog.length)) {
      const p = players.get(log.playerId)!;
      assert.notEqual(p.clubId, c.controlledClubId);
      const reason = 'reason' in log ? String(log.reason) : 'unrecorded';
      if (version === 'v4') assert.notEqual(reason, 'unrecorded');
      if (log.level === 'farm') {
        reasons[reason] = (reasons[reason] ?? 0) + 1;
        lastDrop.set(log.playerId, log.date);
        if (prev.season.dayIndex > 0) afterOpening++;
        if (injured(prev, log.playerId, log.date)) injuries++;
        else availableDrops++;
      } else {
        const last = lastDrop.get(log.playerId);
        if (last) {
          const days = (Date.parse(log.date) - Date.parse(last)) / 86400000;
          assert.ok(days >= m.config.reentryDays);
          if (days <= 14) shortReturns++;
        }
      }
    }
    for (const b of blocks) {
      games++;
      const rec = b.record;
      for (const side of ['away', 'home'] as const) {
        const sel = rec.selection!.teams[side];
        const lineup = rec.fixture.teams[side].lineup;
        assert.deepEqual(sel.lineup, lineup);
        assert.equal(new Set(lineup.map((s) => s.playerId)).size, 9);
        assert.ok(sel.benchIds.length <= 26);
        for (const id of sel.benchIds) {
          assert.equal(m.players[id]!.level, 'first');
          assert.ok(!injured(prev, id, rec.performance!.date));
        }
        const team = stats.get(sel.clubId);
        if (!team) continue;
        team.starters.add(sel.starterId);
        for (const id of rec.state.usedPitcherIds![side]) {
          assert.ok(sel.benchIds.includes(id));
          team.pitchers.add(id);
        }
        const left =
          players.get(rec.selection!.teams[side === 'away' ? 'home' : 'away'].starterId)!
            .throwingHand === 'L';
        if (left) team.vsLeft++;
        else team.vsRight++;
        team.changes += sel.changes.length;
        for (const { playerId: id } of lineup) {
          const p = players.get(id)!;
          assert.ok(sel.benchIds.includes(id));
          team.starts++;
          team.startsById.set(id, (team.startsById.get(id) ?? 0) + 1);
          team.hitters.add(id);
          if (
            p.fatigueMilli >= m.config.restFatigueMilli ||
            p.energyMilli < m.config.restEnergyMilli ||
            prev.management!.players[id]!.condition.conditionMilli < m.config.restConditionMilli
          )
            team.tired++;
          const a = p.abilities;
          team.splitGain +=
            ((left ? 1 : -1) *
              (a['batting.contactVsLeft'].valueMilli +
                a['batting.powerVsLeft'].valueMilli -
                a['batting.contactVsRight'].valueMilli -
                a['batting.powerVsRight'].valueMilli)) /
            2000;
        }
        for (const r of rec.result!.batting)
          if (players.get(r.playerId)!.clubId === sel.clubId) team.pa += r.plateAppearances;
        for (const r of rec.result!.pitching)
          if (players.get(r.playerId)!.clubId === sel.clubId) team.outs += r.outsRecorded;
      }
    }
    if (c.season.dayIndex % 42 === 0) console.log(version, seed, c.season.dayIndex, games);
  }
  assert.equal(games, 858);
  const clubs = standings(c, c.season)
    .filter((t) => stats.has(t.clubId))
    .map((t) => {
      const s = stats.get(t.clubId)!;
      assert.equal(s.starts, 143 * 9);
      const ids = new Set(c.players.filter((p) => p.clubId === t.clubId).map((p) => p.playerId));
      const logs = c.management!.registrationLog.filter((l) => ids.has(l.playerId));
      return {
        club: t.name,
        league: cpu.find((p) => p.clubId === t.clubId)!.leagueId,
        wins: t.wins,
        losses: t.losses,
        draws: t.draws,
        margin: t.runsFor - t.runsAgainst,
        moves: logs.length,
        batters: s.hitters.size,
        pitchers: s.pitchers.size,
        starters: s.starters.size,
        pa: s.pa,
        outs: s.outs,
        starts: s.starts,
        restStarts: s.tired,
        changes: s.changes,
        leftGames: s.vsLeft,
        rightGames: s.vsRight,
        topNineShare:
          [...s.startsById.values()]
            .sort((a, b) => b - a)
            .slice(0, 9)
            .reduce((n, x) => n + x, 0) / s.starts,
        handednessDelta: s.splitGain / s.starts,
      };
    });
  const sum = (
    key: 'moves' | 'restStarts' | 'batters' | 'pitchers' | 'changes' | 'starters' | 'starts',
  ) => clubs.reduce((n, t) => n + t[key], 0);
  const margins = clubs.map((t) => t.margin);
  const mean = margins.reduce((n, x) => n + x, 0) / clubs.length;
  const result = {
    version,
    seed,
    games,
    moves: sum('moves'),
    reasons,
    availableDrops,
    injuries,
    afterOpening,
    shortReturns,
    starts: sum('starts'),
    restStarts: sum('restStarts'),
    batters: sum('batters'),
    pitchers: sum('pitchers'),
    starters: sum('starters'),
    changes: sum('changes'),
    winRange: Math.max(...clubs.map((t) => t.wins)) - Math.min(...clubs.map((t) => t.wins)),
    marginSD: Math.sqrt(margins.reduce((n, x) => n + (x - mean) ** 2, 0) / clubs.length),
    clubs,
  };
  console.log(
    JSON.stringify({ ...result, clubs: undefined, seconds: (performance.now() - start) / 1000 }),
  );
  await writeFile(`${dir}/${version}-${seed}.json`, JSON.stringify(result, null, 2) + '\n');
}
