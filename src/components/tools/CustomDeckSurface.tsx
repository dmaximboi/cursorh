import {useEffect, useState} from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Keyboard,
  Layers,
  Lock,
  Monitor,
  Pencil,
  Play,
  Plus,
  Power,
  Presentation,
  SlidersHorizontal,
  Terminal,
  Trash2,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import type {
  DisplayAction,
  DisplayMode,
  InputPayload,
  MediaCommand,
  PowerAction,
  PresentationCommand,
  SafeShortcutId,
  SystemAction,
} from '../../shared/protocol';
import type {CursorhSettings} from '../../lib/settings';
import {
  createId,
  loadCustomDeck,
  loadMacros,
  saveCustomDeck,
  type CustomDeckState,
  type DeckAction,
  type DeckGridCols,
  type DeckIconId,
  type DeckTile,
} from '../../lib/deckStorage';
import {
  ACTION_KIND_OPTIONS,
  DISPLAY_MODE_OPTIONS,
  DISPLAY_OPTIONS,
  MEDIA_OPTIONS,
  POWER_OPTIONS,
  PRESENTATION_OPTIONS,
  SHORTCUT_OPTIONS,
  SYSTEM_OPTIONS,
  deckActionToPayload,
  describeDeckAction,
} from '../../lib/deckActions';
import {triggerHaptic, triggerMechanicalClick} from '../../lib/audioHaptics';
import {CompactSelect} from '../CompactSelect';

interface CustomDeckSurfaceProps {
  connected: boolean;
  settings: CursorhSettings;
  onSendInput: (payload: InputPayload) => boolean;
}

const ICON_MAP: Record<DeckIconId, React.ComponentType<{className?: string}>> = {
  zap: Zap,
  play: Play,
  volume: Volume2,
  monitor: Monitor,
  power: Power,
  lock: Lock,
  keyboard: Keyboard,
  layers: Layers,
  terminal: Terminal,
  sliders: SlidersHorizontal,
  camera: Camera,
  presentation: Presentation,
};

const ICON_OPTIONS: Array<{value: DeckIconId; label: string}> = [
  {value: 'zap', label: 'Bolt'},
  {value: 'play', label: 'Play'},
  {value: 'volume', label: 'Audio'},
  {value: 'monitor', label: 'Display'},
  {value: 'power', label: 'Power'},
  {value: 'lock', label: 'Lock'},
  {value: 'keyboard', label: 'Key'},
  {value: 'layers', label: 'Layers'},
  {value: 'terminal', label: 'Term'},
  {value: 'sliders', label: 'Sliders'},
  {value: 'camera', label: 'Camera'},
  {value: 'presentation', label: 'Slides'},
];

const COL_OPTIONS: Array<{value: `${DeckGridCols}`; label: string}> = [
  {value: '2', label: '2 cols'},
  {value: '3', label: '3 cols'},
  {value: '4', label: '4 cols'},
  {value: '5', label: '5 cols'},
];

const GRID_CLASS: Record<DeckGridCols, string> = {
  2: 'grid-cols-2',
  3: 'grid-cols-3',
  4: 'grid-cols-2 sm:grid-cols-4',
  5: 'grid-cols-2 sm:grid-cols-3 md:grid-cols-5',
};

export function CustomDeckSurface({
  connected,
  settings,
  onSendInput,
}: CustomDeckSurfaceProps) {
  const [deck, setDeck] = useState<CustomDeckState>(() => loadCustomDeck());
  const [macros] = useState(() => loadMacros());
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [runningTileId, setRunningTileId] = useState<string | null>(null);

  const [label, setLabel] = useState('');
  const [icon, setIcon] = useState<DeckIconId>('zap');
  const [accent, setAccent] = useState(false);
  const [kind, setKind] = useState<DeckAction['kind']>('shortcut');
  const [shortcutId, setShortcutId] = useState<SafeShortcutId>('copy');
  const [mediaCmd, setMediaCmd] = useState<MediaCommand>('play_pause');
  const [presCmd, setPresCmd] = useState<PresentationCommand>('next');
  const [powerAct, setPowerAct] = useState<PowerAction>('lock');
  const [displayAct, setDisplayAct] = useState<DisplayAction>('screenshot');
  const [displayMode, setDisplayMode] = useState<DisplayMode>('extend');
  const [systemAct, setSystemAct] = useState<SystemAction>('volume_mute');
  const [textValue, setTextValue] = useState('');
  const [macroId, setMacroId] = useState<string>(() => loadMacros()[0]?.id ?? '');

  useEffect(() => {
    saveCustomDeck(deck);
  }, [deck]);

  const macroOptions = macros.map((m) => ({value: m.id, label: m.name}));

  const handleAddTile = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanLabel = label.trim();
    if (!cleanLabel) return;

    let action: DeckAction | null = null;
    if (kind === 'shortcut') action = {kind: 'shortcut', id: shortcutId};
    else if (kind === 'media') action = {kind: 'media', command: mediaCmd};
    else if (kind === 'presentation') action = {kind: 'presentation', command: presCmd};
    else if (kind === 'power') action = {kind: 'power', action: powerAct};
    else if (kind === 'display') {
      action =
        displayAct === 'display_mode'
          ? {kind: 'display', action: displayAct, mode: displayMode}
          : {kind: 'display', action: displayAct};
    } else if (kind === 'system') action = {kind: 'system', action: systemAct};
    else if (kind === 'text_input') {
      if (!textValue.trim()) return;
      action = {kind: 'text_input', text: textValue.trim().slice(0, 128)};
    } else if (kind === 'macro') {
      if (!macroId) return;
      action = {kind: 'macro', macroId};
    }
    if (!action) return;

    const tile: DeckTile = {
      id: createId('tile'),
      label: cleanLabel.slice(0, 24),
      icon,
      accent,
      action,
    };
    setDeck((prev) => ({...prev, tiles: [...prev.tiles, tile]}));
    setLabel('');
    setTextValue('');
    setAccent(false);
    setAdding(false);
  };

  const triggerTile = async (tile: DeckTile) => {
    if (editing || ['power', 'display', 'system'].includes(tile.action.kind)) return;
    triggerHaptic(settings.haptics, 9);
    triggerMechanicalClick(settings.soundFeedback, 1.05);

    if (tile.action.kind === 'macro') {
      const targetMacroId = tile.action.macroId;
      const targetMacro = loadMacros().find((m) => m.id === targetMacroId);
      if (!targetMacro) return;
      setRunningTileId(tile.id);
      for (const step of targetMacro.steps) {
        if (['power', 'display', 'system'].includes(step.action.kind)) continue;
        onSendInput(deckActionToPayload(step.action));
        if (step.delayMs > 0) {
          await new Promise((res) => window.setTimeout(res, Math.min(2000, step.delayMs)));
        }
      }
      setRunningTileId(null);
      return;
    }

    onSendInput(deckActionToPayload(tile.action));
  };

  const moveTile = (index: number, delta: -1 | 1) => {
    setDeck((prev) => {
      const next = [...prev.tiles];
      const target = index + delta;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return {...prev, tiles: next};
    });
  };

  return (
    <div className="h-full w-full overflow-y-auto px-3 sm:px-5 py-2 sm:py-3 max-w-4xl mx-auto">
      <div className="space-y-3">
        {/* Compact Deck Controls */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-xs sm:text-sm font-semibold">Custom Hardware Deck</h2>
            <p className="text-[11px] text-[var(--text-muted)]">
              {deck.tiles.length} tiles · {connected ? 'Live' : 'Offline'}
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            <CompactSelect
              value={`${deck.cols}`}
              options={COL_OPTIONS}
              onChange={(v) => setDeck((prev) => ({...prev, cols: Number(v) as DeckGridCols}))}
              ariaLabel="Deck columns"
              size="xs"
            />
            <button
              type="button"
              onClick={() => setEditing((e) => !e)}
              className={`${editing ? 'hw-cap-accent' : 'hw-cap'} h-7 px-2.5 rounded-md text-[10px] font-medium inline-flex items-center gap-1`}
            >
              <Pencil className="w-3 h-3" />
              Edit
            </button>
            <button
              type="button"
              onClick={() => setAdding((v) => !v)}
              className={`${adding ? 'hw-cap' : 'hw-cap-accent'} h-7 px-2.5 rounded-md text-[10px] font-medium inline-flex items-center gap-1`}
            >
              {adding ? <X className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
              {adding ? 'Close' : 'Add Tile'}
            </button>
          </div>
        </div>

        {/* Add Tile Form */}
        {adding && (
          <form onSubmit={handleAddTile} className="hw-panel rounded-xl p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                maxLength={24}
                placeholder="Tile label..."
                className="hw-well flex-1 min-w-[130px] h-8 px-2.5 rounded-lg text-xs outline-none focus:border-[#e0632a]"
              />
              <CompactSelect
                value={icon}
                options={ICON_OPTIONS}
                onChange={setIcon}
                ariaLabel="Tile icon"
                size="sm"
              />
              <button
                type="button"
                onClick={() => setAccent((a) => !a)}
                className={`${accent ? 'hw-cap-accent' : 'hw-cap'} h-8 px-2.5 rounded-lg text-[11px] font-medium`}
              >
                Accent
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <CompactSelect
                value={kind}
                options={ACTION_KIND_OPTIONS}
                onChange={setKind}
                ariaLabel="Action type"
                size="sm"
                align="left"
              />

              {kind === 'shortcut' && (
                <CompactSelect value={shortcutId} options={SHORTCUT_OPTIONS} onChange={setShortcutId} ariaLabel="Shortcut" size="sm" align="left" />
              )}
              {kind === 'media' && (
                <CompactSelect value={mediaCmd} options={MEDIA_OPTIONS} onChange={setMediaCmd} ariaLabel="Media" size="sm" align="left" />
              )}
              {kind === 'presentation' && (
                <CompactSelect value={presCmd} options={PRESENTATION_OPTIONS} onChange={setPresCmd} ariaLabel="Slides" size="sm" align="left" />
              )}
              {kind === 'power' && (
                <CompactSelect value={powerAct} options={POWER_OPTIONS} onChange={setPowerAct} ariaLabel="Power" size="sm" align="left" />
              )}
              {kind === 'display' && (
                <>
                  <CompactSelect value={displayAct} options={DISPLAY_OPTIONS} onChange={setDisplayAct} ariaLabel="Display" size="sm" align="left" />
                  {displayAct === 'display_mode' && (
                    <CompactSelect value={displayMode} options={DISPLAY_MODE_OPTIONS} onChange={setDisplayMode} ariaLabel="Display mode" size="sm" align="left" />
                  )}
                </>
              )}
              {kind === 'system' && (
                <CompactSelect value={systemAct} options={SYSTEM_OPTIONS} onChange={setSystemAct} ariaLabel="System" size="sm" align="left" />
              )}
              {kind === 'text_input' && (
                <input
                  type="text"
                  value={textValue}
                  onChange={(e) => setTextValue(e.target.value)}
                  maxLength={128}
                  placeholder="Text to send..."
                  className="hw-well flex-1 min-w-[120px] h-8 px-2.5 rounded-lg text-xs outline-none"
                />
              )}
              {kind === 'macro' &&
                (macroOptions.length > 0 ? (
                  <CompactSelect value={macroId} options={macroOptions} onChange={setMacroId} ariaLabel="Macro" size="sm" align="left" />
                ) : (
                  <span className="text-[11px] text-[var(--text-muted)]">
                    Create a macro in Macros first
                  </span>
                ))}

              <button
                type="submit"
                disabled={!label.trim() || (kind === 'macro' && !macroId)}
                className="hw-cap-accent h-8 px-3.5 rounded-lg text-xs font-semibold ml-auto disabled:opacity-50"
              >
                Add
              </button>
            </div>
          </form>
        )}

        {/* Programmable Hardware Grid */}
        {deck.tiles.length === 0 ? (
          <div className="hw-panel rounded-xl p-6 text-center space-y-2">
            <p className="text-xs text-[var(--text-secondary)]">Your hardware deck is empty.</p>
            <p className="text-[11px] text-[var(--text-muted)]">
              Add shortcuts, media, presentation controls, text actions or macros to build your own hardware deck.
            </p>
          </div>
        ) : (
          <div className={`grid ${GRID_CLASS[deck.cols]} gap-2.5`}>
            {deck.tiles.map((tile, idx) => {
              const Icon = ICON_MAP[tile.icon] ?? Zap;
              const isRunning = runningTileId === tile.id;
              const unsupported = ['power', 'display', 'system'].includes(tile.action.kind);
              return (
                <div
                  key={tile.id}
                  className={`${
                    unsupported ? 'hw-cap opacity-45' : tile.accent || isRunning ? 'hw-cap-accent' : 'hw-cap'
                  } rounded-xl p-3 flex flex-col justify-between gap-2 min-h-[96px]`}
                >
                  <button
                    type="button"
                    onClick={() => void triggerTile(tile)}
                    disabled={unsupported}
                    title={unsupported ? 'This action is not supported by the current desktop engine.' : undefined}
                    className="w-full flex-1 flex flex-col items-start justify-between text-left gap-2"
                  >
                    <Icon className="w-5 h-5" />
                    <div className="w-full min-w-0">
                      <div className="text-xs font-semibold truncate">{tile.label}</div>
                      <div
                        className={`text-[10px] font-mono truncate ${
                          tile.accent || isRunning ? 'text-white/75' : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {unsupported ? 'Not available in this engine build' : describeDeckAction(tile.action, macros)}
                      </div>
                    </div>
                  </button>

                  {editing && (
                    <div className="flex items-center justify-between pt-1.5 border-t border-current/15">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveTile(idx, -1)}
                          aria-label="Move left"
                          disabled={idx === 0}
                          className="p-0.5 disabled:opacity-35"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveTile(idx, 1)}
                          aria-label="Move right"
                          disabled={idx === deck.tiles.length - 1}
                          className="p-0.5 disabled:opacity-35"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setDeck((prev) => ({
                            ...prev,
                            tiles: prev.tiles.filter((t) => t.id !== tile.id),
                          }))
                        }
                        aria-label={`Delete ${tile.label}`}
                        className="p-0.5 hover:text-[#e0632a]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
