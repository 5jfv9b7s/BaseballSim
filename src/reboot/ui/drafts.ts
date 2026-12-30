import { createContext, useContext, useState } from 'react';
import type { CareerView, FormationDraft } from '../types.ts';
import { formationDraft } from '../management.ts';

// 未確定の入力だけを、その時点の保存内容に紐付ける。日付が同じ別の保存枠と混ぜない。
export const Snapshot = createContext<string | undefined>(undefined);
const prefix = 'reboot-draft-v1:';
export const storageWarning = 'reboot-draft-unavailable';

function read(snapshot?: string): Record<string, unknown> {
  if (snapshot) {
    let fields: unknown;
    try {
      fields = JSON.parse(localStorage.getItem(prefix + snapshot) ?? '{}');
    } catch (failure) {
      if (failure instanceof SyntaxError) return {};
      throw failure;
    }
    if (fields && typeof fields === 'object' && !Array.isArray(fields))
      return fields as Record<string, unknown>;
  }
  return {};
}

export function remember(snapshot: string | undefined, name: string, value: unknown) {
  if (!snapshot) return;
  try {
    const fields = read(snapshot);
    if (value === null) delete fields[name];
    else fields[name] = value;
    if (Object.keys(fields).length) localStorage.setItem(prefix + snapshot, JSON.stringify(fields));
    else localStorage.removeItem(prefix + snapshot);
  } catch {
    window.dispatchEvent(new Event(storageWarning));
  }
}

// 正常に保存できたときだけ、元の下書きを整理する。
export function finishDrafts(snapshot: string, copyTo?: string) {
  try {
    const key = prefix + snapshot;
    const draft = localStorage.getItem(key);
    if (draft && copyTo) localStorage.setItem(prefix + copyTo, draft);
    localStorage.removeItem(key);
  } catch {
    window.dispatchEvent(new Event(storageWarning));
  }
}

export function useDraftField<T>(name: string, initial: T) {
  const snapshot = useContext(Snapshot);
  const [value, update] = useState<T>(() => {
    try {
      const v = read(snapshot)[name];
      if (v == null || typeof v !== typeof initial || Array.isArray(v) !== Array.isArray(initial))
        return initial;
      if (Array.isArray(v) && !v.every((id) => typeof id === 'string')) return initial;
      return v as T;
    } catch {
      return initial;
    }
  });
  function set(next: T) {
    update(next);
    remember(snapshot, name, next);
  }
  return [value, set] as const;
}

export function recoverFormation(view: CareerView) {
  const c = view.career;
  if (!c.management || c.season.phase !== 'regular') return null;
  try {
    const draft = read(view.snapshotId).formation as FormationDraft | undefined;
    if (!draft) return null;
    const base = formationDraft(c);
    const own = (id: string) => typeof id === 'string' && Object.hasOwn(base.pins, id);
    // 人数超過や再登録制限は確定時に検査する。途中の編集を捨てない。
    if (
      !draft.firstIds.every(own) ||
      !draft.rotation.every(own) ||
      draft.lineup.length !== base.lineup.length ||
      !draft.lineup.every(
        (s) => own(s.playerId) && base.lineup.some((b) => b.position === s.position),
      ) ||
      !draft.relief.every(
        (r) =>
          own(r.playerId) &&
          Array.isArray(r.conditions?.scoreStates) &&
          ['relief', 'setup', 'closer', 'longRelief'].includes(r.role),
      ) ||
      typeof draft.autoRest !== 'boolean' ||
      new Set(draft.firstIds).size !== draft.firstIds.length ||
      !Object.keys(base.pins).every((id) => ['auto', 'first', 'farm'].includes(draft.pins[id]!)) ||
      !!draft.dh !== !!base.dh ||
      !!draft.tactics !== !!base.tactics
    )
      return null;
    return draft;
  } catch {
    return null;
  }
}
