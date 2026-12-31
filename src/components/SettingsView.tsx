import type {GestureAction} from '../lib/settings';
import {useState} from 'react';
import {
  ArrowLeft,
  Info,
  Keyboard,
  Laptop,
  MousePointer2,
  Shield,
  Sliders,
  Trash2,
  QrCode,
} from 'lucide-react';
import {
  PROTOCOL_VERSION,
  SAFE_SHORTCUTS,
  type ConnectionState,
  type HostInfo,
  type SavedDevice,
} from '../shared/protocol';
import type {CursorhSettings, KeyboardLayoutId, ThemeMode} from '../lib/settings';
import type {RuntimeCapabilities} from '../lib/capabilities';
import {CompactSelect} from './CompactSelect';

const BUTTON_SIZE_OPTIONS: Array<{value: CursorhSettings['buttonSize']; label: string}> = [
  {value: 'compact', label: 'Compact'},
  {value: 'standard', label: 'Standard'},
  {value: 'large', label: 'Large'},
];

const KEYBOARD_LAYOUT_OPTIONS: Array<{value: KeyboardLayoutId; label: string}> = [
  {value: 'qwerty', label: 'QWERTY'},
  {value: 'azerty', label: 'AZERTY'},
  {value: 'qwertz', label: 'QWERTZ'},
];

type SettingsSection =
  | 'connection'
  | 'interface'
  | 'mouse'
  | 'keyboard'
  | 'desktop'
  | 'security'
  | 'about';

interface SettingsViewProps {
  settings: CursorhSettings;
  onUpdateSettings: (patch: Partial<CursorhSettings>) => void;
  onResetSettings: () => void;
  onClose: () => void;
  connectionState: ConnectionState;
  hostInfo: HostInfo | null;
  latencyMs: number | null;
  packetsSent: number;
  lastDisconnectReason: string | null;
  savedDevices: SavedDevice[];
  capabilities: RuntimeCapabilities;
  onForgetDevice: (id: string) => void;
  onDisconnectAll: () => void;
  onRemoveAll: () => void;
  onOpenConnect: () => void;
  appVersion: string;
  updateAvailable: {version:string;url:string}|null;
  updateStatus: 'checking'|'up-to-date'|'update-available'|'error';
  checkingForUpdates: boolean;
  onCheckForUpdates: () => void;
}

const SECTIONS: Array<{id: SettingsSection; label: string; icon: React.ComponentType<{className?: string}>}> = [
  {id: 'connection', label: 'Connection', icon: QrCode},
  {id: 'interface', label: 'Interface', icon: Sliders},
  {id: 'mouse', label: 'Mouse', icon: MousePointer2},
  {id: 'keyboard', label: 'Keyboard', icon: Keyboard},
  {id: 'desktop', label: 'Desktop', icon: Laptop},
  {id: 'security', label: 'Security', icon: Shield},
  {id: 'about', label: 'About', icon: Info},
];

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 border-b border-[var(--border-hairline)] last:border-b-0">
      <div className="min-w-0">
        <div className="text-xs sm:text-sm font-medium">{label}</div>
        {description && <div className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">{description}</div>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
          checked ? 'bg-[#2878f0]' : 'bg-[var(--border-strong)]'
        }`}
      >
        <span
          className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  );
}

export function SettingsView({
  settings,
  onUpdateSettings,
  onResetSettings,
  onClose,
  connectionState,
  hostInfo,
  latencyMs,
  packetsSent,
  lastDisconnectReason,
  savedDevices,
  capabilities,
  onForgetDevice,
  onDisconnectAll,
  onRemoveAll,
  onOpenConnect,
  appVersion,
  updateAvailable,
  updateStatus,
  checkingForUpdates,
  onCheckForUpdates,
}: SettingsViewProps) {
  const [section, setSection] = useState<SettingsSection>('connection');

  const toggleShortcut = (id: string) => {
    const exists = settings.customShortcuts.includes(id);
    if (exists) {
      if (settings.customShortcuts.length <= 1) return;
      onUpdateSettings({
        customShortcuts: settings.customShortcuts.filter((s) => s !== id),
      });
    } else if (settings.customShortcuts.length < 6) {
      onUpdateSettings({
        customShortcuts: [...settings.customShortcuts, id],
      });
    }
  };

  return (
    <div className="fixed inset-0 z-40 hw-canvas flex flex-col">
      {/* Header */}
      <header className="h-12 px-3 sm:px-5 flex items-center justify-between border-b border-[var(--border-hairline)] shrink-0">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to controller"
            className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/5"
          >
            <ArrowLeft className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
          <h1 className="font-display text-sm sm:text-base font-semibold tracking-tight">Settings</h1>
        </div>
        <button
          type="button"
          onClick={onResetSettings}
          className="text-[11px] sm:text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] min-h-[32px] px-2"
        >
          Reset defaults
        </button>
      </header>

      <div className="flex-1 min-h-0 flex flex-col md:flex-row max-w-5xl w-full mx-auto">
        {/* Category Rail */}
        <nav className="flex md:flex-col gap-0.5 overflow-x-auto no-scrollbar md:w-44 lg:w-52 p-2 md:p-3 border-b md:border-b-0 md:border-r border-[var(--border-hairline)] shrink-0">
          {SECTIONS.map(({id, label, icon: Icon}) => (
            <button
              key={id}
              type="button"
              onClick={() => setSection(id)}
              className={`min-h-[36px] md:min-h-[38px] px-2.5 rounded-lg text-[11px] sm:text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
                section === id
                  ? 'bg-[var(--surface-cap)] text-[var(--text-primary)] shadow-sm border border-[var(--border-hairline)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              {label}
            </button>
          ))}
        </nav>

        {/* Active Settings Group */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3">
          {section === 'connection' && (
            <div className="space-y-3">
              <div className="hw-panel rounded-xl p-3.5 sm:p-4">
                <h2 className="text-[11px] font-medium text-[var(--text-secondary)] mb-2">
                  Pairing &amp; Reconnect
                </h2>
                <ToggleRow
                  label="Automatic reconnect"
                  description="Retry authenticated session when network drops temporarily"
                  checked={settings.autoReconnect}
                  onChange={(autoReconnect) => onUpdateSettings({autoReconnect})}
                />
                <div className="py-3 space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium">Connection timeout</span>
                    <span className="font-mono tabular-nums">{settings.connectionTimeoutSec}s</span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={25}
                    step={1}
                    value={settings.connectionTimeoutSec}
                    onChange={(e) =>
                      onUpdateSettings({connectionTimeoutSec: Number(e.target.value)})
                    }
                    className="hw-slider w-full"
                  />
                </div>
              </div>

              <div className="hw-panel rounded-xl p-3.5 sm:p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-medium text-[var(--text-secondary)]">
                    Saved computers ({savedDevices.length})
                  </h2>
                  <button
                    type="button"
                    onClick={onOpenConnect}
                    className="text-xs text-[#2878f0] font-medium hover:underline"
                  >
                    Pair new PC
                  </button>
                </div>
                {savedDevices.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">No saved computers yet.</p>
                ) : (
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm('Remove every saved computer from this phone?')) onRemoveAll();
                      }}
                      className="text-xs text-[#2878f0] underline underline-offset-4 py-1"
                    >
                      Remove all pairings
                    </button>
                    {savedDevices.map((dev) => (
                      <div
                        key={dev.id}
                        className="hw-well rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium truncate">{dev.hostName}</div>
                          <div className="text-[11px] text-[var(--text-muted)] truncate">
                            {dev.hostOs} · {dev.endpointUrl}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onForgetDevice(dev.id)}
                          aria-label={`Forget ${dev.hostName}`}
                          className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[#2878f0]"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="hw-panel rounded-xl p-3.5 sm:p-4 space-y-2 text-xs">
                <h2 className="font-medium text-[var(--text-secondary)] mb-2">
                  Connection diagnostics
                </h2>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
                  <div className="hw-well rounded-lg p-3">
                    <div className="text-[10px] text-[var(--text-muted)]">State</div>
                    <div className="mt-1">{connectionState}</div>
                  </div>
                  <div className="hw-well rounded-lg p-3">
                    <div className="text-[10px] text-[var(--text-muted)]">RTT Latency</div>
                    <div className="mt-1">{latencyMs !== null ? `${latencyMs} ms` : '—'}</div>
                  </div>
                  <div className="hw-well rounded-lg p-3">
                    <div className="text-[10px] text-[var(--text-muted)]">Packets Sent</div>
                    <div className="mt-1">{packetsSent}</div>
                  </div>
                  <div className="hw-well rounded-lg p-3">
                    <div className="text-[10px] text-[var(--text-muted)]">Protocol</div>
                    <div className="mt-1">{PROTOCOL_VERSION}</div>
                  </div>
                </div>
                {lastDisconnectReason && (
                  <p className="text-[var(--text-muted)] pt-1">
                    Last disconnect: {lastDisconnectReason}
                  </p>
                )}
              </div>
            </div>
          )}

          {section === 'interface' && (
            <div className="hw-panel rounded-xl p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-3 py-3 border-b border-[var(--border-hairline)]">
                <div>
                  <div className="text-sm font-medium">Appearance</div>
                  <div className="text-xs text-[var(--text-muted)]">Industrial surface theme</div>
                </div>
                <div className="inline-flex p-1 rounded-lg hw-well gap-1">
                  {(['dark', 'light', 'system'] as ThemeMode[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => onUpdateSettings({theme: t})}
                      className={`px-3 h-8 rounded-md text-xs font-medium capitalize transition-colors ${
                        settings.theme === t
                          ? 'bg-[var(--surface-cap)] text-[var(--text-primary)] shadow-sm'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 py-2.5 border-b border-[var(--border-hairline)]">
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-medium">Button size</div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Adjust keycap and remote target height
                  </div>
                </div>
                <CompactSelect
                  value={settings.buttonSize}
                  options={BUTTON_SIZE_OPTIONS}
                  onChange={(buttonSize) => onUpdateSettings({buttonSize})}
                  ariaLabel="Button size"
                  size="sm"
                />
              </div>

              <ToggleRow
                label="Haptic feedback"
                description="Vibrate on supported touch devices during key and button presses"
                checked={settings.haptics}
                onChange={(haptics) => onUpdateSettings({haptics})}
              />
              <ToggleRow
                label="Mechanical click sound"
                description="Synthesize subtle tactile click via Web Audio"
                checked={settings.soundFeedback}
                onChange={(soundFeedback) => onUpdateSettings({soundFeedback})}
              />
              <ToggleRow
                label="Horizontal swipe navigation"
                description="Swipe between surfaces when not touching the trackpad"
                checked={settings.swipeEnabled}
                onChange={(swipeEnabled) => onUpdateSettings({swipeEnabled})}
              />
              <ToggleRow
                label="Hardware surface texture"
                description="Show fine anodized micro-dot pattern on the touchpad"
                checked={settings.surfaceTexture}
                onChange={(surfaceTexture) => onUpdateSettings({surfaceTexture})}
              />
              <ToggleRow
                label="Restore last surface on launch"
                description="Return directly to your last active peripheral instead of Home"
                checked={settings.restoreLastSurface}
                onChange={(restoreLastSurface) => onUpdateSettings({restoreLastSurface})}
              />
            </div>
          )}

          {section === 'mouse' && (
            <div className="hw-panel rounded-xl p-3.5 sm:p-4 space-y-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border-hairline)]">
                <div>
                  <div className="text-sm font-medium">Motion mode</div>
                  <div className="text-xs text-[var(--text-muted)]">
                    Air orientation sensor or rear camera optical flow
                  </div>
                </div>
                <div className="inline-flex p-1 rounded-lg hw-well gap-1">
                  {(['air', 'desk'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onUpdateSettings({motionMode: m})}
                      className={`px-3 h-8 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                        settings.motionMode === m
                          ? 'bg-[var(--surface-cap)] text-[var(--text-primary)] shadow-sm'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {m === 'air' ? 'Air Mouse' : 'Desk Optical'}
                    </button>
                  ))}
                </div>
              </div>

              <label className="block space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-sm font-medium">Air Mouse sensitivity</span>
                  <span className="font-mono tabular-nums">
                    {settings.airSensitivity.toFixed(2)}×
                  </span>
                </div>
                <input
                  type="range"
                  min={0.4}
                  max={3.5}
                  step={0.1}
                  value={settings.airSensitivity}
                  onChange={(e) => onUpdateSettings({airSensitivity: Number(e.target.value)})}
                  className="hw-slider w-full"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">Smoothing</span>
                    <span className="font-mono tabular-nums">
                      {Math.round(settings.airSmoothing * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.85}
                    step={0.05}
                    value={settings.airSmoothing}
                    onChange={(e) => onUpdateSettings({airSmoothing: Number(e.target.value)})}
                    className="hw-slider w-full"
                  />
                </label>
                <label className="block space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">Dead zone</span>
                    <span className="font-mono tabular-nums">
                      {settings.airDeadZone.toFixed(2)}°
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1.0}
                    step={0.02}
                    value={settings.airDeadZone}
                    onChange={(e) => onUpdateSettings({airDeadZone: Number(e.target.value)})}
                    className="hw-slider w-full"
                  />
                </label>
              </div>

              <div className="flex items-center gap-2 pb-1">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({airInvertX: !settings.airInvertX})}
                  className={`${
                    settings.airInvertX ? 'hw-cap-accent' : 'hw-cap'
                  } flex-1 min-h-[38px] rounded-lg text-xs font-medium`}
                >
                  Invert X Axis
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({airInvertY: !settings.airInvertY})}
                  className={`${
                    settings.airInvertY ? 'hw-cap-accent' : 'hw-cap'
                  } flex-1 min-h-[38px] rounded-lg text-xs font-medium`}
                >
                  Invert Y Axis
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">X-axis gain</span>
                    <span className="font-mono tabular-nums">
                      {settings.airSensitivityX.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={2.0}
                    step={0.05}
                    value={settings.airSensitivityX}
                    onChange={(e) => onUpdateSettings({airSensitivityX: Number(e.target.value)})}
                    className="hw-slider w-full"
                  />
                </label>
                <label className="block space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">Y-axis gain</span>
                    <span className="font-mono tabular-nums">
                      {settings.airSensitivityY.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={2.0}
                    step={0.05}
                    value={settings.airSensitivityY}
                    onChange={(e) => onUpdateSettings({airSensitivityY: Number(e.target.value)})}
                    className="hw-slider w-full"
                  />
                </label>
              </div>

              <label className="block space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-sm font-medium">Touchpad sensitivity</span>
                  <span className="font-mono tabular-nums">
                    {settings.touchpadSensitivity.toFixed(2)}×
                  </span>
                </div>
                <input
                  type="range"
                  min={0.6}
                  max={3.0}
                  step={0.1}
                  value={settings.touchpadSensitivity}
                  onChange={(e) => onUpdateSettings({touchpadSensitivity: Number(e.target.value)})}
                  className="hw-slider w-full"
                />
              </label>

              <label className="block space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-sm font-medium">Touchpad acceleration</span>
                  <span className="font-mono tabular-nums">
                    {settings.touchpadAcceleration.toFixed(2)}×
                  </span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={2.5}
                  step={0.05}
                  value={settings.touchpadAcceleration}
                  onChange={(e) =>
                    onUpdateSettings({touchpadAcceleration: Number(e.target.value)})
                  }
                  className="hw-slider w-full"
                />
              </label>

              <label className="block space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-sm font-medium">Scroll speed</span>
                  <span className="font-mono tabular-nums">{settings.scrollSpeed.toFixed(1)}×</span>
                </div>
                <input
                  type="range"
                  min={0.4}
                  max={2.5}
                  step={0.1}
                  value={settings.scrollSpeed}
                  onChange={(e) => onUpdateSettings({scrollSpeed: Number(e.target.value)})}
                  className="hw-slider w-full"
                />
              </label>

              <div className="pt-2 space-y-1">
                <p className="text-xs font-semibold">Three-finger swipes</p>
                {([['swipe3Up', 'Up'], ['swipe3Down', 'Down'], ['swipe3Left', 'Left'], ['swipe3Right', 'Right']] as const).map(([key, label]) => (
                  <GestureRow
                    key={key}
                    label={`Swipe ${label.toLowerCase()}`}
                    value={settings[key]}
                    onChange={(value) => onUpdateSettings({[key]: value})}
                  />
                ))}
              </div>

              <div className="pt-2">
                <ToggleRow
                  label="Mouse buttons at the top"
                  description="Put Left and Right Click above the touchpad"
                  checked={settings.buttonsOnTop}
                  onChange={(buttonsOnTop) => onUpdateSettings({buttonsOnTop})}
                />
                <ToggleRow
                  label="Long-press drag"
                  description="Hold finger still for 380 ms on touchpad to start dragging"
                  checked={settings.longPressDrag}
                  onChange={(longPressDrag) => onUpdateSettings({longPressDrag})}
                />
                <ToggleRow
                  label="Natural scrolling"
                  description="Content moves in the same direction as your fingers"
                  checked={settings.naturalScroll}
                  onChange={(naturalScroll) => onUpdateSettings({naturalScroll})}
                />
              </div>
            </div>
          )}

          {section === 'keyboard' && (
            <div className="space-y-3">
              <div className="hw-panel rounded-xl p-3.5 sm:p-4">
                <div className="flex items-center justify-between gap-3 py-2.5 border-b border-[var(--border-hairline)]">
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-medium">Keyboard layout</div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Key legend ordering sent to receiver
                    </div>
                  </div>
                  <CompactSelect
                    value={settings.keyboardLayout}
                    options={KEYBOARD_LAYOUT_OPTIONS}
                    onChange={(keyboardLayout) => onUpdateSettings({keyboardLayout})}
                    ariaLabel="Keyboard layout"
                    size="sm"
                    mono
                  />
                </div>
                <ToggleRow
                  label="Show function row (F1–F12)"
                  checked={settings.fnRowVisible}
                  onChange={(fnRowVisible) => onUpdateSettings({fnRowVisible})}
                />
                <ToggleRow
                  label="Sticky modifiers"
                  description="Keep Ctrl/Alt/Meta latched until tapped again"
                  checked={settings.stickyModifiers}
                  onChange={(stickyModifiers) => onUpdateSettings({stickyModifiers})}
                />
                <ToggleRow
                  label="Key repeat on hold"
                  checked={settings.keyRepeatEnabled}
                  onChange={(keyRepeatEnabled) => onUpdateSettings({keyRepeatEnabled})}
                />
              </div>

              <div className="hw-panel rounded-xl p-3.5 sm:p-4 space-y-3">
                <div className="flex items-baseline justify-between">
                  <h2 className="text-xs font-medium text-[var(--text-secondary)]">
                    Control page shortcuts (up to 6)
                  </h2>
                  <span className="text-[11px] font-mono text-[var(--text-muted)]">
                    {settings.customShortcuts.length}/6
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {SAFE_SHORTCUTS.map((sc) => {
                    const active = settings.customShortcuts.includes(sc.id);
                    return (
                      <button
                        key={sc.id}
                        type="button"
                        onClick={() => toggleShortcut(sc.id)}
                        className={`min-h-[44px] px-3 rounded-xl text-left text-xs ${
                          active ? 'hw-cap-accent' : 'hw-cap'
                        }`}
                      >
                        <div className="font-medium truncate">{sc.label}</div>
                        <div
                          className={`text-[10px] font-mono truncate ${
                            active ? 'text-white/80' : 'text-[var(--text-muted)]'
                          }`}
                        >
                          {sc.combo}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {section === 'desktop' && (
            <div className="hw-panel rounded-xl p-3.5 sm:p-4 space-y-3.5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold">Paired Computer</h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    {hostInfo ? hostInfo.hostname : 'Not currently connected'}
                  </p>
                </div>
                <a
                  href="https://cursorh.vercel.app/#downloads"
                  target="_blank"
                  rel="noreferrer"
                  className="hw-cap min-h-[40px] px-3.5 rounded-lg text-xs font-medium whitespace-nowrap inline-flex items-center"
                >
                  Get desktop engine
                </a>
              </div>

              {hostInfo ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono">
                  <div className="hw-well rounded-xl p-3">
                    <div className="text-[10px] text-[var(--text-muted)]">Operating system</div>
                    <div className="mt-1">{hostInfo.platform}</div>
                  </div>
                  <div className="hw-well rounded-xl p-3">
                    <div className="text-[10px] text-[var(--text-muted)]">Architecture</div>
                    <div className="mt-1">{hostInfo.arch}</div>
                  </div>
                  <div className="hw-well rounded-xl p-3">
                    <div className="text-[10px] text-[var(--text-muted)]">Protocol version</div>
                    <div className="mt-1">{hostInfo.protocolVersion}</div>
                  </div>
                  <div className="hw-well rounded-xl p-3">
                    <div className="text-[10px] text-[var(--text-muted)]">Port</div>
                    <div className="mt-1 tabular-nums">{hostInfo.port}</div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[var(--text-muted)]">
                  Connect to a receiver to inspect its OS, architecture, and supported capabilities.
                </p>
              )}

              <div className="pt-2 border-t border-[var(--border-hairline)] text-xs text-[var(--text-muted)] space-y-1.5 leading-relaxed">
                <div className="font-medium text-[var(--text-secondary)]">
                  Native OS input requirements
                </div>
                <p>Windows: native desktop input through the operating-system input API.</p>
                <p>macOS: grant Accessibility permission when requested.</p>
                <p>Linux: current engine build targets X11; Wayland support is not guaranteed.</p>
              </div>
            </div>
          )}

          {section === 'security' && (
            <div className="hw-panel rounded-xl p-3.5 sm:p-4 space-y-3.5">
              <div>
                <h2 className="text-sm font-semibold">Session Security</h2>
                <p className="text-xs text-[var(--text-muted)] mt-0.5 leading-relaxed">
                  Every control connection requires a one-time cryptographically generated 6-digit
                  PIN, timing-safe token verification, monotonic sequence numbers for replay
                  protection, and per-socket rate limiting. Session tokens remain strictly in
                  memory and are never written to browser storage.
                </p>
              </div>
              <div className="text-xs space-y-1.5 hw-well rounded-xl p-4">
                <div>Command execution: Disabled (allowlisted safe inputs only)</div>
                <div>Stuck-input safety: Automatic release-all on disconnect or hide</div>
                <div>PIN attempts limit: 5 failed tries locks and requires PIN rotation</div>
              </div>
              <button
                type="button"
                onClick={onDisconnectAll}
                className="hw-cap min-h-[44px] px-4 rounded-xl text-xs font-medium text-[#2878f0]"
              >
                Disconnect &amp; Revoke Current Session
              </button>
            </div>
          )}

          {section === 'about' && (
            <div className="hw-panel rounded-xl p-3.5 sm:p-4 space-y-3.5 text-xs">
              <div>
                <div className="font-display text-lg font-bold tracking-[0.12em]">CURSORH</div>
                <p className="text-[var(--text-muted)] mt-0.5">
                  Your phone. Your PC. One seamless control system. · Protocol {PROTOCOL_VERSION}
                </p>
              </div>

              <div className="hw-well rounded-xl p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="font-medium">App version</div>
                    <div className="text-[var(--text-muted)] mt-0.5">Installed version: {appVersion}</div>
                  </div>
                  <button type="button" onClick={onCheckForUpdates} disabled={checkingForUpdates} className="min-h-[36px] px-3 rounded-lg bg-[#2878f0] text-white text-[11px] font-semibold disabled:opacity-60">
                    {checkingForUpdates ? 'Checking…' : 'Check for updates'}
                  </button>
                </div>
                <p className="text-[11px] text-[var(--text-muted)]" role="status" aria-live="polite">
                  {updateStatus === 'checking' ? 'Checking GitHub for the latest Android release…' : updateStatus === 'error' ? 'Could not check for updates. Check your internet connection and try again.' : updateAvailable ? `CURSORH ${updateAvailable.version} is available.` : 'You are using the latest available version.'}
                </p>
                {updateAvailable && <a href={updateAvailable.url} target="_blank" rel="noreferrer" className="inline-flex items-center justify-center min-h-[36px] px-3 rounded-lg border border-[#2878f0]/40 text-[#2878f0] font-semibold text-[11px]">Download update</a>}
              </div>

              <div className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
                <div className="font-medium text-[var(--text-secondary)]">
                  Runtime hardware capabilities ({capabilities.platformLabel})
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono text-[11px]">
                  {[
                    ['WebSocket', capabilities.webSocket],
                    ['Orientation', capabilities.deviceOrientation],
                    ['Motion', capabilities.deviceMotion],
                    ['Camera', capabilities.camera],
                    ['BarcodeDetector', capabilities.barcodeDetector],
                    ['Vibration', capabilities.vibration],
                    ['Secure Context', capabilities.secureContext],
                  ].map(([name, ok]) => (
                    <div
                      key={String(name)}
                      className="hw-well rounded-lg px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <span className="truncate">{String(name)}</span>
                      <span className={ok ? 'text-[#2878f0]' : 'text-[var(--text-muted)]'}>
                        {ok ? 'yes' : 'no'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <p className="text-[var(--text-muted)] leading-relaxed pt-2 border-t border-[var(--border-hairline)]">
                CURSORH Mobile pairs with the native desktop engine by scanning its one-time QR code.
                The desktop engine supports real mouse, keyboard, media keys, presentation shortcuts, numpad and macro input on Windows, macOS
                and Linux. Gamepad controls map to keyboard/mouse actions; native virtual-HID support is still in development.
                Power, display and system-setting controls are hidden until their native implementations are ready. Both devices must share a reachable local network.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function GestureRow({label, value, onChange}: {label: string; value: string; onChange: (v: GestureAction) => void}) {
  const custom = value.startsWith('combo:');
  return (
    <div className="flex items-center justify-between gap-3 text-xs py-1 flex-wrap">
      <span>{label}</span>
      <select
        aria-label={label}
        value={custom ? 'custom' : value}
        onChange={(e) => onChange((e.target.value === 'custom' ? 'combo:' : e.target.value) as GestureAction)}
        className="hw-well rounded-lg px-2 py-1.5 text-xs bg-[var(--surface-well)]"
      >
        <option value="none">Do nothing</option>
        <option value="mouse:right">Right click</option>
        <option value="mouse:middle">Middle click</option>
        <option value="mouse:double">Double click</option>
        {SAFE_SHORTCUTS.map((s) => (
          <option key={s.id} value={s.id}>{s.label}</option>
        ))}
        <option value="custom">My own keys…</option>
      </select>
      {custom && (
        <input
          aria-label={`${label} keys`}
          value={value.slice(6)}
          onChange={(e) => onChange(`combo:${e.target.value}`)}
          placeholder="e.g. ctrl+shift+esc"
          autoCapitalize="none"
          className="hw-well rounded-lg px-2 py-1.5 text-xs w-full"
        />
      )}
    </div>
  );
}
