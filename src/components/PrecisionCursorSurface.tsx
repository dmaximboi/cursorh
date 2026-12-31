import {SensitivitySlider} from './SensitivitySlider';
import {useRef, useState} from 'react';
import type {InputPayload, MotionSource, SafeShortcutId} from '../shared/protocol';
import type {CursorhSettings} from '../lib/settings';
import {triggerHaptic, triggerMechanicalClick} from '../lib/audioHaptics';

interface PrecisionCursorSurfaceProps {
  connected: boolean;
  settings: CursorhSettings;
  onSendInput: (payload: InputPayload) => boolean;
  onUpdateSettings: (patch: Partial<CursorhSettings>) => void;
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
  onUpdateSettings,
  onQueueMove,
  onTouchActiveChange,
}: PrecisionCursorSurfaceProps) {
  const pointersRef = useRef<Map<number, ActivePointer>>(new Map());
  const lastTapRef = useRef<number>(0);
  const movedDuringGestureRef = useRef<boolean>(false);
  const maxPointersRef = useRef<number>(0);
  const draggingRef = useRef<boolean>(false);
  const dragArmedRef = useRef<boolean>(false);
  const swipeRef = useRef({x: 0, y: 0});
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
      swipeRef.current = {x: 0, y: 0};
      // Tap, then touch again and move = drag.
      dragArmedRef.current = now - lastTapRef.current < 270;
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
    if (totalDist > 10) {
      movedDuringGestureRef.current = true;
      clearLongPress();
    }

    const count = pointersRef.current.size;
    if (maxPointersRef.current >= 3) {
      swipeRef.current.x += rawDx / count;
      swipeRef.current.y += rawDy / count;
      return;
    }
    if (count === 1) {
      if (dragArmedRef.current && movedDuringGestureRef.current && !draggingRef.current) {
        draggingRef.current = true;
        setIsDragging(true);
        feedback(1.15, 14);
        onSendInput({type: 'mouse_button', button: 'left', action: 'down'});
      }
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

      if (maxPointersRef.current >= 3) {
        const {x, y} = swipeRef.current;
        maxPointersRef.current = 0;
        if (Math.hypot(x, y) < 40) return;
        const id = Math.abs(x) > Math.abs(y)
          ? (x < 0 ? settings.swipe3Left : settings.swipe3Right)
          : (y < 0 ? settings.swipe3Up : settings.swipe3Down);
        if (id === 'none') return;
        feedback(1.1, 12);
        if (id === 'mouse:right') onSendInput({type: 'mouse_button', button: 'right', action: 'click'});
        else if (id === 'mouse:middle') onSendInput({type: 'mouse_button', button: 'middle', action: 'click'});
        else if (id === 'mouse:double') onSendInput({type: 'mouse_button', button: 'left', action: 'dblclick'});
        else if (id.startsWith('combo:')) {
          const keys = id.slice(6).split('+').map((k) => k.trim().toLowerCase()).filter(Boolean);
          if (keys.length) onSendInput({type: 'combo', keys: keys.map((k) => (k === 'win' || k === 'cmd' ? 'meta' : k))});
        } else onSendInput({type: 'shortcut', id: id as SafeShortcutId});
        return;
      }

      if (!movedDuringGestureRef.current && duration < 300) {
        if (maxPointersRef.current === 2) {
          feedback(0.86, 10);
          onSendInput({type: 'mouse_button', button: 'right', action: 'click'});
        } else if (maxPointersRef.current === 1) {
          // Two quick clicks are already a double-click on the PC.
          lastTapRef.current = performance.now();
          feedback(1.05, 6);
          onSendInput({type: 'mouse_button', button: 'left', action: 'click'});
        }
      }
      maxPointersRef.current = 0;
    }
  };

  return (
    <div className="h-full w-full flex flex-col px-3 sm:px-6 py-2 sm:py-3 max-w-5xl mx-auto overflow-hidden">
      <div className={`flex items-baseline justify-between gap-3 mb-2 shrink-0 ${settings.buttonsOnTop ? '-order-2' : ''}`}>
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
                  : 'Tap click · Tap then drag · 2 fingers scroll · 3 fingers swipe'
              : 'Offline · Connect to drive cursor'}
          </p>
        </div>
        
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
        } ${isDragging ? 'border-[#2878f0]' : ''}`}
      >
        <div className="pointer-events-none text-center space-y-1 opacity-45">
          <div className="w-8 h-8 mx-auto rounded-full border border-dashed border-[var(--border-strong)]" />
          <div className="text-[11px] font-mono text-[var(--text-muted)]">
            {isDragging ? 'Hold drag active' : 'Touch surface'}
          </div>
        </div>
      </div>

      {/* Discreet hardware Left / Right mouse buttons */}
      <SensitivitySlider value={settings.touchpadSensitivity} onChange={(touchpadSensitivity) => onUpdateSettings({touchpadSensitivity})} />

      <div className={`grid grid-cols-2 gap-2.5 sm:gap-3 shrink-0 ${settings.buttonsOnTop ? '-order-1 mb-2' : 'mt-2 sm:mt-3'}`}>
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
