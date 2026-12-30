import { writeFile } from 'node:fs/promises';
import { assessedRoster } from '../src/data/reboot/initial-2026/index.ts';
import { createCareer } from '../src/reboot/career.ts';
import { startingStrength } from '../src/reboot/starting-strength.ts';

// タイトルで840人の名簿を読み込まないように、初期配置の比較用数値だけを書き出す。
const pennant = createCareer('preview', 1, 'club-h', 'pennant', undefined, true, assessedRoster());
const managed = createCareer('preview', 1, 'club-h', 'managed');
const values = { pennant: startingStrength(pennant), managed: startingStrength(managed) };
await writeFile(
  new URL('../src/data/reboot/starting-strength.json', import.meta.url),
  JSON.stringify(values, null, 2) + '\n',
);
