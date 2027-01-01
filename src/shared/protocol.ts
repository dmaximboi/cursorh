export const PROTOCOL_VERSION = '1.0.0';

export type ConnectionState =
  | 'disconnected'
  | 'discovering'
  | 'pairing'
  | 'authenticating'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'failed'
  | 'permission_required'
  | 'unsupported';

export type TransportType = 'wifi_ws' | 'bluetooth_hid';

export type SurfaceId = 'home' | 'keyboard' | 'mouse' | 'cursor' | 'control' | 'ai';

export type ControlToolId =
  | 'media'
  | 'gamepad'
  | 'presentation'
  | 'numpad'
  | 'power'
  | 'macros'
  | 'display'
  | 'system'
  | 'deck';

export type MouseButton = 'left' | 'right' | 'middle';
export type MouseButtonAction = 'down' | 'up' | 'click' | 'dblclick';
export type MotionSource = 'touchpad' | 'air' | 'desk';
export type KeyAction = 'down' | 'up';

export type MediaCommand =
  | 'play_pause'
  | 'prev'
  | 'next'
  | 'stop'
  | 'vol_up'
  | 'vol_down'
  | 'mute';

export type GamepadControlId =
  | 'dpad_up'
  | 'dpad_down'
  | 'dpad_left'
  | 'dpad_right'
  | 'a'
  | 'b'
  | 'x'
  | 'y'
  | 'lb'
  | 'rb'
  | 'lt'
  | 'rt'
  | 'ls'
  | 'rs'
  | 'select'
  | 'start'
  | 'home'
  | 'left_stick'
  | 'right_stick';

export type PresentationCommand =
  | 'start'
  | 'end'
  | 'prev'
  | 'next'
  | 'black_screen'
  | 'white_screen'
  | 'laser_on'
  | 'laser_off'
  | 'laser_move';

export type PowerAction =
  | 'lock'
  | 'sleep'
  | 'hibernate'
  | 'sign_out'
  | 'restart'
  | 'shutdown'
  | 'cancel_scheduled';

export type DisplayAction =
  | 'brightness_set'
  | 'brightness_delta'
  | 'night_light_toggle'
  | 'display_mode'
  | 'rotate_orientation'
  | 'screenshot'
  | 'screen_off'
  | 'hdr_toggle';

export type DisplayMode = 'pc_only' | 'duplicate' | 'extend' | 'second_only';

export type SystemAction =
  | 'volume_set'
  | 'volume_mute'
  | 'mic_mute'
  | 'wifi_toggle'
  | 'bluetooth_toggle'
  | 'dnd_toggle'
  | 'airplane_toggle'
  | 'dark_mode_toggle'
  | 'task_manager'
  | 'settings_app'
  | 'file_explorer'
  | 'snipping_tool'
  | 'clipboard_history'
  | 'media_output';

export const SAFE_SHORTCUTS = [
  { id: 'task_view', label: 'Show all windows', combo: 'Win + Tab', keys: ['Meta'] },
  { id: 'show_desktop', label: 'Show desktop', combo: 'Win + D', keys: ['Meta'] },
  { id: 'minimize', label: 'Minimize window', combo: 'Win + Down', keys: ['Meta'] },
  { id: 'maximize', label: 'Maximize window', combo: 'Win + Up', keys: ['Meta'] },
  { id: 'copy', label: 'Copy', combo: 'Ctrl + C', keys: ['Control', 'c'] },
  { id: 'paste', label: 'Paste', combo: 'Ctrl + V', keys: ['Control', 'v'] },
  { id: 'cut', label: 'Cut', combo: 'Ctrl + X', keys: ['Control', 'x'] },
  { id: 'undo', label: 'Undo', combo: 'Ctrl + Z', keys: ['Control', 'z'] },
  { id: 'select_all', label: 'Select All', combo: 'Ctrl + A', keys: ['Control', 'a'] },
  { id: 'save', label: 'Save', combo: 'Ctrl + S', keys: ['Control', 's'] },
  { id: 'alt_tab', label: 'Switch Window', combo: 'Alt + Tab', keys: ['Alt', 'Tab'] },
  { id: 'alt_f4', label: 'Close Window', combo: 'Alt + F4', keys: ['Alt', 'F4'] },
  { id: 'present_start', label: 'Start Slides', combo: 'F5', keys: ['F5'] },
  { id: 'present_end', label: 'End Slides', combo: 'Esc', keys: ['Escape'] },
  { id: 'slide_prev', label: 'Previous Slide', combo: 'Left', keys: ['ArrowLeft'] },
  { id: 'slide_next', label: 'Next Slide', combo: 'Right', keys: ['ArrowRight'] },
  { id: 'black_screen', label: 'Black Screen', combo: 'B', keys: ['b'] },
  { id: 'fullscreen', label: 'Fullscreen', combo: 'F11', keys: ['F11'] },
  { id: 'find', label: 'Find', combo: 'Ctrl + F', keys: ['Control', 'f'] },
  { id: 'new_tab', label: 'New Tab', combo: 'Ctrl + T', keys: ['Control', 't'] },
  { id: 'refresh', label: 'Refresh', combo: 'Ctrl + R', keys: ['Control', 'r'] },
  { id: 'lock_screen', label: 'Lock Screen', combo: 'Win + L', keys: ['Meta', 'l'] },
] as const;

export type SafeShortcutId = (typeof SAFE_SHORTCUTS)[number]['id'];

export const ALLOWED_SHORTCUT_IDS: ReadonlySet<string> = new Set(
  SAFE_SHORTCUTS.map((s) => s.id),
);

export const ALLOWED_MEDIA_COMMANDS: ReadonlySet<string> = new Set<MediaCommand>([
  'play_pause',
  'prev',
  'next',
  'stop',
  'vol_up',
  'vol_down',
  'mute',
]);

export const ALLOWED_GAMEPAD_CONTROLS: ReadonlySet<string> = new Set<GamepadControlId>([
  'dpad_up',
  'dpad_down',
  'dpad_left',
  'dpad_right',
  'a',
  'b',
  'x',
  'y',
  'lb',
  'rb',
  'lt',
  'rt',
  'ls',
  'rs',
  'select',
  'start',
  'home',
  'left_stick',
  'right_stick',
]);

export const ALLOWED_PRESENTATION_COMMANDS: ReadonlySet<string> = new Set<PresentationCommand>([
  'start',
  'end',
  'prev',
  'next',
  'black_screen',
  'white_screen',
  'laser_on',
  'laser_off',
  'laser_move',
]);

export const ALLOWED_POWER_ACTIONS: ReadonlySet<string> = new Set<PowerAction>([
  'lock',
  'sleep',
  'hibernate',
  'sign_out',
  'restart',
  'shutdown',
  'cancel_scheduled',
]);

export const ALLOWED_DISPLAY_ACTIONS: ReadonlySet<string> = new Set<DisplayAction>([
  'brightness_set',
  'brightness_delta',
  'night_light_toggle',
  'display_mode',
  'rotate_orientation',
  'screenshot',
  'screen_off',
  'hdr_toggle',
]);

export const ALLOWED_DISPLAY_MODES: ReadonlySet<string> = new Set<DisplayMode>([
  'pc_only',
  'duplicate',
  'extend',
  'second_only',
]);

export const ALLOWED_SYSTEM_ACTIONS: ReadonlySet<string> = new Set<SystemAction>([
  'volume_set',
  'volume_mute',
  'mic_mute',
  'wifi_toggle',
  'bluetooth_toggle',
  'dnd_toggle',
  'airplane_toggle',
  'dark_mode_toggle',
  'task_manager',
  'settings_app',
  'file_explorer',
  'snipping_tool',
  'clipboard_history',
  'media_output',
]);

export interface ModifierState {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
}

export interface DeviceInfo {
  deviceId: string;
  name: string;
  platform: string;
  userAgent?: string;
}

export interface HostInfo {
  hostname: string;
  platform: string;
  release: string;
  arch: string;
  localIps: string[];
  protocolVersion: string;
  port: number;
}

export interface PairingCreateResponse {
  sessionId: string;
  hostToken: string;
  pin: string;
  nonce: string;
  expiresAt: number;
  hostInfo: HostInfo;
  qrPayload: string;
}

export interface PairingVerifyRequest {
  pin: string;
  deviceName: string;
  devicePlatform: string;
  sessionId?: string;
}

export interface PairingVerifyResponse {
  sessionId: string;
  deviceId: string;
  deviceToken: string;
  expiresAt: number;
  hostInfo: HostInfo;
}

export interface SavedDevice {
  id: string;
  sessionId: string;
  hostName: string;
  hostOs: string;
  endpointUrl: string;
  pairedAt: number;
  lastConnectedAt: number;
}

export type InputPayload =
  | { type: 'mouse_move'; dx: number; dy: number; source: MotionSource }
  | { type: 'mouse_button'; button: MouseButton; action: MouseButtonAction }
  | { type: 'mouse_scroll'; sx: number; sy: number }
  | { type: 'key_event'; code: string; key: string; action: KeyAction; modifiers: ModifierState }
  | { type: 'text_input'; text: string }
  | { type: 'media'; command: MediaCommand }
  | { type: 'shortcut'; id: SafeShortcutId }
  | {
      type: 'gamepad';
      control: GamepadControlId;
      action: 'down' | 'up' | 'axis';
      x?: number;
      y?: number;
      value?: number;
    }
  | { type: 'presentation'; command: PresentationCommand; x?: number; y?: number }
  | { type: 'power'; action: PowerAction; delaySec?: number }
  | { type: 'display'; action: DisplayAction; value?: number; mode?: DisplayMode }
  | { type: 'system'; action: SystemAction; value?: number }
  | { type: 'calibrate'; neutralAlpha: number; neutralBeta: number; neutralGamma: number }
  | { type: 'combo'; keys: string[] }
  | { type: 'release_all' };

export interface NowPlayingState {
  title: string;
  kind: 'audio' | 'video' | 'none';
  playing: boolean;
  muted: boolean;
  volume: number;
  thumbnailDataUrl: string | null;
}

export interface AiStep {
  n: number;
  ts: number;
  tool: string;
  summary: string;
  ok: boolean;
  detail: string;
}

export interface AiApproval {
  id: string;
  tool: string;
  summary: string;
  reason: string;
}

export interface AiQuestion {
  id: string;
  question: string;
}

export type AiProviderId = 'gemini' | 'openai' | 'deepseek' | 'anthropic';

export interface AiProviderInfo {
  id: AiProviderId;
  label: string;
  defaultModel: string;
  supportsVoice: boolean;
  models: Array<{id: string; label: string}>;
}

export interface AiKeyApproval {
  id: string;
  provider: AiProviderId | string;
  providerLabel: string;
  action: 'change' | 'delete';
  expiresAt: number;
}

export interface AiStateSnapshot {
  enabled: boolean;
  consentAccepted: boolean;
  hasKey: boolean;
  keysByProvider?: Record<string, boolean>;
  provider: string;
  providerLabel?: string;
  providers?: AiProviderInfo[];
  model: string;
  status: 'off' | 'idle' | 'running' | 'waiting_approval' | 'waiting_answer' | 'done' | 'stopped' | 'error' | string;
  running: boolean;
  task: string;
  stepCount: number;
  maxSteps: number;
  tokensUsed: number;
  lastMessage: string | null;
  steps: AiStep[];
  pendingApproval: AiApproval | null;
  pendingQuestion: AiQuestion | null;
  pendingKeyApproval?: AiKeyApproval | null;
  platformNotes?: string;
}

export type ClientEnvelope =
  | {
      v: string;
      type: 'auth';
      role: 'controller' | 'host';
      sessionId: string;
      token: string;
      deviceName?: string;
      devicePlatform?: string;
    }
  | { v: string; type: 'ping'; t: number }
  | { v: string; type: 'input'; seq: number; payload: InputPayload }
  | { v: string; type: 'media_state'; state: NowPlayingState }
  | { v: string; type: 'ai_status_get' }
  | { v: string; type: 'ai_task'; task: string }
  | { v: string; type: 'ai_stop' }
  | { v: string; type: 'ai_approve'; id: string; allow: boolean }
  | { v: string; type: 'ai_key_approve'; id: string; allow: boolean }
  | { v: string; type: 'ai_answer'; id: string; text: string }
  | { v: string; type: 'ai_voice'; mimeType: string; data: string }
  | { v: string; type: 'disconnect' };

export interface ForwardedInputEvent {
  seq: number;
  fromDeviceId: string;
  fromDeviceName: string;
  receivedAt: number;
  payload: InputPayload;
}

export interface ConnectedControllerSummary {
  deviceId: string;
  name: string;
  platform: string;
  connectedAt: number;
  lastSeq: number;
  heldKeys: string[];
  heldButtons: string[];
}

export type ServerEnvelope =
  | {
      v: string;
      type: 'auth_ok';
      role: 'controller' | 'host';
      sessionId: string;
      deviceId?: string;
      hostInfo: HostInfo;
      hostOnline?: boolean;
      nowPlaying?: NowPlayingState | null;
      controllers?: ConnectedControllerSummary[];
    }
  | { v: string; type: 'auth_error'; code: string; message: string }
  | { v: string; type: 'approval_wait' }
  | { v: string; type: 'busy'; message: string }
  | { v: string; type: 'pong'; t: number; serverTime: number }
  | { v: string; type: 'input_event'; event: ForwardedInputEvent }
  | { v: string; type: 'media_state'; state: NowPlayingState }
  | { v: string; type: 'ai_status'; state: AiStateSnapshot }
  | { v: string; type: 'ai_transcript'; text: string }
  | { v: string; type: 'ai_error'; message: string }
  | { v: string; type: 'controller_joined'; controller: ConnectedControllerSummary }
  | { v: string; type: 'controller_left'; deviceId: string; reason: string }
  | { v: string; type: 'host_status'; online: boolean }
  | { v: string; type: 'release_all'; reason: string }
  | { v: string; type: 'device_revoked'; deviceId: string; reason: string }
  | { v: string; type: 'error'; code: string; message: string };

export interface ActiveHostSessionSummary {
  sessionId: string;
  hostName: string;
  hostOs: string;
  online: boolean;
  expiresAt: number;
}
