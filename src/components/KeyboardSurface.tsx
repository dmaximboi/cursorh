import {useCallback, useEffect, useRef, useState} from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CornerDownLeft,
  Delete,
  RotateCw,
  Send,
  ShieldAlert,
  Type,
  Zap,
} from 'lucide-react';
import {
  SAFE_SHORTCUTS,
  type InputPayload,
  type ModifierState,
  type SafeShortcutId,
} from '../shared/protocol';
import type {CursorhSettings, KeyboardLayoutId} from '../lib/settings';
import {triggerHaptic, triggerMechanicalClick} from '../lib/audioHaptics';
import {CompactSelect} from './CompactSelect';

interface KeyboardSurfaceProps {
  connected: boolean;
  isActive: boolean;
  settings: CursorhSettings;
  onUpdateSettings: (patch: Partial<CursorhSettings>) => void;
  onSendInput: (payload: InputPayload) => boolean;
  onReleaseAll: () => void;
}

interface KeyDef {
  code: string;
  label: string;
  shiftLabel?: string;
  keyValue: string;
  shiftKeyValue?: string;
  kind?: 'char' | 'mod' | 'fn' | 'action' | 'space';
}

const LAYOUT_ALPHA: Record<KeyboardLayoutId, [string[], string[], string[]]> = {
  qwerty: [
    ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
    ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
    ['z', 'x', 'c', 'v', 'b', 'n', 'm'],
  ],
  azerty: [
    ['a', 'z', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
    ['q', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'm'],
    ['w', 'x', 'c', 'v', 'b', 'n'],
  ],
  qwertz: [
    ['q', 'w', 'e', 'r', 't', 'z', 'u', 'i', 'o', 'p'],
    ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
    ['y', 'x', 'c', 'v', 'b', 'n', 'm'],
  ],
};

const LAYOUT_OPTIONS: Array<{value: KeyboardLayoutId; label: string}> = [
  {value: 'qwerty', label: 'QWERTY'},
  {value: 'azerty', label: 'AZERTY'},
  {value: 'qwertz', label: 'QWERTZ'},
];

const NUMBER_ROW: KeyDef[] = [
  {code: 'Backquote', label: '`', shiftLabel: '~', keyValue: '`', shiftKeyValue: '~'},
  {code: 'Digit1', label: '1', shiftLabel: '!', keyValue: '1', shiftKeyValue: '!'},
  {code: 'Digit2', label: '2', shiftLabel: '@', keyValue: '2', shiftKeyValue: '@'},
  {code: 'Digit3', label: '3', shiftLabel: '#', keyValue: '3', shiftKeyValue: '#'},
  {code: 'Digit4', label: '4', shiftLabel: '$', keyValue: '4', shiftKeyValue: '$'},
  {code: 'Digit5', label: '5', shiftLabel: '%', keyValue: '5', shiftKeyValue: '%'},
  {code: 'Digit6', label: '6', shiftLabel: '^', keyValue: '6', shiftKeyValue: '^'},
  {code: 'Digit7', label: '7', shiftLabel: '&', keyValue: '7', shiftKeyValue: '&'},
  {code: 'Digit8', label: '8', shiftLabel: '*', keyValue: '8', shiftKeyValue: '*'},
  {code: 'Digit9', label: '9', shiftLabel: '(', keyValue: '9', shiftKeyValue: '('},
  {code: 'Digit0', label: '0', shiftLabel: ')', keyValue: '0', shiftKeyValue: ')'},
  {code: 'Minus', label: '-', shiftLabel: '_', keyValue: '-', shiftKeyValue: '_'},
  {code: 'Equal', label: '=', shiftLabel: '+', keyValue: '=', shiftKeyValue: '+'},
];

const FN_ROW: KeyDef[] = Array.from({length: 12}, (_, i) => ({
  code: `F${i + 1}`,
  label: `F${i + 1}`,
  keyValue: `F${i + 1}`,
  kind: 'fn',
}));

const NAV_CLUSTER: KeyDef[] = [
  {code: 'Insert', label: 'Ins', keyValue: 'Insert', kind: 'fn'},
  {code: 'Delete', label: 'Del', keyValue: 'Delete', kind: 'fn'},
  {code: 'Home', label: 'Home', keyValue: 'Home', kind: 'fn'},
  {code: 'End', label: 'End', keyValue: 'End', kind: 'fn'},
  {code: 'PageUp', label: 'PgUp', keyValue: 'PageUp', kind: 'fn'},
  {code: 'PageDown', label: 'PgDn', keyValue: 'PageDown', kind: 'fn'},
];

const QUICK_SHORTCUT_IDS: SafeShortcutId[] = [
  'copy',
  'paste',
  'cut',
  'undo',
  'select_all',
  'save',
  'alt_tab',
  'alt_f4',
];

export function KeyboardSurface({
  connected,
  isActive,
  settings,
  onUpdateSettings,
  onSendInput,
  onReleaseAll,
}: KeyboardSurfaceProps) {
  const [modifiers, setModifiers] = useState<ModifierState>({
    ctrl: false,
    alt: false,
    shift: false,
    meta: false,
  });
  const [capsLock, setCapsLock] = useState(false);
  const [showNumpad, setShowNumpad] = useState(false);
  const [showSymbols, setShowSymbols] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState<boolean | null>(null);
  const [showTextBar, setShowTextBar] = useState<boolean | null>(null);
  const [showExtras, setShowExtras] = useState<boolean | null>(null);
  const [unicodeText, setUnicodeText] = useState('');
  const [pressedCode, setPressedCode] = useState<string | null>(null);
  const [forceLandscape, setForceLandscape] = useState(true);
  const [containerSize, setContainerSize] = useState<{w: number; h: number}>({w: 0, h: 0});
  const containerRef = useRef<HTMLDivElement | null>(null);

  const repeatDelayRef = useRef<number | null>(null);
  const repeatIntervalRef = useRef<number | null>(null);
  const activeKeyRef = useRef<{code: string; key: string} | null>(null);
  const spaceGestureRef = useRef<{pointerId: number; startX: number; lastX: number; moved: boolean} | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      setContainerSize({w: el.clientWidth, h: el.clientHeight});
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const ori = screen.orientation as unknown as {
      lock?: (mode: string) => Promise<void>;
      unlock?: () => void;
    };
    if (isActive && forceLandscape && typeof ori?.lock === 'function') {
      ori.lock('landscape').catch(() => {
        // Browsers outside fullscreen reject lock(); CSS landscape rotation handles it seamlessly.
      });
    } else if (!isActive && typeof ori?.unlock === 'function') {
      try {
        ori.unlock();
      } catch {
        // Ignore unlock errors.
      }
    }
  }, [forceLandscape, isActive]);

  const requestNativeLandscape = async () => {
    setForceLandscape(true);
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
      const ori = screen.orientation as unknown as {lock?: (mode: string) => Promise<void>};
      if (typeof ori?.lock === 'function') {
        await ori.lock('landscape');
      }
    } catch {
      // Orientation lock not supported or blocked; rotated horizontal deck remains active.
    }
  };

  const isPortraitPhone =
    containerSize.w > 0 && containerSize.h > 0 && containerSize.w < 600 && containerSize.h > containerSize.w;
  const useRotatedLandscape = isPortraitPhone && forceLandscape;
  const deckW = useRotatedLandscape ? containerSize.h : containerSize.w;
  const deckH = useRotatedLandscape ? containerSize.w : containerSize.h;
  const isTightHeight = deckH > 0 && deckH < 430;
  const isNarrowWidth = deckW > 0 && deckW < 540;

  const shortcutsVisible = showShortcuts ?? !isTightHeight;
  const textBarVisible = showTextBar ?? !isTightHeight;
  const extrasVisible = showExtras ?? (!settings.keyboardCompact && !isTightHeight);

  const clearRepeat = useCallback(() => {
    if (repeatDelayRef.current !== null) {
      window.clearTimeout(repeatDelayRef.current);
      repeatDelayRef.current = null;
    }
    if (repeatIntervalRef.current !== null) {
      window.clearInterval(repeatIntervalRef.current);
      repeatIntervalRef.current = null;
    }
  }, []);

  const releaseAllKeys = useCallback(() => {
    clearRepeat();
    activeKeyRef.current = null;
    setPressedCode(null);
    setModifiers({ctrl: false, alt: false, shift: false, meta: false});
    onReleaseAll();
  }, [clearRepeat, onReleaseAll]);

  useEffect(() => {
    return () => clearRepeat();
  }, [clearRepeat]);

  const feedback = useCallback(
    (pitch = 1) => {
      triggerHaptic(settings.haptics, 6);
      triggerMechanicalClick(settings.soundFeedback, pitch);
    },
    [settings.haptics, settings.soundFeedback],
  );

  const toggleModifier = (mod: keyof ModifierState) => {
    feedback(0.85);
    setModifiers((prev) => {
      const nextVal = !prev[mod];
      const next = {...prev, [mod]: nextVal};
      const codeMap: Record<keyof ModifierState, [string, string]> = {
        ctrl: ['ControlLeft', 'Control'],
        alt: ['AltLeft', 'Alt'],
        shift: ['ShiftLeft', 'Shift'],
        meta: ['MetaLeft', 'Meta'],
      };
      const [code, key] = codeMap[mod];
      onSendInput({
        type: 'key_event',
        code,
        key,
        action: nextVal ? 'down' : 'up',
        modifiers: next,
      });
      return next;
    });
  };

  const emitKeyDown = useCallback(
    (def: KeyDef) => {
      const upper = Boolean(modifiers.shift) !== capsLock;
      const key =
        def.keyValue.length === 1 && /[a-z]/i.test(def.keyValue)
          ? upper
            ? def.keyValue.toUpperCase()
            : def.keyValue.toLowerCase()
          : modifiers.shift && def.shiftKeyValue
            ? def.shiftKeyValue
            : def.keyValue;

      onSendInput({
        type: 'key_event',
        code: def.code,
        key,
        action: 'down',
        modifiers,
      });
      return key;
    },
    [capsLock, modifiers, onSendInput],
  );

  const handleKeyPointerDown = (def: KeyDef, e: React.PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    feedback(def.kind === 'action' ? 0.9 : def.kind === 'space' ? 0.72 : 1.02);
    clearRepeat();
    setPressedCode(def.code);

    const sentKey = emitKeyDown(def);
    activeKeyRef.current = {code: def.code, key: sentKey};

    if (settings.keyRepeatEnabled && def.kind !== 'fn') {
      repeatDelayRef.current = window.setTimeout(() => {
        repeatIntervalRef.current = window.setInterval(() => {
          onSendInput({
            type: 'key_event',
            code: def.code,
            key: sentKey,
            action: 'down',
            modifiers,
          });
        }, Math.max(30, settings.keyRepeatIntervalMs));
      }, Math.max(180, settings.keyRepeatDelayMs));
    }
  };

  const handleKeyPointerUp = () => {
    clearRepeat();
    const active = activeKeyRef.current;
    if (active) {
      onSendInput({
        type: 'key_event',
        code: active.code,
        key: active.key,
        action: 'up',
        modifiers,
      });
      activeKeyRef.current = null;
    }
    setPressedCode(null);

    if (!settings.stickyModifiers && (modifiers.shift || modifiers.ctrl || modifiers.alt || modifiers.meta)) {
      setModifiers({ctrl: false, alt: false, shift: false, meta: false});
    } else if (modifiers.shift && !capsLock && active && active.key.length === 1) {
      setModifiers((prev) => ({...prev, shift: false}));
    }
  };

  const handleSpacePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    clearRepeat();
    spaceGestureRef.current = {pointerId: e.pointerId, startX: e.clientX, lastX: e.clientX, moved: false};
    setPressedCode('Space');
    feedback(0.72);
  };

  const handleSpacePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const gesture = spaceGestureRef.current;
    if (!gesture || gesture.pointerId !== e.pointerId) return;
    if (Math.abs(e.clientX - gesture.startX) > 9) gesture.moved = true;
    if (!gesture.moved || Math.abs(e.clientX - gesture.lastX) < 17) return;
    const direction = e.clientX < gesture.lastX ? 'ArrowLeft' : 'ArrowRight';
    const steps = Math.max(1, Math.floor(Math.abs(e.clientX - gesture.lastX) / 17));
    gesture.lastX = e.clientX;
    for (let i = 0; i < steps; i += 1) {
      onSendInput({type: 'key_event', code: direction, key: direction, action: 'down', modifiers});
      onSendInput({type: 'key_event', code: direction, key: direction, action: 'up', modifiers});
    }
  };

  const handleSpacePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const gesture = spaceGestureRef.current;
    if (!gesture || gesture.pointerId !== e.pointerId) return;
    if (!gesture.moved) {
      onSendInput({type: 'key_event', code: 'Space', key: ' ', action: 'down', modifiers});
      onSendInput({type: 'key_event', code: 'Space', key: ' ', action: 'up', modifiers});
    }
    spaceGestureRef.current = null;
    setPressedCode(null);
  };

  const handleSendUnicode = (e: React.FormEvent) => {
    e.preventDefault();
    if (!unicodeText) return;
    feedback(1.1);
    onSendInput({type: 'text_input', text: unicodeText});
    setUnicodeText('');
  };

  const alphaRows = LAYOUT_ALPHA[settings.keyboardLayout];
  const rowMaxH =
    settings.buttonSize === 'compact'
      ? 'max-h-[40px]'
      : settings.buttonSize === 'large'
        ? 'max-h-[54px]'
        : 'max-h-[48px]';
  const rowClass = `flex-1 min-h-0 ${isTightHeight ? 'max-h-[56px]' : rowMaxH} flex gap-[2px] sm:gap-1`;
  const charTextClass = isNarrowWidth ? 'text-xs' : 'text-[13px] sm:text-sm';
  const fnTextClass = isNarrowWidth ? 'text-[9px]' : 'text-[10px] sm:text-[11px]';
  const modTextClass = isNarrowWidth ? 'text-[9px]' : 'text-[10px] sm:text-[11px]';
  const toolbarBtn = 'h-7 px-2 rounded-md text-[10px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0';
  const activeModifierCount = Object.values(modifiers).filter(Boolean).length;

  return (
    <div ref={containerRef} className="h-full w-full relative overflow-hidden [contain:layout_paint]">
      <div
        className={
          useRotatedLandscape
            ? 'absolute top-1/2 left-1/2 flex flex-col justify-center px-2 py-1 overflow-hidden'
            : 'h-full w-full flex flex-col justify-center px-1.5 sm:px-4 py-1.5 sm:py-2.5 max-w-5xl mx-auto overflow-hidden'
        }
        style={
          useRotatedLandscape
            ? {
                width: `${containerSize.h}px`,
                height: `${containerSize.w}px`,
                transform: 'translate(-50%, -50%) rotate(90deg)',
                transformOrigin: 'center center',
              }
            : undefined
        }
      >
        <div className="w-full h-full max-h-[min(820px,calc(100dvh-96px))] flex flex-col justify-center min-h-0">
          {/* Single-line compact toolbar */}
          <div className="flex items-center justify-between gap-2 mb-1 shrink-0 min-w-0">
            <div className="flex items-baseline gap-1.5 shrink-0 min-w-0">
              <h2 className="font-display text-xs sm:text-sm font-semibold tracking-tight whitespace-nowrap">
                Keyboard
              </h2>
              <span className="hidden sm:inline text-[10px] text-[var(--text-muted)] whitespace-nowrap">
                {connected ? settings.keyboardLayout.toUpperCase() : 'Offline'}
                {useRotatedLandscape ? ' · Land' : ''}
                {activeModifierCount > 0 ? ` · ${activeModifierCount} mod` : ''}
              </span>
            </div>

            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0 py-0.5">
              {isPortraitPhone && (
                <button
                  type="button"
                  onClick={() => {
                    if (useRotatedLandscape) {
                      setForceLandscape(false);
                    } else {
                      void requestNativeLandscape();
                    }
                  }}
                  title="Toggle landscape keyboard"
                  className={`${toolbarBtn} ${useRotatedLandscape ? 'hw-cap-accent' : 'hw-cap'}`}
                >
                  <RotateCw className="w-3 h-3" />
                  <span>{useRotatedLandscape ? 'Land' : 'Rotate'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowExtras(!extrasVisible)}
                className={`${toolbarBtn} ${extrasVisible ? 'hw-cap-accent' : 'hw-cap'}`}
              >
                Fn
              </button>
              <button
                type="button"
                onClick={() => setShowShortcuts(!shortcutsVisible)}
                title="Toggle shortcuts bar"
                className={`${toolbarBtn} ${shortcutsVisible ? 'hw-cap-accent' : 'hw-cap'}`}
              >
                <Zap className="w-3 h-3" />
                <span className="hidden sm:inline">Keys</span>
              </button>
              <button
                type="button"
                onClick={() => setShowSymbols((v) => !v)}
                className={`${toolbarBtn} ${showSymbols ? 'hw-cap-accent' : 'hw-cap'}`}
              >
                Sym
              </button>
              <button
                type="button"
                onClick={() => setShowNumpad((v) => !v)}
                className={`${toolbarBtn} ${showNumpad ? 'hw-cap-accent' : 'hw-cap'}`}
              >
                Num
              </button>
              <button
                type="button"
                onClick={() => setShowTextBar(!textBarVisible)}
                title="Toggle Unicode text input"
                aria-label="Toggle text input"
                className={`${toolbarBtn} ${textBarVisible ? 'hw-cap-accent' : 'hw-cap'}`}
              >
                <Type className="w-3 h-3" />
              </button>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <CompactSelect
                value={settings.keyboardLayout}
                options={LAYOUT_OPTIONS}
                onChange={(keyboardLayout) => onUpdateSettings({keyboardLayout})}
                ariaLabel="Keyboard layout"
                size="xs"
                mono
                menuPlacement="down"
              />
              <button
                type="button"
                onClick={releaseAllKeys}
                title="Release all held keys"
                aria-label="Release all held keys"
                className={`hw-cap ${toolbarBtn}`}
              >
                <ShieldAlert className="w-3 h-3 text-[#e0632a]" />
                <span className="hidden md:inline">Rel</span>
              </button>
            </div>
          </div>

          {/* Optional compact Shortcut Strip */}
          {shortcutsVisible && (
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-1 mb-0.5 shrink-0">
              {QUICK_SHORTCUT_IDS.map((id) => {
                const item = SAFE_SHORTCUTS.find((s) => s.id === id);
                if (!item) return null;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      feedback(1.05);
                      onSendInput({type: 'shortcut', id: item.id});
                    }}
                    className="hw-cap h-6 px-2 rounded-md text-[10px] font-mono whitespace-nowrap shrink-0"
                  >
                    {item.combo}
                  </button>
                );
              })}
            </div>
          )}

          {/* Physical Keyboard Chassis */}
          <div className="hw-panel flex-1 min-h-0 rounded-xl p-1 sm:p-2 flex gap-1 sm:gap-1.5 select-none overflow-hidden">
            <div className="flex-1 min-w-0 h-full min-h-0 flex flex-col gap-[2px] sm:gap-1">
              {extrasVisible && settings.fnRowVisible && (
                <div className={rowClass}>
                  <button
                    type="button"
                    onPointerDown={(e) =>
                      handleKeyPointerDown({code: 'Escape', label: 'Esc', keyValue: 'Escape', kind: 'fn'}, e)
                    }
                    onPointerUp={handleKeyPointerUp}
                    onPointerCancel={handleKeyPointerUp}
                    data-pressed={pressedCode === 'Escape'}
                    className={`hw-cap flex-[1.2] min-w-0 h-full rounded-md font-mono flex items-center justify-center ${fnTextClass}`}
                  >
                    Esc
                  </button>
                  {FN_ROW.map((def) => (
                    <button
                      key={def.code}
                      type="button"
                      onPointerDown={(e) => handleKeyPointerDown(def, e)}
                      onPointerUp={handleKeyPointerUp}
                      onPointerCancel={handleKeyPointerUp}
                      data-pressed={pressedCode === def.code}
                      className={`hw-cap flex-1 min-w-0 h-full rounded-md font-mono text-[var(--text-secondary)] flex items-center justify-center ${fnTextClass}`}
                    >
                      {def.label}
                    </button>
                  ))}
                </div>
              )}

              {extrasVisible && (
                <div className={rowClass}>
                  {NAV_CLUSTER.map((def) => (
                    <button
                      key={def.code}
                      type="button"
                      onPointerDown={(e) => handleKeyPointerDown(def, e)}
                      onPointerUp={handleKeyPointerUp}
                      onPointerCancel={handleKeyPointerUp}
                      data-pressed={pressedCode === def.code}
                      className={`hw-cap flex-1 min-w-0 h-full rounded-md font-mono text-[var(--text-secondary)] flex items-center justify-center ${fnTextClass}`}
                    >
                      {def.label}
                    </button>
                  ))}
                </div>
              )}

              {/* Number Row */}
              <div className={rowClass}>
                {NUMBER_ROW.map((def) => (
                  <button
                    key={def.code}
                    type="button"
                    onPointerDown={(e) => handleKeyPointerDown(def, e)}
                    onPointerUp={handleKeyPointerUp}
                    onPointerCancel={handleKeyPointerUp}
                    data-pressed={pressedCode === def.code}
                    className="hw-cap flex-1 min-w-0 h-full rounded-md font-mono text-[11px] sm:text-xs flex items-center justify-center"
                  >
                    {modifiers.shift && def.shiftLabel ? def.shiftLabel : def.label}
                  </button>
                ))}
              </div>

              {/* Optional symbol quick row */}
              {showSymbols && (
                <div className={rowClass}>
                  {['[', ']', '{', '}', '\\', '|', ';', ':', "'", '"', ',', '.', '/', '?'].map((sym) => (
                    <button
                      key={sym}
                      type="button"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        feedback(1.05);
                        onSendInput({type: 'text_input', text: sym});
                      }}
                      className="hw-cap flex-1 min-w-0 h-full rounded-md font-mono text-[11px] sm:text-xs flex items-center justify-center"
                    >
                      {sym}
                    </button>
                  ))}
                </div>
              )}

              {/* Alpha Row 1 */}
              <div className={rowClass}>
                <button
                  type="button"
                  onPointerDown={(e) =>
                    handleKeyPointerDown({code: 'Tab', label: 'Tab', keyValue: 'Tab', kind: 'action'}, e)
                  }
                  onPointerUp={handleKeyPointerUp}
                  onPointerCancel={handleKeyPointerUp}
                  data-pressed={pressedCode === 'Tab'}
                  className={`hw-cap flex-[1.3] min-w-0 h-full rounded-md font-mono text-[var(--text-secondary)] flex items-center justify-center ${modTextClass}`}
                >
                  Tab
                </button>
                {alphaRows[0].map((ch) => {
                  const def: KeyDef = {code: `Key${ch.toUpperCase()}`, label: ch, keyValue: ch};
                  const showUpper = Boolean(modifiers.shift) !== capsLock;
                  return (
                    <button
                      key={def.code}
                      type="button"
                      onPointerDown={(e) => handleKeyPointerDown(def, e)}
                      onPointerUp={handleKeyPointerUp}
                      onPointerCancel={handleKeyPointerUp}
                      data-pressed={pressedCode === def.code}
                      className={`hw-cap flex-1 min-w-0 h-full rounded-md font-medium flex items-center justify-center ${charTextClass}`}
                    >
                      {showUpper ? ch.toUpperCase() : ch}
                    </button>
                  );
                })}
                <button
                  type="button"
                  aria-label="Backspace"
                  onPointerDown={(e) =>
                    handleKeyPointerDown(
                      {code: 'Backspace', label: 'Bksp', keyValue: 'Backspace', kind: 'action'},
                      e,
                    )
                  }
                  onPointerUp={handleKeyPointerUp}
                  onPointerCancel={handleKeyPointerUp}
                  data-pressed={pressedCode === 'Backspace'}
                  className="hw-cap flex-[1.45] min-w-0 h-full rounded-md flex items-center justify-center text-[var(--text-secondary)]"
                >
                  <Delete className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </button>
              </div>

              {/* Alpha Row 2 */}
              <div className={rowClass}>
                <button
                  type="button"
                  onClick={() => {
                    feedback(0.85);
                    setCapsLock((c) => !c);
                  }}
                  className={`${capsLock ? 'hw-cap-accent' : 'hw-cap'} flex-[1.45] min-w-0 h-full rounded-md font-mono flex items-center justify-center ${modTextClass}`}
                >
                  Caps
                </button>
                {alphaRows[1].map((ch) => {
                  const def: KeyDef = {code: `Key${ch.toUpperCase()}`, label: ch, keyValue: ch};
                  const showUpper = Boolean(modifiers.shift) !== capsLock;
                  return (
                    <button
                      key={def.code}
                      type="button"
                      onPointerDown={(e) => handleKeyPointerDown(def, e)}
                      onPointerUp={handleKeyPointerUp}
                      onPointerCancel={handleKeyPointerUp}
                      data-pressed={pressedCode === def.code}
                      className={`hw-cap flex-1 min-w-0 h-full rounded-md font-medium flex items-center justify-center ${charTextClass}`}
                    >
                      {showUpper ? ch.toUpperCase() : ch}
                    </button>
                  );
                })}
                <button
                  type="button"
                  aria-label="Enter"
                  onPointerDown={(e) =>
                    handleKeyPointerDown(
                      {code: 'Enter', label: 'Enter', keyValue: 'Enter', kind: 'action'},
                      e,
                    )
                  }
                  onPointerUp={handleKeyPointerUp}
                  onPointerCancel={handleKeyPointerUp}
                  data-pressed={pressedCode === 'Enter'}
                  className="hw-cap-accent flex-[1.8] min-w-0 h-full rounded-md flex items-center justify-center"
                >
                  <CornerDownLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </button>
              </div>

              {/* Alpha Row 3 */}
              <div className={rowClass}>
                <button
                  type="button"
                  onClick={() => toggleModifier('shift')}
                  className={`${modifiers.shift ? 'hw-cap-accent' : 'hw-cap'} flex-[1.7] min-w-0 h-full rounded-md font-mono flex items-center justify-center ${modTextClass}`}
                >
                  Shift
                </button>
                {alphaRows[2].map((ch) => {
                  const def: KeyDef = {code: `Key${ch.toUpperCase()}`, label: ch, keyValue: ch};
                  const showUpper = Boolean(modifiers.shift) !== capsLock;
                  return (
                    <button
                      key={def.code}
                      type="button"
                      onPointerDown={(e) => handleKeyPointerDown(def, e)}
                      onPointerUp={handleKeyPointerUp}
                      onPointerCancel={handleKeyPointerUp}
                      data-pressed={pressedCode === def.code}
                      className={`hw-cap flex-1 min-w-0 h-full rounded-md font-medium flex items-center justify-center ${charTextClass}`}
                    >
                      {showUpper ? ch.toUpperCase() : ch}
                    </button>
                  );
                })}
                {[
                  {code: 'Comma', label: ',', keyValue: ','},
                  {code: 'Period', label: '.', keyValue: '.'},
                  {code: 'Slash', label: '/', keyValue: '/'},
                ].map((def) => (
                  <button
                    key={def.code}
                    type="button"
                    onPointerDown={(e) => handleKeyPointerDown(def, e)}
                    onPointerUp={handleKeyPointerUp}
                    onPointerCancel={handleKeyPointerUp}
                    data-pressed={pressedCode === def.code}
                    className="hw-cap flex-1 min-w-0 h-full rounded-md font-mono text-[11px] sm:text-xs flex items-center justify-center"
                  >
                    {def.label}
                  </button>
                ))}
              </div>

              {/* Bottom Modifier + Space + Arrows row */}
              <div className={rowClass}>
                <button
                  type="button"
                  onClick={() => toggleModifier('ctrl')}
                  className={`${modifiers.ctrl ? 'hw-cap-accent' : 'hw-cap'} flex-[1.2] min-w-0 h-full rounded-md font-mono flex items-center justify-center ${modTextClass}`}
                >
                  Ctrl
                </button>
                <button
                  type="button"
                  onClick={() => toggleModifier('meta')}
                  className={`${modifiers.meta ? 'hw-cap-accent' : 'hw-cap'} flex-[1.05] min-w-0 h-full rounded-md font-mono flex items-center justify-center ${modTextClass}`}
                >
                  Win
                </button>
                <button
                  type="button"
                  onClick={() => toggleModifier('alt')}
                  className={`${modifiers.alt ? 'hw-cap-accent' : 'hw-cap'} flex-[1.05] min-w-0 h-full rounded-md font-mono flex items-center justify-center ${modTextClass}`}
                >
                  Alt
                </button>
                <button
                  type="button"
                  onPointerDown={handleSpacePointerDown}
                  onPointerMove={handleSpacePointerMove}
                  onPointerUp={handleSpacePointerUp}
                  onPointerCancel={handleSpacePointerUp}
                  data-pressed={pressedCode === 'Space'}
                  data-space-scrub
                  className="hw-cap flex-[4.2] min-w-0 h-full rounded-md text-[10px] sm:text-[11px] font-mono text-[var(--text-muted)] flex items-center justify-center"
                >
                  Space
                </button>
                <button
                  type="button"
                  aria-label="Arrow Left"
                  onPointerDown={(e) =>
                    handleKeyPointerDown({code: 'ArrowLeft', label: '←', keyValue: 'ArrowLeft'}, e)
                  }
                  onPointerUp={handleKeyPointerUp}
                  onPointerCancel={handleKeyPointerUp}
                  className="hw-cap flex-1 min-w-0 h-full rounded-md flex items-center justify-center"
                >
                  <ArrowLeft className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Arrow Up"
                  onPointerDown={(e) =>
                    handleKeyPointerDown({code: 'ArrowUp', label: '↑', keyValue: 'ArrowUp'}, e)
                  }
                  onPointerUp={handleKeyPointerUp}
                  onPointerCancel={handleKeyPointerUp}
                  className="hw-cap flex-1 min-w-0 h-full rounded-md flex items-center justify-center"
                >
                  <ArrowUp className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Arrow Down"
                  onPointerDown={(e) =>
                    handleKeyPointerDown({code: 'ArrowDown', label: '↓', keyValue: 'ArrowDown'}, e)
                  }
                  onPointerUp={handleKeyPointerUp}
                  onPointerCancel={handleKeyPointerUp}
                  className="hw-cap flex-1 min-w-0 h-full rounded-md flex items-center justify-center"
                >
                  <ArrowDown className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Arrow Right"
                  onPointerDown={(e) =>
                    handleKeyPointerDown({code: 'ArrowRight', label: '→', keyValue: 'ArrowRight'}, e)
                  }
                  onPointerUp={handleKeyPointerUp}
                  onPointerCancel={handleKeyPointerUp}
                  className="hw-cap flex-1 min-w-0 h-full rounded-md flex items-center justify-center"
                >
                  <ArrowRight className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                </button>
              </div>
            </div>

            {/* Docked side numpad so it never overflows vertically */}
            {showNumpad && (
              <div className="pl-2 border-l border-[var(--border-hairline)] w-[clamp(116px,27%,190px)] min-w-[116px] max-w-[190px] h-full grid grid-cols-4 grid-rows-4 gap-1 shrink-0">
                {['7', '8', '9', '/', '4', '5', '6', '*', '1', '2', '3', '-', '0', '.', '=', '+'].map(
                  (k) => (
                    <button
                      key={k}
                      type="button"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        feedback(1.0);
                        onSendInput({
                          type: 'key_event',
                          code: `Numpad${k}`,
                          key: k,
                          action: 'down',
                          modifiers,
                        });
                        onSendInput({
                          type: 'key_event',
                          code: `Numpad${k}`,
                          key: k,
                          action: 'up',
                          modifiers,
                        });
                      }}
                      className="hw-cap w-full h-full min-h-0 rounded-md font-mono text-xs sm:text-sm font-medium flex items-center justify-center"
                    >
                      {k}
                    </button>
                  ),
                )}
              </div>
            )}
          </div>

          {/* Optional compact Unicode text entry bar */}
          {textBarVisible && (
            <form onSubmit={handleSendUnicode} className="mt-1.5 flex gap-1.5 shrink-0">
              <input
                type="text"
                value={unicodeText}
                onChange={(e) => setUnicodeText(e.target.value)}
                maxLength={128}
                placeholder="Send Unicode text..."
                className="flex-1 min-w-0 h-8 sm:h-9 px-2.5 rounded-lg hw-well text-[11px] sm:text-xs outline-none focus:border-[#e0632a]"
              />
              <button
                type="submit"
                disabled={!unicodeText}
                aria-label="Send text"
                className="hw-cap-accent h-8 sm:h-9 px-3 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <Send className="w-3 h-3" />
                Send
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
