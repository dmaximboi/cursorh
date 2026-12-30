import {useCallback, useEffect, useRef, useState} from 'react';
import type {InputPayload, MotionSource} from '../shared/protocol';
import type {CursorhSettings} from '../lib/settings';
import type {RuntimeCapabilities} from '../lib/capabilities';
import {triggerHaptic, triggerMechanicalClick} from '../lib/audioHaptics';

interface MotionMouseSurfaceProps {
  connected: boolean;
  settings: CursorhSettings;
  capabilities: RuntimeCapabilities;
  onUpdateSettings: (patch: Partial<CursorhSettings>) => void;
  onSendInput: (payload: InputPayload) => boolean;
  onQueueMove: (dx: number, dy: number, source: MotionSource) => void;
  onReleaseAll: () => void;
}

type SensorStatus =
  | 'idle'
  | 'active'
  | 'permission_required'
  | 'unsupported';

export function MotionMouseSurface({
  connected,
  settings,
  capabilities,
  onSendInput,
  onQueueMove,
  onReleaseAll,
}: MotionMouseSurfaceProps) {
  const mode = settings.motionMode;
  const [sensorStatus, setSensorStatus] = useState<SensorStatus>('idle');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [paused, setPaused] = useState(false);

  // Tactile visual press states for the sculpted mouse shell
  const [leftPressed, setLeftPressed] = useState(false);
  const [rightPressed, setRightPressed] = useState(false);
  const [wheelPressed, setWheelPressed] = useState(false);
  const [wheelOffset, setWheelOffset] = useState(0);

  const lastOrientationRef = useRef<{alpha: number; beta: number; gamma: number} | null>(null);
  const smoothedRef = useRef<{vx: number; vy: number}>({vx: 0, vy: 0});
  const neutralRef = useRef<{alpha: number; beta: number; gamma: number}>({
    alpha: 0,
    beta: 0,
    gamma: 0,
  });

  // Desk Optical camera refs
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const prevFrameRef = useRef<Uint8ClampedArray | null>(null);
  const flowRafRef = useRef<number | null>(null);
  const pausedRef = useRef<boolean>(false);

  // Wheel gesture tracking
  const wheelLastYRef = useRef<number | null>(null);
  const wheelMovedRef = useRef<boolean>(false);
  const leftLastTapRef = useRef<number>(0);

  // Measure the actual flex stage so the mouse fits cleanly without clipping on any screen
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState<{w: number; h: number}>({w: 0, h: 0});

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      setStageSize({w: el.clientWidth, h: el.clientHeight});
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const stopOpticalFlow = useCallback(() => {
    if (flowRafRef.current !== null) {
      window.cancelAnimationFrame(flowRafRef.current);
      flowRafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    prevFrameRef.current = null;
  }, []);

  const stopAirMouse = useCallback(() => {
    lastOrientationRef.current = null;
    smoothedRef.current = {vx: 0, vy: 0};
  }, []);

  const stopAll = useCallback(() => {
    stopAirMouse();
    stopOpticalFlow();
    setSensorStatus('idle');
    setStatusMessage('');
  }, [stopAirMouse, stopOpticalFlow]);

  useEffect(() => {
    return () => {
      stopAirMouse();
      stopOpticalFlow();
    };
  }, [stopAirMouse, stopOpticalFlow]);

  // Real Air Mouse orientation tracking
  useEffect(() => {
    if (mode !== 'air' || sensorStatus !== 'active') return;

    const wrapDelta = (cur: number, prev: number) => {
      let d = cur - prev;
      if (d > 180) d -= 360;
      if (d < -180) d += 360;
      return d;
    };

    const handleOrientation = (ev: DeviceOrientationEvent) => {
      if (pausedRef.current) {
        lastOrientationRef.current = null;
        return;
      }
      if (ev.alpha === null && ev.beta === null && ev.gamma === null) return;
      const alpha = ev.alpha ?? 0;
      const beta = ev.beta ?? 0;
      const gamma = ev.gamma ?? 0;

      if (!lastOrientationRef.current) {
        lastOrientationRef.current = {alpha, beta, gamma};
        return;
      }

      const prev = lastOrientationRef.current;
      lastOrientationRef.current = {alpha, beta, gamma};

      let rawX = -wrapDelta(alpha, prev.alpha);
      let rawY = -wrapDelta(beta, prev.beta);

      if (Math.abs(rawX) < settings.airDeadZone) rawX = 0;
      if (Math.abs(rawY) < settings.airDeadZone) rawY = 0;

      if (settings.airInvertX) rawX = -rawX;
      if (settings.airInvertY) rawY = -rawY;

      const gain = settings.airSensitivity * 12;
      const targetX = rawX * gain * settings.airSensitivityX;
      const targetY = rawY * gain * settings.airSensitivityY;

      const s = Math.max(0, Math.min(0.9, settings.airSmoothing));
      const vx = smoothedRef.current.vx * s + targetX * (1 - s);
      const vy = smoothedRef.current.vy * s + targetY * (1 - s);
      smoothedRef.current = {vx, vy};

      if (Math.abs(vx) > 0.1 || Math.abs(vy) > 0.1) {
        onQueueMove(vx, vy, 'air');
      }
    };

    window.addEventListener('deviceorientation', handleOrientation);
    return () => {
      window.removeEventListener('deviceorientation', handleOrientation);
    };
  }, [
    mode,
    onQueueMove,
    sensorStatus,
    settings.airDeadZone,
    settings.airInvertX,
    settings.airInvertY,
    settings.airSensitivity,
    settings.airSensitivityX,
    settings.airSensitivityY,
    settings.airSmoothing,
  ]);

  const startAirMouse = async () => {
    stopOpticalFlow();
    if (!capabilities.deviceOrientation) {
      setSensorStatus('unsupported');
      setStatusMessage('Orientation sensors unavailable on this device.');
      return;
    }

    const doe = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof doe?.requestPermission === 'function') {
      try {
        const result = await doe.requestPermission();
        if (result !== 'granted') {
          setSensorStatus('permission_required');
          setStatusMessage('Motion sensor permission denied.');
          return;
        }
      } catch {
        setSensorStatus('permission_required');
        setStatusMessage('Unable to request motion sensor permission.');
        return;
      }
    }

    lastOrientationRef.current = null;
    smoothedRef.current = {vx: 0, vy: 0};
    setPaused(false);
    setStatusMessage('');
    setSensorStatus('active');
  };

  const startDeskOpticalTracking = async () => {
    stopAirMouse();
    if (!capabilities.camera) {
      setSensorStatus('unsupported');
      setStatusMessage('Rear camera unavailable for desk tracking. Switch to Air Mouse in Settings.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {facingMode: 'environment', width: {ideal: 160}, height: {ideal: 120}},
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setPaused(false);
      setStatusMessage('');
      setSensorStatus('active');

      const W = 48;
      const H = 36;
      const processFrame = () => {
        if (!videoRef.current || !canvasRef.current || !streamRef.current) return;
        const ctx = canvasRef.current.getContext('2d', {willReadFrequently: true});
        if (ctx && videoRef.current.readyState >= 2 && !pausedRef.current) {
          ctx.drawImage(videoRef.current, 0, 0, W, H);
          const img = ctx.getImageData(0, 0, W, H).data;
          const gray = new Uint8ClampedArray(W * H);
          for (let i = 0; i < W * H; i += 1) {
            const o = i * 4;
            gray[i] = Math.round(img[o] * 0.299 + img[o + 1] * 0.587 + img[o + 2] * 0.114);
          }

          if (prevFrameRef.current) {
            const prev = prevFrameRef.current;
            let sumIx2 = 0;
            let sumIy2 = 0;
            let sumIxIy = 0;
            let sumIxIt = 0;
            let sumIyIt = 0;
            for (let y = 1; y < H - 1; y += 1) {
              for (let x = 1; x < W - 1; x += 1) {
                const idx = y * W + x;
                const ix = (gray[idx + 1] - gray[idx - 1]) * 0.5;
                const iy = (gray[idx + W] - gray[idx - W]) * 0.5;
                const it = gray[idx] - prev[idx];
                sumIx2 += ix * ix;
                sumIy2 += iy * iy;
                sumIxIy += ix * iy;
                sumIxIt += ix * it;
                sumIyIt += iy * it;
              }
            }
            const det = sumIx2 * sumIy2 - sumIxIy * sumIxIy;
            if (det > 20000) {
              let fx = (-sumIy2 * sumIxIt + sumIxIy * sumIyIt) / det;
              let fy = (sumIxIy * sumIxIt - sumIx2 * sumIyIt) / det;
              if (Number.isFinite(fx) && Number.isFinite(fy)) {
                const gain = settings.airSensitivity * 18;
                fx = Math.max(-40, Math.min(40, fx * gain));
                fy = Math.max(-40, Math.min(40, fy * gain));
                if (settings.airInvertX) fx = -fx;
                if (settings.airInvertY) fy = -fy;
                if (Math.abs(fx) > 0.35 || Math.abs(fy) > 0.35) {
                  onQueueMove(fx, fy, 'desk');
                }
              }
            }
          }
          prevFrameRef.current = gray;
        }
        flowRafRef.current = window.requestAnimationFrame(processFrame);
      };
      flowRafRef.current = window.requestAnimationFrame(processFrame);
    } catch {
      stopOpticalFlow();
      setSensorStatus('permission_required');
      setStatusMessage('Camera permission denied. Switch to Air Mouse in Settings.');
    }
  };

  const handleToggleSensor = () => {
    triggerHaptic(settings.haptics, 8);
    if (sensorStatus !== 'active') {
      if (mode === 'air') void startAirMouse();
      else void startDeskOpticalTracking();
    } else {
      setPaused((p) => !p);
    }
  };

  const handleRecenter = () => {
    triggerHaptic(settings.haptics, 10);
    neutralRef.current = lastOrientationRef.current
      ? {...lastOrientationRef.current}
      : {alpha: 0, beta: 0, gamma: 0};
    smoothedRef.current = {vx: 0, vy: 0};
    onSendInput({
      type: 'calibrate',
      neutralAlpha: neutralRef.current.alpha,
      neutralBeta: neutralRef.current.beta,
      neutralGamma: neutralRef.current.gamma,
    });
  };

  const handleEmergencyStop = () => {
    triggerHaptic(settings.haptics, 16);
    setPaused(true);
    setLeftPressed(false);
    setRightPressed(false);
    setWheelPressed(false);
    stopAll();
    onReleaseAll();
  };

  // Left mouse button handlers (supports press/hold drag and double click)
  const handleLeftDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setLeftPressed(true);
    triggerHaptic(settings.haptics, 8);
    triggerMechanicalClick(settings.soundFeedback, 1.08);
    const now = performance.now();
    if (now - leftLastTapRef.current < 270) {
      leftLastTapRef.current = 0;
      onSendInput({type: 'mouse_button', button: 'left', action: 'dblclick'});
    } else {
      leftLastTapRef.current = now;
      onSendInput({type: 'mouse_button', button: 'left', action: 'down'});
    }
  };

  const handleLeftUp = (e: React.PointerEvent) => {
    e.stopPropagation();
    if (!leftPressed) return;
    setLeftPressed(false);
    onSendInput({type: 'mouse_button', button: 'left', action: 'up'});
  };

  // Right mouse button handlers
  const handleRightDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setRightPressed(true);
    triggerHaptic(settings.haptics, 8);
    triggerMechanicalClick(settings.soundFeedback, 0.88);
    onSendInput({type: 'mouse_button', button: 'right', action: 'down'});
  };

  const handleRightUp = (e: React.PointerEvent) => {
    e.stopPropagation();
    if (!rightPressed) return;
    setRightPressed(false);
    onSendInput({type: 'mouse_button', button: 'right', action: 'up'});
  };

  // Scroll roller wheel handlers (vertical drag scrolls + animates grooves; tap middle-clicks)
  const handleWheelDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    wheelLastYRef.current = e.clientY;
    wheelMovedRef.current = false;
    setWheelPressed(true);
    triggerHaptic(settings.haptics, 5);
  };

  const handleWheelMove = (e: React.PointerEvent) => {
    if (wheelLastYRef.current === null) return;
    e.stopPropagation();
    const dy = e.clientY - wheelLastYRef.current;
    wheelLastYRef.current = e.clientY;
    if (Math.abs(dy) > 0.6) {
      wheelMovedRef.current = true;
      setWheelOffset((prev) => (prev + dy * 1.15) % 8);
      const sy = (settings.naturalScroll ? dy : -dy) * settings.scrollSpeed * 1.5;
      onSendInput({type: 'mouse_scroll', sx: 0, sy: Number(sy.toFixed(1))});
    }
  };

  const handleWheelUp = (e: React.PointerEvent) => {
    e.stopPropagation();
    const moved = wheelMovedRef.current;
    wheelLastYRef.current = null;
    wheelMovedRef.current = false;
    setWheelPressed(false);
    if (!moved) {
      triggerHaptic(settings.haptics, 9);
      triggerMechanicalClick(settings.soundFeedback, 0.78);
      onSendInput({type: 'mouse_button', button: 'middle', action: 'click'});
    }
  };

  const isTrackingLive = sensorStatus === 'active' && !paused;
  const MOUSE_ASPECT = 37 / 66;
  const availW = Math.max(0, stageSize.w - 16);
  const availH = Math.max(0, stageSize.h - 6);
  const maxMouseH = Math.min(availH, 600);
  const mouseW = stageSize.w > 0 ? Math.min(availW, maxMouseH * MOUSE_ASPECT) : 0;
  const mouseH = mouseW > 0 ? mouseW / MOUSE_ASPECT : 0;
  const brandFontSize = Math.max(8, Math.min(14, Math.round(mouseW * 0.044)));
  const ledSize = Math.max(3.5, Math.min(5.5, Number((mouseW * 0.017).toFixed(1))));

  return (
    <div className="h-full w-full flex flex-col items-center px-3 sm:px-5 py-2 sm:py-3 select-none overflow-hidden">
      {/* Hidden video/canvas used strictly when Desk Optical camera tracking is enabled */}
      <video ref={videoRef} playsInline muted className="hidden" />
      <canvas ref={canvasRef} width={48} height={36} className="hidden" />

      {/* Flex stage guaranteeing the sculpted mouse never overflows header/nav or viewport */}
      <div
        ref={stageRef}
        className="flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden"
      >
        <div
          className="relative flex items-center justify-center shrink-0"
          style={
            mouseW > 0 && mouseH > 0
              ? {width: `${Math.round(mouseW)}px`, height: `${Math.round(mouseH)}px`}
              : {height: '92%', aspectRatio: '37 / 66', maxWidth: '88%'}
          }
        >
          {/* Soft realistic grounding shadow */}
          <div
            aria-hidden="true"
            className="absolute inset-x-4 top-4 -bottom-2 rounded-[48%_48%_45%_45%/36%_36%_42%_42%] bg-black/50 blur-2xl pointer-events-none"
          />

        {/* Outer sculpted shell chassis */}
        <div
          className="relative w-full h-full overflow-hidden rounded-[48%_48%_44%_44%/36%_36%_42%_42%]"
          style={{
            background:
              'radial-gradient(ellipse 68% 58% at 50% 42%, #2a2c30 0%, #16171a 52%, #0a0b0c 86%, #050506 100%)',
            boxShadow:
              'inset 0 2px 3px rgba(255,255,255,0.22), inset 0 -10px 24px rgba(0,0,0,0.88), inset 10px 0 22px rgba(255,255,255,0.06), inset -10px 0 22px rgba(255,255,255,0.05), 0 0 0 2px #050506, 0 0 0 3.5px rgba(255,255,255,0.08), 0 24px 48px rgba(0,0,0,0.55)',
          }}
        >
          {/* Subtle continuous side rim highlight matching sculpted flank curve */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-[2px] rounded-[48%_48%_44%_44%/36%_36%_42%_42%] border border-white/10"
          />

          {/* Top Left Mouse Button (clickable half) */}
          <button
            type="button"
            aria-label="Left mouse button"
            style={{touchAction: 'none'}}
            onPointerDown={handleLeftDown}
            onPointerUp={handleLeftUp}
            onPointerCancel={handleLeftUp}
            onPointerLeave={handleLeftUp}
            className={`absolute top-0 left-0 w-1/2 h-[46%] cursor-pointer outline-none transition-all duration-75 ${
              leftPressed ? 'opacity-100' : 'opacity-100'
            }`}
          >
            <div
              className="w-full h-full transition-all duration-75"
              style={{
                background: leftPressed
                  ? 'linear-gradient(125deg, rgba(0,0,0,0.42) 0%, rgba(255,255,255,0.03) 65%, rgba(0,0,0,0.28) 100%)'
                  : 'linear-gradient(125deg, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0.04) 38%, rgba(0,0,0,0) 78%)',
                boxShadow: leftPressed
                  ? 'inset 0 6px 14px rgba(0,0,0,0.65)'
                  : 'inset 3px 2px 10px rgba(255,255,255,0.09)',
                transform: leftPressed ? 'scale(0.992) translateY(1.5px)' : 'none',
              }}
            />
          </button>

          {/* Top Right Mouse Button (clickable half) */}
          <button
            type="button"
            aria-label="Right mouse button"
            style={{touchAction: 'none'}}
            onPointerDown={handleRightDown}
            onPointerUp={handleRightUp}
            onPointerCancel={handleRightUp}
            onPointerLeave={handleRightUp}
            className="absolute top-0 right-0 w-1/2 h-[46%] cursor-pointer outline-none"
          >
            <div
              className="w-full h-full transition-all duration-75"
              style={{
                background: rightPressed
                  ? 'linear-gradient(235deg, rgba(0,0,0,0.42) 0%, rgba(255,255,255,0.03) 65%, rgba(0,0,0,0.28) 100%)'
                  : 'linear-gradient(235deg, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0.04) 38%, rgba(0,0,0,0) 78%)',
                boxShadow: rightPressed
                  ? 'inset 0 6px 14px rgba(0,0,0,0.65)'
                  : 'inset -3px 2px 10px rgba(255,255,255,0.09)',
                transform: rightPressed ? 'scale(0.992) translateY(1.5px)' : 'none',
              }}
            />
          </button>

          {/* Center Recessed Vertical Strip (framing the roller wheel and pinhole LED) */}
          <div
            className="absolute top-0 left-1/2 -translate-x-1/2 w-[17%] h-[46.5%] rounded-b-full flex flex-col items-center justify-between pt-[10%] pb-[7%]"
            style={{
              background:
                'linear-gradient(90deg, #1b1c1f 0%, #2b2e33 22%, #1d1e21 50%, #2a2d32 78%, #161719 100%)',
              boxShadow:
                '-2px 0 0 #040405, 2px 0 0 #040405, 0 2px 0 #040405, -3px 0 3px rgba(255,255,255,0.05), 3px 0 3px rgba(255,255,255,0.05), inset 0 2px 4px rgba(255,255,255,0.14), inset 0 -2px 5px rgba(0,0,0,0.75)',
            }}
          >
            {/* Deep recessed well containing the middle scroll roller wheel */}
            <div
              className="w-[68%] h-[40%] rounded-[8px] p-[3px] flex items-center justify-center"
              style={{
                background: '#050506',
                boxShadow:
                  'inset 0 3px 6px rgba(0,0,0,0.95), 0 1px 0 rgba(255,255,255,0.12)',
              }}
            >
              <button
                type="button"
                aria-label="Scroll wheel and middle click"
                style={{touchAction: 'none'}}
                onPointerDown={handleWheelDown}
                onPointerMove={handleWheelMove}
                onPointerUp={handleWheelUp}
                onPointerCancel={handleWheelUp}
                className="w-full h-full rounded-[6px] overflow-hidden relative cursor-ns-resize outline-none"
              >
                {/* Cylindrical rubberized roller body */}
                <div
                  className="w-full h-full"
                  style={{
                    background:
                      'linear-gradient(180deg, #0b0c0d 0%, #3a3d42 26%, #50545b 46%, #2c2f34 74%, #090a0b 100%)',
                    boxShadow: wheelPressed
                      ? 'inset 0 2px 8px rgba(0,0,0,0.85)'
                      : 'inset 2px 0 3px rgba(0,0,0,0.55), inset -2px 0 3px rgba(0,0,0,0.55)',
                    transform: wheelPressed ? 'scale(0.95)' : 'none',
                  }}
                />
                {/* Moving horizontal tactile ridges across the roller */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-60"
                  style={{
                    backgroundImage:
                      'repeating-linear-gradient(180deg, rgba(0,0,0,0.75) 0px, rgba(0,0,0,0.75) 2px, rgba(255,255,255,0.16) 2px, rgba(255,255,255,0.16) 3.5px, transparent 3.5px, transparent 8px)',
                    backgroundPositionY: `${wheelOffset}px`,
                  }}
                />
              </button>
            </div>

            {/* Pinhole hardware LED (lights signal orange strictly when tracking is active) */}
            <span
              aria-hidden="true"
              className="rounded-full transition-colors duration-150"
              style={{
                width: `${ledSize}px`,
                height: `${ledSize}px`,
                backgroundColor: isTrackingLive ? '#2878f0' : '#4a4e54',
                boxShadow: isTrackingLive
                  ? '0 0 6px rgba(40,120,240,0.85)'
                  : 'inset 0 1px 1px rgba(0,0,0,0.85)',
              }}
            />
          </div>

          {/* Lower sculpted palm rest area — tapping toggles real motion sensor tracking */}
          <button
            type="button"
            onClick={handleToggleSensor}
            aria-label={isTrackingLive ? 'Pause motion tracking' : 'Start motion tracking'}
            className="absolute inset-x-0 bottom-0 h-[53%] flex flex-col items-center justify-end pb-[13%] cursor-pointer outline-none"
          >
            {/* Subtle specular dome falloff across palm curve */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'radial-gradient(ellipse 65% 58% at 50% 24%, rgba(255,255,255,0.065) 0%, rgba(255,255,255,0) 70%)',
              }}
            />

            {/* Subtle embossed CURSORH brand mark on lower palm */}
            <span
              className="relative font-display font-semibold tracking-[0.28em] select-none"
              style={{
                fontSize: `${brandFontSize}px`,
                color: 'rgba(210, 214, 220, 0.34)',
                textShadow: '0 1px 1px rgba(0,0,0,0.85)',
              }}
            >
              CURSORH
            </span>

            {/* Subtle rear seam notch matching the reference mouse base */}
            <span
              aria-hidden="true"
              className="mt-[10%] w-[20%] h-[3px] rounded-full"
              style={{
                background: 'rgba(0,0,0,0.82)',
                boxShadow: '0 1px 0 rgba(255,255,255,0.09)',
              }}
            />
          </button>
        </div>
        </div>
      </div>

      {/* Ultra-minimal single-line hardware status & motion controls below the mouse */}
      <div className="mt-1.5 shrink-0 flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 text-[11px] sm:text-xs text-[var(--text-muted)]">
        <button
          type="button"
          onClick={handleToggleSensor}
          className="min-h-[28px] px-1 hover:text-[var(--text-primary)] transition-colors whitespace-nowrap font-medium"
        >
          {sensorStatus === 'active'
            ? paused
              ? 'Resume motion'
              : `${mode === 'air' ? 'Air Mouse' : 'Desk Optical'} active`
            : `Enable ${mode === 'air' ? 'Air Mouse' : 'Desk Optical'}`}
        </button>

        {sensorStatus === 'active' && (
          <>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={handleRecenter}
              className="min-h-[28px] px-1 hover:text-[var(--text-primary)] transition-colors whitespace-nowrap"
            >
              Recenter
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={handleEmergencyStop}
              className="min-h-[28px] px-1 text-[#2878f0] hover:underline whitespace-nowrap"
            >
              Stop
            </button>
          </>
        )}

        {!connected && sensorStatus === 'idle' && (
          <>
            <span aria-hidden="true">·</span>
            <span>Offline</span>
          </>
        )}
      </div>

      {statusMessage && (
        <p className="mt-0.5 shrink-0 text-[10px] sm:text-[11px] text-[#2878f0] text-center max-w-xs truncate">
          {statusMessage}
        </p>
      )}
    </div>
  );
}
