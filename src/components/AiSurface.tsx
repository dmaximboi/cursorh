import {useCallback, useEffect, useRef, useState} from 'react';
import {Mic, Send, Square, X} from 'lucide-react';
import type {AiStateSnapshot} from '../shared/protocol';

interface AiSurfaceProps {
  connected: boolean;
  isActive: boolean;
  aiState: AiStateSnapshot | null;
  aiError: string | null;
  aiTranscript: string | null;
  aiTranscribing: boolean;
  onConnectClick: () => void;
  onRequestStatus: () => void;
  onSendTask: (task: string) => boolean;
  onSendVoice: (mimeType: string, data: string) => boolean;
  onStop: () => boolean;
  onApprove: (id: string, allow: boolean) => boolean;
  onAnswer: (id: string, text: string) => boolean;
  onClearError: () => void;
  onClearTranscript: () => void;
}

const STATUS_LABELS: Record<string, string> = {
  off: 'Off on PC',
  idle: 'Ready',
  running: 'Working',
  waiting_approval: 'Approval needed',
  waiting_answer: 'Needs reply',
  done: 'Done',
  stopped: 'Stopped',
  error: 'Error',
};

const MAX_RECORD_MS = 20_000;
const MAX_AUDIO_BASE64_LEN = 900_000;

function pickAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c)) return c;
  }
  return '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

export function AiSurface({
  connected,
  isActive,
  aiState,
  aiError,
  aiTranscript,
  aiTranscribing,
  onConnectClick,
  onRequestStatus,
  onSendTask,
  onSendVoice,
  onStop,
  onApprove,
  onAnswer,
  onClearError,
  onClearTranscript,
}: AiSurfaceProps) {
  const [task, setTask] = useState('');
  const [reply, setReply] = useState('');
  const [draftTranscript, setDraftTranscript] = useState('');
  const [recording, setRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const pointerDownAtRef = useRef<number>(0);
  const cancelledRef = useRef<boolean>(false);

  useEffect(() => {
    if (connected && isActive) {
      onRequestStatus();
    }
  }, [connected, isActive, onRequestStatus]);

  useEffect(() => {
    if (aiTranscript !== null) {
      setDraftTranscript(aiTranscript);
    } else {
      setDraftTranscript('');
    }
  }, [aiTranscript]);

  const releaseMic = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    recorderRef.current = null;
    setRecording(false);
    setRecordSec(0);
  }, []);

  useEffect(() => releaseMic, [releaseMic]);

  const ready = connected && Boolean(aiState?.enabled) && Boolean(aiState?.hasKey);
  const running = Boolean(aiState?.running);
  const statusLabel = aiTranscribing
    ? 'Transcribing'
    : recording
      ? `Listening ${recordSec}s`
      : aiState
        ? STATUS_LABELS[aiState.status] ?? aiState.status
        : 'Not connected';

  const stopRecording = useCallback((cancel = false) => {
    cancelledRef.current = cancel;
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      releaseMic();
    }
  }, [releaseMic]);

  const startRecording = useCallback(async () => {
    if (!ready || running || aiTranscribing || recording) return;
    setMicError(null);
    if (aiError) onClearError();
    onClearTranscript();

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setMicError('Microphone recording is not supported on this device.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({audio: true});
      streamRef.current = stream;
      const mimeType = pickAudioMimeType();
      const options: MediaRecorderOptions = {audioBitsPerSecond: 32_000};
      if (mimeType) options.mimeType = mimeType;
      const recorder = new MediaRecorder(stream, options);
      recorderRef.current = recorder;
      chunksRef.current = [];
      cancelledRef.current = false;
      startedAtRef.current = Date.now();

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        const finalMime = recorder.mimeType || mimeType || 'audio/webm';
        const chunks = chunksRef.current;
        const wasCancelled = cancelledRef.current;
        chunksRef.current = [];
        releaseMic();

        if (wasCancelled || chunks.length === 0) return;
        const blob = new Blob(chunks, {type: finalMime});
        if (blob.size < 400) {
          setMicError('Recording was too short. Hold or tap again to speak.');
          return;
        }
        try {
          const base64 = await blobToBase64(blob);
          if (base64.length > MAX_AUDIO_BASE64_LEN) {
            setMicError('Recording was too large. Keep it under 20 seconds.');
            return;
          }
          if (!onSendVoice(finalMime, base64)) {
            setMicError('Not connected to your PC.');
          }
        } catch {
          setMicError('Could not process microphone audio.');
        }
      };

      recorder.start();
      setRecording(true);
      setRecordSec(0);
      timerRef.current = window.setInterval(() => {
        const elapsed = Date.now() - startedAtRef.current;
        setRecordSec(Math.floor(elapsed / 1000));
        if (elapsed >= MAX_RECORD_MS) {
          stopRecording(false);
        }
      }, 250);
    } catch {
      releaseMic();
      setMicError('Allow microphone permission to use voice commands.');
    }
  }, [ready, running, aiTranscribing, recording, aiError, onClearError, onClearTranscript, releaseMic, onSendVoice, stopRecording]);

  const handleMicPointerDown = () => {
    if (!ready || running || aiTranscribing) return;
    pointerDownAtRef.current = Date.now();
    if (!recording) {
      void startRecording();
    } else {
      stopRecording(false);
    }
  };

  const handleMicPointerUp = () => {
    // If held longer than 350ms, treat as hold-to-talk and stop on release.
    if (recording && pointerDownAtRef.current > 0 && Date.now() - pointerDownAtRef.current > 350) {
      stopRecording(false);
    }
    pointerDownAtRef.current = 0;
  };

  const submitTask = () => {
    const clean = task.trim();
    if (!clean || !ready || running) return;
    if (onSendTask(clean)) {
      setTask('');
    }
  };

  const confirmTranscript = () => {
    const clean = draftTranscript.trim();
    if (!clean || !ready || running) return;
    if (onSendTask(clean)) {
      onClearTranscript();
    }
  };

  const submitReply = () => {
    const clean = reply.trim();
    if (!clean || !aiState?.pendingQuestion) return;
    if (onAnswer(aiState.pendingQuestion.id, clean)) {
      setReply('');
    }
  };

  const displayedError = micError || aiError;

  return (
    <div className="h-full w-full overflow-y-auto px-4 py-4 sm:py-5">
      <div className="max-w-xl mx-auto flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-3 border-b border-[var(--border-hairline)] pb-2.5">
          <div>
            <h1 className="font-display text-base font-semibold tracking-tight text-[var(--text-primary)]">
              AI Assistant
            </h1>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              39 tools · Voice, files, UI, system &amp; shell
            </p>
          </div>
          <span
            className={`text-xs font-medium whitespace-nowrap ${
              running || recording || aiTranscribing
                ? 'text-[#2878f0]'
                : aiState?.status === 'error'
                  ? 'text-red-500'
                  : 'text-[var(--text-muted)]'
            }`}
          >
            {statusLabel}
          </span>
        </div>

        {!connected ? (
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-panel)] p-4">
            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
              Connect to your PC first to send voice or text tasks to the AI assistant.
            </p>
            <button
              type="button"
              onClick={onConnectClick}
              className="mt-3 h-9 px-4 rounded-lg bg-[#2878f0] text-white text-xs font-semibold hover:bg-[#1f63ca] transition-colors"
            >
              Connect PC
            </button>
          </div>
        ) : !aiState?.enabled || !aiState?.hasKey ? (
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-panel)] p-4">
            <p className="text-sm font-medium text-[var(--text-primary)]">
              Finish setup on your PC
            </p>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed mt-1">
              {!aiState?.hasKey
                ? `Open the CURSORH window on your PC, go to the AI tab, accept the data-sharing notice, and add your ${aiState?.providerLabel || 'AI provider'} API key (Google Gemini, OpenAI, DeepSeek, or Anthropic).`
                : 'The AI assistant is currently off. Turn it on in the AI tab inside CURSORH on your PC.'}
            </p>
            <p className="text-[11px] text-[var(--text-muted)] mt-2">
              Your API key is encrypted on your PC and is never sent to this phone.
            </p>
          </div>
        ) : null}

        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-panel)] p-3.5">
          <label
            htmlFor="ai-task-input"
            className="block text-[11px] font-medium text-[var(--text-muted)] mb-2"
          >
            Speak or type what your PC should do
          </label>
          <textarea
            id="ai-task-input"
            value={task}
            onChange={(e) => {
              if (aiError) onClearError();
              if (micError) setMicError(null);
              setTask(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submitTask();
              }
            }}
            placeholder="e.g. Open YouTube and search for calm rain sounds, or set volume to 25"
            rows={2}
            maxLength={1200}
            disabled={!ready || running || recording}
            className="w-full resize-none rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-well)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[#2878f0] disabled:opacity-50"
          />
          <div className="mt-2.5 flex items-center gap-2">
            <button
              type="button"
              onPointerDown={handleMicPointerDown}
              onPointerUp={handleMicPointerUp}
              onPointerCancel={() => {
                if (recording) stopRecording(true);
              }}
              disabled={!ready || running || aiTranscribing}
              aria-pressed={recording}
              aria-label={recording ? 'Stop recording voice command' : 'Hold or tap to speak command'}
              className={`h-9 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors select-none touch-none ${
                recording
                  ? 'bg-[#2878f0] text-white border border-[#2878f0]'
                  : 'border border-[var(--border-hairline)] bg-[var(--surface-well)] text-[var(--text-primary)] hover:border-[#2878f0] disabled:opacity-40 disabled:cursor-not-allowed'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              <span>{recording ? `Done (${recordSec}s)` : aiTranscribing ? 'Hearing…' : 'Speak'}</span>
            </button>

            {recording && (
              <button
                type="button"
                onClick={() => stopRecording(true)}
                aria-label="Cancel voice recording"
                className="h-9 px-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-well)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={submitTask}
              disabled={!ready || running || recording || !task.trim()}
              className="flex-1 h-9 px-3 rounded-lg bg-[#2878f0] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-[#1f63ca] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Run</span>
            </button>

            <button
              type="button"
              onClick={() => onStop()}
              disabled={!connected || !running}
              className="h-9 px-3.5 rounded-lg bg-red-600 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-red-700 disabled:opacity-35 disabled:cursor-not-allowed transition-colors shrink-0"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>Stop</span>
            </button>
          </div>
          {displayedError && (
            <p className="mt-2 text-xs text-red-500" role="alert">
              {displayedError}
            </p>
          )}
          <p className="mt-2 text-[11px] text-[var(--text-muted)]">
            Tap or hold Speak (max 20s). You will confirm what was heard before your PC acts.
          </p>
        </div>

        {aiTranscript !== null && (
          <div className="rounded-xl border border-[#2878f0] bg-[var(--surface-panel)] p-3.5">
            <p className="text-xs font-semibold text-[var(--text-primary)]">
              Confirm what was heard
            </p>
            <textarea
              value={draftTranscript}
              onChange={(e) => setDraftTranscript(e.target.value)}
              rows={2}
              maxLength={1200}
              className="mt-2 w-full resize-none rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-well)] px-3 py-2 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[#2878f0]"
            />
            <div className="mt-2.5 flex gap-2">
              <button
                type="button"
                onClick={confirmTranscript}
                disabled={!ready || running || !draftTranscript.trim()}
                className="flex-1 h-9 rounded-lg bg-[#2878f0] text-white text-xs font-semibold hover:bg-[#1f63ca] disabled:opacity-40 transition-colors"
              >
                Run task
              </button>
              <button
                type="button"
                onClick={onClearTranscript}
                className="flex-1 h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-well)] text-[var(--text-primary)] text-xs font-semibold hover:border-[var(--border-strong)] transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {aiState?.pendingApproval && (
          <div className="rounded-xl border border-[#2878f0] bg-[var(--surface-panel)] p-3.5">
            <p className="text-xs font-semibold text-[var(--text-primary)]">
              Approval needed
            </p>
            <p className="text-sm text-[var(--text-primary)] mt-1">
              {aiState.pendingApproval.summary}
            </p>
            <p className="text-xs text-[var(--text-secondary)] mt-1">
              {aiState.pendingApproval.reason}
            </p>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => onApprove(aiState.pendingApproval!.id, true)}
                className="flex-1 h-9 rounded-lg bg-[#2878f0] text-white text-xs font-semibold hover:bg-[#1f63ca] transition-colors"
              >
                Allow
              </button>
              <button
                type="button"
                onClick={() => onApprove(aiState.pendingApproval!.id, false)}
                className="flex-1 h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-well)] text-[var(--text-primary)] text-xs font-semibold hover:border-[var(--border-strong)] transition-colors"
              >
                Deny
              </button>
            </div>
          </div>
        )}

        {aiState?.pendingQuestion && (
          <div className="rounded-xl border border-[#2878f0] bg-[var(--surface-panel)] p-3.5">
            <p className="text-xs font-semibold text-[var(--text-primary)]">
              Question from assistant
            </p>
            <p className="text-sm text-[var(--text-primary)] mt-1">
              {aiState.pendingQuestion.question}
            </p>
            <div className="mt-2.5 flex gap-2">
              <input
                type="text"
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submitReply();
                }}
                placeholder="Type your reply"
                maxLength={500}
                className="flex-1 h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-well)] px-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[#2878f0]"
              />
              <button
                type="button"
                onClick={submitReply}
                disabled={!reply.trim()}
                className="h-9 px-3.5 rounded-lg bg-[#2878f0] text-white text-xs font-semibold disabled:opacity-40"
              >
                Reply
              </button>
            </div>
          </div>
        )}

        {aiState?.lastMessage && (
          <div className="border-b border-[var(--border-hairline)] pb-3">
            <p className="text-[11px] font-medium text-[var(--text-muted)]">Result</p>
            <p className="text-sm text-[var(--text-primary)] mt-0.5 leading-relaxed">
              {aiState.lastMessage}
            </p>
          </div>
        )}

        {aiState && aiState.steps.length > 0 && (
          <div className="pt-1">
            <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] pb-1.5 border-b border-[var(--border-hairline)]">
              <span>Steps</span>
              <span className="tabular-nums">
                {aiState.stepCount}/{aiState.maxSteps}
              </span>
            </div>
            <ul className="divide-y divide-[var(--border-hairline)]">
              {aiState.steps
                .slice()
                .reverse()
                .map((step) => (
                  <li
                    key={`${step.n}-${step.ts}`}
                    className="py-2 flex items-start justify-between gap-3 text-xs"
                  >
                    <span
                      className={
                        step.ok ? 'text-[var(--text-primary)]' : 'text-red-500'
                      }
                    >
                      {step.summary}
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)] shrink-0 tabular-nums">
                      #{step.n}
                    </span>
                  </li>
                ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
