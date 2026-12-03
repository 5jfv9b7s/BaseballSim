import type { Page } from '@playwright/test';

/**
 * 既存の表示fixtureを直接編集する試験では全表示を明示取得する。
 * 共有通信そのものはview-transport.spec.tsで、実Workerと製品の受信処理を確認する。
 */
export async function useFullWorldResponses(page: Page) {
  await page.addInitScript(() => {
    const original = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message: unknown, options?: unknown) {
      const request = message as { kind?: string } | null;
      // WorldAppの初回の表示指定だけを変更し、他のWorkerのqueryには触れない。
      const payload =
        request?.kind === 'query' && 'responseFormat' in request
          ? { ...request, responseFormat: 'full' }
          : message;
      return original.call(this, payload, options as StructuredSerializeOptions);
    };
  });
}
