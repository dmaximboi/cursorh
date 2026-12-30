import {useEffect, useRef, useState} from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Monitor,
  MonitorOff,
  Pause,
  Play,
  RotateCcw,
  Square,
} from 'lucide-react';
import type {InputPayload, PresentationCommand} from '../../shared/protocol';
import type {CursorhSettings} from '../../lib/settings';
import {triggerHaptic, triggerMechanicalClick} from '../../lib/audioHaptics';
import {loadPresentationNotes, savePresentationNotes} from '../../lib/deckStorage';

interface PresentationSurfaceProps {
  connected: boolean;
  settings: CursorhSettings;
  onSendInput: (payload: InputPayload) => boolean;
}

export function PresentationSurface({
  connected,
  settings,
  onSendInput,
}: PresentationSurfaceProps) {
  const [running, setRunning] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [screenMode, setScreenMode] = useState<'normal' | 'black' | 'white'>('normal');
  const [laserActive, setLaserActive] = useState(false);
  const [laserPos, setLaserPos] = useState<{x: number; y: number} | null>(null);
  const [notes, setNotes] = useState<string>(() => loadPresentationNotes());
  const padRef = useRef<HTMLDivElement | null>(null);
  const lastEmitRef = useRef(0);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  useEffect(() => {
    savePresentationNotes(notes);
  }, [notes]);

  const sendCmd = (command: PresentationCommand, pitch = 1) => {
    triggerHaptic(settings.haptics, 10);
    triggerMechanicalClick(settings.soundFeedback, pitch);
    onSendInput({type: 'presentation', command});
  };

  const handleLaserMove = (e: React.PointerEvent) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    setLaserPos({x, y});
    const now = performance.now();
    if (now - lastEmitRef.current >= 28) {
      lastEmitRef.current = now;
      onSendInput({
        type: 'presentation',
        command: 'laser_move',
        x: Number(x.toFixed(3)),
        y: Number(y.toFixed(3)),
      });
    }
  };

  const mins = Math.floor(elapsedSec / 60);
  const secs = elapsedSec % 60;
  const formattedTime = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  return (
    <div className="h-full w-full overflow-y-auto px-3 sm:px-5 py-2 sm:py-3 max-w-4xl mx-auto flex flex-col">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4 my-auto">
        {/* Left: Paddles & Timer */}
        <div className="hw-panel rounded-2xl p-3.5 sm:p-4 flex flex-col gap-3">
          {/* Real user-controlled talk timer */}
          <div className="hw-well rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div>
              <div className="text-[10px] text-[var(--text-muted)]">
                Elapsed · {connected ? 'Connected' : 'Offline'}
              </div>
              <div className="font-mono text-2xl sm:text-3xl font-semibold tabular-nums tracking-tight">
                {formattedTime}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label={running ? 'Pause timer' : 'Start timer'}
                onClick={() => setRunning((r) => !r)}
                className={`${running ? 'hw-cap-accent' : 'hw-cap'} h-9 w-9 rounded-lg flex items-center justify-center`}
              >
                {running ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
              </button>
              <button
                type="button"
                aria-label="Reset timer"
                onClick={() => {
                  setRunning(false);
                  setElapsedSec(0);
                }}
                className="hw-cap h-9 w-9 rounded-lg flex items-center justify-center text-[var(--text-secondary)]"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Primary Slide Paddles */}
          <div className="grid grid-cols-[1fr_1.4fr] gap-2.5 flex-1">
            <button
              type="button"
              onClick={() => sendCmd('prev', 0.92)}
              aria-label="Previous slide"
              className="hw-cap min-h-[96px] sm:min-h-[120px] rounded-2xl flex flex-col items-center justify-center gap-1"
            >
              <ChevronLeft className="w-7 h-7" />
              <span className="text-[11px] font-medium">Prev</span>
            </button>
            <button
              type="button"
              onClick={() => sendCmd('next', 1.12)}
              aria-label="Next slide"
              className="hw-cap-accent min-h-[96px] sm:min-h-[120px] rounded-2xl flex flex-col items-center justify-center gap-1"
            >
              <ChevronRight className="w-8 h-8" />
              <span className="text-xs font-semibold">Next Slide</span>
            </button>
          </div>

          {/* Show Controls */}
          <div className="grid grid-cols-4 gap-1.5">
            <button
              type="button"
              onClick={() => {
                setScreenMode('normal');
                sendCmd('start', 1.05);
              }}
              className="hw-cap h-9 rounded-lg text-[10px] sm:text-[11px] font-medium inline-flex items-center justify-center gap-1 whitespace-nowrap"
            >
              <Play className="w-3 h-3" />
              Start
            </button>
            <button
              type="button"
              onClick={() => {
                setScreenMode('normal');
                sendCmd('end', 0.85);
              }}
              className="hw-cap h-9 rounded-lg text-[10px] sm:text-[11px] font-medium inline-flex items-center justify-center gap-1 whitespace-nowrap"
            >
              <Square className="w-3 h-3" />
              End
            </button>
            <button
              type="button"
              onClick={() => {
                const next = screenMode === 'black' ? 'normal' : 'black';
                setScreenMode(next);
                sendCmd('black_screen', 0.9);
              }}
              className={`${
                screenMode === 'black' ? 'hw-cap-accent' : 'hw-cap'
              } h-9 rounded-lg text-[10px] sm:text-[11px] font-medium inline-flex items-center justify-center gap-1 whitespace-nowrap`}
            >
              <MonitorOff className="w-3 h-3" />
              Black
            </button>
            <button
              type="button"
              onClick={() => {
                const next = screenMode === 'white' ? 'normal' : 'white';
                setScreenMode(next);
                sendCmd('white_screen', 0.9);
              }}
              className={`${
                screenMode === 'white' ? 'hw-cap-accent' : 'hw-cap'
              } h-9 rounded-lg text-[10px] sm:text-[11px] font-medium inline-flex items-center justify-center gap-1 whitespace-nowrap`}
            >
              <Monitor className="w-3 h-3" />
              White
            </button>
          </div>
        </div>

        {/* Right: Laser Pointer Pad & Speaker Notes */}
        <div className="hw-panel rounded-2xl p-3.5 sm:p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium inline-flex items-center gap-1.5">
              <Crosshair className="w-3.5 h-3.5 text-[#2878f0]" />
              Laser Pointer
            </span>
            <span className="text-[10px] font-mono text-[var(--text-muted)]">
              {laserActive && laserPos
                ? `${Math.round(laserPos.x * 100)}%, ${Math.round(laserPos.y * 100)}%`
                : 'Touch pad to point'}
            </span>
          </div>

          <div
            ref={padRef}
            style={{touchAction: 'none'}}
            onPointerDown={(e) => {
              e.preventDefault();
              (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
              setLaserActive(true);
              onSendInput({type: 'presentation', command: 'laser_on'});
              handleLaserMove(e);
            }}
            onPointerMove={(e) => {
              if (!laserActive) return;
              handleLaserMove(e);
            }}
            onPointerUp={() => {
              setLaserActive(false);
              setLaserPos(null);
              onSendInput({type: 'presentation', command: 'laser_off'});
            }}
            onPointerCancel={() => {
              setLaserActive(false);
              setLaserPos(null);
              onSendInput({type: 'presentation', command: 'laser_off'});
            }}
            className="hw-trackpad-surface h-28 sm:h-36 rounded-xl relative overflow-hidden cursor-crosshair"
          >
            {laserActive && laserPos && (
              <span
                aria-hidden="true"
                style={{
                  left: `${laserPos.x * 100}%`,
                  top: `${laserPos.y * 100}%`,
                }}
                className="absolute -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-[#2878f0] shadow-[0_0_12px_rgba(40,120,240,0.95)] pointer-events-none"
              />
            )}
          </div>

          <div className="flex flex-col gap-1 flex-1 min-h-0">
            <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span>Speaker notes</span>
              {notes && (
                <button
                  type="button"
                  onClick={() => setNotes('')}
                  className="hover:text-[var(--text-primary)]"
                >
                  Clear
                </button>
              )}
            </div>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Write your talking points here (saved locally)..."
              className="hw-well w-full flex-1 min-h-[76px] rounded-xl p-2.5 text-xs resize-none outline-none focus:border-[#2878f0]"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
