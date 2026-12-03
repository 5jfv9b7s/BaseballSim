import type { WorldView } from './controller.ts';

type ChangingView = Omit<WorldView, 'definitions' | 'growth'>;

/** Worker通信専用。ゲーム状態・保存形式・指示系列には含めない。 */
export type WorldViewFrame =
  | { kind: 'full'; sequence: number; view: WorldView }
  | {
      kind: 'shared';
      sequence: number;
      baseSequence: number;
      baseRevision: number;
      view: ChangingView;
      growth?: WorldView['growth'];
    };

/** 所有者内の不変な表示から、重い固定情報と育成情報の再送だけを省く。 */
export class WorldViewSender {
  private previous?: { sequence: number; view: WorldView };

  encode(view: WorldView, forceFull = false): WorldViewFrame {
    const previous = this.previous;
    const sequence = (previous?.sequence ?? 0) + 1;
    let frame: WorldViewFrame;
    if (
      forceFull ||
      !previous ||
      previous.view.localWorldId !== view.localWorldId ||
      previous.view.worldId !== view.worldId ||
      previous.view.modelVersion !== view.modelVersion ||
      previous.view.definitions !== view.definitions
    ) {
      frame = { kind: 'full', sequence, view };
    } else {
      const { definitions: _definitions, growth, ...changing } = view;
      frame = {
        kind: 'shared',
        sequence,
        baseSequence: previous.sequence,
        baseRevision: previous.view.revision,
        view: changing,
        ...(previous.view.growth !== growth ? { growth } : {}),
      };
    }
    // 同じ参照を外へ返さない。省略した情報は複製・転送の対象にも入らない。
    const detached = structuredClone(frame);
    this.previous = { sequence, view };
    return detached;
  }
}

/** UIの読取専用表示を組み立てる。失敗時は直前の正常な表示を保持する。 */
export class WorldViewReceiver {
  private previous?: { sequence: number; view: WorldView };

  read(message: WorldViewFrame | WorldView): WorldView {
    // 開発画面の既存の応答・画面試験は従来の全表示も受け取れる。
    if (!('kind' in message)) {
      this.previous = { sequence: 0, view: message };
      return message;
    }
    if (!Number.isSafeInteger(message.sequence) || message.sequence < 1)
      throw new Error('表示データの通番が不正です');
    if (message.kind === 'full') {
      this.previous = { sequence: message.sequence, view: message.view };
      return message.view;
    }
    const previous = this.previous;
    if (
      message.kind !== 'shared' ||
      !previous ||
      message.baseSequence !== previous.sequence ||
      message.sequence !== previous.sequence + 1 ||
      message.baseRevision !== previous.view.revision ||
      message.view.localWorldId !== previous.view.localWorldId ||
      message.view.worldId !== previous.view.worldId ||
      message.view.modelVersion !== previous.view.modelVersion ||
      (Object.hasOwn(message, 'growth') && message.growth === undefined) ||
      Object.hasOwn(message.view, 'definitions') ||
      Object.hasOwn(message.view, 'growth')
    )
      throw new Error('表示データの基準が一致しません');
    const view: WorldView = {
      ...message.view,
      definitions: previous.view.definitions,
      growth: Object.hasOwn(message, 'growth') ? message.growth! : previous.view.growth,
    };
    this.previous = { sequence: message.sequence, view };
    return view;
  }
}
