import type {SafeShortcutId} from '../shared/protocol';
import type {SavedDevice, TransportType} from '../shared/protocol';

export type ThemeMode = 'dark' | 'light' | 'system';
export type KeyboardLayoutId = 'qwerty' | 'azerty' | 'qwertz';
export type MotionMode = 'air' | 'desk';
export type ButtonSize = 'compact' | 'standard' | 'large';
export type TransitionStyle = 'smooth' | 'instant';

export type GestureAction =
  | SafeShortcutId
  | 'none'
  | 'mouse:right'
  | 'mouse:middle'
  | 'mouse:double'
  | `combo:${string}`;

export interface CursorhSettings {
  // Connection
  preferredTransport: TransportType;
  autoReconnect: boolean;
  connectionTimeoutSec: number;
  sessionExpiryHours: number;

  // Interface
  theme: ThemeMode;
  haptics: boolean;
  soundFeedback: boolean;
  transitionStyle: TransitionStyle;
  swipeEnabled: boolean;
  buttonSize: ButtonSize;
  surfaceTexture: boolean;

  // Mouse
  motionMode: MotionMode;
  mouseCamera: boolean;
  airSensitivity: number;
  airSensitivityX: number;
  airSensitivityY: number;
  airSmoothing: number;
  airDeadZone: number;
  airInvertX: boolean;
  airInvertY: boolean;
  touchpadSensitivity: number;
  touchpadAcceleration: number;
  scrollSpeed: number;
  longPressDrag: boolean;
  autoTilt: boolean;
  landscapeSurface: 'keyboard' | 'control' | 'cursor';
  buttonsOnTop: boolean;
  swipe3Up: GestureAction;
  swipe3Down: GestureAction;
  swipe3Left: GestureAction;
  swipe3Right: GestureAction;
  naturalScroll: boolean;

  // Keyboard
  keyboardLayout: KeyboardLayoutId;
  keyboardCompact: boolean;
  keyRepeatEnabled: boolean;
  keyRepeatDelayMs: number;
  keyRepeatIntervalMs: number;
  fnRowVisible: boolean;
  stickyModifiers: boolean;

  // Control shortcuts
  customShortcuts: string[];

  // Last surface preference
  restoreLastSurface: boolean;
  lastSurface: 'home' | 'keyboard' | 'mouse' | 'cursor' | 'control' | 'ai';
}

export const DEFAULT_SETTINGS: CursorhSettings = {
  preferredTransport: 'wifi_ws',
  autoReconnect: true,
  connectionTimeoutSec: 10,
  sessionExpiryHours: 24,

  theme: 'dark',
  haptics: true,
  soundFeedback: false,
  transitionStyle: 'smooth',
  swipeEnabled: true,
  buttonSize: 'standard',
  surfaceTexture: true,

  motionMode: 'air',
  mouseCamera: false,
  airSensitivity: 1.4,
  airSensitivityX: 1.0,
  airSensitivityY: 1.0,
  airSmoothing: 0.35,
  airDeadZone: 0.12,
  airInvertX: false,
  airInvertY: false,
  touchpadSensitivity: 1.5,
  touchpadAcceleration: 1.25,
  scrollSpeed: 1.1,
  longPressDrag: true,
  autoTilt: true,
  landscapeSurface: 'keyboard',
  buttonsOnTop: false,
  swipe3Up: 'task_view',
  swipe3Down: 'show_desktop',
  swipe3Left: 'alt_tab',
  swipe3Right: 'alt_tab',
  naturalScroll: false,

  keyboardLayout: 'qwerty',
  keyboardCompact: false,
  keyRepeatEnabled: true,
  keyRepeatDelayMs: 420,
  keyRepeatIntervalMs: 60,
  fnRowVisible: true,
  stickyModifiers: true,

  customShortcuts: ['copy', 'paste', 'undo', 'save'],

  restoreLastSurface: false,
  lastSurface: 'home',
};

const SETTINGS_KEY = 'cursorh.settings.v1';
const SAVED_DEVICES_KEY = 'cursorh.saved_devices.v1';

export function loadSettings(): CursorhSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<CursorhSettings>;
    return {...DEFAULT_SETTINGS, ...parsed};
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: CursorhSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Storage quota or privacy mode; ignore safely.
  }
}

export function loadSavedDevices(): SavedDevice[] {
  try {
    const raw = localStorage.getItem(SAVED_DEVICES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSavedDevices(devices: SavedDevice[]): void {
  try {
    localStorage.setItem(SAVED_DEVICES_KEY, JSON.stringify(devices));
  } catch {
    // Ignore storage errors safely.
  }
}

export function applyTheme(theme: ThemeMode): void {
  const root = document.documentElement;
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const shouldDark = theme === 'dark' || (theme === 'system' && prefersDark);
  root.classList.toggle('dark', shouldDark);
}
