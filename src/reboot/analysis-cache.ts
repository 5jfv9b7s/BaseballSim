import type { CareerSeason } from './types.ts';
import { database, dictionaryFor, unpackGame, unpack } from './storage.ts';
import { extract, participated, type Query, type GameSample } from './analysis.ts';

// 保存枠と独立した使い捨ての派生データ。選手、試合、圧縮内容（辞書を含む）が同じ時だけ再利用する。
export class AnalysisCache {
  private cache = new Map<string, GameSample | null>();
  private pitches = 0;
  private appearances = new Map<string, Set<string>>();
  clear() {
    this.cache.clear();
    this.appearances.clear();
    this.pitches = 0;
  }
  private put(key: string, value: GameSample | null) {
    this.cache.set(key, value);
    this.pitches += value?.pitches.length ?? 0;
    while (this.pitches > 60000 || this.cache.size > 2200) {
      const first = this.cache.keys().next().value!;
      this.pitches -= this.cache.get(first)?.pitches.length ?? 0;
      this.cache.delete(first);
    }
  }
  async load(q: Query, progress?: (done: number) => void, cancelled = () => false) {
    if (q.missing) throw new Error('未保存の試合があります。保存してから開いてください。');
    const db = database(),
      games: GameSample[] = [];
    let decoded = 0;
    const started = performance.now();
    try {
      for (let i = 0; i < q.refs.length; i += 8) {
        if (cancelled()) return null;
        const batch = q.refs.slice(i, i + 8);
        const selected = [];
        for (const game of batch) {
          if (game.seasonRef) {
            const key = JSON.stringify([q.careerId, q.id, game.seasonRef]);
            let played = this.appearances.get(key);
            if (!played) {
              const b = await db.save_blocks.get(game.seasonRef);
              if (!b || b.careerId !== q.careerId || b.kind !== 'season')
                throw new Error('年度の出場記録がありません。');
              const season = (await unpack(b)) as CareerSeason;
              played = new Set<string>();
              for (const games of [season.games, season.farmGames ?? []]) {
                for (const g of games)
                  if (g.result && participated(g.result, q.id)) played.add(g.gameId);
              }
              // 成績行はこの年度だけ展開し、次回のために出場試合のIDだけを残す。
              if (this.appearances.size >= 64)
                this.appearances.delete(this.appearances.keys().next().value!);
              this.appearances.set(key, played);
            }
            if (!played.has(game.gameId)) continue;
          }
          selected.push(game);
        }
        if (cancelled()) return null;
        const jobs = selected.map((game) => ({
          game,
          key: JSON.stringify([q.careerId, q.id, game.ref, game.date, game.gameId]),
        }));
        const cached = new Map(
          jobs.filter((x) => this.cache.has(x.key)).map((x) => [x.key, this.cache.get(x.key)!]),
        );
        const todo = jobs.filter((x) => !cached.has(x.key));
        const blocks = todo.length ? await db.save_blocks.bulkGet(todo.map((x) => x.game.ref)) : [];
        const fresh = new Map<string, GameSample | null>();
        await Promise.all(
          todo.map(async ({ game, key }, index) => {
            const b = blocks[index];
            if (!b || b.careerId !== q.careerId || b.kind !== 'game')
              throw new Error('試合原記録がありません。');
            const record = await unpackGame(b, await dictionaryFor(db, b));
            fresh.set(key, extract(record, game, q.id));
            decoded++;
          }),
        );
        for (const { key } of jobs) {
          const row = fresh.has(key) ? fresh.get(key)! : cached.get(key)!;
          if (row) games.push(row);
          if (this.cache.has(key)) {
            this.cache.delete(key);
            this.cache.set(key, row);
          } else this.put(key, row);
        }
        progress?.(i + batch.length);
      }
      return { games, decoded, ms: performance.now() - started };
    } finally {
      db.close();
    }
  }
}
export type AnalysisResult = NonNullable<Awaited<ReturnType<AnalysisCache['load']>>>;
export type Request = { seq: number; query?: Query; reset?: boolean };
export type Reply = { seq: number; progress?: number; result?: AnalysisResult; error?: string };
