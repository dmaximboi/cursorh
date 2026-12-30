import {useState} from 'react';
import {CornerDownLeft, Delete, Equal, Send} from 'lucide-react';
import type {InputPayload} from '../../shared/protocol';
import type {CursorhSettings} from '../../lib/settings';
import {triggerHaptic, triggerMechanicalClick} from '../../lib/audioHaptics';

interface NumpadSurfaceProps {
  connected: boolean;
  settings: CursorhSettings;
  onSendInput: (payload: InputPayload) => boolean;
}

// Safe recursive-descent arithmetic evaluator (no eval / new Function).
function safeEvaluate(expr: string): string | null {
  const cleaned = expr.replace(/\s+/g, '');
  if (!/^[0-9+\-*/.()]+$/.test(cleaned)) return null;
  let idx = 0;

  const parseExpr = (): number => {
    let left = parseTerm();
    while (idx < cleaned.length && (cleaned[idx] === '+' || cleaned[idx] === '-')) {
      const op = cleaned[idx++];
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parseFactor();
    while (idx < cleaned.length && (cleaned[idx] === '*' || cleaned[idx] === '/')) {
      const op = cleaned[idx++];
      const right = parseFactor();
      if (op === '/' && right === 0) throw new Error('div0');
      left = op === '*' ? left * right : left / right;
    }
    return left;
  };

  const parseFactor = (): number => {
    if (cleaned[idx] === '(') {
      idx++;
      const val = parseExpr();
      if (cleaned[idx] !== ')') throw new Error('paren');
      idx++;
      return val;
    }
    const start = idx;
    if (cleaned[idx] === '-') idx++;
    while (idx < cleaned.length && /[0-9.]/.test(cleaned[idx])) idx++;
    const num = Number(cleaned.slice(start, idx));
    if (!Number.isFinite(num)) throw new Error('nan');
    return num;
  };

  try {
    const result = parseExpr();
    if (idx !== cleaned.length || !Number.isFinite(result)) return null;
    return String(Number(result.toFixed(8)));
  } catch {
    return null;
  }
}

export function NumpadSurface({
  connected,
  settings,
  onSendInput,
}: NumpadSurfaceProps) {
  const [numLock, setNumLock] = useState(true);
  const [buffer, setBuffer] = useState('');

  const sendKey = (code: string, key: string, appendChar?: string) => {
    triggerHaptic(settings.haptics, 7);
    triggerMechanicalClick(settings.soundFeedback, 1.0);
    const modifiers = {ctrl: false, alt: false, shift: false, meta: false};
    onSendInput({type: 'key_event', code, key, action: 'down', modifiers});
    onSendInput({type: 'key_event', code, key, action: 'up', modifiers});
    if (appendChar !== undefined) {
      setBuffer((b) => (b + appendChar).slice(-32));
    }
  };

  const handleEqual = () => {
    const res = safeEvaluate(buffer);
    if (res !== null) {
      triggerHaptic(settings.haptics, 10);
      setBuffer(res);
    } else {
      sendKey('Equal', '=');
    }
  };

  return (
    <div className="h-full w-full flex flex-col items-center justify-center px-2 sm:px-4 py-1.5 select-none overflow-hidden">
      <div className="w-full max-w-[420px] h-full max-h-full flex flex-col gap-2">
        {/* Compact readout / send bar */}
        <div className="hw-well rounded-xl px-3 py-2 flex items-center gap-2 shrink-0">
          <div className="flex-1 min-w-0">
            <div className="text-[10px] font-mono text-[var(--text-muted)]">
              {numLock ? 'NUM' : 'NAV'} · {connected ? 'Live' : 'Offline'}
            </div>
            <div className="font-mono text-lg sm:text-xl tabular-nums truncate min-h-[26px]">
              {buffer || '0'}
            </div>
          </div>
          {buffer && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(settings.haptics, 8);
                onSendInput({type: 'text_input', text: buffer});
              }}
              aria-label="Send buffer to PC"
              className="hw-cap-accent h-9 px-2.5 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              Send
            </button>
          )}
        </div>

        {/* Mechanical Numpad Grid */}
        <div className="hw-panel flex-1 min-h-0 rounded-2xl p-2 sm:p-2.5 grid grid-cols-4 grid-rows-[repeat(6,minmax(0,1fr))] gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => {
              setNumLock((v) => !v);
              sendKey('NumLock', 'NumLock');
            }}
            className={`${numLock ? 'hw-cap-accent' : 'hw-cap'} rounded-xl font-mono text-[11px] font-medium`}
          >
            Num
          </button>
          <button
            type="button"
            onClick={() => sendKey('NumpadDivide', '/', '/')}
            className="hw-cap rounded-xl font-mono text-base"
          >
            /
          </button>
          <button
            type="button"
            onClick={() => sendKey('NumpadMultiply', '*', '*')}
            className="hw-cap rounded-xl font-mono text-base"
          >
            *
          </button>
          <button
            type="button"
            aria-label="Backspace"
            onClick={() => {
              sendKey('Backspace', 'Backspace');
              setBuffer((b) => b.slice(0, -1));
            }}
            className="hw-cap rounded-xl flex items-center justify-center text-[var(--text-secondary)]"
          >
            <Delete className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>

          <button
            type="button"
            onClick={() => sendKey('Numpad7', numLock ? '7' : 'Home', numLock ? '7' : undefined)}
            className="hw-cap rounded-xl font-mono text-lg font-medium"
          >
            {numLock ? '7' : 'Hm'}
          </button>
          <button
            type="button"
            onClick={() => sendKey('Numpad8', numLock ? '8' : 'ArrowUp', numLock ? '8' : undefined)}
            className="hw-cap rounded-xl font-mono text-lg font-medium"
          >
            {numLock ? '8' : '↑'}
          </button>
          <button
            type="button"
            onClick={() => sendKey('Numpad9', numLock ? '9' : 'PageUp', numLock ? '9' : undefined)}
            className="hw-cap rounded-xl font-mono text-lg font-medium"
          >
            {numLock ? '9' : 'PgU'}
          </button>
          <button
            type="button"
            onClick={() => sendKey('NumpadSubtract', '-', '-')}
            className="hw-cap rounded-xl font-mono text-lg"
          >
            -
          </button>

          <button
            type="button"
            onClick={() => sendKey('Numpad4', numLock ? '4' : 'ArrowLeft', numLock ? '4' : undefined)}
            className="hw-cap rounded-xl font-mono text-lg font-medium"
          >
            {numLock ? '4' : '←'}
          </button>
          <button
            type="button"
            onClick={() => sendKey('Numpad5', '5', numLock ? '5' : undefined)}
            className="hw-cap rounded-xl font-mono text-lg font-medium"
          >
            5
          </button>
          <button
            type="button"
            onClick={() => sendKey('Numpad6', numLock ? '6' : 'ArrowRight', numLock ? '6' : undefined)}
            className="hw-cap rounded-xl font-mono text-lg font-medium"
          >
            {numLock ? '6' : '→'}
          </button>
          <button
            type="button"
            onClick={() => sendKey('NumpadAdd', '+', '+')}
            className="hw-cap rounded-xl font-mono text-lg"
          >
            +
          </button>

          <button
            type="button"
            onClick={() => sendKey('Numpad1', numLock ? '1' : 'End', numLock ? '1' : undefined)}
            className="hw-cap rounded-xl font-mono text-lg font-medium"
          >
            {numLock ? '1' : 'End'}
          </button>
          <button
            type="button"
            onClick={() => sendKey('Numpad2', numLock ? '2' : 'ArrowDown', numLock ? '2' : undefined)}
            className="hw-cap rounded-xl font-mono text-lg font-medium"
          >
            {numLock ? '2' : '↓'}
          </button>
          <button
            type="button"
            onClick={() => sendKey('Numpad3', numLock ? '3' : 'PageDown', numLock ? '3' : undefined)}
            className="hw-cap rounded-xl font-mono text-lg font-medium"
          >
            {numLock ? '3' : 'PgD'}
          </button>
          <button
            type="button"
            onClick={handleEqual}
            aria-label="Equals"
            className="hw-cap rounded-xl flex items-center justify-center"
          >
            <Equal className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setBuffer('');
              sendKey('Escape', 'Escape');
            }}
            className="hw-cap rounded-xl font-mono text-xs text-[var(--text-secondary)]"
          >
            Clr
          </button>
          <button
            type="button"
            onClick={() => sendKey('Numpad0', numLock ? '0' : 'Insert', numLock ? '0' : undefined)}
            className="hw-cap rounded-xl font-mono text-lg font-medium"
          >
            {numLock ? '0' : 'Ins'}
          </button>
          <button
            type="button"
            onClick={() => sendKey('NumpadDecimal', numLock ? '.' : 'Delete', numLock ? '.' : undefined)}
            className="hw-cap rounded-xl font-mono text-lg font-medium"
          >
            {numLock ? '.' : 'Del'}
          </button>
          <button
            type="button"
            onClick={() => sendKey('Tab', 'Tab')}
            className="hw-cap rounded-xl font-mono text-xs text-[var(--text-secondary)]"
          >
            Tab
          </button>

          <button
            type="button"
            onClick={() => sendKey('NumpadEnter', 'Enter')}
            className="hw-cap-accent col-span-4 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <CornerDownLeft className="w-4 h-4" />
            Enter
          </button>
        </div>
      </div>
    </div>
  );
}
