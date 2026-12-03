import { expect, test } from '@playwright/test';
import { WorldViewReceiver, WorldViewSender } from '../src/world/view-transport.ts';
import { WorldController, type WorldView } from '../src/world/controller.ts';
import { completeDay } from '../src/world/engine.ts';
import { emptyWorldSlots, type WorldStorageAdapter } from '../src/world/storage.ts';
import { createCalendarRestWorld } from '../tests/calendar-progress-fixture.ts';
import { createNewPlayOptions } from '../src/data/world/new-play-options.ts';
import { selectSaveChoice } from './saved-play.ts';

test('共有表示：実Workerの1要求で停止・保存し、読込後も同じ試合途中へ復帰する', async ({
  page,
}) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on('pageerror', (error) => {
    errors.push(error.message);
    console.error('browser error:', error.message);
  });
  // 観測用の独立した受信機。イベント本体を変更せず、製品側も共有通信を処理する。
  await page.addInitScript({
    content: 'globalThis.CaptureWorldView = ' + WorldViewReceiver.toString(),
  });
  await page.addInitScript(() => {
    const NativeWorker = Worker;
    Reflect.set(window, 'transportChecks', []);
    Reflect.set(window, 'transportCommands', []);
    window.Worker = class extends NativeWorker {
      private readonly world: boolean;
      private awaitingBatch = false;
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.world = String(url).includes('world-worker');
        if (this.world) {
          const reader = new (Reflect.get(window, 'CaptureWorldView'))();
          this.addEventListener('message', ({ data }) => {
            if (!data.view) return;
            const frame = data.view;
            Reflect.set(window, 'transportView', reader.read(frame));
            Reflect.get(window, 'transportChecks').push({
              kind: frame.kind,
              growth: Object.hasOwn(frame, 'growth'),
              definitions: Object.hasOwn(frame.view, 'definitions'),
            });
            if (this.awaitingBatch) {
              this.awaitingBatch = false;
              [...document.querySelectorAll('button')]
                .find((b) => b.textContent === '進行を一時停止')
                ?.click();
            }
          });
        }
      }
      override postMessage(message: any, options?: Transferable[] | StructuredSerializeOptions) {
        if (this.world) {
          Reflect.get(window, 'transportCommands').push(message.kind);
          if (message.kind === 'advanceBatch') this.awaitingBatch = true;
        }
        if (Array.isArray(options)) super.postMessage(message, options);
        else super.postMessage(message, options);
      }
    };
  });
  await page.goto('/');
  await expect(page.locator('.title-primary')).toBeEnabled({ timeout: 45000 });
  await page.getByRole('button', { name: 'はじめから', exact: true }).click();
  await page.getByRole('button', { name: '新しい日程を準備', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'クラブハウス', exact: true })).toBeVisible({
    timeout: 30000,
  });
  await page.getByRole('button', { name: '今日の試合へ', exact: true }).click();
  await page.getByRole('button', { name: '1日を自動進行', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('途中の状態を自動保存しました', {
    timeout: 45000,
  });
  const before = (await page.evaluate(() => Reflect.get(window, 'transportView'))) as WorldView;
  expect(before.currentDate).toBe('2026-09-24');
  expect(before.completedDates).toEqual([]);
  expect(before.unsavedChanges).toBe(false);
  expect(before.games.filter((g) => g.status === 'playing')).toHaveLength(1);
  const checks = await page.evaluate(() => Reflect.get(window, 'transportChecks'));
  expect(checks.filter((c: { kind: string }) => c.kind === 'shared')).toEqual([
    { kind: 'shared', growth: false, definitions: false },
    { kind: 'shared', growth: false, definitions: false },
  ]);
  expect(
    (await page.evaluate(() => Reflect.get(window, 'transportCommands'))).filter(
      (k: string) => k === 'advanceBatch',
    ),
  ).toHaveLength(1);
  await expect(page.locator('.loading-dialog')).not.toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: '続きから', exact: true }).first().click();
  const plays = page.getByRole('group', { name: '保存済みプレイ', exact: true });
  await expect(plays.getByRole('radio')).toHaveCount(1);
  await selectSaveChoice(plays, (await plays.getByRole('radio').getAttribute('value'))!);
  await selectSaveChoice(page.getByRole('group', { name: '開く保存枠', exact: true }), 'auto');
  await page.getByRole('button', { name: '選んだプレイを開く', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'クラブハウス', exact: true })).toBeVisible({
    timeout: 45000,
  });
  const restored = (await page.evaluate(() => Reflect.get(window, 'transportView'))) as WorldView;
  expect({ ...restored, revision: before.revision }).toEqual(before);
  await expect(page.getByRole('button', { name: '進行を一時停止', exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('共有表示：基準不一致では読取で再取得し、進行を再送せず保存して停止する', async ({ page }) => {
  const slots = emptyWorldSlots();
  const storage: WorldStorageAdapter = {
    async listSlots() {
      return slots;
    },
    async load() {
      throw new Error('未使用');
    },
    async save() {
      return slots;
    },
  };
  const initial = createCalendarRestWorld();
  const view = (world: typeof initial, revision: number, unsavedChanges: boolean) => ({
    ...WorldController.fromCommitted(storage, 'resync', revision, world, slots).query(),
    unsavedChanges,
  });
  const first = view(initial, 1, false);
  const next = view(completeDay(initial, initial.currentDate) as typeof initial, 2, true);
  next.definitions = first.definitions;
  const sender = new WorldViewSender();
  const start = sender.encode(first);
  const wrong = sender.encode(next);
  if (wrong.kind !== 'shared') throw new Error('共有応答が必要');
  wrong.baseSequence = 99;
  const refreshed = sender.encode(next, true);
  const saved = sender.encode({ ...next, revision: 3, unsavedChanges: false });
  await page.addInitScript(
    ({ start, wrong, refreshed, saved, newPlayOptions }) => {
      Reflect.set(window, 'resyncCommands', []);
      const NativeWorker = Worker;
      const mock = () => {
        const worker = new EventTarget() as EventTarget & {
          onmessage: ((e: MessageEvent) => void) | null;
          postMessage: (r: { kind: string }) => void;
          terminate: () => void;
        };
        let queries = 0,
          closed = false;
        worker.onmessage = null;
        worker.terminate = () => {
          closed = true;
        };
        worker.postMessage = (request) => {
          Reflect.get(window, 'resyncCommands').push(request.kind);
          const frame =
            request.kind === 'query'
              ? ++queries === 1
                ? start
                : refreshed
              : request.kind === 'completeDay'
                ? wrong
                : saved;
          setTimeout(() => {
            if (closed) return;
            const event = new MessageEvent('message', {
              data: { ok: true, view: frame, newPlayOptions, plays: [] },
            });
            worker.dispatchEvent(event);
            worker.onmessage?.(event);
          }, 0);
        };
        return worker;
      };
      window.Worker = class extends NativeWorker {
        constructor(url: string | URL, options?: WorkerOptions) {
          if (String(url).includes('world-worker')) return mock() as unknown as Worker;
          super(url, options);
        }
      };
    },
    { start, wrong, refreshed, saved, newPlayOptions: createNewPlayOptions() },
  );
  await page.goto('/?tools=1');
  await page.getByRole('button', { name: '日程・球団運営', exact: true }).click();
  await page.getByRole('button', { name: '1日を自動進行', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('進行結果を自動保存しました');
  await expect(page.getByTestId('world-date')).toHaveText('2026-09-25');
  await expect(
    page.getByRole('button', { name: '日次進行を一時停止', exact: true }),
  ).toBeDisabled();
  expect(await page.evaluate(() => Reflect.get(window, 'resyncCommands'))).toEqual([
    'query',
    'completeDay',
    'query',
    'saveProgress',
  ]);
});
