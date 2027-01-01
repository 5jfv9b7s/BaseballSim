import type { SaveSlot, SavedPlay } from './types.ts';
export const manualSlot = (n: number): SaveSlot => (n === 1 ? 'manual' : `manual${n}`);
export const slotNumber = (slot: SaveSlot) => (slot === 'manual' ? 1 : Number(slot.slice(6)) || 0);

export function freeSlot(slots: { slot: SaveSlot }[]) {
  const used = new Set(slots.map((s) => s.slot));
  let n = 1;
  while (used.has(manualSlot(n))) n++;
  return manualSlot(n);
}

export function playSlots(plays: SavedPlay[]) {
  return plays.flatMap((p) => p.slots.map((s) => ({ ...s, careerId: p.careerId, label: p.label })));
}
export function slotName(slot: SaveSlot) {
  return slot === 'auto'
    ? '自動保存'
    : slot === 'previousAuto'
      ? '復旧用'
      : '手動 ' + String(slotNumber(slot)).padStart(2, '0');
}
