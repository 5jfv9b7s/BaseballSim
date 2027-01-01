import { useEffect, useState, useRef } from 'react';
import type { SavedPlay, RebootCommand, SaveSlot } from '../types.ts';
import type { inspectStorage } from '../portable.ts';
import './system.css';

import { Crest } from './ClubControls.tsx';
import { manualSlot, slotNumber, slotName, freeSlot, playSlots } from '../slots.ts';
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
  snapshot,
  disabled,
  busy,
  send,
  load,
  notice,
}: {
  plays: SavedPlay[];
  active?: string;
  snapshot?: string;
  disabled: boolean;
  busy: boolean;
  send: (cmd: RebootCommand) => void;
  load: (id: string, slot: SaveSlot) => void;
  notice?: string;
}) {
  const [mode, setMode] = useState<'load' | 'save' | 'manage'>(active ? 'save' : 'load');
  const [selected, setSelected] = useState<SaveSlot>();
  const manage = mode === 'manage';
  const [usage, setUsage] = useState<Awaited<ReturnType<typeof inspectStorage>>>();
  const [estimate, setEstimate] = useState<StorageEstimate>();
  const [failure, setFailure] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (busy || !manage) return;
    setUsage(undefined);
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
  }, [plays, busy, manage]);
  const low =
    estimate?.quota && estimate.usage !== undefined && estimate.usage / estimate.quota > 0.9;
  const rows = playSlots(plays);
  const last = Math.max(6, ...rows.map((s) => slotNumber(s.slot)), slotNumber(freeSlot(rows)));
  const manual = Array.from({ length: 3 * Math.ceil(last / 3) }, (_, i) => manualSlot(i + 1));
  const slots: SaveSlot[] = manage
    ? rows.map((s) => s.slot).sort((a, b) => order(a) - order(b))
    : ['auto', ...manual];
  const saveMode = !!active && mode === 'save';
  const label = saveMode ? 'セーブ' : 'ロード';
  const select = (slot: SaveSlot) => {
    const row = rows.find((s) => s.slot === slot);
    if (manage) {
      setSelected(slot);
    } else if (saveMode && slot !== 'previousAuto' && slot !== 'auto') {
      if (!row || window.confirm(slotName(slot) + ' の「' + row.label + '」を上書きしますか？')) {
        setSelected(slot);
        send({ kind: 'save', slot });
      }
    } else if (row) load(row.careerId, slot);
  };
  async function exportFile(row: ReturnType<typeof playSlots>[number]) {
    const options = {
      kind: 'export' as const,
      careerId: row.careerId,
      slot: row.slot,
      snapshotId: row.snapshotId,
    };
    const host = window as Window & {
      showSaveFilePicker?: (v: { suggestedName: string }) => Promise<FileSystemFileHandle>;
    };
    const bytes = usage?.bySlot[row.careerId + ':' + row.slot]?.bytes;
    // 対応PCは大容量時にファイルへ直接書く。小さい場合と未対応端末は通常のダウンロード。
    if (host.showSaveFilePicker && bytes !== undefined && bytes > 128 * 1024 * 1024) {
      try {
        const handle = await host.showSaveFilePicker({
          suggestedName: 'BaseballSim-' + row.date + '.pennant',
        });
        send({ ...options, handle });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }
    send(options);
  }
  const focus =
    rows.find((s) => s.slot === selected) ?? rows.find((s) => s.slot === 'auto') ?? rows[0];
  return (
    <section className="vault" aria-label="セーブ・ロード">
      <div className="vault-tabs">
        {(
          [
            ['save', 'セーブ'],
            ['load', 'ロード'],
            ['manage', 'データ管理'],
          ] as const
        ).map(([key, text]) => (
          <button
            key={key}
            disabled={busy || (key === 'save' && !active)}
            aria-pressed={mode === key}
            onClick={() => {
              setMode(key);
              setSelected(undefined);
            }}
          >
            <SlotIcon mode={key} />
            {text}
          </button>
        ))}
      </div>
      {notice && (
        <p className="vault-notice" role="status">
          {notice}
        </p>
      )}
      {manage && (
        <>
          <section className="r-storage" aria-label="保存領域">
            <div>
              <strong>端末の保存領域</strong>
              <span>
                {size(estimate?.usage)} ／ {size(estimate?.quota)}
              </span>
              {estimate?.quota !== undefined && estimate.usage !== undefined && (
                <progress
                  aria-label="ブラウザーの使用量"
                  value={estimate.usage}
                  max={estimate.quota}
                />
              )}
              <small>
                保存本体　{usage ? size(usage.total) : failure || '集計中…'}　共通分は一度だけ計上
              </small>
            </div>
            <div>
              <input
                hidden
                ref={input}
                type="file"
                accept=".pennant,application/octet-stream"
                aria-label="バックアップファイル"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file && window.confirm('検査して空き手動枠に追加しますか？'))
                    send({ kind: 'import', file });
                }}
              />
              <button disabled={disabled} onClick={() => input.current?.click()}>
                インポート
              </button>
              <small>PC・スマホ共通　.pennant</small>
            </div>
          </section>
          {low ? (
            <p role="alert">
              空き容量が少なくなっています。エクスポートしてから空きを確保してください。
            </p>
          ) : null}
          {focus ? (
            <div className="vault-ops">
              <b>
                {slotName(focus.slot)}　{focus.label}
              </b>
              <button
                disabled={busy || (!usage && !failure)}
                onClick={() => void exportFile(focus)}
              >
                エクスポート
              </button>
              {focus.slot === 'previousAuto' && (
                <button disabled={disabled} onClick={() => load(focus.careerId, focus.slot)}>
                  直前の自動保存を復旧
                </button>
              )}
              {!!usage?.bySlot[focus.careerId + ':' + focus.slot]?.legacy && (
                <button
                  disabled={disabled}
                  onClick={() => {
                    if (window.confirm('元の記録を残して空き手動枠に変換しますか？'))
                      send({ kind: 'convert', careerId: focus.careerId, slot: focus.slot });
                  }}
                >
                  旧記録を変換
                </button>
              )}
              <button
                className="vault-delete"
                disabled={disabled || (focus.slot === 'auto' && focus.careerId === active)}
                onClick={() => {
                  if (
                    window.confirm(
                      slotName(focus.slot) +
                        '「' +
                        focus.label +
                        '」' +
                        focus.date +
                        ' を削除しますか？ この操作は元に戻せません。',
                    )
                  )
                    send({ kind: 'delete', careerId: focus.careerId, slot: focus.slot });
                }}
              >
                削除
              </button>
            </div>
          ) : (
            <p>保存データはありません。</p>
          )}
        </>
      )}
      <div className="vault-list">
        {slots.map((slot) => {
          const row = rows.find((s) => s.slot === slot);
          const highlight = manage
            ? focus?.slot === slot
            : selected === slot && row?.snapshotId === snapshot;
          const blocked = manage ? busy : disabled || (saveMode ? slot === 'auto' : !row);
          const index =
            slot === 'auto'
              ? '自動'
              : slot === 'previousAuto'
                ? '復旧'
                : String(slotNumber(slot)).padStart(2, '0');
          return (
            <button
              key={slot}
              className="vault-row"
              data-empty={!row}
              data-auto={slot === 'auto'}
              aria-pressed={highlight}
              disabled={blocked}
              onClick={() => select(slot)}
              aria-label={[
                slotName(slot),
                row?.date,
                row?.label,
                row ? (manage ? '管理' : saveMode && slot === 'auto' ? '自動更新' : label) : '空き',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <span className="vault-index">{index}</span>
              {row ? (
                <>
                  <Crest
                    club={{
                      clubId: row.clubId ?? '',
                      name: row.label,
                      color: row.color ?? '#225677',
                    }}
                  />
                  <span className="vault-team">
                    <b>{row.label}</b>
                    <span>
                      {row.years ? row.years + '年目　' : ''}
                      {row.date.replaceAll('-', '/')}
                    </span>
                  </span>
                  <span className="vault-score">
                    <b>{row.rank ? row.rank + '位' : '—'}</b>
                    {row.wins !== undefined && (
                      <span>
                        {row.wins}勝 {row.losses}敗 {row.draws}分
                      </span>
                    )}
                  </span>
                  <span className="vault-time">
                    <time dateTime={row.savedAt}>
                      {new Date(row.savedAt).toLocaleString('ja-JP', {
                        year: 'numeric',
                        month: '2-digit',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                    {manage ? (
                      <strong>{size(usage?.bySlot[row.careerId + ':' + slot]?.bytes)}</strong>
                    ) : row.inherited ? (
                      <em>引き継ぎ</em>
                    ) : row.snapshotId === snapshot && slot === 'auto' ? (
                      <em>プレイ中</em>
                    ) : null}
                  </span>
                  <span className="vault-arrow" aria-hidden="true">
                    {highlight ? '✓' : blocked ? '' : '›'}
                  </span>
                </>
              ) : (
                <span className="vault-empty">
                  {saveMode && slot !== 'auto' ? '＋　ここにセーブ' : '空きスロット'}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
function order(s: SaveSlot) {
  return s === 'auto' ? -2 : s === 'previousAuto' ? -1 : slotNumber(s);
}
function SlotIcon({ mode }: { mode: 'load' | 'save' | 'manage' }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
    >
      {mode === 'manage' ? (
        <path d="M3 4H21V11H3ZM3 14H21V21H3ZM6 7.5H9M6 17.5H9" />
      ) : (
        <>
          <path d="M3 15V21H21V15" />
          <path d={mode === 'load' ? 'M12 17V3M5 10L12 3L19 10' : 'M12 3V17M5 10L12 17L19 10'} />
        </>
      )}
    </svg>
  );
}
