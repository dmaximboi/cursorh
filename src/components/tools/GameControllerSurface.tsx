import {useCallback, useEffect, useRef, useState} from 'react';
import {ChevronDown, ChevronLeft, ChevronRight, ChevronUp} from 'lucide-react';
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

const BASE_W = 840;
const BASE_H = 436;
const SHOULDER_H = 48;
const SHELL_OVERLAP = 10;
const SHELL_H = BASE_H - SHOULDER_H + SHELL_OVERLAP; // 398

function AnalogStick({
  label,
  controlId,
  scale,
  rotated90,
  onAxis,
  onPress,
  onRelease,
}: {
  label: string;
  controlId: 'left_stick' | 'right_stick';
  scale: number;
  rotated90: boolean;
  onAxis: (control: 'left_stick' | 'right_stick', x: number, y: number) => void;
  onPress: () => void;
  onRelease: () => void;
}) {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const movedRef = useRef(false);
  const lastEmitRef = useRef(0);
  const [offset, setOffset] = useState<{x: number; y: number}>({x: 0, y: 0});
  const [active, setActive] = useState(false);

  const updateFromPointer = (e: React.PointerEvent) => {
    const el = baseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const safeScale = Math.max(0.2, scale);
    const sdx = e.clientX - cx;
    const sdy = e.clientY - cy;
    // Convert screen delta back into the gamepad's local coordinate system
    let dx = (rotated90 ? sdy : sdx) / safeScale;
    let dy = (rotated90 ? -sdx : sdy) / safeScale;
    const maxR = 26;
    const dist = Math.hypot(dx, dy);
    if (dist > 4) movedRef.current = true;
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
    setActive(false);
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
      style={{touchAction: 'none', width: 128, height: 128}}
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        pointerIdRef.current = e.pointerId;
        movedRef.current = false;
        setActive(true);
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        updateFromPointer(e);
      }}
      onPointerMove={(e) => {
        if (pointerIdRef.current !== e.pointerId) return;
        updateFromPointer(e);
      }}
      onPointerUp={(e) => resetStick(e, true)}
      onPointerCancel={(e) => resetStick(e, false)}
      aria-label={`${label} analog stick`}
      className="rounded-full relative flex items-center justify-center cursor-grab active:cursor-grabbing shrink-0 bg-[radial-gradient(circle_at_50%_38%,#2a303b_0%,#11141a_64%,#06080b_100%)] border border-white/15 shadow-[inset_0_6px_16px_rgba(0,0,0,0.92),inset_0_-2px_6px_rgba(255,255,255,0.08),0_2px_4px_rgba(255,255,255,0.06)]"
    >
      <div
        aria-hidden="true"
        className="absolute inset-[13px] rounded-full border border-white/[0.08] bg-[radial-gradient(circle_at_50%_62%,#0a0c10_0%,#181c24_100%)] pointer-events-none"
      />
      <div
        style={{width: 82, height: 82, transform: `translate(${offset.x}px, ${offset.y}px)`}}
        className={`rounded-full relative flex items-center justify-center transition-transform duration-75 ease-out pointer-events-none bg-[radial-gradient(circle_at_50%_28%,#3b414c_0%,#1d2128_55%,#0f1116_100%)] border ${
          active
            ? 'border-[#2878f0]/80 shadow-[0_0_18px_rgba(40,120,240,0.5),0_8px_16px_rgba(0,0,0,0.85)]'
            : 'border-black/80 shadow-[0_8px_16px_rgba(0,0,0,0.88),inset_0_2px_4px_rgba(255,255,255,0.22),inset_0_-3px_6px_rgba(0,0,0,0.8)]'
        }`}
      >
        <div
          aria-hidden="true"
          className="absolute inset-[11px] rounded-full bg-[radial-gradient(circle_at_50%_72%,#262b33_0%,#12151a_68%,#090a0d_100%)] border border-black/75 shadow-[inset_0_3px_8px_rgba(0,0,0,0.92),inset_0_-1px_2px_rgba(255,255,255,0.12)] flex items-center justify-center"
        >
          <span className="font-mono text-[13px] font-semibold tracking-wider text-white/35 select-none">
            {label}
          </span>
        </div>
      </div>
    </div>
  );
}

const FACE_BUTTONS: Array<{
  id: 'y' | 'b' | 'a' | 'x';
  label: string;
  pitch: number;
  left: number;
  top: number;
  baseBg: string;
  activeBg: string;
  borderColor: string;
  glow: string;
  letterColor: string;
}> = [
  {
    id: 'y',
    label: 'Y',
    pitch: 1.15,
    left: 58,
    top: 0,
    baseBg: 'bg-[radial-gradient(circle_at_36%_26%,#fff4a6_0%,#facc15_34%,#b45309_88%,#5c2b06_100%)]',
    activeBg: 'bg-[radial-gradient(circle_at_40%_32%,#fef9c3_0%,#fde047_45%,#d97706_100%)]',
    borderColor: 'border-[#fef08a]/55',
    glow: 'shadow-[0_0_20px_rgba(250,204,21,0.8),inset_0_2px_4px_rgba(255,255,255,0.7)]',
    letterColor: 'text-[#422006]',
  },
  {
    id: 'x',
    label: 'X',
    pitch: 1.1,
    left: 0,
    top: 58,
    baseBg: 'bg-[radial-gradient(circle_at_36%_26%,#bae6fd_0%,#2878f0_38%,#1d4ed8_85%,#0b2563_100%)]',
    activeBg: 'bg-[radial-gradient(circle_at_40%_32%,#e0f2fe_0%,#60a5fa_45%,#2878f0_100%)]',
    borderColor: 'border-[#93c5fd]/55',
    glow: 'shadow-[0_0_20px_rgba(40,120,240,0.85),inset_0_2px_4px_rgba(255,255,255,0.7)]',
    letterColor: 'text-[#0a1d4a]',
  },
  {
    id: 'b',
    label: 'B',
    pitch: 1.0,
    left: 116,
    top: 58,
    baseBg: 'bg-[radial-gradient(circle_at_36%_26%,#fecaca_0%,#ef4444_36%,#991b1b_86%,#450a0a_100%)]',
    activeBg: 'bg-[radial-gradient(circle_at_40%_32%,#fee2e2_0%,#f87171_44%,#dc2626_100%)]',
    borderColor: 'border-[#fca5a5]/55',
    glow: 'shadow-[0_0_20px_rgba(239,68,68,0.82),inset_0_2px_4px_rgba(255,255,255,0.68)]',
    letterColor: 'text-[#3b0707]',
  },
  {
    id: 'a',
    label: 'A',
    pitch: 1.05,
    left: 58,
    top: 116,
    baseBg: 'bg-[radial-gradient(circle_at_36%_26%,#bbf7d0_0%,#22c55e_38%,#166534_86%,#052e16_100%)]',
    activeBg: 'bg-[radial-gradient(circle_at_40%_32%,#dcfce7_0%,#4ade80_44%,#16a34a_100%)]',
    borderColor: 'border-[#86efac]/55',
    glow: 'shadow-[0_0_20px_rgba(34,197,94,0.8),inset_0_2px_4px_rgba(255,255,255,0.68)]',
    letterColor: 'text-[#052e16]',
  },
];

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
  const [containerSize, setContainerSize] = useState<{w: number; h: number}>({w: 0, h: 0});
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => setContainerSize({w: el.clientWidth, h: el.clientHeight});
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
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
    if (isActive && typeof ori?.lock === 'function') {
      ori.lock('landscape').catch(() => {
        // Browsers outside fullscreen reject lock(); CSS landscape rotation keeps the gamepad horizontal.
      });
    } else if (!isActive && typeof ori?.unlock === 'function') {
      try {
        ori.unlock();
      } catch {
        // Ignore unlock errors.
      }
    }
  }, [isActive]);

  const isPortraitPhone =
    containerSize.w > 0 && containerSize.h > 0 && containerSize.w < 600 && containerSize.h > containerSize.w;

  const availW = Math.max(200, (isPortraitPhone ? containerSize.h : containerSize.w) - 16);
  const availH = Math.max(120, (isPortraitPhone ? containerSize.w : containerSize.h) - 16);
  const scale =
    containerSize.w === 0
      ? 1
      : Math.min(availW / BASE_W, availH / BASE_H, 1.25);

  const feedback = useCallback(
    (pitch = 1) => {
      triggerHaptic(settings.haptics, 8);
      triggerMechanicalClick(settings.soundFeedback, pitch);
    },
    [settings.haptics, settings.soundFeedback],
  );

  const emitBtn = useCallback(
    (control: GamepadControlId, action: 'down' | 'up', pitch = 1) => {
      if (action === 'down') feedback(pitch);
      setPressed((prev) => {
        const next = new Set(prev);
        if (action === 'down') next.add(control);
        else next.delete(control);
        return next;
      });
      if (!connected) return;
      onSendInput({type: 'gamepad', control, action});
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

  const emitTrigger = useCallback(
    (control: 'lt' | 'rt', value: number, pitch = 0.85) => {
      if (value >= 0.5) feedback(pitch);
      if (control === 'lt') setLtVal(value);
      else setRtVal(value);
      if (!connected) return;
      onSendInput({type: 'gamepad', control, action: 'axis', value});
    },
    [connected, feedback, onSendInput],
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

  const shoulderBtnClass = (active: boolean) =>
    `h-[44px] flex-1 font-mono text-[13px] font-bold tracking-[0.16em] transition-all select-none border ${
      active
        ? 'bg-[linear-gradient(180deg,#4f95ff_0%,#2878f0_100%)] text-white border-[#93c5fd]/75 shadow-[0_0_18px_rgba(40,120,240,0.65)]'
        : 'bg-[linear-gradient(180deg,#404856_0%,#1f242d_55%,#0e1116_100%)] text-white/85 border-white/15 shadow-[inset_0_2px_3px_rgba(255,255,255,0.22),0_4px_10px_rgba(0,0,0,0.75)]'
    }`;

  return (
    <div
      ref={containerRef}
      className="h-full w-full relative overflow-hidden select-none [contain:layout_paint]"
    >
      {/* Fixed proportional coordinate stage: every button scales identically inside the gamepad shell */}
      <div
        className="absolute top-1/2 left-1/2"
        style={{
          width: BASE_W,
          height: BASE_H,
          transform: `translate(-50%, -50%) ${isPortraitPhone ? 'rotate(90deg) ' : ''}scale(${scale})`,
          transformOrigin: 'center center',
        }}
      >
        {/* Top Curved Shoulder Bumpers / Triggers */}
        <div
          className="absolute top-0 left-[44px] right-[44px] grid grid-cols-[1fr_160px_1fr] items-start"
          style={{height: SHOULDER_H}}
        >
          <div className="flex gap-[10px]">
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                emitTrigger('lt', 1, 0.85);
              }}
              onPointerUp={() => emitTrigger('lt', 0)}
              onPointerCancel={() => emitTrigger('lt', 0)}
              style={{touchAction: 'none'}}
              className={`${shoulderBtnClass(ltVal > 0.5)} rounded-tl-[28px] rounded-tr-[10px] rounded-b-[4px]`}
            >
              LT
            </button>
            <button
              type="button"
              {...btnBind('lb', 0.9)}
              className={`${shoulderBtnClass(isHeld('lb'))} rounded-t-[14px] rounded-b-[4px]`}
            >
              LB
            </button>
          </div>

          <div className="flex items-center justify-center h-[30px]">
            <span className="font-mono text-[11px] tracking-[0.22em] uppercase text-[var(--text-muted)] whitespace-nowrap">
              CURSORH PAD
            </span>
          </div>

          <div className="flex gap-[10px]">
            <button
              type="button"
              {...btnBind('rb', 0.9)}
              className={`${shoulderBtnClass(isHeld('rb'))} rounded-t-[14px] rounded-b-[4px]`}
            >
              RB
            </button>
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                emitTrigger('rt', 1, 0.85);
              }}
              onPointerUp={() => emitTrigger('rt', 0)}
              onPointerCancel={() => emitTrigger('rt', 0)}
              style={{touchAction: 'none'}}
              className={`${shoulderBtnClass(rtVal > 0.5)} rounded-tr-[28px] rounded-tl-[10px] rounded-b-[4px]`}
            >
              RT
            </button>
          </div>
        </div>

        {/* Sculpted Gunmetal Ergonomic Shell */}
        <div
          className="absolute left-0 right-0 bottom-0 rounded-t-[74px] rounded-b-[60px] overflow-hidden border border-white/15 bg-[radial-gradient(ellipse_90%_70%_at_50%_18%,#454e5d_0%,#252a33_44%,#12151b_84%,#07090d_100%)] shadow-[0_26px_48px_rgba(0,0,0,0.68),inset_0_2px_3px_rgba(255,255,255,0.28),inset_0_-12px_26px_rgba(0,0,0,0.85)]"
          style={{height: SHELL_H}}
        >
          {/* Specular twin-grip contour lines */}
          <svg
            aria-hidden="true"
            viewBox="0 0 840 398"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 w-full h-full opacity-45"
          >
            <path d="M 168 12 Q 84 198 44 388" fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="2" />
            <path d="M 672 12 Q 756 198 796 388" fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="2" />
            <path d="M 171 12 Q 87 198 47 388" fill="none" stroke="rgba(0,0,0,0.75)" strokeWidth="2" />
            <path d="M 669 12 Q 753 198 793 388" fill="none" stroke="rgba(0,0,0,0.75)" strokeWidth="2" />
            <ellipse cx="420" cy="44" rx="236" ry="48" fill="rgba(255,255,255,0.05)" />
          </svg>

          {/* Left Analog Stick (upper-left) */}
          <div className="absolute" style={{left: 44, top: 36}}>
            <AnalogStick
              label="L"
              controlId="left_stick"
              scale={scale}
              rotated90={isPortraitPhone}
              onAxis={emitAxis}
              onPress={() => emitBtn('ls', 'down', 0.8)}
              onRelease={() => emitBtn('ls', 'up')}
            />
          </div>

          {/* 4-Way D-Pad (lower-left, inside recessed circular well) */}
          <div
            className="absolute rounded-full p-[9px] flex items-center justify-center bg-[radial-gradient(circle_at_50%_40%,#2c3340_0%,#151921_70%,#0a0c10_100%)] border border-white/15 shadow-[inset_0_6px_14px_rgba(0,0,0,0.92),inset_0_-2px_5px_rgba(255,255,255,0.09),0_2px_4px_rgba(255,255,255,0.07)]"
            style={{left: 138, top: 198, width: 148, height: 148}}
          >
            <div className="w-full h-full grid grid-cols-3 grid-rows-3 gap-0">
              <button
                type="button"
                aria-label="D-Pad Up"
                {...btnBind('dpad_up', 1.05)}
                className={`col-start-2 row-start-1 rounded-t-lg border-t border-x border-black/80 flex items-center justify-center transition-colors ${
                  isHeld('dpad_up')
                    ? 'bg-[linear-gradient(180deg,#4e5868_0%,#2878f0_100%)] text-white shadow-[0_0_14px_rgba(40,120,240,0.65)]'
                    : 'bg-[linear-gradient(180deg,#424a58_0%,#232830_100%)] text-white/70 shadow-[inset_0_2px_2px_rgba(255,255,255,0.2)]'
                }`}
              >
                <ChevronUp className="w-7 h-7" />
              </button>
              <button
                type="button"
                aria-label="D-Pad Left"
                {...btnBind('dpad_left', 1.05)}
                className={`col-start-1 row-start-2 rounded-l-lg border-l border-y border-black/80 flex items-center justify-center transition-colors ${
                  isHeld('dpad_left')
                    ? 'bg-[linear-gradient(90deg,#4e5868_0%,#2878f0_100%)] text-white shadow-[0_0_14px_rgba(40,120,240,0.65)]'
                    : 'bg-[linear-gradient(90deg,#3d4452_0%,#232830_100%)] text-white/70 shadow-[inset_1px_1px_2px_rgba(255,255,255,0.16)]'
                }`}
              >
                <ChevronLeft className="w-7 h-7" />
              </button>
              <div
                aria-hidden="true"
                className="col-start-2 row-start-2 bg-[radial-gradient(circle_at_50%_50%,#171b22_0%,#232830_100%)] flex items-center justify-center"
              >
                <span className="w-3.5 h-3.5 rounded-full bg-black/55 border border-white/10" />
              </div>
              <button
                type="button"
                aria-label="D-Pad Right"
                {...btnBind('dpad_right', 1.05)}
                className={`col-start-3 row-start-2 rounded-r-lg border-r border-y border-black/80 flex items-center justify-center transition-colors ${
                  isHeld('dpad_right')
                    ? 'bg-[linear-gradient(270deg,#4e5868_0%,#2878f0_100%)] text-white shadow-[0_0_14px_rgba(40,120,240,0.65)]'
                    : 'bg-[linear-gradient(270deg,#3d4452_0%,#232830_100%)] text-white/70 shadow-[inset_-1px_1px_2px_rgba(255,255,255,0.16)]'
                }`}
              >
                <ChevronRight className="w-7 h-7" />
              </button>
              <button
                type="button"
                aria-label="D-Pad Down"
                {...btnBind('dpad_down', 1.05)}
                className={`col-start-2 row-start-3 rounded-b-lg border-b border-x border-black/80 flex items-center justify-center transition-colors ${
                  isHeld('dpad_down')
                    ? 'bg-[linear-gradient(0deg,#4e5868_0%,#2878f0_100%)] text-white shadow-[0_0_14px_rgba(40,120,240,0.65)]'
                    : 'bg-[linear-gradient(0deg,#2c323d_0%,#232830_100%)] text-white/70 shadow-[inset_0_-1px_2px_rgba(0,0,0,0.65)]'
                }`}
              >
                <ChevronDown className="w-7 h-7" />
              </button>
            </div>
          </div>

          {/* Center System Cluster: SEL, Glowing CURSORH Emblem, STR, Live/Off status */}
          <div
            className="absolute flex flex-col items-center gap-[18px]"
            style={{left: 300, width: 240, top: 122}}
          >
            <div className="flex items-center gap-[20px]">
              <div className="flex flex-col items-center gap-[6px]">
                <button
                  type="button"
                  aria-label="Select"
                  {...btnBind('select', 0.85)}
                  className={`w-[38px] h-[38px] rounded-full border flex items-center justify-center transition-all ${
                    isHeld('select')
                      ? 'bg-[#2878f0] border-[#83b4ff] scale-95 shadow-[0_0_14px_rgba(40,120,240,0.75)]'
                      : 'bg-[radial-gradient(circle_at_50%_28%,#4b5362_0%,#1c2028_72%,#0e1015_100%)] border-black/85 shadow-[0_3px_6px_rgba(0,0,0,0.72),inset_0_1px_2px_rgba(255,255,255,0.22)]'
                  }`}
                />
                <span className="font-mono text-[10px] tracking-[0.14em] uppercase text-white/50">Sel</span>
              </div>

              {/* Non-clickable glowing cobalt CURSORH emblem */}
              <div
                aria-label="CURSORH emblem"
                className={`w-[70px] h-[70px] rounded-full p-1 relative flex items-center justify-center border pointer-events-none select-none transition-shadow ${
                  connected
                    ? 'bg-[radial-gradient(circle_at_50%_38%,rgba(79,149,255,0.34)_0%,rgba(40,120,240,0.22)_46%,rgba(13,26,52,0.92)_100%)] border-[#5b9dff]/70 shadow-[0_0_26px_rgba(40,120,240,0.85),0_0_48px_rgba(40,120,240,0.42),inset_0_0_14px_rgba(91,157,255,0.5)]'
                    : 'bg-[radial-gradient(circle_at_50%_38%,rgba(40,120,240,0.24)_0%,rgba(28,58,118,0.2)_48%,rgba(10,16,30,0.95)_100%)] border-[#2878f0]/55 shadow-[0_0_18px_rgba(40,120,240,0.55),0_0_32px_rgba(40,120,240,0.26),inset_0_0_10px_rgba(40,120,240,0.38)]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="absolute inset-1 rounded-full border border-[#83b4ff]/35 pointer-events-none"
                />
                <img
                  src="/cursorh-logo-white.svg"
                  alt="CURSORH"
                  className="w-[32px] h-[32px] object-contain drop-shadow-[0_0_10px_rgba(91,157,255,0.95)] pointer-events-none"
                />
              </div>

              <div className="flex flex-col items-center gap-[6px]">
                <button
                  type="button"
                  aria-label="Start"
                  {...btnBind('start', 0.85)}
                  className={`w-[38px] h-[38px] rounded-full border flex items-center justify-center transition-all ${
                    isHeld('start')
                      ? 'bg-[#2878f0] border-[#83b4ff] scale-95 shadow-[0_0_14px_rgba(40,120,240,0.75)]'
                      : 'bg-[radial-gradient(circle_at_50%_28%,#4b5362_0%,#1c2028_72%,#0e1015_100%)] border-black/85 shadow-[0_3px_6px_rgba(0,0,0,0.72),inset_0_1px_2px_rgba(255,255,255,0.22)]'
                  }`}
                />
                <span className="font-mono text-[10px] tracking-[0.14em] uppercase text-white/50">Str</span>
              </div>
            </div>

            <div className="flex items-center gap-[7px]">
              <span
                aria-hidden="true"
                className={`w-[7px] h-[7px] rounded-full ${
                  connected
                    ? 'bg-[#3b8bff] shadow-[0_0_8px_rgba(40,120,240,0.9)]'
                    : 'bg-white/25'
                }`}
              />
              <span
                className={`font-mono text-[10px] tracking-[0.16em] uppercase ${
                  connected ? 'text-[#83b4ff]' : 'text-white/45'
                }`}
              >
                {connected ? 'Live' : 'Off'}
              </span>
            </div>
          </div>

          {/* Right Analog Stick (lower-right inside center-right grip) */}
          <div className="absolute" style={{left: 554, top: 214}}>
            <AnalogStick
              label="R"
              controlId="right_stick"
              scale={scale}
              rotated90={isPortraitPhone}
              onAxis={emitAxis}
              onPress={() => emitBtn('rs', 'down', 0.8)}
              onRelease={() => emitBtn('rs', 'up')}
            />
          </div>

          {/* Jewel Translucent ABXY Diamond (upper-right) */}
          <div
            className="absolute"
            style={{left: 632, top: 24, width: 174, height: 174}}
          >
            {FACE_BUTTONS.map((btn) => {
              const held = isHeld(btn.id);
              return (
                <button
                  key={btn.id}
                  type="button"
                  aria-label={`${btn.label} button`}
                  {...btnBind(btn.id, btn.pitch)}
                  style={{left: btn.left, top: btn.top, width: 58, height: 58, touchAction: 'none'}}
                  className={`absolute rounded-full border ${btn.borderColor} flex items-center justify-center overflow-hidden transition-transform duration-75 ${
                    held
                      ? `${btn.activeBg} ${btn.glow} scale-95`
                      : `${btn.baseBg} shadow-[0_4px_10px_rgba(0,0,0,0.74),inset_0_2px_5px_rgba(255,255,255,0.5),inset_0_-4px_6px_rgba(0,0,0,0.54)]`
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-[6px] left-[11px] right-[11px] h-[20px] rounded-full bg-gradient-to-b from-white/70 to-transparent"
                  />
                  <span
                    className={`relative font-display font-extrabold text-[23px] leading-none drop-shadow-[0_1px_1px_rgba(255,255,255,0.35)] ${btn.letterColor}`}
                  >
                    {btn.label}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Subtle bottom seam contour */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-[18px] left-1/2 -translate-x-1/2 w-[360px] h-[8px] rounded-full bg-black/45 border border-white/[0.06] shadow-[inset_0_2px_4px_rgba(0,0,0,0.85)]"
          />
        </div>
      </div>
    </div>
  );
}
