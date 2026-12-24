import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { rollover, playDay } from '../src/reboot/career.ts';
import type { Career } from '../src/reboot/types.ts';
const input = process.env.REBOOT_LONG_OUTPUT ?? '.tmp/reboot-qa/long-pennant-corrected';
function freeze(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  for (const child of Object.values(value)) freeze(child);
  Object.freeze(value);
}
const checks = [];
for (const years of [1, 5]) {
  const c = JSON.parse(
    gunzipSync(await readFile(`${input}/career-${2025 + years}.json.gz`)).toString('utf8'),
  ) as Career;
  freeze(c);
  const before = JSON.stringify(c);
  const salaries = Object.fromEntries(
    c.players
      .filter(
        (p) =>
          p.clubId === c.controlledClubId &&
          !p.retiredOn &&
          !c.season.retiringIds.includes(p.playerId),
      )
      .map((p) => [p.playerId, p.contracts.at(-1)!.salaryYen]),
  );
  const next = await playDay(rollover(c, c.season.year, salaries));
  assert.equal(next.blocks.length, 6);
  for (const block of next.blocks) {
    const expected = JSON.parse(
      gunzipSync(await readFile(`${input}/raw/${block.gameId}.json.gz`)).toString('utf8'),
    );
    assert.deepEqual(JSON.parse(JSON.stringify(block.record)), expected);
  }
  assert.equal(JSON.stringify(c), before);
  checks.push({
    fromCompletedYears: years,
    replayedGames: 6,
    completeRawRecordsEqual: true,
    originalWorldUnchanged: true,
  });
}
await writeFile(`${input}/replay-checks.json`, JSON.stringify({ checks }, null, 2));
console.log(JSON.stringify({ checks }));
