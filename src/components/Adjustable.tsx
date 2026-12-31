import {useRef, useState, type PointerEvent, type ReactNode} from 'react';

interface Box {x: number; y: number; w: number; h: number}
const FULL: Box = {x: 0, y: 0, w: 1, h: 1};
const MIN = 0.45;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const key = (id: string) => `cursorh.layout.${id}`;

function load(id: string): Box {
  try {
    return {...FULL, ...JSON.parse(localStorage.getItem(key(id)) || '{}')};
  } catch {
    return FULL;
  }
}

/** A surface the user can move and resize, like a home-screen widget. */
export function Adjustable({id, editing, children}: {id: string; editing: boolean; children: ReactNode}) {
  const [box, setBox] = useState<Box>(() => load(id));
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{px: number; py: number; from: Box; resize: boolean} | null>(null);

  const apply = (next: Box) => {
    setBox(next);
    try {
      localStorage.setItem(key(id), JSON.stringify(next));
    } catch {
      // Layout then lasts until the app closes.
    }
  };

  const start = (resize: boolean) => (e: PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {px: e.clientX, py: e.clientY, from: box, resize};
  };

  const move = (e: PointerEvent) => {
    const d = drag.current;
    const el = stage.current;
    if (!d || !el) return;
    e.stopPropagation();
    const dx = (e.clientX - d.px) / el.clientWidth;
    const dy = (e.clientY - d.py) / el.clientHeight;
    const f = d.from;
    apply(
      d.resize
        ? {...f, w: clamp(f.w + dx, MIN, 1 - f.x), h: clamp(f.h + dy, MIN, 1 - f.y)}
        : {...f, x: clamp(f.x + dx, 0, 1 - f.w), y: clamp(f.y + dy, 0, 1 - f.h)},
    );
  };

  const end = () => {
    drag.current = null;
  };

  return (
    <div ref={stage} className="relative h-full w-full overflow-hidden" onTouchStart={editing ? (e) => e.stopPropagation() : undefined}>
      <div
        className="absolute overflow-hidden"
        style={{left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%`}}
      >
        {children}
        {editing && (
          <div
            className="absolute inset-0 z-30 rounded-2xl border-2 border-white/60 bg-black/20 touch-none"
            onPointerDown={start(false)}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
          >
            <p className="absolute inset-x-0 top-[58%] text-center text-[11px] text-white">Drag to move · pull the corner to resize</p>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => apply(FULL)}
              className="absolute left-1/2 top-1/2 -translate-x-1/2 text-xs text-white underline underline-offset-4 p-2"
            >
              Reset size
            </button>
            <span
              role="slider"
              aria-label="Resize"
              aria-valuenow={Math.round(box.w * 100)}
              onPointerDown={start(true)}
              className="absolute bottom-0 right-0 h-12 w-12 rounded-br-2xl border-b-4 border-r-4 border-white touch-none"
            />
          </div>
        )}
      </div>
    </div>
  );
}
