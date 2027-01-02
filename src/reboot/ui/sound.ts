// ブラウザーの表示側だけで動作。試合ワーカー・セーブ・ゲーム乱数に依存しない。
const tracks = {
  title: new URL('../audio/title.mp3', import.meta.url).href,
  menu: new URL('../audio/menu.mp3', import.meta.url).href,
  schedule: new URL('../audio/schedule.mp3', import.meta.url).href,
  event: new URL('../audio/event.mp3', import.meta.url).href,
};
type Scene = keyof typeof tracks;
export type Volume = { master: number; music: number; effect: number; muted: boolean };
const key = 'reboot-audio-v1';
const defaults: Volume = { master: 45, music: 55, effect: 55, muted: false };
function preferences() {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (
      v &&
      typeof v.muted === 'boolean' &&
      [v.master, v.music, v.effect].every((n) => Number.isInteger(n) && n >= 0 && n <= 100)
    )
      return v as Volume;
  } catch {
    /* 保存不可でも音量は変更できる。 */
  }
  return defaults;
}
export let volume = preferences();

// 秒、開始Hz、終了Hz、長さ。短い操作音と通知音を分ける。
const sounds = {
  select: [[0, 870, 670, 0.045]],
  decide: [
    [0, 554, 660, 0.07],
    [0.058, 830, 990, 0.115],
  ],
  cancel: [[0, 540, 280, 0.105]],
  error: [
    [0, 180, 129, 0.105],
    [0.115, 180, 129, 0.105],
  ],
  move: [
    [0, 320, 620, 0.065],
    [0.071, 670, 420, 0.08],
  ],
  contract: [
    [0, 520, 520, 0.12],
    [0.09, 780, 780, 0.175],
  ],
  record: [
    [0, 660, 660, 0.13],
    [0.1, 880, 880, 0.13],
    [0.2, 1320, 1320, 0.23],
  ],
  award: [
    [0, 392, 392, 0.19],
    [0.12, 494, 494, 0.19],
    [0.24, 587, 587, 0.24],
    [0.4, 784, 784, 0.48],
    [0.4, 988, 988, 0.46],
  ],
} as const;
type Cue = keyof typeof sounds;
let ctx: AudioContext | undefined, master: GainNode, music: GainNode, effect: GainNode;
let scene: Scene = 'title';
let playing:
  { name: Scene; node: AudioBufferSourceNode; gain: GainNode; start: number } | undefined;
let request: AbortController | undefined;
const offsets: Partial<Record<Scene, number>> = {};
let last = -Infinity;
let background = false;

function levels() {
  if (!ctx) return;
  for (const [gain, value] of [
    [master, volume.muted ? 0 : volume.master],
    [music, volume.music],
    [effect, volume.effect],
  ] as const)
    gain.gain.setTargetAtTime(value / 100, ctx.currentTime, 0.015);
}
export function changeVolume(next: Volume) {
  volume = next;
  levels();
  refresh();
  try {
    localStorage.setItem(key, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}
export function cue(name: Cue) {
  if (
    background ||
    !ctx ||
    ctx.state !== 'running' ||
    volume.muted ||
    !volume.master ||
    !volume.effect
  )
    return;
  const start = ctx.currentTime;
  if (start - last < 0.055 && (name === 'select' || name === 'decide')) return;
  last = start;
  for (const [delay, hz, end, length] of sounds[name]) {
    const t = start + delay;
    const tone = ctx.createOscillator(),
      env = ctx.createGain();
    tone.type = name === 'error' || name === 'move' ? 'triangle' : 'sine';
    tone.frequency.setValueAtTime(hz, t);
    tone.frequency.exponentialRampToValueAtTime(end, t + length);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(0.23, t + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, t + length);
    tone.connect(env).connect(effect);
    tone.start(t);
    tone.stop(t + length + 0.01);
  }
}

function fade() {
  if (!playing || !ctx) return;
  const { name, node, gain, start } = playing;
  const t = ctx.currentTime;
  const level = gain.gain.value;
  offsets[name] = (t - start) % node.buffer!.duration;
  gain.gain.cancelScheduledValues(t);
  gain.gain.setValueAtTime(level, t);
  gain.gain.linearRampToValueAtTime(0, t + 0.32);
  node.stop(t + 0.34);
  playing = undefined;
}
function refresh() {
  if (!ctx || background) return;
  if (volume.muted || !volume.master || !volume.music) {
    request?.abort();
    request = undefined;
    fade();
    return;
  }
  if (playing?.name === scene || request) return;
  const ac = ctx,
    desired = scene;
  const controller = new AbortController();
  request = controller;
  void fetch(tracks[desired], { signal: controller.signal })
    .then((r) => {
      if (!r.ok) throw new Error('BGM');
      return r.arrayBuffer();
    })
    .then((data) => ac.decodeAudioData(data))
    .then((buffer) => {
      if (background || controller.signal.aborted || ctx !== ac) return;
      const node = ac.createBufferSource(),
        gain = ac.createGain();
      node.buffer = buffer;
      node.loop = true;
      node.connect(gain).connect(music);
      const t = ac.currentTime,
        offset = offsets[desired] ?? 0;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(1, t + 0.45);
      fade();
      node.start(t, offset);
      playing = { node, gain, start: t - offset, name: desired };
    })
    .catch(() => {
      /* オフライン、未対応形式、切替中断でも操作を継続する。 */
    })
    .finally(() => {
      if (request === controller) request = undefined;
    });
}
export function soundtrack(next: Scene) {
  if (scene === next) return;
  request?.abort();
  request = undefined;
  scene = next;
  refresh();
}

export function attachSound() {
  background = document.hidden;
  const unlock = () => {
    if (document.hidden) return;
    background = false;
    try {
      if (ctx?.state === 'closed') {
        playing = undefined;
        request?.abort();
        request = undefined;
        ctx = undefined;
      }
      if (!ctx) {
        const ac = new AudioContext();
        master = ac.createGain();
        music = ac.createGain();
        effect = ac.createGain();
        music.connect(master);
        effect.connect(master);
        master.connect(ac.destination);
        master.gain.value = volume.muted ? 0 : volume.master / 100;
        ctx = ac;
        levels();
      }
      if (ctx.state !== 'running') void ctx.resume().catch(() => {});
      refresh();
    } catch {
      /* 音声を使えない環境では無音で開始。 */
    }
  };
  const click = (e: MouseEvent) => {
    const b = e.target instanceof Element ? e.target.closest('button') : null;
    if (!b || b.disabled || scene === 'schedule') return;
    cue(
      /戻|取消|閉じ|やめ|キャンセル|中断/.test(b.textContent ?? '')
        ? 'cancel'
        : b.matches('[aria-pressed], [role="tab"], .rp-plate, .rp-text-button')
          ? 'select'
          : 'decide',
    );
  };
  const suspend = () => {
    if (background) return;
    background = true;
    request?.abort();
    request = undefined;
    if (!ctx) return;
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.setValueAtTime(0, ctx.currentTime);
    void ctx.suspend().catch(() => {});
  };
  const resume = () => {
    if (document.hidden) return;
    background = false;
    if (!ctx) return;
    levels();
    void ctx.resume().catch(() => {});
    refresh();
  };
  const visibility = () => (document.hidden ? suspend() : resume());
  document.addEventListener('freeze', suspend);
  document.addEventListener('resume', resume);
  window.addEventListener('pagehide', suspend);
  window.addEventListener('pageshow', resume);
  document.addEventListener('pointerup', unlock, true);
  document.addEventListener('keydown', unlock, true);
  document.addEventListener('click', click, true);
  document.addEventListener('visibilitychange', visibility);
  return () => {
    document.removeEventListener('pointerup', unlock, true);
    document.removeEventListener('keydown', unlock, true);
    document.removeEventListener('click', click, true);
    document.removeEventListener('visibilitychange', visibility);
    document.removeEventListener('freeze', suspend);
    document.removeEventListener('resume', resume);
    window.removeEventListener('pagehide', suspend);
    window.removeEventListener('pageshow', resume);
    request?.abort();
    request = undefined;
    fade();
    void ctx?.close().catch(() => {});
    ctx = undefined;
    last = -Infinity;
  };
}
