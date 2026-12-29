import {useState} from 'react';
import {
  Activity,
  BellOff,
  Bluetooth,
  ClipboardList,
  Crop,
  FolderOpen,
  Headphones,
  MicOff,
  Moon,
  Plane,
  Settings,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import type {InputPayload, SystemAction} from '../../shared/protocol';
import type {CursorhSettings} from '../../lib/settings';
import {triggerHaptic, triggerMechanicalClick} from '../../lib/audioHaptics';

interface SystemPanelSurfaceProps {
  connected: boolean;
  settings: CursorhSettings;
  onSendInput: (payload: InputPayload) => boolean;
}

const TOGGLES: Array<{action: SystemAction; label: string; icon: React.ComponentType<{className?: string}>}> = [
  {action: 'wifi_toggle', label: 'Wi-Fi', icon: Wifi},
  {action: 'bluetooth_toggle', label: 'Bluetooth', icon: Bluetooth},
  {action: 'dnd_toggle', label: 'Do Not Disturb', icon: BellOff},
  {action: 'airplane_toggle', label: 'Airplane', icon: Plane},
  {action: 'mic_mute', label: 'Mic Mute', icon: MicOff},
  {action: 'dark_mode_toggle', label: 'Dark Mode', icon: Moon},
];

const LAUNCHERS: Array<{action: SystemAction; label: string; icon: React.ComponentType<{className?: string}>}> = [
  {action: 'task_manager', label: 'Task Manager', icon: Activity},
  {action: 'settings_app', label: 'OS Settings', icon: Settings},
  {action: 'file_explorer', label: 'Files', icon: FolderOpen},
  {action: 'snipping_tool', label: 'Snip Tool', icon: Crop},
  {action: 'clipboard_history', label: 'Clipboard', icon: ClipboardList},
  {action: 'media_output', label: 'Audio Output', icon: Headphones},
];

export function SystemPanelSurface({
  connected,
  settings,
  onSendInput,
}: SystemPanelSurfaceProps) {
  const [volume, setVolume] = useState(50);
  const [lastSent, setLastSent] = useState<string | null>(null);

  const send = (action: SystemAction, value?: number) => {
    triggerHaptic(settings.haptics, 8);
    triggerMechanicalClick(settings.soundFeedback, 1.0);
    onSendInput({type: 'system', action, ...(value !== undefined ? {value} : {})});
    setLastSent(value !== undefined ? `${action}: ${value}%` : action.replace(/_/g, ' '));
  };

  return (
    <div className="h-full w-full overflow-y-auto px-3 sm:px-5 py-2 sm:py-3 max-w-3xl mx-auto flex flex-col">
      <div className="space-y-2.5 my-auto">
        {/* Master Audio Slider */}
        <div className="hw-panel rounded-xl p-3 sm:p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Volume2 className="w-4 h-4 text-[#e0632a]" />
              <span className="text-xs sm:text-sm font-semibold">Output Volume Target</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs tabular-nums text-[var(--text-secondary)]">
                {volume}% · {connected ? 'Live' : 'Offline'}
              </span>
              <button
                type="button"
                onClick={() => send('volume_mute')}
                aria-label="Toggle mute"
                className="hw-cap h-8 w-8 rounded-lg flex items-center justify-center"
              >
                <VolumeX className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <input
            type="range"
            aria-label="System volume"
            min={0}
            max={100}
            step={2}
            value={volume}
            onChange={(e) => {
              const v = Number(e.target.value);
              setVolume(v);
              onSendInput({type: 'system', action: 'volume_set', value: v});
              setLastSent(`volume_set: ${v}%`);
            }}
            className="hw-slider w-full"
          />
        </div>

        {/* Radio & System Toggles */}
        <div className="hw-panel rounded-xl p-3 sm:p-3.5 space-y-2">
          <div className="text-xs font-medium text-[var(--text-secondary)]">Quick Toggles</div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {TOGGLES.map(({action, label, icon: Icon}) => (
              <button
                key={action}
                type="button"
                onClick={() => send(action)}
                className="hw-cap h-10 sm:h-11 rounded-xl px-3 flex items-center gap-2 text-xs font-medium whitespace-nowrap"
              >
                <Icon className="w-4 h-4 shrink-0 text-[var(--text-secondary)]" />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* System Utilities */}
        <div className="hw-panel rounded-xl p-3 sm:p-3.5 space-y-2">
          <div className="text-xs font-medium text-[var(--text-secondary)]">Utilities</div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {LAUNCHERS.map(({action, label, icon: Icon}) => (
              <button
                key={action}
                type="button"
                onClick={() => send(action)}
                className="hw-cap h-10 rounded-xl px-3 flex items-center gap-2 text-xs font-medium whitespace-nowrap"
              >
                <Icon className="w-3.5 h-3.5 shrink-0 text-[var(--text-secondary)]" />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="text-[11px] font-mono text-[var(--text-muted)] px-1 truncate">
          {lastSent ? `Dispatched: ${lastSent}` : 'System toggles are forwarded strictly to your paired receiver'}
        </div>
      </div>
    </div>
  );
}
