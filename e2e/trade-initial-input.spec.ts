import { expect, test, type Page } from '@playwright/test';
import { initialDraftFixture } from '../tests/helpers/trade-initial-draft-fixture.ts';
import type { TradeWorkerRequest } from '../src/world/trade-worker-protocol.ts';

// D-115により実行は保留。応答を模擬した入力UIの確認。Workerの契約・会計検査の合格とは区別する。
async function openEditor(page: Page, mode: 'blocked' | 'ready') {
  const f = initialDraftFixture();
  await page.addInitScript(
    ({ ref, text, mode }) => {
      const NativeWorker = Worker;
      const commands: unknown[] = [];
      Reflect.set(window, 'initialInputCommands', commands);
      window.Worker = class extends NativeWorker {
        constructor(url: string | URL, options?: WorkerOptions) {
          if (!String(url).includes('trade-world-worker')) {
            super(url, options);
            return;
          }
          const port = new EventTarget() as EventTarget & {
            postMessage: (request: {
              kind: string;
              requestId: string;
              creationId?: string;
            }) => void;
            terminate: () => void;
          };
          let revision = 0,
            closed = false;
          port.terminate = () => {
            closed = true;
          };
          port.postMessage = (request) => {
            commands.push(structuredClone(request));
            const extra: Record<string, unknown> = { creation: null };
            if (request.kind === 'listCandidates') extra.candidates = [];
            if (request.kind === 'listCandidateSources')
              extra.creationSources = [
                { ...ref, label: '入力試験の元保存', gameDate: '2026-03-01', supported: true },
              ];
            if (request.kind === 'getCandidateInitialTemplate')
              extra.initialTemplate = { source: ref, text };
            if (request.kind === 'inspectCandidateCreation') {
              extra.creationInspection = {
                creationId: request.creationId,
                status: mode,
                issues:
                  mode === 'blocked' ? [{ path: '/asOf/order', message: '未入力です。' }] : [],
                issueCount: mode === 'blocked' ? 1 : 0,
              };
              if (mode === 'ready')
                extra.creation = {
                  creationId: request.creationId,
                  localWorldId: 'trade-create-' + request.creationId,
                  source: ref,
                  state: 'ready',
                  summary: {
                    date: '2026-03-01',
                    seasonId: 'season-test',
                    controlledClub: '入力試験球団',
                    playerCount: 2,
                    clubCount: 0,
                    contractCount: 2,
                    budgets: [],
                  },
                };
            }
            const response = {
              protocol: 'trade-worker-v1',
              requestId: request.requestId,
              workspaceRevision: ++revision,
              active: null,
              view: null,
              ok: true,
              ...extra,
            };
            setTimeout(() => {
              if (!closed) port.dispatchEvent(new MessageEvent('message', { data: response }));
            }, 0);
          };
          return port as unknown as Worker;
        }
      };
    },
    { ref: f.ref, text: f.text, mode },
  );
  await page.goto('/?tools=1');
  await page.getByRole('button', { name: '候補プレイ', exact: true }).click();
  await page.getByRole('button', { name: '元保存の一覧を取得', exact: true }).click();
  await page.getByLabel('元にするプレイ・保存時点').selectOption('0');
  await page.getByRole('button', { name: 'ひな型を画面で編集', exact: true }).click();
  await expect(page.getByRole('heading', { name: '初期入力を編集', exact: true })).toBeVisible();
  return f;
}
async function commands(page: Page) {
  return page.evaluate(() => Reflect.get(window, 'initialInputCommands') as TradeWorkerRequest[]);
}

test('未入力と0・falseを分け、切替・書出し・検査で入力を保持し自動保存しない', async ({ page }) => {
  await openEditor(page, 'blocked');
  await expect(page.getByLabel('年俸（円）', { exact: true })).toHaveValue('');
  await page.getByLabel('年俸（円）', { exact: true }).fill('0');
  await page.getByLabel('投手として起用可能', { exact: true }).selectOption('false');
  await page.getByLabel('編集する選手').selectOption('1');
  await expect(page.getByLabel('年俸（円）', { exact: true })).toHaveValue('');
  await page.getByLabel('編集する選手').selectOption('0');
  await expect(page.getByLabel('年俸（円）', { exact: true })).toHaveValue('0');
  expect((await commands(page)).map((r) => r.kind)).toEqual([
    'listCandidates',
    'listCandidateSources',
    'getCandidateInitialTemplate',
  ]);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '編集中のJSONを書き出す', exact: true }).click();
  const stream = await (await download).createReadStream();
  expect(stream).not.toBeNull();
  let exported = '';
  for await (const chunk of stream!) exported += chunk.toString();
  const output = JSON.parse(exported);
  expect(output.playerFacts[0].canPitch).toBe(false);
  expect(output.finance.contractYears[0].year.salaryYen).toBe(0);
  expect(output.finance.ledger.obligations).toBeNull();
  await page.getByRole('button', { name: '初期データを検査（保存しない）', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: '初期入力に未入力があります：1件', exact: true }),
  ).toBeVisible();
  const sent = (await commands(page)).reverse().find((r) => r.kind === 'inspectCandidateCreation');
  expect(sent?.kind === 'inspectCandidateCreation' && JSON.parse(sent.inputText)).toEqual(output);
  await page.getByLabel('年俸（円）', { exact: true }).fill('1e6');
  await expect(
    page.getByRole('heading', { name: '初期入力に未入力があります：1件', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: '初期データを検査（保存しない）', exact: true }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: '年俸（円）は0以上の安全な整数' }),
  ).toBeVisible();
  expect((await commands(page)).filter((r) => r.kind === 'inspectCandidateCreation')).toHaveLength(
    1,
  );
  await page.getByRole('button', { name: '入力を破棄・読み直す', exact: true }).click();
  await page.getByRole('button', { name: 'キャンセル', exact: true }).click();
  await expect(page.getByLabel('年俸（円）', { exact: true })).toHaveValue('1e6');
});

test('検査結果を閉じて再編集すると入力は残り、再検査前に作成できない', async ({ page }) => {
  await openEditor(page, 'ready');
  await page.getByLabel('年俸（円）', { exact: true }).fill('123');
  await page.getByRole('button', { name: '初期データを検査（保存しない）', exact: true }).click();
  await expect(page.getByLabel('年俸（円）', { exact: true })).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'この入力で候補を作成・初回保存', exact: true }),
  ).toBeDisabled();
  await page.getByRole('button', { name: '検査結果を閉じて再編集', exact: true }).click();
  await page.getByRole('button', { name: '確認して準備を閉じる', exact: true }).click();
  await expect(page.getByLabel('年俸（円）', { exact: true })).toBeEnabled();
  await expect(page.getByLabel('年俸（円）', { exact: true })).toHaveValue('123');
  await expect(
    page.getByRole('button', { name: 'この入力で候補を作成・初回保存', exact: true }),
  ).toHaveCount(0);
  expect((await commands(page)).map((r) => r.kind)).toEqual([
    'listCandidates',
    'listCandidateSources',
    'getCandidateInitialTemplate',
    'inspectCandidateCreation',
    'clearCandidateCreation',
  ]);
});
