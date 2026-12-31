import {ChevronDown, ChevronLeft, ChevronRight, ChevronUp} from 'lucide-react';
import {useRef, type PointerEvent} from 'react';

type Dir = 'dpad_up' | 'dpad_down' | 'dpad_left' | 'dpad_right';

/** One touch surface: corners press two directions, and several fingers add up. */
export function DPad({held, onButton}: {held: (d: Dir) => boolean; onButton: (d: Dir, action: 'down' | 'up') => void}) {
  const fingers = useRef(new Map<number, Dir[]>());
  const down = useRef(new Set<Dir>());

  const sync = () => {
    const wanted = new Set([...fingers.current.values()].flat());
    for (const d of down.current) if (!wanted.has(d)) onButton(d, 'up');
    for (const d of wanted) if (!down.current.has(d)) onButton(d, 'down');
    down.current = wanted;
  };

  const directions = (e: PointerEvent<HTMLDivElement>): Dir[] => {
    const el = e.currentTarget;
    // offsetX/Y stay correct when the gamepad is rotated by CSS.
    const x = e.nativeEvent.offsetX / el.clientWidth - 0.5;
    const y = e.nativeEvent.offsetY / el.clientHeight - 0.5;
    if (Math.hypot(x, y) < 0.08) return [];
    const list: Dir[] = [];
    if (Math.abs(x) > Math.abs(y) * 0.45) list.push(x < 0 ? 'dpad_left' : 'dpad_right');
    if (Math.abs(y) > Math.abs(x) * 0.45) list.push(y < 0 ? 'dpad_up' : 'dpad_down');
    return list;
  };

  const press = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    fingers.current.set(e.pointerId, directions(e));
    sync();
  };

  const release = (e: PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    fingers.current.delete(e.pointerId);
    sync();
  };

  const arm = (d: Dir, place: string, Icon: typeof ChevronUp) => (
    <span
      className={`${place} pointer-events-none flex items-center justify-center rounded-md ${held(d) ? 'bg-[#2878f0] text-white' : 'bg-[#323845] text-white/70'}`}
    >
      <Icon className="w-7 h-7" />
    </span>
  );

  return (
    <div
      role="group"
      aria-label="Directional pad"
      className="w-full h-full grid grid-cols-3 grid-rows-3 touch-none"
      onPointerDown={press}
      onPointerMove={(e) => {
        if (!fingers.current.has(e.pointerId)) return;
        fingers.current.set(e.pointerId, directions(e));
        sync();
      }}
      onPointerUp={release}
      onPointerCancel={release}
    >
      {arm('dpad_up', 'col-start-2 row-start-1', ChevronUp)}
      {arm('dpad_left', 'col-start-1 row-start-2', ChevronLeft)}
      {arm('dpad_right', 'col-start-3 row-start-2', ChevronRight)}
      {arm('dpad_down', 'col-start-2 row-start-3', ChevronDown)}
    </div>
  );
}
