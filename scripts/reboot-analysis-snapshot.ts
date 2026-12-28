import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { database } from '../src/reboot/storage.ts';
import { serialize, deserialize } from 'node:v8';

// 長期計測の再現用。ブラウザーの実データには接続しない。
export async function snapshot(path: string, restore = false) {
  const db = database();
  await mkdir(path, { recursive: true });
  try {
    await db.open();
    for (const table of db.tables) {
      const file = path + '/' + table.name;
      if (restore) {
        const count = Number(await readFile(file + '.count', 'utf8'));
        for (let n = 0; n < count; n++) {
          const rows = deserialize(await readFile(file + n));
          if (table.name === 'save_blocks')
            for (const row of rows) row.payload = new Blob([row.payload]);
          await table.bulkPut(rows);
        }
      } else {
        const keys = await table.toCollection().primaryKeys();
        let count = 0;
        for (let n = 0; n < keys.length; n += 128) {
          const rows = await table.bulkGet(keys.slice(n, n + 128));
          if (table.name === 'save_blocks')
            for (const row of rows) row.payload = await row.payload.arrayBuffer();
          await writeFile(file + count++, serialize(rows));
        }
        await writeFile(file + '.count', String(count));
      }
    }
  } finally {
    db.close();
  }
}
