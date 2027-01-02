import { useSyncExternalStore, useEffect, useState } from 'react';

type Prompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
interface Status {
  ready: boolean;
  online: boolean;
  working: boolean;
  waiting: boolean;
  installed: boolean;
  prompt?: Prompt;
  message: string;
}
const standalone = matchMedia('(display-mode: standalone)');
const supported =
  import.meta.env.PROD && isSecureContext && 'serviceWorker' in navigator && 'caches' in window;
let registration: ServiceWorkerRegistration | undefined;
const listeners = new Set<() => void>();
let state: Status = {
  ready: false,
  online: navigator.onLine,
  working: false,
  waiting: false,
  installed: standalone.matches || !!(navigator as Navigator & { standalone?: boolean }).standalone,
  message: supported ? 'オフラインの準備中…' : '固定テストURLの対応ブラウザーで利用できます。',
};
function update(data: Partial<Status>) {
  state = { ...state, ...data };
  for (const f of listeners) f();
}
function subscribe(f: () => void) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}
function send<T>(worker: ServiceWorker, command: string, ms = 8000) {
  return new Promise<T>((resolve, reject) => {
    const pipe = new MessageChannel();
    const timer = setTimeout(() => {
      pipe.port1.close();
      reject(Error('応答がありません'));
    }, ms);
    pipe.port1.onmessage = (event) => {
      clearTimeout(timer);
      pipe.port1.close();
      resolve(event.data as T);
    };
    worker.postMessage(command, [pipe.port2]);
  });
}

async function readState() {
  if (!registration?.active) return;
  const active = registration.active;
  try {
    const response = await send<{ ready: boolean }>(active, 'status');
    if (active !== registration.active) return;
    update({
      ready: response.ready,
      waiting: !!registration.waiting,
      message: response.ready ? '' : 'オンラインで準備し直してください。',
    });
  } catch {
    update({ ready: false, message: '準備状態を確認できません。' });
  }
}

function watch(worker: ServiceWorker | null) {
  if (!worker) return;
  function changed() {
    if (worker?.state === 'activated' || worker?.state === 'installed') void readState();
    if (
      worker?.state === 'redundant' &&
      !registration?.waiting &&
      worker !== registration?.active
    ) {
      update({ message: '更新の取得を中断しました。空き容量と通信を確認してください。' });
    }
  }
  worker.addEventListener('statechange', changed);
  changed();
}

async function check(manual = false) {
  if (state.working || !supported) return;
  update({ working: true, message: manual ? '更新を確認中…' : '' });
  try {
    if (!registration) {
      const existing = await navigator.serviceWorker.getRegistration('/reboot.html');
      if (existing?.active?.scriptURL === location.origin + '/pennant-sw.js')
        registration = existing;
    }
    if (registration) await readState();
    if (!navigator.onLine) {
      update({ online: false });
      return;
    }
    const status = registration?.active
      ? await send<string>(registration.active, 'verify')
      : undefined;
    const auth = status
      ? { status: status === 'online' ? 204 : status === 'denied' ? 403 : 503 }
      : await fetch('/pennant-session', {
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(9000),
        });
    if (auth.status !== 204) {
      if (status === 'offline') {
        update({ online: false, message: '' });
        return;
      }
      update({
        ready: false,
        message:
          auth.status === 403
            ? '保存後に再起動し、アクセスコードを再入力してください。'
            : '固定テストURLでご利用ください。',
      });
      return;
    }
    update({ online: true });
    if (!registration) {
      registration = await navigator.serviceWorker.register('/pennant-sw.js', {
        scope: '/',
        updateViaCache: 'none',
      });
    }
    const current = registration;
    current.onupdatefound = () => watch(current.installing);
    if (current.installing) watch(current.installing);
    else if (!current.waiting) await current.update();
    if (manual && current.active && !current.waiting && !current.installing) {
      if (!state.ready) await send(current.active, 'repair', 60000);
      await readState();
      if (state.ready) update({ message: '最新の状態です。' });
    }
    if (!current.active) update({ message: 'オフラインの準備中…' });
    else if (current.waiting) update({ waiting: true });
  } catch {
    update({ message: '更新を確認できません。通信を確認して再試行してください。' });
  } finally {
    update({ working: false });
  }
}
if (supported) {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    update({ prompt: e as Prompt });
  });
  window.addEventListener('appinstalled', () => update({ installed: true, prompt: undefined }));
  window.addEventListener('online', () => {
    update({ online: true });
    void check();
  });
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) void check();
  });
  window.addEventListener('offline', () => update({ online: false, message: '' }));
  navigator.serviceWorker.addEventListener('controllerchange', () => void readState());
  void check();
}

export function OfflineStatus({
  blocked,
  restart,
}: {
  blocked: boolean;
  restart: (worker: ServiceWorker) => void;
}) {
  const s = useSyncExternalStore(subscribe, () => state);
  const [persistent, setPersistent] = useState<boolean>();
  const [note, setNote] = useState('');
  useEffect(() => {
    void navigator.storage
      ?.persisted?.()
      .then(setPersistent)
      .catch(() => {});
    if (supported) void readState();
  }, []);
  return (
    <section className="install-panel" aria-label="アプリと更新">
      <div>
        <img src="/pennant-192.png" width="50" height="50" alt="" />
        <div>
          <strong>{s.installed ? 'ペナントレース アプリ' : 'ペナントレース'}</strong>
          <small role="status">
            {s.ready
              ? s.online
                ? 'オフライン利用可'
                : 'オフラインでプレイ中'
              : 'オフライン未準備'}
            {s.waiting ? '　更新あり' : ''}
          </small>
        </div>
      </div>
      <div>
        {s.prompt && !s.installed && (
          <button
            disabled={!s.ready}
            onClick={async () => {
              const prompt = s.prompt!;
              update({ prompt: undefined });
              try {
                await prompt.prompt();
                await prompt.userChoice;
              } catch {
                setNote('ブラウザーのメニューから追加してください。');
              }
            }}
          >
            アプリを追加
          </button>
        )}
        {s.waiting ? (
          <button
            className="r-primary"
            disabled={blocked || s.working}
            onClick={() => {
              if (registration?.waiting) restart(registration.waiting);
            }}
          >
            更新して再起動
          </button>
        ) : (
          <button
            disabled={!supported || s.working || !navigator.onLine}
            onClick={() => void check(true)}
          >
            更新を確認
          </button>
        )}
      </div>
      {s.message && <small>{s.message}</small>}
      {s.waiting && blocked && <small>保存と編成の確定後に更新できます。</small>}
      <details>
        <summary>ホーム画面に追加・保存の保護</summary>
        <p>
          iPhoneはSafariの共有、AndroidはChromeのメニューから「ホーム画面に追加」を選択。追加後は通信できる場所で一度開き、オフライン利用可を確認してください。
        </p>
        <p>
          オンライン起動時の認証から7日間は圏外でも起動できます。端末を共有する場合はご注意ください。ブラウザーとアプリで保存領域が異なる場合はデータ管理から移してください。
        </p>
        {persistent === true ? (
          <b>永続ストレージを使用中</b>
        ) : (
          typeof navigator.storage?.persist === 'function' && (
            <button
              onClick={async () => {
                const result = await navigator.storage.persist().catch(() => false);
                setPersistent(result);
                setNote(result ? '' : '保護が許可されませんでした。');
              }}
            >
              保存領域の保護を申請
            </button>
          )
        )}
        <p>{note}サイトデータを削除するとセーブも消えます。定期的に書き出してください。</p>
      </details>
    </section>
  );
}

export function UpdateHint({ open }: { open: () => void }) {
  const s = useSyncExternalStore(subscribe, () => state);
  if (!s.waiting && (s.online || !s.ready)) return null;
  return (
    <button className="app-update" onClick={open}>
      {s.waiting ? '更新あり' : 'オフライン'}
    </button>
  );
}

// 更新が許可されたタブだけが再起動する。別タブへの強制リロードを禁止する。
export async function restartApp(worker: ServiceWorker) {
  const result = await send<string>(worker, 'restart');
  if (result !== 'ok') {
    update({
      message:
        result === 'tabs'
          ? 'ほかのタブやアプリを閉じて、再度更新してください。'
          : '更新の準備が整っていません。オンラインでご確認ください。',
    });
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('更新の応答がありません。')), 12000);
    function changed() {
      if (worker.state !== 'activated') return;
      clearTimeout(timer);
      worker.removeEventListener('statechange', changed);
      resolve();
    }
    worker.addEventListener('statechange', changed);
    changed();
  });
  location.replace('/reboot.html');
}
