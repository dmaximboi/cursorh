import {useEffect, useRef, useState} from 'react';
import {Play, Plus, Square, Trash2, X} from 'lucide-react';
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
  loadMacros,
  saveMacros,
  type DeckAction,
  type MacroStep,
  type SavedMacro,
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

interface MacroPadSurfaceProps {
  connected: boolean;
  settings: CursorhSettings;
  onSendInput: (payload: InputPayload) => boolean;
}

type StepKind = Exclude<DeckAction['kind'], 'macro'>;

const STEP_KIND_OPTIONS = ACTION_KIND_OPTIONS.filter((o) => o.value !== 'macro') as Array<{
  value: StepKind;
  label: string;
}>;

export function MacroPadSurface({
  connected,
  settings,
  onSendInput,
}: MacroPadSurfaceProps) {
  const [macros, setMacros] = useState<SavedMacro[]>(() => loadMacros());
  const [runningId, setRunningId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const [name, setName] = useState('');
  const [accent, setAccent] = useState(false);
  const [steps, setSteps] = useState<MacroStep[]>([]);

  const [stepKind, setStepKind] = useState<StepKind>('shortcut');
  const [shortcutId, setShortcutId] = useState<SafeShortcutId>('copy');
  const [mediaCmd, setMediaCmd] = useState<MediaCommand>('play_pause');
  const [presCmd, setPresCmd] = useState<PresentationCommand>('next');
  const [powerAct, setPowerAct] = useState<PowerAction>('lock');
  const [displayAct, setDisplayAct] = useState<DisplayAction>('screenshot');
  const [displayMode, setDisplayMode] = useState<DisplayMode>('extend');
  const [systemAct, setSystemAct] = useState<SystemAction>('volume_mute');
  const [textValue, setTextValue] = useState('');
  const [delayMs, setDelayMs] = useState(120);

  const cancelRef = useRef(false);

  useEffect(() => {
    saveMacros(macros);
  }, [macros]);

  useEffect(() => {
    return () => {
      cancelRef.current = true;
    };
  }, []);

  const buildCurrentStepAction = (): Exclude<DeckAction, {kind: 'macro'}> | null => {
    switch (stepKind) {
      case 'shortcut':
        return {kind: 'shortcut', id: shortcutId};
      case 'media':
        return {kind: 'media', command: mediaCmd};
      case 'presentation':
        return {kind: 'presentation', command: presCmd};
      case 'power':
        return {kind: 'power', action: powerAct};
      case 'display':
        return displayAct === 'display_mode'
          ? {kind: 'display', action: displayAct, mode: displayMode}
          : {kind: 'display', action: displayAct};
      case 'system':
        return {kind: 'system', action: systemAct};
      case 'text_input': {
        const t = textValue.trim();
        if (!t) return null;
        return {kind: 'text_input', text: t.slice(0, 128)};
      }
    }
  };

  const handleAddStep = () => {
    const action = buildCurrentStepAction();
    if (!action || steps.length >= 16) return;
    setSteps((prev) => [
      ...prev,
      {
        id: createId('st'),
        delayMs: Math.max(0, Math.min(2000, delayMs)),
        action,
      },
    ]);
    if (stepKind === 'text_input') setTextValue('');
  };

  const handleSaveMacro = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || steps.length === 0) return;
    const next: SavedMacro = {
      id: createId('mac'),
      name: trimmed.slice(0, 32),
      accent,
      steps,
      createdAt: Date.now(),
    };
    setMacros((prev) => [next, ...prev]);
    setName('');
    setAccent(false);
    setSteps([]);
    setCreating(false);
  };

  const runMacro = async (macro: SavedMacro) => {
    if (runningId) {
      cancelRef.current = true;
      setRunningId(null);
      return;
    }
    triggerHaptic(settings.haptics, 10);
    triggerMechanicalClick(settings.soundFeedback, 1.05);
    cancelRef.current = false;
    setRunningId(macro.id);

    for (const step of macro.steps) {
      if (cancelRef.current) break;
      onSendInput(deckActionToPayload(step.action));
      if (step.delayMs > 0) {
        await new Promise((res) => window.setTimeout(res, Math.min(2000, step.delayMs)));
      }
    }
    setRunningId(null);
  };

  return (
    <div className="h-full w-full overflow-y-auto px-3 sm:px-5 py-2 sm:py-3 max-w-4xl mx-auto">
      <div className="space-y-3">
        {/* Header Bar */}
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xs sm:text-sm font-semibold">Macro Pad</h2>
            <p className="text-[11px] text-[var(--text-muted)]">
              {macros.length} saved · {connected ? 'Live' : 'Offline'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className={`${creating ? 'hw-cap' : 'hw-cap-accent'} h-8 px-3 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap`}
          >
            {creating ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            {creating ? 'Close' : 'New Macro'}
          </button>
        </div>

        {/* Inline Macro Builder */}
        {creating && (
          <form onSubmit={handleSaveMacro} className="hw-panel rounded-xl p-3.5 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={32}
                placeholder="Macro name..."
                className="hw-well flex-1 min-w-[140px] h-9 px-3 rounded-lg text-xs outline-none focus:border-[#e0632a]"
              />
              <button
                type="button"
                onClick={() => setAccent((a) => !a)}
                className={`${accent ? 'hw-cap-accent' : 'hw-cap'} h-9 px-3 rounded-lg text-[11px] font-medium`}
              >
                Accent
              </button>
            </div>

            {/* Add Step Controls */}
            <div className="hw-well rounded-xl p-2.5 space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <CompactSelect
                  value={stepKind}
                  options={STEP_KIND_OPTIONS}
                  onChange={setStepKind}
                  ariaLabel="Step type"
                  size="sm"
                  align="left"
                />

                {stepKind === 'shortcut' && (
                  <CompactSelect
                    value={shortcutId}
                    options={SHORTCUT_OPTIONS}
                    onChange={setShortcutId}
                    ariaLabel="Shortcut"
                    size="sm"
                    align="left"
                  />
                )}
                {stepKind === 'media' && (
                  <CompactSelect
                    value={mediaCmd}
                    options={MEDIA_OPTIONS}
                    onChange={setMediaCmd}
                    ariaLabel="Media command"
                    size="sm"
                    align="left"
                  />
                )}
                {stepKind === 'presentation' && (
                  <CompactSelect
                    value={presCmd}
                    options={PRESENTATION_OPTIONS}
                    onChange={setPresCmd}
                    ariaLabel="Slide command"
                    size="sm"
                    align="left"
                  />
                )}
                {stepKind === 'power' && (
                  <CompactSelect
                    value={powerAct}
                    options={POWER_OPTIONS}
                    onChange={setPowerAct}
                    ariaLabel="Power action"
                    size="sm"
                    align="left"
                  />
                )}
                {stepKind === 'display' && (
                  <>
                    <CompactSelect
                      value={displayAct}
                      options={DISPLAY_OPTIONS}
                      onChange={setDisplayAct}
                      ariaLabel="Display action"
                      size="sm"
                      align="left"
                    />
                    {displayAct === 'display_mode' && (
                      <CompactSelect
                        value={displayMode}
                        options={DISPLAY_MODE_OPTIONS}
                        onChange={setDisplayMode}
                        ariaLabel="Display mode"
                        size="sm"
                        align="left"
                      />
                    )}
                  </>
                )}
                {stepKind === 'system' && (
                  <CompactSelect
                    value={systemAct}
                    options={SYSTEM_OPTIONS}
                    onChange={setSystemAct}
                    ariaLabel="System action"
                    size="sm"
                    align="left"
                  />
                )}
                {stepKind === 'text_input' && (
                  <input
                    type="text"
                    value={textValue}
                    onChange={(e) => setTextValue(e.target.value)}
                    maxLength={128}
                    placeholder="Text to type..."
                    className="bg-[var(--surface-cap)] border border-[var(--border-hairline)] flex-1 min-w-[120px] h-8 px-2.5 rounded-lg text-xs outline-none"
                  />
                )}

                <input
                  type="number"
                  min={0}
                  max={2000}
                  step={20}
                  value={delayMs}
                  onChange={(e) => setDelayMs(Number(e.target.value) || 0)}
                  aria-label="Delay in milliseconds"
                  className="bg-[var(--surface-cap)] border border-[var(--border-hairline)] w-18 h-8 px-2 rounded-lg font-mono text-[11px] tabular-nums outline-none"
                />
                <span className="text-[10px] text-[var(--text-muted)]">ms</span>

                <button
                  type="button"
                  onClick={handleAddStep}
                  className="hw-cap h-8 px-2.5 rounded-lg text-[11px] font-medium ml-auto"
                >
                  + Step
                </button>
              </div>

              {steps.length > 0 && (
                <div className="space-y-1 pt-1.5 border-t border-[var(--border-hairline)]">
                  {steps.map((s, idx) => (
                    <div key={s.id} className="flex items-center justify-between gap-2 text-[11px] font-mono">
                      <span className="truncate">
                        {idx + 1}. {describeDeckAction(s.action)} · {s.delayMs}ms
                      </span>
                      <button
                        type="button"
                        onClick={() => setSteps((prev) => prev.filter((item) => item.id !== s.id))}
                        aria-label="Remove step"
                        className="text-[var(--text-muted)] hover:text-[#e0632a]"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="submit"
                disabled={!name.trim() || steps.length === 0}
                className="hw-cap-accent h-9 px-4 rounded-lg text-xs font-semibold disabled:opacity-45"
              >
                Save Macro
              </button>
            </div>
          </form>
        )}

        {/* Saved Macros Grid */}
        {macros.length === 0 ? (
          <div className="hw-panel rounded-xl p-6 text-center space-y-2">
            <p className="text-xs text-[var(--text-secondary)]">No macros created yet.</p>
            <p className="text-[11px] text-[var(--text-muted)]">
              Chain allowlisted shortcuts, media, display, system, or text steps into a single button.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
            {macros.map((macro) => {
              const active = runningId === macro.id;
              return (
                <div
                  key={macro.id}
                  className={`${
                    active || macro.accent ? 'hw-cap-accent' : 'hw-cap'
                  } rounded-xl p-3 flex flex-col justify-between gap-2 min-h-[92px]`}
                >
                  <div className="flex items-start justify-between gap-1">
                    <span className="text-xs font-semibold leading-tight truncate">
                      {macro.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => setMacros((prev) => prev.filter((m) => m.id !== macro.id))}
                      aria-label={`Delete ${macro.name}`}
                      className={`${
                        active || macro.accent
                          ? 'text-white/75 hover:text-white'
                          : 'text-[var(--text-muted)] hover:text-[#e0632a]'
                      } shrink-0`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => void runMacro(macro)}
                    className="flex items-center justify-between gap-2 pt-2 border-t border-current/15 text-[10px] font-mono"
                  >
                    <span>{active ? 'Stop' : `${macro.steps.length} steps`}</span>
                    {active ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
