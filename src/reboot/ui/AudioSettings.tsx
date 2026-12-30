import { useState } from 'react';
import { changeVolume, volume, cue, type Volume } from './sound.ts';
import './audio.css';

export function AudioSettings() {
  const [value, setValue] = useState(volume);
  const [stored, setStored] = useState(true);
  function change(edit: Partial<Volume>) {
    const next = { ...value, ...edit };
    setValue(next);
    setStored(changeVolume(next));
    if (edit.muted === false) cue('decide');
  }
  return (
    <details data-panel="audio" className="sound-settings">
      <summary>音響設定　{value.muted ? '消音中' : value.master + '%'}</summary>
      <div className="audio-desk">
        {(
          [
            ['master', 'マスター'],
            ['music', 'BGM'],
            ['effect', '効果音'],
          ] as const
        ).map(([id, label]) => (
          <label key={id}>
            <span>{label}</span>
            <input
              aria-label={label + '音量'}
              type="range"
              min="0"
              max="100"
              step="1"
              value={value[id]}
              onChange={(e) => change({ [id]: e.currentTarget.valueAsNumber })}
              onPointerUp={() => cue('select')}
              onKeyUp={() => cue('select')}
            />
            <output>{value[id]}</output>
          </label>
        ))}
        <button
          type="button"
          aria-pressed={value.muted}
          onClick={() => change({ muted: !value.muted })}
        >
          {value.muted ? '消音を解除' : 'ミュート'}
        </button>
        {!stored && <small role="status">この端末では今回の音量だけが有効です。</small>}
      </div>
    </details>
  );
}
