import {useCallback, useEffect, useRef, useState} from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  Menu,
  MoreHorizontal,
  RotateCw,
} from 'lucide-react';
import type {GamepadControlId, InputPayload} from '../../shared/protocol';
import type {CursorhSettings} from '../../lib/settings';
import {triggerHaptic, triggerMechanicalClick} from '../../lib/audioHaptics';

interface GameControllerSurfaceProps {
  connected: boolean;
  isActive?: boolean;
  settings: CursorhSettings;
  onSendInput: (payload: InputPayload) => boolean;
  onReleaseAll: () => void;
}

function AnalogStick({
  label,
  controlId,
  compact,
  onAxis,
  onPress,
  onRelease,
}: {
  label: string;
  controlId: 'left_stick' | 'right_stick';
  compact?: boolean;
  onAxis: (control: 'left_stick' | 'right_stick', x: number, y: number) => void;
  onPress: () => void;
  onRelease: () => void;
}) {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const movedRef = useRef(false);
  const lastEmitRef = useRef(0);
  const [offset, setOffset] = useState<{x: number; y: number}>({x: 0, y: 0});

  const updateFromPointer = (e: React.PointerEvent) => {
    const el = baseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = Math.max(14, rect.width * 0.34);
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > 5) movedRef.current = true;
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    setOffset({x: dx, y: dy});
    const now = performance.now();
    if (now - lastEmitRef.current >= 24) {
      lastEmitRef.current = now;
      onAxis(
        controlId,
        Number((dx / maxR).toFixed(3)),
        Number((dy / maxR).toFixed(3)),
      );
    }
  };

  const resetStick = (e: React.PointerEvent, triggerClick: boolean) => {
    if (pointerIdRef.current !== e.pointerId) return;
    pointerIdRef.current = null;
    if (triggerClick && !movedRef.current) {
      onPress();
      window.setTimeout(onRelease, 60);
    }
    movedRef.current = false;
    setOffset({x: 0, y: 0});
    onAxis(controlId, 0, 0);
  };

  return (
    <div
      ref={baseRef}
      style={{touchAction: 'none'}}
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        pointerIdRef.current = e.pointerId;
        movedRef.current = false;
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        updateFromPointer(e);
      }}
      onPointerMove={(e) => {
        if (pointerIdRef.current !== e.pointerId) return;
        updateFromPointer(e);
      }}
      onPointerUp={(e) => resetStick(e, true)}
      onPointerCancel={(e) => resetStick(e, false)}
      className={`hw-well ${
        compact ? 'w-[74px] h-[74px]' : 'w-20 h-20 sm:w-24 sm:h-24 lg:w-28 lg:h-28'
      } rounded-full relative flex items-center justify-center cursor-grab active:cursor-grabbing shrink-0`}
    >
      <div
        aria-hidden="true"
        className="absolute inset-2 rounded-full border border-[var(--border-hairline)] pointer-events-none"
      />
      <div
        style={{transform: `translate(${offset.x}px, ${offset.y}px)`}}
        className={`${
          compact ? 'w-9 h-9 text-[9px]' : 'w-10 h-10 sm:w-12 sm:h-12 text-[10px]'
        } rounded-full hw-cap flex items-center justify-center font-mono text-[var(--text-muted)] transition-transform duration-75 ease-out pointer-events-none`}
      >
        {label}
      </div>
    </div>
  );
}

export function GameControllerSurface({
  connected,
  isActive = true,
  settings,
  onSendInput,
  onReleaseAll,
}: GameControllerSurfaceProps) {
  const [pressed, setPressed] = useState<Set<GamepadControlId>>(() => new Set());
  const [ltVal, setLtVal] = useState(0);
  const [rtVal, setRtVal] = useState(0);
  const [forceLandscape, setForceLandscape] = useState(true);
  const [containerSize, setContainerSize] = useState<{w: number; h: number}>({w: 0, h: 0});
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      setContainerSize({w: el.clientWidth, h: el.clientHeight});
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return (
      <div className="text-[10px] text-[var(--text-muted)] text-center leading-relaxed">
        Desktop mapping: D-pad = arrows · A = Space · B = Esc · left stick = WASD · right stick = mouse.
        This build maps to keyboard/mouse; it does not expose a native virtual gamepad device.
      </div>
) => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!isActive || !connected) {
      onReleaseAll();
      setPressed(new Set());
      setLtVal(0);
      setRtVal(0);
    }
  }, [connected, isActive, onReleaseAll]);

  useEffect(() => () => {
    onReleaseAll();
  }, [onReleaseAll]);

  useEffect(() => {
    const ori = screen.orientation as unknown as {
      lock?: (mode: string) => Promise<void>;
      unlock?: () => void;
    };
    if (isActive && forceLandscape && typeof ori?.lock === 'function') {
      ori.lock('landscape').catch(() => {
        // Browsers outside fullscreen reject lock(); CSS landscape rotation handles it seamlessly.
      });
    } else if (!isActive && typeof ori?.unlock === 'function') {
      try {
        ori.unlock();
      } catch {
        // Ignore unlock errors.
      }
    }
  }, [forceLandscape, isActive]);

  const requestNativeLandscape = async () => {
    setForceLandscape(true);
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
      const ori = screen.orientation as unknown as {lock?: (mode: string) => Promise<void>};
      if (typeof ori?.lock === 'function') {
        await ori.lock('landscape');
      }
    } catch {
      // Orientation lock blocked; rotated horizontal gamepad remains active.
    }
  };

  const isPortraitPhone =
    containerSize.w > 0 && containerSize.h > 0 && containerSize.w < 600 && containerSize.h > containerSize.w;
  const useRotatedLandscape = isPortraitPhone && forceLandscape;
  const deckH = useRotatedLandscape ? containerSize.w : containerSize.h;
  const isCompact = deckH > 0 && deckH < 390;

  const feedback = useCallback(
    (pitch = 1) => {
      triggerHaptic(settings.haptics, 8);
      triggerMechanicalClick(settings.soundFeedback, pitch);
    },
    [settings.haptics, settings.soundFeedback],
  );

  const emitBtn = useCallback(
    (control: GamepadControlId, action: 'down' | 'up', pitch = 1) => {
      if (!connected) return;
      const sent = onSendInput({type: 'gamepad', control, action});
      if (!sent) return;
      if (action === 'down') feedback(pitch);
      setPressed((prev) => {
        const next = new Set(prev);
        if (action === 'down') next.add(control);
        else next.delete(control);
        return next;
      });
    },
    [connected, feedback, onSendInput],
  );

  const emitAxis = useCallback(
    (control: 'left_stick' | 'right_stick', x: number, y: number) => {
      if (!connected) return;
      onSendInput({type: 'gamepad', control, action: 'axis', x, y});
    },
    [connected, onSendInput],
  );

  const btnBind = (control: GamepadControlId, pitch = 1) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      emitBtn(control, 'down', pitch);
    },
    onPointerUp: (e: React.PointerEvent) => {
      e.stopPropagation();
      emitBtn(control, 'up');
    },
    onPointerCancel: () => emitBtn(control, 'up'),
    style: {touchAction: 'none' as const},
  });

  const isHeld = (c: GamepadControlId) => pressed.has(c);

  const dpadSize = isCompact ? 'w-[100px] h-[100px]' : 'w-28 h-28 sm:w-32 sm:h-32';
  const shoulderH = isCompact ? 'h-7 text-[10px]' : 'h-8 sm:h-9 text-[11px]';

  return (
    <div ref={containerRef} className="h-full w-full relative overflow-hidden select-none [contain:layout_paint]">
      <div
        className={
          useRotatedLandscape
            ? 'absolute top-1/2 left-1/2 flex items-center justify-center p-2 overflow-hidden'
            : 'h-full w-full flex items-center justify-center px-2.5 sm:px-5 py-2 sm:py-3 max-w-5xl mx-auto overflow-hidden'
        }
        style={
          useRotatedLandscape
            ? {
                width: `${containerSize.h}px`,
                height: `${containerSize.w}px`,
                transform: 'translate(-50%, -50%) rotate(90deg)',
                transformOrigin: 'center center',
              }
            : undefined
        }
      >
        <div
          className={`hw-panel w-full overflow-hidden ${
            isCompact ? 'h-full max-h-[340px] p-2 gap-1.5 rounded-2xl' : 'max-h-full max-w-4xl p-3 sm:p-4 lg:p-5 gap-3 sm:gap-4 rounded-3xl'
          } flex flex-col justify-between`}
        >
          {/* Top Shoulder Triggers & Compact Mode Strip */}
          <div className="grid grid-cols-[1fr_auto_1fr] gap-2 sm:gap-4 items-center shrink-0">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  if (!connected) return;
                  (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                  setLtVal(1);
                  feedback(0.85);
                  onSendInput({type: 'gamepad', control: 'lt', action: 'axis', value: 1});
                }}
                onPointerUp={() => {
                  setLtVal(0);
                  if (connected) onSendInput({type: 'gamepad', control: 'lt', action: 'axis', value: 0});
                }}
                onPointerCancel={() => {
                  setLtVal(0);
                  if (connected) onSendInput({type: 'gamepad', control: 'lt', action: 'axis', value: 0});
                }}
                style={{touchAction: 'none'}}
                className={`${
                  ltVal > 0.5 ? 'hw-cap-accent' : 'hw-cap'
                } ${shoulderH} flex-1 rounded-lg font-mono font-semibold`}
              >
                LT
              </button>
              <button
                type="button"
                {...btnBind('lb', 0.9)}
                className={`${
                  isHeld('lb') ? 'hw-cap-accent' : 'hw-cap'
                } ${shoulderH} flex-1 rounded-lg font-mono font-semibold`}
              >
                LB
              </button>
            </div>

            <div className="flex items-center gap-1.5 px-1">
              <span className="font-display text-[10px] sm:text-[11px] font-bold tracking-[0.16em]">
                PAD
              </span>
              <span className="text-[10px] font-mono text-[var(--text-muted)]">
                {connected ? 'Live' : 'Off'}
              </span>
              {isPortraitPhone && (
                <button
                  type="button"
                  onClick={() => {
                    if (useRotatedLandscape) {
                      setForceLandscape(false);
                    } else {
                      void requestNativeLandscape();
                    }
                  }}
                  title="Toggle landscape gamepad"
                  className={`${
                    useRotatedLandscape ? 'hw-cap-accent' : 'hw-cap'
                  } h-6 px-1.5 rounded-md text-[9px] font-medium inline-flex items-center gap-0.5 whitespace-nowrap`}
                >
                  <RotateCw className="w-2.5 h-2.5" />
                  <span>{useRotatedLandscape ? 'Land' : 'Rot'}</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                {...btnBind('rb', 0.9)}
                className={`${
                  isHeld('rb') ? 'hw-cap-accent' : 'hw-cap'
                } ${shoulderH} flex-1 rounded-lg font-mono font-semibold`}
              >
                RB
              </button>
              <button
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  if (!connected) return;
                  (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                  setRtVal(1);
                  feedback(0.85);
                  onSendInput({type: 'gamepad', control: 'rt', action: 'axis', value: 1});
                }}
                onPointerUp={() => {
                  setRtVal(0);
                  if (connected) onSendInput({type: 'gamepad', control: 'rt', action: 'axis', value: 0});
                }}
                onPointerCancel={() => {
                  setRtVal(0);
                  if (connected) onSendInput({type: 'gamepad', control: 'rt', action: 'axis', value: 0});
                }}
                style={{touchAction: 'none'}}
                className={`${
                  rtVal > 0.5 ? 'hw-cap-accent' : 'hw-cap'
                } ${shoulderH} flex-1 rounded-lg font-mono font-semibold`}
              >
                RT
              </button>
            </div>
          </div>

          {/* Main Horizontal Console Deck (D-Pad + Stick | Center | Stick + A/B/X/Y) */}
          <div className="flex-1 min-h-0 grid grid-cols-[1fr_auto_1fr] gap-2 sm:gap-4 items-center">
            {/* Left Grip: D-Pad + Left Analog Stick side-by-side in landscape */}
            <div className="flex items-center justify-around gap-1.5 sm:gap-3 flex-wrap">
              <div className={`grid grid-cols-3 grid-rows-3 gap-0.5 sm:gap-1 ${dpadSize} shrink-0`}>
                <div />
                <button
                  type="button"
                  aria-label="D-Pad Up"
                  {...btnBind('dpad_up', 1.05)}
                  className={`${isHeld('dpad_up') ? 'hw-cap-accent' : 'hw-cap'} rounded-lg flex items-center justify-center`}
                >
                  <ChevronUp className={isCompact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
                </button>
                <div />
                <button
                  type="button"
                  aria-label="D-Pad Left"
                  {...btnBind('dpad_left', 1.05)}
                  className={`${isHeld('dpad_left') ? 'hw-cap-accent' : 'hw-cap'} rounded-lg flex items-center justify-center`}
                >
                  <ChevronLeft className={isCompact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
                </button>
                <div className="hw-well rounded-md flex items-center justify-center">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--border-strong)]" aria-hidden="true" />
                </div>
                <button
                  type="button"
                  aria-label="D-Pad Right"
                  {...btnBind('dpad_right', 1.05)}
                  className={`${isHeld('dpad_right') ? 'hw-cap-accent' : 'hw-cap'} rounded-lg flex items-center justify-center`}
                >
                  <ChevronRight className={isCompact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
                </button>
                <div />
                <button
                  type="button"
                  aria-label="D-Pad Down"
                  {...btnBind('dpad_down', 1.05)}
                  className={`${isHeld('dpad_down') ? 'hw-cap-accent' : 'hw-cap'} rounded-lg flex items-center justify-center`}
                >
                  <ChevronDown className={isCompact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
                </button>
                <div />
              </div>

              <AnalogStick
                label="L"
                controlId="left_stick"
                compact={isCompact}
                onAxis={emitAxis}
                onPress={() => emitBtn('ls', 'down', 0.8)}
                onRelease={() => emitBtn('ls', 'up')}
              />
            </div>

            {/* Center System Cluster */}
            <div className="flex flex-col items-center gap-1.5 sm:gap-2.5 shrink-0">
              <div className="flex items-center gap-1 sm:gap-1.5">
                <button
                  type="button"
                  aria-label="Select"
                  {...btnBind('select', 0.85)}
                  className={`${
                    isHeld('select') ? 'hw-cap-accent' : 'hw-cap'
                  } ${isCompact ? 'w-7 h-6' : 'w-9 h-8'} rounded-lg flex items-center justify-center`}
                >
                  <MoreHorizontal className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Start"
                  {...btnBind('start', 0.85)}
                  className={`${
                    isHeld('start') ? 'hw-cap-accent' : 'hw-cap'
                  } ${isCompact ? 'w-7 h-6' : 'w-9 h-8'} rounded-lg flex items-center justify-center`}
                >
                  <Menu className="w-3.5 h-3.5" />
                </button>
              </div>
              <button
                type="button"
                aria-label="Home button"
                {...btnBind('home', 0.8)}
                className={`${
                  isHeld('home') ? 'hw-cap-accent' : 'hw-cap'
                } ${isCompact ? 'w-9 h-9' : 'w-11 h-11'} rounded-full flex items-center justify-center`}
              >
                <Circle className={isCompact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setPressed(new Set());
                  setLtVal(0);
                  setRtVal(0);
                  onReleaseAll();
                }}
                className="text-[9px] sm:text-[10px] font-mono text-[var(--text-muted)] hover:text-[#e0632a] py-0.5"
              >
                Release
              </button>
            </div>

            {/* Right Grip: Right Analog Stick + A/B/X/Y Face Buttons side-by-side in landscape */}
            <div className="flex items-center justify-around gap-1.5 sm:gap-3 flex-wrap-reverse">
              <AnalogStick
                label="R"
                controlId="right_stick"
                compact={isCompact}
                onAxis={emitAxis}
                onPress={() => emitBtn('rs', 'down', 0.8)}
                onRelease={() => emitBtn('rs', 'up')}
              />

              <div className={`grid grid-cols-3 grid-rows-3 gap-0.5 sm:gap-1 ${dpadSize} shrink-0`}>
                <div />
                <button
                  type="button"
                  aria-label="Y button"
                  {...btnBind('y', 1.15)}
                  className={`${
                    isHeld('y') ? 'hw-cap-accent' : 'hw-cap'
                  } rounded-full font-display ${isCompact ? 'text-[11px]' : 'text-xs sm:text-sm'} font-bold flex items-center justify-center`}
                >
                  Y
                </button>
                <div />
                <button
                  type="button"
                  aria-label="X button"
                  {...btnBind('x', 1.1)}
                  className={`${
                    isHeld('x') ? 'hw-cap-accent' : 'hw-cap'
                  } rounded-full font-display ${isCompact ? 'text-[11px]' : 'text-xs sm:text-sm'} font-bold flex items-center justify-center`}
                >
                  X
                </button>
                <div />
                <button
                  type="button"
                  aria-label="B button"
                  {...btnBind('b', 1.0)}
                  className={`${
                    isHeld('b') ? 'hw-cap-accent' : 'hw-cap'
                  } rounded-full font-display ${isCompact ? 'text-[11px]' : 'text-xs sm:text-sm'} font-bold flex items-center justify-center`}
                >
                  B
                </button>
                <div />
                <button
                  type="button"
                  aria-label="A button"
                  {...btnBind('a', 1.05)}
                  className={`${
                    isHeld('a') ? 'hw-cap-accent' : 'hw-cap'
                  } rounded-full font-display ${isCompact ? 'text-[11px]' : 'text-xs sm:text-sm'} font-bold flex items-center justify-center`}
                >
                  A
                </button>
                <div />
              </div>
            </div>
          </div>

          {/* Analog Trigger Fine Sliders (hidden on ultra-compact rotated phones to preserve grip room) */}
          {!isCompact && (
            <div className="grid grid-cols-2 gap-4 pt-2 border-t border-[var(--border-hairline)] shrink-0">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-mono text-[var(--text-muted)] w-5">LT</span>
                <input
                  type="range"
                  aria-label="Left trigger"
                  min={0}
                  max={100}
                  value={Math.round(ltVal * 100)}
                  onChange={(e) => {
                    const v = Number(e.target.value) / 100;
                    setLtVal(v);
                    if (connected) onSendInput({type: 'gamepad', control: 'lt', action: 'axis', value: Number(v.toFixed(2))});
                  }}
                  className="hw-slider flex-1"
                />
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  aria-label="Right trigger"
                  min={0}
                  max={100}
                  value={Math.round(rtVal * 100)}
                  onChange={(e) => {
                    const v = Number(e.target.value) / 100;
                    setRtVal(v);
                    if (connected) onSendInput({type: 'gamepad', control: 'rt', action: 'axis', value: Number(v.toFixed(2))});
                  }}
                  className="hw-slider flex-1"
                />
                <span className="text-[10px] font-mono text-[var(--text-muted)] w-5 text-right">RT</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
