import {useEffect, useRef, useState, type PointerEvent} from 'react';
import {triggerHaptic, triggerMechanicalClick} from '../lib/audioHaptics';
import type {CursorhSettings} from '../lib/settings';
import type {InputPayload, MotionSource} from '../shared/protocol';
import {SensitivitySlider} from './SensitivitySlider';

interface MotionMouseSurfaceProps {
  connected: boolean;
  isActive: boolean;
  settings: CursorhSettings;
  onUpdateSettings: (patch: Partial<CursorhSettings>) => void;
  onSendInput: (payload: InputPayload) => boolean;
  onQueueMove: (dx: number, dy: number, source: MotionSource) => void;
  onReleaseAll: () => void;
}

const wrap = (d: number) => (d > 180 ? d - 360 : d < -180 ? d + 360 : d);

/** Air mouse: tilt and turn the phone to move the PC pointer. */
export function MotionMouseSurface({
  connected,
  isActive,
  settings,
  onUpdateSettings,
  onSendInput,
  onQueueMove,
  onReleaseAll,
}: MotionMouseSurfaceProps) {
  const [paused, setPaused] = useState(false);
  const [sensing, setSensing] = useState(false);
  const freezeUntil = useRef(0);
  const wheelY = useRef<number | null>(null);
  const running = isActive && connected && !paused;

  // Sensors run only while this tab is open and connected.
  useEffect(() => {
    if (!running) return;
    let last: {a: number; b: number; t: number} | null = null;
    const onOrientation = (ev: DeviceOrientationEvent) => {
      if (ev.alpha === null || ev.beta === null) return;
      setSensing(true);
      const now = performance.now();
      const prev = last;
      last = {a: ev.alpha, b: ev.beta, t: now};
      if (!prev || now < freezeUntil.current) return;
      let dx = -wrap(ev.alpha - prev.a);
      let dy = -wrap(ev.beta - prev.b);
      const speed = Math.hypot(dx, dy) / Math.max(0.008, (now - prev.t) / 1000); // degrees a second
      // Fade out hand tremor instead of cutting off slow, deliberate movement.
      const steady = Math.min(1, speed / 6);
      const boost = 1 + Math.min(1.5, speed / 90);
      const gain = settings.airSensitivity * 16 * steady * boost;
      dx *= gain * settings.airSensitivityX * (settings.airInvertX ? -1 : 1);
      dy *= gain * settings.airSensitivityY * (settings.airInvertY ? -1 : 1);
      if (Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05) onQueueMove(dx, dy, 'air');
    };
    window.addEventListener('deviceorientation', onOrientation);
    return () => window.removeEventListener('deviceorientation', onOrientation);
  }, [running, onQueueMove, settings.airSensitivity, settings.airSensitivityX, settings.airSensitivityY, settings.airInvertX, settings.airInvertY]);

  useEffect(() => {
    if (!isActive) return;
    return () => onReleaseAll();
  }, [isActive, onReleaseAll]);

  const button = (side: 'left' | 'right') => {
    const send = (action: 'down' | 'up') => onSendInput({type: 'mouse_button', button: side, action});
    return {
      onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        freezeUntil.current = performance.now() + 220;
        triggerHaptic(settings.haptics, 10);
        triggerMechanicalClick(settings.soundFeedback, 1);
        send('down');
      },
      onPointerUp: () => send('up'),
      onPointerCancel: () => send('up'),
    };
  };

  const key = 'flex-1 h-full text-sm font-semibold text-white/80 touch-none select-none active:bg-[#2878f0] active:text-white';

  return (
    <div className="h-full w-full flex flex-col items-center gap-3 p-3 select-none">
      <p className="text-xs text-[var(--text-muted)] text-center shrink-0">
        {!connected ? 'Connect to your PC first' : paused ? 'Paused' : sensing ? 'Tilt and turn your phone' : 'Waiting for the motion sensor…'}
      </p>

      <div className="flex-1 min-h-0 w-full max-w-[280px] flex flex-col overflow-hidden rounded-t-[120px] rounded-b-[90px] border border-white/15 bg-[linear-gradient(180deg,#2b313c_0%,#12151b_100%)]">
        <div className="h-[46%] flex border-b border-black">
          <button type="button" aria-label="Left click" className={key} {...button('left')}>Left</button>
          <div
            role="slider"
            aria-label="Scroll wheel"
            aria-valuenow={0}
            className="w-14 my-6 rounded-full bg-black/60 border border-white/10 touch-none bg-[repeating-linear-gradient(0deg,transparent_0_9px,#ffffff22_9px_11px)]"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              wheelY.current = e.clientY;
            }}
            onPointerMove={(e) => {
              if (wheelY.current === null) return;
              const dy = e.clientY - wheelY.current;
              if (Math.abs(dy) < 8) return;
              wheelY.current = e.clientY;
              triggerHaptic(settings.haptics, 4);
              onSendInput({type: 'mouse_scroll', sx: 0, sy: dy / 8});
            }}
            onPointerUp={() => (wheelY.current = null)}
            onPointerCancel={() => (wheelY.current = null)}
          />
          <button type="button" aria-label="Right click" className={key} {...button('right')}>Right</button>
        </div>
        <button
          type="button"
          onClick={() => setPaused((p) => !p)}
          disabled={!connected}
          className="flex-1 text-sm font-semibold text-white/70"
        >
          {paused ? 'Tap to resume' : 'Tap to pause'}
        </button>
      </div>

      <div className="w-full max-w-[280px]">
        <SensitivitySlider value={settings.airSensitivity} onChange={(airSensitivity) => onUpdateSettings({airSensitivity})} />
      </div>
    </div>
  );
}
