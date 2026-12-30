import { useEffect, useState, useRef } from 'react';
import type { SavedPlay, RebootCommand, SaveSlot } from '../types.ts';
import type { inspectStorage } from '../portable.ts';
import './system.css';

const labels = { auto: '自動保存', previousAuto: '直前の自動保存', manual: '手動保存' };
function size(n?: number) {
  if (n === undefined) return '不明';
  const [base, unit] =
    n >= 2 ** 30
      ? ([2 ** 30, 'GiB'] as const)
      : n >= 2 ** 20
        ? ([2 ** 20, 'MiB'] as const)
        : ([1024, 'KiB'] as const);
  return (n / base).toFixed(2) + ' ' + unit;
}
export function SystemPanel({
  plays,
  active,
  disabled,
  busy,
  send,
  load,
  notice,
}: {
  plays: SavedPlay[];
  active?: string;
  disabled: boolean;
  busy: boolean;
  send: (cmd: RebootCommand) => void;
  load: (id: string, slot: SaveSlot) => void;
  notice?: string;
}) {
  const [usage, setUsage] = useState<Awaited<ReturnType<typeof inspectStorage>>>();
  const [estimate, setEstimate] = useState<StorageEstimate>();
  const [failure, setFailure] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    let mounted = true;
    setFailure('');
    import('../portable.ts')
      .then((m) => m.inspectStorage(controller.signal))
      .then((v) => {
        if (mounted) setUsage(v);
      })
      .catch(() => {
        if (mounted) setFailure('保存容量を取得できませんでした。');
      });
    navigator.storage
      ?.estimate?.()
      .then((v) => {
        if (mounted) setEstimate(v);
      })
      .catch(() => {});
    return () => {
      mounted = false;
      controller.abort();
    };
  }, [plays, busy]);
  const low =
    estimate?.quota && estimate.usage !== undefined && estimate.usage / estimate.quota > 0.9;
  return (
    <>
      <section className="r-storage" aria-label="保存領域">
        <div>
          <strong>端末の保存領域</strong>
          <span>
            {size(estimate?.usage)} ／ {size(estimate?.quota)}
          </span>
          {estimate?.quota !== undefined && estimate.usage !== undefined && (
            <progress aria-label="ブラウザーの使用量" value={estimate.usage} max={estimate.quota} />
          )}
          <small>
            このサイト全体の推定値　／　新版の保存本体{' '}
            {usage ? size(usage.total) : failure || '集計中…'}
          </small>
        </div>
        <div>
          <input
            hidden
            ref={input}
            type="file"
            aria-label="バックアップファイル"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file && window.confirm('内容を検査し、別の球団史の自動保存に追加しますか？'))
                send({ kind: 'import', file });
            }}
          />
          <button disabled={disabled} onClick={() => input.current?.click()}>
            インポート
          </button>
          <small>PC・スマートフォン共通　.pennant</small>
        </div>
      </section>
      {low ? (
        <p role="alert">
          空き容量が少なくなっています。先にバックアップを端末へ書き出してください。
        </p>
      ) : null}
      {notice && <p role="status">{notice}</p>}
      <p className="r-storage-note">
        移行元で保存枠をエクスポートし、移行先で .pennant
        ファイルを選びます。取込・変換は別の球団史に追加されます。下書きと音量設定は移行されません。各枠の容量には共通データを含みます。
      </p>
      {!plays.length && <p>新版の保存はまだありません。</p>}
      <div className="r-saves">
        {plays.map((play) => (
          <section key={play.careerId}>
            <h3>{play.label}</h3>
            <small>
              {active === play.careerId ? '現在のプレイ' : '保存済みプレイ'}　／　ID{' '}
              {play.careerId.slice(0, 8)}
            </small>
            <div>
              {(['manual', 'auto', 'previousAuto'] as const).map((slot, i) => {
                const s = play.slots.find((v) => v.slot === slot);
                const amount = usage?.bySlot[play.careerId + ':' + slot];
                return (
                  <article className="r-save-slot" key={slot}>
                    <button
                      data-empty={!s}
                      disabled={!s || disabled}
                      aria-label={labels[slot] + (s ? ' ' + s.date : ' 空き')}
                      onClick={() => {
                        if (window.confirm(labels[slot] + 'を読み込みますか？'))
                          load(play.careerId, slot);
                      }}
                    >
                      <span className="r-slot-index">0{i + 1}</span>
                      <span>{labels[slot]}</span>
                      <b>{s ? s.year + '年度 / ' + s.date : '空き'}</b>
                      <small>
                        {s ? new Date(s.savedAt).toLocaleString('ja-JP') : 'まだ保存していません'}
                      </small>
                      {s && (
                        <strong>
                          {amount ? size(amount.bytes) : usage || failure ? '容量不明' : '集計中…'}
                        </strong>
                      )}
                    </button>
                    {s && (
                      <div className="r-file-actions">
                        <button
                          disabled={busy}
                          onClick={() => send({ kind: 'export', careerId: play.careerId, slot })}
                        >
                          エクスポート
                        </button>
                        {!!amount?.legacy && (
                          <button
                            disabled={disabled}
                            onClick={() => {
                              if (
                                window.confirm(
                                  '全試合を検査し、別の球団史に変換します。元のセーブも残ります。続けますか？',
                                )
                              )
                                send({ kind: 'convert', careerId: play.careerId, slot });
                            }}
                          >
                            旧記録を変換
                          </button>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
