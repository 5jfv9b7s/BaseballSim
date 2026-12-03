import {
  WorldWorkspace,
  type WorkspaceRequest,
  type WorkspaceResponse,
  type WorkspaceFrameResponse,
} from './world/workspace.ts';

/** 組立て後の表示。既存の読取側の型を維持する。 */
export type WorldWorkerResponse = WorkspaceResponse;
export type WorldWorkerMessage = WorkspaceFrameResponse | WorkspaceResponse;
const workspace = new WorldWorkspace();
let queue = workspace.initialize();
let sharedResponses = true;

self.onmessage = (message: MessageEvent<WorkspaceRequest>) => {
  queue = queue.then(async () => {
    // 読取時に全表示も選べる。デバッグや既存表示の検証に使い、計算条件には含めない。
    if (message.data.kind === 'query' && message.data.responseFormat !== undefined)
      sharedResponses = message.data.responseFormat !== 'full';
    const response = sharedResponses
      ? await workspace.handleForWorker(message.data)
      : await workspace.handle(message.data);
    // 書き出したファイルだけ所有権をUIへ渡す。世界の正本はWorkerに保持する。
    self.postMessage(response, {
      transfer: response.backup ? [response.backup.bytes.buffer as ArrayBuffer] : [],
    });
  });
};
