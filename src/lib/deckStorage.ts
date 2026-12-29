import type {
  DisplayAction,
  DisplayMode,
  MediaCommand,
  PowerAction,
  PresentationCommand,
  SafeShortcutId,
  SystemAction,
} from '../shared/protocol';

export type DeckAction =
  | {kind: 'shortcut'; id: SafeShortcutId}
  | {kind: 'media'; command: MediaCommand}
  | {kind: 'presentation'; command: PresentationCommand}
  | {kind: 'power'; action: PowerAction}
  | {kind: 'display'; action: DisplayAction; mode?: DisplayMode; value?: number}
  | {kind: 'system'; action: SystemAction; value?: number}
  | {kind: 'text_input'; text: string}
  | {kind: 'macro'; macroId: string};

export interface MacroStep {
  id: string;
  delayMs: number;
  action: Exclude<DeckAction, {kind: 'macro'}>;
}

export interface SavedMacro {
  id: string;
  name: string;
  accent: boolean;
  steps: MacroStep[];
  createdAt: number;
}

export type DeckIconId =
  | 'zap'
  | 'play'
  | 'volume'
  | 'monitor'
  | 'power'
  | 'lock'
  | 'keyboard'
  | 'layers'
  | 'terminal'
  | 'sliders'
  | 'camera'
  | 'presentation';

export interface DeckTile {
  id: string;
  label: string;
  icon: DeckIconId;
  accent: boolean;
  action: DeckAction;
}

export type DeckGridCols = 2 | 3 | 4 | 5;

export interface CustomDeckState {
  cols: DeckGridCols;
  tiles: DeckTile[];
}

const MACROS_KEY = 'cursorh.macros.v1';
const DECK_KEY = 'cursorh.custom_deck.v1';
const PRESENTATION_NOTES_KEY = 'cursorh.presentation_notes.v1';

export function loadMacros(): SavedMacro[] {
  try {
    const raw = localStorage.getItem(MACROS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveMacros(macros: SavedMacro[]): void {
  try {
    localStorage.setItem(MACROS_KEY, JSON.stringify(macros));
  } catch {
    // Ignore storage quota errors safely.
  }
}

export function loadCustomDeck(): CustomDeckState {
  try {
    const raw = localStorage.getItem(DECK_KEY);
    if (!raw) return {cols: 4, tiles: []};
    const parsed = JSON.parse(raw) as Partial<CustomDeckState>;
    const cols = parsed.cols === 2 || parsed.cols === 3 || parsed.cols === 4 || parsed.cols === 5 ? parsed.cols : 4;
    const tiles = Array.isArray(parsed.tiles) ? parsed.tiles : [];
    return {cols, tiles};
  } catch {
    return {cols: 4, tiles: []};
  }
}

export function saveCustomDeck(deck: CustomDeckState): void {
  try {
    localStorage.setItem(DECK_KEY, JSON.stringify(deck));
  } catch {
    // Ignore storage quota errors safely.
  }
}

export function loadPresentationNotes(): string {
  try {
    return localStorage.getItem(PRESENTATION_NOTES_KEY) ?? '';
  } catch {
    return '';
  }
}

export function savePresentationNotes(notes: string): void {
  try {
    localStorage.setItem(PRESENTATION_NOTES_KEY, notes);
  } catch {
    // Ignore storage quota errors safely.
  }
}

export function createId(prefix: string): string {
  const rand = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${rand}`;
}
