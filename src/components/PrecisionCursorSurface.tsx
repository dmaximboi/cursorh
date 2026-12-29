import {useRef, useState} from 'react';
import type {InputPayload, MotionSource} from '../shared/protocol';
import type {CursorhSettings} from '../lib/settings';
import {triggerHaptic, triggerMechanicalClick} from '../lib/audioHaptics';

interface PrecisionCursorSurfaceProps {
  connected: boolean;
  settings: CursorhSettings;
  onSendInput: (payload: InputPayload) => boolean;
  onQueueMove: (dx: number, dy: number, source: MotionSource) => void;
  onTouchActiveChange: (active: boolean) => void;
}

interface ActivePointer {
  x: number;
  y: number;
  startX: number;
  startY: number;
  downAt: number;
}

export function PrecisionCursorSurface({
  connected,
  settings,
  onSendInput,
  onQueueMove,
  onTouchActiveChange,
}: PrecisionCursorSurfaceProps) {
  const pointersRef = useRef<Map<number, ActivePointer>>(new Map());
  const lastTapRef = useRef<number>(0);
  const movedDuringGestureRef = useRef<boolean>(false);
  const maxPointersRef = useRef<number>(0);
  const draggingRef = useRef<boolean>(false);
  const longPressTimerRef = useRef<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [activeCount, setActiveCount] = useState(0);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const feedback = (pitch = 1, ms = 6) => {
    triggerHaptic(settings.haptics, ms);
    triggerMechanicalClick(settings.soundFeedback, pitch);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);

    const now = performance.now();
    pointersRef.current.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
      downAt: now,
    });

    const count = pointersRef.current.size;
    setActiveCount(count);
    onTouchActiveChange(true);

    if (count === 1) {
      movedDuringGestureRef.current = false;
      maxPointersRef.current = 1;
      clearLongPress();
      if (settings.longPressDrag) {
        longPressTimerRef.current = window.setTimeout(() => {
          if (pointersRef.current.size === 1 && !movedDuringGestureRef.current) {
            draggingRef.current = true;
            setIsDragging(true);
            feedback(1.15, 14);
            onSendInput({type: 'mouse_button', button: 'left', action: 'down'});
          }
        }, 380);
      }
    } else {
      maxPointersRef.current = Math.max(maxPointersRef.current, count);
      clearLongPress();
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const prev = pointersRef.current.get(e.pointerId);
    if (!prev) return;
    e.stopPropagation();

    const rawDx = e.clientX - prev.x;
    const rawDy = e.clientY - prev.y;
    prev.x = e.clientX;
    prev.y = e.clientY;

    const totalDist = Math.hypot(e.clientX - prev.startX, e.clientY - prev.startY);
    if (totalDist > 5) {
      movedDuringGestureRef.current = true;
      clearLongPress();
    }

    const count = pointersRef.current.size;
    if (count === 1) {
      const speed = Math.hypot(rawDx, rawDy);
      const accel = 1 + Math.min(2.2, (speed / 18) * (settings.touchpadAcceleration - 0.5));
      const gain = settings.touchpadSensitivity * Math.max(1, accel);
      onQueueMove(rawDx * gain, rawDy * gain, 'touchpad');
    } else if (count >= 2) {
      // Average two-finger scroll delta (divide by count so both events don't double-scroll).
      const factor = (settings.scrollSpeed * 1.4) / count;
      const sx = (settings.naturalScroll ? rawDx : -rawDx) * factor;
      const sy = (settings.naturalScroll ? rawDy : -rawDy) * factor;
      if (Math.abs(sx) > 0.2 || Math.abs(sy) > 0.2) {
        onSendInput({
          type: 'mouse_scroll',
          sx: Number(sx.toFixed(2)),
          sy: Number(sy.toFixed(2)),
        });
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = pointersRef.current.get(e.pointerId);
    if (!p) return;
    e.stopPropagation();
    clearLongPress();

    const duration = performance.now() - p.downAt;
    pointersRef.current.delete(e.pointerId);
    const remaining = pointersRef.current.size;
    setActiveCount(remaining);

    if (remaining === 0) {
      onTouchActiveChange(false);

      if (draggingRef.current) {
        draggingRef.current = false;
        setIsDragging(false);
        onSendInput({type: 'mouse_button', button: 'left', action: 'up'});
        return;
      }

      if (!movedDuringGestureRef.current && duration < 260) {
        if (maxPointersRef.current === 2) {
          feedback(0.86, 10);
          onSendInput({type: 'mouse_button', button: 'right', action: 'click'});
        } else if (maxPointersRef.current === 1) {
          const now = performance.now();
          if (now - lastTapRef.current < 270) {
            lastTapRef.current = 0;
            feedback(1.2, 10);
            onSendInput({type: 'mouse_button', button: 'left', action: 'dblclick'});
          } else {
            lastTapRef.current = now;
            feedback(1.05, 6);
            onSendInput({type: 'mouse_button', button: 'left', action: 'click'});
          }
        }
      }
      maxPointersRef.current = 0;
    }
  };

  return (
    <div className="h-full w-full flex flex-col px-3 sm:px-6 py-2 sm:py-3 max-w-5xl mx-auto overflow-hidden">
      <div className="flex items-baseline justify-between gap-3 mb-2 shrink-0">
        <div className="min-w-0">
          <h2 className="font-display text-base sm:text-lg font-semibold tracking-tight truncate">
            Precision Cursor
          </h2>
          <p className="text-[11px] sm:text-xs text-[var(--text-muted)] truncate">
            {connected
              ? isDragging
                ? 'Dragging · lift finger to drop'
                : activeCount >= 2
                  ? 'Scrolling'
                  : '1-finger move · Tap click · 2-finger right-click / scroll'
              : 'Offline · Connect to drive cursor'}
          </p>
        </div>
        <span className="text-[11px] font-mono tabular-nums text-[var(--text-muted)] whitespace-nowrap shrink-0">
          {settings.touchpadSensitivity.toFixed(1)}×
        </span>
      </div>

      {/* Main spacious anodized touchpad */}
      <div
        role="application"
        aria-label="Precision touchpad surface"
        style={{touchAction: 'none'}}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`flex-1 min-h-0 rounded-2xl relative select-none flex items-center justify-center transition-colors ${
          settings.surfaceTexture ? 'hw-trackpad-surface' : 'hw-well'
        } ${isDragging ? 'border-[#e0632a]' : ''}`}
      >
        <div className="pointer-events-none text-center space-y-1 opacity-45">
          <div className="w-8 h-8 mx-auto rounded-full border border-dashed border-[var(--border-strong)]" />
          <div className="text-[11px] font-mono text-[var(--text-muted)]">
            {isDragging ? 'Hold drag active' : 'Touch surface'}
          </div>
        </div>
      </div>

      {/* Discreet hardware Left / Right mouse buttons */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 mt-2 sm:mt-3 shrink-0">
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            feedback(1.05, 8);
            onSendInput({type: 'mouse_button', button: 'left', action: 'down'});
          }}
          onPointerUp={() => onSendInput({type: 'mouse_button', button: 'left', action: 'up'})}
          onPointerCancel={() => onSendInput({type: 'mouse_button', button: 'left', action: 'up'})}
          className="hw-cap min-h-[46px] sm:min-h-[56px] rounded-xl text-xs sm:text-sm font-medium"
        >
          Left Click
        </button>
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            feedback(0.85, 8);
            onSendInput({type: 'mouse_button', button: 'right', action: 'down'});
          }}
          onPointerUp={() => onSendInput({type: 'mouse_button', button: 'right', action: 'up'})}
          onPointerCancel={() => onSendInput({type: 'mouse_button', button: 'right', action: 'up'})}
          className="hw-cap min-h-[46px] sm:min-h-[56px] rounded-xl text-xs sm:text-sm font-medium"
        >
          Right Click
        </button>
      </div>
    </div>
  );
}
