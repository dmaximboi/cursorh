import {useState} from 'react';
import {
  Camera,
  Columns,
  Copy,
  Monitor,
  MonitorOff,
  Moon,
  RotateCw,
  Sparkles,
  Sun,
} from 'lucide-react';
import type {DisplayAction, DisplayMode, InputPayload} from '../../shared/protocol';
import type {CursorhSettings} from '../../lib/settings';
import {triggerHaptic, triggerMechanicalClick} from '../../lib/audioHaptics';

interface DisplayControlsSurfaceProps {
  connected: boolean;
  settings: CursorhSettings;
  onSendInput: (payload: InputPayload) => boolean;
}

const DISPLAY_MODES: Array<{id: DisplayMode; label: string; icon: React.ComponentType<{className?: string}>}> = [
  {id: 'pc_only', label: 'PC Only', icon: Monitor},
  {id: 'duplicate', label: 'Duplicate', icon: Copy},
  {id: 'extend', label: 'Extend', icon: Columns},
  {id: 'second_only', label: 'Second', icon: Monitor},
];

export function DisplayControlsSurface({
  connected,
  settings,
  onSendInput,
}: DisplayControlsSurfaceProps) {
  const [brightness, setBrightness] = useState(70);
  const [lastMode, setLastMode] = useState<DisplayMode | null>(null);
  const [lastAction, setLastAction] = useState<string | null>(null);

  const send = (action: DisplayAction, opts?: {value?: number; mode?: DisplayMode}) => {
    triggerHaptic(settings.haptics, 8);
    triggerMechanicalClick(settings.soundFeedback, 1.0);
    onSendInput({type: 'display', action, ...opts});
    setLastAction(opts?.mode ? `${action}: ${opts.mode}` : opts?.value !== undefined ? `${action}: ${opts.value}%` : action.replace(/_/g, ' '));
  };

  return (
    <div className="h-full w-full overflow-y-auto px-3 sm:px-5 py-2 sm:py-3 max-w-3xl mx-auto flex flex-col">
      <div className="space-y-3 my-auto">
        {/* Brightness Slider Panel */}
        <div className="hw-panel rounded-xl p-3.5 sm:p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sun className="w-4 h-4 text-[#e0632a]" />
              <span className="text-xs sm:text-sm font-semibold">Brightness Target</span>
            </div>
            <span className="font-mono text-xs tabular-nums text-[var(--text-secondary)]">
              {brightness}% · {connected ? 'Live' : 'Offline'}
            </span>
          </div>
          <input
            type="range"
            aria-label="Display brightness"
            min={0}
            max={100}
            step={5}
            value={brightness}
            onChange={(e) => {
              const v = Number(e.target.value);
              setBrightness(v);
              onSendInput({type: 'display', action: 'brightness_set', value: v});
              setLastAction(`brightness_set: ${v}%`);
            }}
            className="hw-slider w-full"
          />
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                const next = Math.max(0, brightness - 10);
                setBrightness(next);
                send('brightness_delta', {value: -10});
              }}
              className="hw-cap h-9 rounded-lg text-xs font-mono"
            >
              − 10%
            </button>
            <button
              type="button"
              onClick={() => {
                const next = Math.min(100, brightness + 10);
                setBrightness(next);
                send('brightness_delta', {value: 10});
              }}
              className="hw-cap h-9 rounded-lg text-xs font-mono"
            >
              + 10%
            </button>
          </div>
        </div>

        {/* Multi-display Projection Modes */}
        <div className="hw-panel rounded-xl p-3.5 sm:p-4 space-y-2.5">
          <div className="text-xs font-medium text-[var(--text-secondary)]">Projection Mode</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {DISPLAY_MODES.map(({id, label, icon: Icon}) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setLastMode(id);
                  send('display_mode', {mode: id});
                }}
                className={`${
                  lastMode === id ? 'hw-cap-accent' : 'hw-cap'
                } h-12 rounded-xl px-2 flex flex-col items-center justify-center gap-1 text-[11px] font-medium whitespace-nowrap`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Quick Display Actions */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <button
            type="button"
            onClick={() => send('night_light_toggle')}
            className="hw-cap h-14 rounded-xl px-3 flex flex-col items-center justify-center gap-1 text-[11px] font-medium"
          >
            <Moon className="w-4 h-4" />
            Night Light
          </button>
          <button
            type="button"
            onClick={() => send('hdr_toggle')}
            className="hw-cap h-14 rounded-xl px-3 flex flex-col items-center justify-center gap-1 text-[11px] font-medium"
          >
            <Sparkles className="w-4 h-4" />
            HDR
          </button>
          <button
            type="button"
            onClick={() => send('rotate_orientation')}
            className="hw-cap h-14 rounded-xl px-3 flex flex-col items-center justify-center gap-1 text-[11px] font-medium"
          >
            <RotateCw className="w-4 h-4" />
            Rotate
          </button>
          <button
            type="button"
            onClick={() => send('screenshot')}
            className="hw-cap h-14 rounded-xl px-3 flex flex-col items-center justify-center gap-1 text-[11px] font-medium"
          >
            <Camera className="w-4 h-4" />
            Screenshot
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-[var(--text-muted)]">
          <span className="truncate font-mono">
            {lastAction ? `Sent: ${lastAction}` : 'Display commands require a native companion'}
          </span>
          <button
            type="button"
            onClick={() => send('screen_off')}
            className="hw-cap h-8 px-3 rounded-lg text-[11px] font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5 shrink-0"
          >
            <MonitorOff className="w-3.5 h-3.5 text-[#e0632a]" />
            Screen Off
          </button>
        </div>
      </div>
    </div>
  );
}
