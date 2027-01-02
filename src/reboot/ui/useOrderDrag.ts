import { useRef, useEffect, useState, type PointerEvent } from 'react';

export type DropPlace = { id: string; slot?: number } | { first: boolean };
type Drag = { id: string; slot?: number; position: boolean };
type Session = Drag & {
  x: number;
  y: number;
  pointer: number;
  active: boolean;
  plate: HTMLElement;
  board: HTMLElement;
  hover?: HTMLElement;
  frame?: number;
};

// 名前・能力欄はブラウザーの縦スクロールを優先。色付きの役割欄だけをつかむ。
export function useOrderDrag(
  enabled: boolean,
  first: Set<string>,
  assigned: Set<string>,
  onDrop: (drag: Drag, target: DropPlace) => void,
) {
  const current = useRef<Session | null>(null);
  const [drag, setDrag] = useState<Drag>();
  const suppress = useRef(0);
  const clear = () => {
    const s = current.current;
    if (s) {
      if (s.frame !== undefined) cancelAnimationFrame(s.frame);
      s.hover?.removeAttribute('data-over');
      s.plate.remove();
    }
    current.current = null;
  };
  useEffect(() => {
    const cancel = () => {
      clear();
      setDrag(undefined);
    };
    window.addEventListener('orientationchange', cancel);
    window.addEventListener('pagehide', cancel);
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', cancel);
    return () => {
      clear();
      window.removeEventListener('orientationchange', cancel);
      window.removeEventListener('pagehide', cancel);
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', cancel);
    };
  }, []);
  const valid = (s: Drag, target: DropPlace) => {
    if ('first' in target) return !s.position && first.has(s.id) !== target.first;
    if (s.id === target.id) return false;
    if (s.position) return target.slot !== undefined && s.slot !== undefined;
    return (
      first.has(s.id) !== first.has(target.id) ||
      (first.has(s.id) && (assigned.has(s.id) || assigned.has(target.id)))
    );
  };
  function hit(s: Session) {
    const target = document
      .elementFromPoint(s.x, s.y)
      ?.closest<HTMLElement>('[data-player-id],[data-to-first]');
    if (!target || !s.board.contains(target)) return;
    const place: DropPlace = target.dataset.playerId
      ? {
          id: target.dataset.playerId,
          slot: target.dataset.slot === undefined ? undefined : Number(target.dataset.slot),
        }
      : { first: target.dataset.toFirst === 'true' };
    if (valid(s, place)) return { place, target };
  }
  const tick = (s: Session) => {
    if (current.current !== s) return;
    const shift = s.y < 70 ? '65%' : '-140%';
    const x = Math.max(
      0,
      Math.min(s.x - s.plate.offsetWidth * 0.4, innerWidth - s.plate.offsetWidth),
    );
    s.plate.style.transform = 'translate(' + x + 'px,' + s.y + 'px) translateY(' + shift + ')';
    const hovered = hit(s)?.target;
    if (s.hover !== hovered) {
      s.hover?.removeAttribute('data-over');
      s.hover = hovered;
      hovered?.setAttribute('data-over', 'true');
    }
    const container = document
      .elementFromPoint(s.x, s.y)
      ?.closest<HTMLElement>('.po-board section>div');
    if (container && s.board.contains(container)) {
      const box = container.getBoundingClientRect();
      if (s.y < box.top + 30) container.scrollTop -= 6;
      else if (s.y > box.bottom - 30) container.scrollTop += 6;
    }
    // 破線の移動先では長押し中も対象を指の下に留める。
    if (!hovered?.hasAttribute('data-to-first') && (s.y < 38 || s.y > innerHeight - 86))
      window.scrollBy(0, s.y < 38 ? -6 : 6);
    s.frame = requestAnimationFrame(() => tick(s));
  };
  const start = (event: PointerEvent<HTMLElement>, data: Drag) => {
    if (!enabled || !event.isPrimary || event.button !== 0 || current.current) return;
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const plate = document.createElement('div');
    plate.className = 'po-floating';
    plate.textContent = handle.closest('button')?.getAttribute('aria-label') ?? '移動';
    current.current = {
      ...data,
      plate,
      active: false,
      board: handle.closest<HTMLElement>('.po-board')!,
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
  };
  const move = (event: PointerEvent) => {
    const s = current.current;
    if (!s || event.pointerId !== s.pointer) return;
    if (!s.active) {
      if (Math.hypot(s.x - event.clientX, s.y - event.clientY) < 6) return;
      s.active = true;
      document.body.append(s.plate);
      setDrag({ id: s.id, position: s.position, slot: s.slot });
      tick(s);
    }
    s.x = event.clientX;
    s.y = event.clientY;
  };
  const end = (event: PointerEvent) => {
    const s = current.current;
    if (!s || event.pointerId !== s.pointer) return;
    s.x = event.clientX;
    s.y = event.clientY;
    if (s.active) {
      suppress.current = performance.now() + 350;
      if (enabled && event.type === 'pointerup') {
        const to = hit(s);
        if (to) onDrop(s, to.place);
      }
    }
    clear();
    setDrag(undefined);
  };
  return {
    drag,
    valid,
    start,
    events: {
      onPointerMove: move,
      onPointerUp: end,
      onPointerCancel: end,
      onLostPointerCapture: end,
      onClickCapture: (e: React.MouseEvent) => {
        if (e.detail && performance.now() < suppress.current) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
    },
  };
}
