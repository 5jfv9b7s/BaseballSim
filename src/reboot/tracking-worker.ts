import { database, dictionaryFor, unpackGame } from './storage.ts';
import { emptyTracking, trackRecord, reduceTracking } from './tracking.ts';
import type { Career, Competition } from './types.ts';
import { ensure } from '../engine/validation.ts';
self.onmessage = async ({
  data,
}: MessageEvent<{
  refs: { id: string; ref: string }[];
  careerId: string;
  clubs: Career['clubs'];
  level: Competition;
}>) => {
  const db = database(),
    book = emptyTracking();
  try {
    for (const { id, ref } of data.refs) {
      const block = await db.save_blocks.get(ref);
      ensure(
        block?.kind === 'game' && block.careerId === data.careerId,
        '試合原記録が見つかりません',
      );
      const record = await unpackGame(block, await dictionaryFor(db, block));
      ensure(
        record.result?.gameId === id && (record.competition ?? 'first') === data.level,
        '試合区分が一致しません',
      );
      trackRecord(book, record);
      if (book.games % 5 === 0) self.postMessage({ progress: book.games });
    }
    self.postMessage({ book: reduceTracking(book, data.clubs) });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : '再集計に失敗しました' });
  } finally {
    db.close();
  }
};
