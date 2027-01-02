import { AudioSettings } from './AudioSettings.tsx';
import { useState } from 'react';
import { REBOOT_VERSION, type SavedPlay } from '../types.ts';
const version = REBOOT_VERSION.replace('reboot-prototype-', '');
const preference = 'reboot-contrast';
try {
  document.documentElement.dataset.contrast = localStorage.getItem(preference) ?? 'normal';
} catch {
  /* 保存が無効な端末でもプレイできる */
}
export function Preferences() {
  const [strong, setStrong] = useState(document.documentElement.dataset.contrast === 'high');
  const [message, setMessage] = useState('');
  const [local, setLocal] = useState(false);
  return (
    <div className="ux-prefs">
      <AudioSettings />
      <details data-panel="help">
        <summary>表示設定・操作ヘルプ</summary>
        <label className="r-check">
          <input
            type="checkbox"
            checked={strong}
            onChange={(e) => {
              const next = e.target.checked ? 'high' : 'normal';
              setStrong(e.target.checked);
              document.documentElement.dataset.contrast = next;
              try {
                localStorage.setItem(preference, next);
              } catch {
                setLocal(true);
              }
            }}
          />
          表の境界と補足文字をくっきり表示 {local && '（今回のみ）'}
        </label>
        <p>
          編成では選手を選び、「交換」から相手のプレートをタップします。選手を直接ドラッグすることもできます。一・二軍の移動を含む変更は「編成を確定」で登録します。画面を移っても下書きは残ります。打順や役割だけの変更は画面を離れると保存します。キーボードでは
          Tab で移動し、Enter で決定できます。
        </p>
        <p>
          中断時は日程を一時停止し、処理が済んだ日まで自動保存します。端末による強制終了時は最後に保存できた時点から再開します。編成や交渉条件の下書きは同じ端末で元の保存枠を読み込むと復元します。容量が足りない場合は保存済みの球団史をエクスポートし、端末に空きを作ってから再試行してください。未保存のままページを閉じると変更が失われます。
        </p>
      </details>
      <details data-panel="version">
        <summary>変更履歴　{version}</summary>
        <p>
          0.9.3　ホーム画面への追加・オフラインプレイに対応。ゲーム内ホームからキャンプとオープン戦を進行できます。
        </p>
        <p>0.9.2.8　総合評価、年度・リーグ別の高度指標、選手・球団ランキングを追加。</p>
        <p>0.9.2.7　個人配球・打撃傾向・捕手判断と新球種、コンバート練習を追加。</p>
        <p>
          0.9.2.6　続きから再開・番号付きセーブ・データ管理を追加。過年度の転送と保存処理を軽量化。
        </p>
        <p>0.9.2.5　通常日程の新規開始で12球団の査定を統一し、打球・走塁・育成を調整。</p>
        <p>0.9.2.4　投手・野手を別々に自動編成。色札のドラッグ、補強と編成の成績比較。</p>
        <p>0.9.2.3　退団と年俸の比較、注目球団の予想と指名発表、くじの開封。</p>
        <p>0.9.2.2　育成・練習一覧と日程の途中保存、異常時の復旧案内。</p>
        <p>
          0.9.2.1　5つのメニュー、球団マーク、登録移動・自動編成、持ち球の方向図、順位と記録、音響設定。通常の新規開始は2026年を参考にした架空840人。
        </p>
        <p>
          0.9.2　画面と操作の統一、出場索引、救援起用の調整。新規の通常日程では先発兼DH・DHなし・試合中の解除を利用できます。
        </p>
        <p>0.9.1　試合・育成と収支の調整　／　0.9.0　投打・守備分析と比較</p>
      </details>
      <details data-panel="contact">
        <summary>お問い合わせ・ご意見</summary>
        <label>
          内容（公開されるため個人情報やセーブは含めないでください）
          <textarea value={message} maxLength={600} onChange={(e) => setMessage(e.target.value)} />
        </label>
        <a
          target="_blank"
          rel="noopener noreferrer"
          href={
            'https://github.com/5jfv9b7s/BaseballSim/issues/new?title=' +
            encodeURIComponent('ペナントレース ' + version + ' ご意見') +
            '&body=' +
            encodeURIComponent(message)
          }
        >
          GitHubで内容を確認して投稿する（ログインが必要） ↗
        </a>
      </details>
    </div>
  );
}
export function SaveState({
  slots,
  busy,
  unsaved,
  onOpen,
}: {
  slots: SavedPlay['slots'];
  busy: boolean;
  unsaved: boolean;
  onOpen: () => void;
}) {
  const time = (kind: string) => {
    const s = slots
      .filter((v) => v.slot.startsWith(kind))
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0];
    return s ? new Date(s.savedAt).toLocaleTimeString('ja-JP') : '未保存';
  };
  return (
    <button className="ux-save" disabled={busy} onClick={onOpen}>
      {unsaved ? '未保存の変更あり' : busy ? '処理中' : '自動保存 ' + time('auto')}　／　手動保存{' '}
      {time('manual')} ›
    </button>
  );
}
