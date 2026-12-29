import {
  SAFE_SHORTCUTS,
  type DisplayAction,
  type DisplayMode,
  type InputPayload,
  type MediaCommand,
  type PowerAction,
  type PresentationCommand,
  type SafeShortcutId,
  type SystemAction,
} from '../shared/protocol';
import type {DeckAction, SavedMacro} from './deckStorage';

export const ACTION_KIND_OPTIONS: Array<{value: DeckAction['kind']; label: string}> = [
  {value: 'shortcut', label: 'Shortcut'},
  {value: 'media', label: 'Media'},
  {value: 'presentation', label: 'Slides'},
  {value: 'display', label: 'Display'},
  {value: 'system', label: 'System'},
  {value: 'power', label: 'Power'},
  {value: 'text_input', label: 'Text'},
  {value: 'macro', label: 'Macro'},
];

export const MEDIA_OPTIONS: Array<{value: MediaCommand; label: string}> = [
  {value: 'play_pause', label: 'Play / Pause'},
  {value: 'next', label: 'Next Track'},
  {value: 'prev', label: 'Previous Track'},
  {value: 'stop', label: 'Stop'},
  {value: 'vol_up', label: 'Volume Up'},
  {value: 'vol_down', label: 'Volume Down'},
  {value: 'mute', label: 'Mute'},
];

export const PRESENTATION_OPTIONS: Array<{value: PresentationCommand; label: string}> = [
  {value: 'next', label: 'Next Slide'},
  {value: 'prev', label: 'Previous Slide'},
  {value: 'start', label: 'Start Slides'},
  {value: 'end', label: 'End Slides'},
  {value: 'black_screen', label: 'Black Screen'},
  {value: 'white_screen', label: 'White Screen'},
];

export const POWER_OPTIONS: Array<{value: PowerAction; label: string}> = [
  {value: 'lock', label: 'Lock'},
  {value: 'sleep', label: 'Sleep'},
  {value: 'hibernate', label: 'Hibernate'},
  {value: 'sign_out', label: 'Sign Out'},
  {value: 'restart', label: 'Restart'},
  {value: 'shutdown', label: 'Shut Down'},
];

export const DISPLAY_OPTIONS: Array<{value: DisplayAction; label: string}> = [
  {value: 'screenshot', label: 'Screenshot'},
  {value: 'night_light_toggle', label: 'Night Light'},
  {value: 'hdr_toggle', label: 'HDR Toggle'},
  {value: 'rotate_orientation', label: 'Rotate Screen'},
  {value: 'screen_off', label: 'Screen Off'},
  {value: 'display_mode', label: 'Projection Mode'},
];

export const DISPLAY_MODE_OPTIONS: Array<{value: DisplayMode; label: string}> = [
  {value: 'pc_only', label: 'PC Only'},
  {value: 'duplicate', label: 'Duplicate'},
  {value: 'extend', label: 'Extend'},
  {value: 'second_only', label: 'Second Only'},
];

export const SYSTEM_OPTIONS: Array<{value: SystemAction; label: string}> = [
  {value: 'volume_mute', label: 'Mute Audio'},
  {value: 'mic_mute', label: 'Mic Mute'},
  {value: 'wifi_toggle', label: 'Wi-Fi Toggle'},
  {value: 'bluetooth_toggle', label: 'Bluetooth Toggle'},
  {value: 'dnd_toggle', label: 'Do Not Disturb'},
  {value: 'airplane_toggle', label: 'Airplane Mode'},
  {value: 'dark_mode_toggle', label: 'Dark Mode'},
  {value: 'task_manager', label: 'Task Manager'},
  {value: 'settings_app', label: 'OS Settings'},
  {value: 'file_explorer', label: 'File Explorer'},
  {value: 'snipping_tool', label: 'Snipping Tool'},
  {value: 'clipboard_history', label: 'Clipboard'},
  {value: 'media_output', label: 'Audio Output'},
];

export const SHORTCUT_OPTIONS: Array<{value: SafeShortcutId; label: string}> = SAFE_SHORTCUTS.map(
  (s) => ({value: s.id, label: `${s.label} (${s.combo})`}),
);

export function describeDeckAction(action: DeckAction, macros: SavedMacro[] = []): string {
  switch (action.kind) {
    case 'shortcut': {
      const s = SAFE_SHORTCUTS.find((item) => item.id === action.id);
      return s ? s.combo : action.id;
    }
    case 'media':
      return MEDIA_OPTIONS.find((m) => m.value === action.command)?.label ?? action.command;
    case 'presentation':
      return PRESENTATION_OPTIONS.find((p) => p.value === action.command)?.label ?? action.command;
    case 'power':
      return `Power: ${POWER_OPTIONS.find((p) => p.value === action.action)?.label ?? action.action}`;
    case 'display':
      return action.mode
        ? `Display: ${action.mode.replace('_', ' ')}`
        : DISPLAY_OPTIONS.find((d) => d.value === action.action)?.label ?? action.action;
    case 'system':
      return SYSTEM_OPTIONS.find((s) => s.value === action.action)?.label ?? action.action;
    case 'text_input':
      return `Text: "${action.text.slice(0, 18)}"`;
    case 'macro': {
      const m = macros.find((item) => item.id === action.macroId);
      return m ? `Macro: ${m.name}` : 'Missing macro';
    }
  }
}

export function deckActionToPayload(action: Exclude<DeckAction, {kind: 'macro'}>): InputPayload {
  switch (action.kind) {
    case 'shortcut':
      return {type: 'shortcut', id: action.id};
    case 'media':
      return {type: 'media', command: action.command};
    case 'presentation':
      return {type: 'presentation', command: action.command};
    case 'power':
      return {type: 'power', action: action.action, delaySec: 0};
    case 'display':
      return {
        type: 'display',
        action: action.action,
        ...(action.mode ? {mode: action.mode} : {}),
        ...(action.value !== undefined ? {value: action.value} : {}),
      };
    case 'system':
      return {
        type: 'system',
        action: action.action,
        ...(action.value !== undefined ? {value: action.value} : {}),
      };
    case 'text_input':
      return {type: 'text_input', text: action.text};
  }
}
