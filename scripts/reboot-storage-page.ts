import { createCareer, playDay } from '../src/reboot/career.ts';
import { newMarket, command } from '../src/reboot/market.ts';
import { autoOffseason } from '../src/reboot/draft.ts';
import { startCycle } from '../src/reboot/cycle.ts';
import { annualRules } from '../config/reboot/annual.ts';
import { flexRules } from '../config/reboot/flex.ts';
import { reliefLoad } from '../config/reboot/relief-load.ts';
import { balanceRules925 } from '../config/reboot/balance.ts';
import { enableBalance } from '../src/reboot/balance.ts';
import { assessedRoster } from '../src/data/reboot/initial-2026/index.ts';
import {
  saveCareer,
  loadCareer,
  readGame,
  listSaved,
  prepareGames,
  archiveDetail,
  type PreparedGame,
} from '../src/reboot/storage.ts';
import { recordIndex, seasonRecords } from '../src/reboot/records.ts';
import { competitionView, allGames } from '../src/reboot/competition.ts';
import { inspectStorage } from '../src/reboot/portable.ts';
import type { Career } from '../src/reboot/types.ts';
import { enableIndividuality } from '../src/reboot/individuality.ts';
import { report } from '../src/reboot/advanced.ts';
declare const __BENCH_METRICS__: boolean;
const id = 'balance-9251';

async function metricsHash(c: Career, year: number | 'career') {
  if (!__BENCH_METRICS__) return;
  const values = (['first', 'farm'] as const).map((level) =>
    report(c, year, level).map((row) => [row.id, row.values]),
  );
  if (values.some((rows) => !rows.some(([, v]) => typeof v === 'object' && v.WAR != null)))
    throw Error('WAR不足');
  return digest(values);
}
async function digest(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('');
}
async function fingerprint(c: Career) {
  const old = c.archives[0]!;
  return {
    gameHash: await digest(
      allGames(old).map((g) => [g.gameId, g.recordRef?.slice(c.careerId.length)]),
    ),
    firstHash: await digest([...seasonRecords(old).rows]),
    farmHash: await digest([...seasonRecords({ ...old, games: old.farmGames! }).rows]),
  };
}
const now = () => performance.now();
const heap = () =>
  (performance as Performance & { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize;
function newGame() {
  const c = newMarket(
    createCareer(id, 9251, 'club-h', 'pennant', undefined, true, assessedRoster()),
  );
  c.annual = structuredClone(annualRules);
  c.flex = structuredClone(flexRules);
  c.reliefLoad = structuredClone(reliefLoad);
  enableBalance(c, balanceRules925);
  if (__BENCH_METRICS__) enableIndividuality(c);
  startCycle(c);
  c.market!.auto = true;
  c.management!.clubs[c.controlledClubId]!.autoRegister = true;
  return c;
}

let state: Career;
export function loadedYear() {
  return state.season.year;
}
export async function year(limit: number) {
  const start = now();
  const slot = (await listSaved()).find((p) => p.careerId === id);
  if (slot?.slots.some((s) => s.slot === 'auto' && s.year >= 2026 + limit)) return;
  let c = slot ? (await loadCareer(id, 'auto', true)).career : newGame();
  const year = c.season.year;
  const from = c.season.dayIndex;
  console.log('resume', year, from);
  let rev = slot?.revision ?? 0;
  const pending: PreparedGame[] = [];
  let peak = heap(),
    writes = 0,
    saveMs = 0;
  async function checkpoint() {
    const t = now();
    const s = await saveCareer(c, pending, rev, 'auto');
    pending.length = 0;
    c = s.career;
    rev = s.revision;
    peak = Math.max(peak, heap());
    writes++;
    saveMs += now() - t;
    console.log(year, rev, c.season.dayIndex, Math.round((now() - start) / 1000));
  }
  while (c.season.phase === 'regular') {
    const day = await playDay(c);
    pending.push(...(await prepareGames(id, day.blocks, c)));
    c = day.career;
    peak = Math.max(peak, heap());
    if (pending.length >= 300 && c.season.phase === 'regular') await checkpoint();
  }
  await checkpoint();
  const champ = c.season.post?.champion;
  const games = allGames(c.season).length;
  const sample = c.season.games[0]!;
  const raw = await readGame(c, sample.gameId);
  if (JSON.stringify(raw.result) !== JSON.stringify(sample.result)) throw Error('原記録');
  const expected = JSON.stringify([...seasonRecords(c.season).rows]);
  const metrics = await metricsHash(c, year);
  c = autoOffseason(c);
  for (const kind of ['startWinter', 'settleFA', 'finishRenewals'] as const)
    c = command(c, { kind });
  await checkpoint();
  const totalMs = now() - start;
  const t = now();
  c = (await loadCareer(id, 'auto', true)).career;
  const loadMs = now() - t;
  const s = now();
  const rows = recordIndex(c);
  const farm = recordIndex(competitionView(c, 'farm'));
  const statsMs = now() - s;
  if (
    JSON.stringify([...rows.seasons.get(year)!.rows]) !== expected ||
    farm.seasons.get(year)?.completedGames !== 720
  )
    throw Error('集計');
  if (metrics !== (await metricsHash(c, year))) throw Error('年度別高度指標不一致');
  const mark = now();
  const careerMetrics = await metricsHash(c, 'career');
  const metricsMs = now() - mark;
  state = c;
  const row = {
    year,
    metrics,
    careerMetrics,
    metricsMs,
    from,
    champ,
    games,
    writes,
    saveMs,
    totalMs,
    loadMs,
    statsMs,
    peak,
    cash: c.clubs.map((t) => t.cashYen / 10000),
  };
  if (![1, 5, 10, 20, 30].includes(c.archives.length)) return row;
  const old = await archiveDetail(id, c.archives[0]!);
  if (
    JSON.stringify((await readGame(c, old.games[0]!.gameId)).result) !==
    JSON.stringify(old.games[0]!.result)
  )
    throw Error('過年度');
  const size = await inspectStorage();
  return {
    ...row,
    ...(await fingerprint(c)),
    bytes: size.total,
    active: size.bySlot[id + ':auto']!.bytes,
  };
}

import { queryFor } from '../src/reboot/analysis.ts';
import { AnalysisCache } from '../src/reboot/analysis-cache.ts';
import { exportSlot, importSlot } from '../src/reboot/portable.ts';
import { database } from '../src/reboot/storage.ts';

declare global {
  interface Window {
    appendChunk: (str: string) => Promise<void>;
  }
}
async function verify(c: Career) {
  const t = now();
  const records = recordIndex(c);
  const statsMs = now() - t;
  const start = now();
  const next = recordIndex({ ...c });
  const repeatMs = now() - start;
  const id = [...records.career.values()].sort(
    (a, b) => (b.totals.batting?.plateAppearances ?? 0) - (a.totals.batting?.plateAppearances ?? 0),
  )[0]!.playerId;
  const t1 = now();
  const archive = await archiveDetail(c.careerId, c.archives[0]!);
  const sample = await readGame(c, archive.games[0]!.gameId);
  if (JSON.stringify(sample.result) !== JSON.stringify(archive.games[0]!.result))
    throw Error('原記録不一致');
  const gameMs = now() - t1;
  const q = queryFor(c, id, 'career', 'first');
  const cache = new AnalysisCache();
  const load = await cache.load(q);
  if (!load || !load.games.length || q.missing) throw Error('通算分析');
  const again = await cache.load(q);
  if (!again || again.games.length !== load.games.length) throw Error('再表示の試合数不一致');
  const pitches = load.games.reduce((sum, g) => sum + g.pitches.length, 0);
  const hash = await digest([...next.career]);
  if (hash !== (await digest([...records.career]))) throw Error('再集計不一致');
  const all = await digest(
    c.archives.flatMap((s) => allGames(s).map((g) => g.recordRef!.slice(c.careerId.length))),
  );
  return {
    ...(await fingerprint(c)),
    statsMs,
    repeatMs,
    gameMs,
    years: c.archives.length,
    careerMetrics: await metricsHash(c, 'career'),
    id,
    pitches,
    careerHash: hash,
    rawHash: all,
    analysisMs: load.ms,
    warmMs: again.ms,
    warmDecoded: again.decoded,
    decoded: load.decoded,
    heap: heap(),
  };
}

export async function check(test: string) {
  const t0 = now();
  if (test === 'transfer') {
    let peak = 0;
    const file = document.querySelector('input')!.files![0]!;
    const added = await importSlot(file, (n, total) => {
      peak = Math.max(peak, heap());
      if (n % 1000 < 48) console.log(n, total, Math.round((now() - t0) / 1000));
    });
    const importMs = now() - t0;
    const slots = await listSaved();
    const first = slots.find((s) => s.careerId === added.career.careerId)!.slots[0]!;
    state = (await loadCareer(added.career.careerId, first.slot, true)).career;
    return { importMs, peak, ...(await verify(state)) };
  }
  const key = 'auto';
  state = (await loadCareer(id, key, true)).career;
  const loadMs = now() - t0;
  if (test === 'resume') {
    const resumed = state.season.dayIndex;
    const next = await playDay(state);
    const saved = await saveCareer(
      next.career,
      next.blocks,
      (await listSaved()).find((s) => s.careerId === id)!.revision,
      'auto',
    );
    const again = await loadCareer(id, 'auto', true);
    if (JSON.stringify(saved.career.season) !== JSON.stringify(again.career.season))
      throw Error('再開失敗');
    return { loadMs, resumed, day: again.career.season.dayIndex, year: again.career.season.year };
  }
  const result = await verify(state);
  if (test !== 'export') return { loadMs, ...result };
  const db = database();
  try {
    const t = now();
    const size = await inspectStorage();
    const cold = now() - t;
    const warm = now();
    if ((await inspectStorage()).total !== size.total) throw Error('容量');
    const hot = now() - warm;
    let peak = 0,
      written = 0;
    const start = now();
    await exportSlot(
      id,
      'auto',
      (n, total) => {
        if (n % 5000 < 128) console.log(n, total);
      },
      async (part) => {
        const bytes = new Uint8Array(await part.arrayBuffer());
        await window.appendChunk((bytes as Uint8Array & { toBase64: () => string }).toBase64());
        written += bytes.length;
        peak = Math.max(peak, heap());
      },
    );
    return {
      loadMs,
      cold,
      hot,
      written,
      exportMs: now() - start,
      peak,
      ...result,
      blocks: await db.save_blocks.count(),
    };
  } finally {
    db.close();
  }
}
