import {useEffect, useState} from 'react';
import {
  ArrowLeft,
  Laptop,
  Play,
  Power,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Trash2,
  Volume2,
  VolumeX,
  Pause,
  MonitorOff,
  Maximize2,
  Copy,
  Check,
  Upload,
  X,
} from 'lucide-react';
import {QrCodeCanvas} from './QrCodeCanvas';
import type {useHostReceiver} from '../hooks/useHostReceiver';

interface DesktopReceiverViewProps {
  receiver: ReturnType<typeof useHostReceiver>;
  onBackToController: () => void;
}

export function DesktopReceiverView({
  receiver,
  onBackToController,
}: DesktopReceiverViewProps) {
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [copiedPayload, setCopiedPayload] = useState(false);

  useEffect(() => {
    if (!receiver.pinExpiresAt) {
      setSecondsLeft(0);
      return;
    }
    const update = () => {
      const rem = Math.max(0, Math.round((receiver.pinExpiresAt! - Date.now()) / 1000));
      setSecondsLeft(rem);
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [receiver.pinExpiresAt]);

  const formattedPin = receiver.pin
    ? `${receiver.pin.slice(0, 3)} ${receiver.pin.slice(3)}`
    : '--- ---';

  const handleCopyPayload = async () => {
    if (!receiver.qrPayload) return;
    try {
      await navigator.clipboard.writeText(receiver.qrPayload);
      setCopiedPayload(true);
      window.setTimeout(() => setCopiedPayload(false), 1800);
    } catch {
      // Clipboard API restricted.
    }
  };

  return (
    <div className="fixed inset-0 w-full flex flex-col hw-canvas overflow-y-auto">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 shrink-0 min-h-[52px] sm:min-h-[56px] px-3 sm:px-6 py-2 flex items-center justify-between gap-2 sm:gap-6 border-b border-[var(--border-hairline)] bg-[var(--surface-canvas)]/95 backdrop-blur-sm">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackToController}
            className="min-h-[38px] px-2 rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="hidden sm:inline">Controller</span>
          </button>
          <span className="h-4 w-px bg-[var(--border-hairline)] shrink-0" aria-hidden="true" />
          <span className="font-display text-xs sm:text-sm font-bold tracking-[0.12em] whitespace-nowrap shrink-0">
            CURSORH
          </span>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <span className="hidden sm:inline-flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            {receiver.serviceActive && (
              <span className="inline-block w-2 h-2 rounded-full bg-[#e0632a]" aria-hidden="true" />
            )}
            {receiver.serviceActive ? 'Receiver active' : 'Stopped'}
          </span>
          {receiver.serviceActive ? (
            <button
              type="button"
              onClick={receiver.stopService}
              className="hw-cap min-h-[36px] sm:min-h-[38px] px-3 sm:px-3.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Power className="w-3.5 h-3.5 text-[#e0632a]" />
              Stop Service
            </button>
          ) : (
            <button
              type="button"
              onClick={receiver.startService}
              className="hw-cap-accent min-h-[36px] sm:min-h-[38px] px-3 sm:px-4 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              Start Receiver
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-3.5 sm:px-5 py-4 sm:py-5 grid grid-cols-1 lg:grid-cols-[300px_1fr] xl:grid-cols-[350px_1fr] gap-4 sm:gap-5">
        {/* Left column: Identity, Pairing QR/PIN, Connected Controllers */}
        <div className="space-y-4">
          {/* Host & Pairing Card */}
          <section className="hw-panel rounded-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Laptop className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                  <span className="truncate">
                    {receiver.hostInfo?.hostname || 'Desktop Receiver'}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  {receiver.hostInfo
                    ? `${receiver.hostInfo.platform} ${receiver.hostInfo.release} · ${receiver.hostInfo.arch}`
                    : 'Start receiver to bind local session'}
                </p>
              </div>
            </div>

            {receiver.errorMessage && (
              <div className="rounded-lg p-3 border border-[#e0632a]/40 bg-[#e0632a]/10 text-xs">
                {receiver.errorMessage}
              </div>
            )}

            {receiver.serviceActive && receiver.qrPayload ? (
              <div className="space-y-4 pt-2 border-t border-[var(--border-hairline)]">
                <div className="flex justify-center">
                  <QrCodeCanvas value={receiver.qrPayload} size={184} />
                </div>

                <div className="hw-well rounded-xl p-3.5 text-center space-y-1">
                  <div className="text-[11px] text-[var(--text-muted)]">Pairing PIN</div>
                  <div className="font-mono text-3xl font-semibold tracking-[0.22em] tabular-nums">
                    {formattedPin}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                    {secondsLeft > 0
                      ? `Expires in ${Math.floor(secondsLeft / 60)}:${String(
                          secondsLeft % 60,
                        ).padStart(2, '0')}`
                      : 'PIN consumed or expired'}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={receiver.regeneratePin}
                    className="hw-cap min-h-[40px] px-3 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    New PIN
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyPayload}
                    className="hw-cap min-h-[40px] px-3 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    {copiedPayload ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#e0632a]" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy QR JSON
                      </>
                    )}
                  </button>
                </div>

                {receiver.hostInfo && receiver.hostInfo.localIps.length > 0 && (
                  <div className="text-[11px] text-[var(--text-muted)] space-y-0.5 pt-2 border-t border-[var(--border-hairline)]">
                    <div>Network addresses (port {receiver.hostInfo.port}):</div>
                    <div className="font-mono text-[var(--text-secondary)] break-all">
                      {receiver.hostInfo.localIps.join(' · ')}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="hw-well rounded-xl p-5 text-center space-y-3">
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  Launch the authenticated receiver to generate a one-time pairing QR code and
                  6-digit PIN. Open CURSORH on your phone or another tab to connect.
                </p>
                <button
                  type="button"
                  onClick={receiver.startService}
                  className="hw-cap-accent min-h-[44px] px-5 rounded-xl text-xs font-semibold inline-flex items-center gap-2"
                >
                  <Play className="w-4 h-4" />
                  Start Receiver Service
                </button>
              </div>
            )}
          </section>

          {/* Connected Controllers */}
          <section className="hw-panel rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-medium text-[var(--text-secondary)]">
                Connected devices ({receiver.controllers.length})
              </h2>
              {receiver.controllers.length > 0 && (
                <button
                  type="button"
                  onClick={() => receiver.revokeController()}
                  className="text-xs text-[#e0632a] hover:underline whitespace-nowrap"
                >
                  Revoke all
                </button>
              )}
            </div>

            {receiver.controllers.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] py-2">
                No mobile controller connected yet.
              </p>
            ) : (
              <div className="space-y-2">
                {receiver.controllers.map((ctrl) => (
                  <div
                    key={ctrl.deviceId}
                    className="hw-well rounded-xl p-3 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Smartphone className="w-4 h-4 text-[#e0632a] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">{ctrl.name}</div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate">
                          {ctrl.platform} · seq {ctrl.lastSeq}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => receiver.revokeController(ctrl.deviceId)}
                      aria-label={`Revoke ${ctrl.name}`}
                      className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[#e0632a]"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Honest Platform Boundary Notice */}
          <section className="hw-well rounded-2xl p-4 text-xs text-[var(--text-muted)] space-y-1.5 leading-relaxed">
            <div className="flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
              <ShieldAlert className="w-3.5 h-3.5 text-[#e0632a]" />
              Browser receiver scope
            </div>
            <p>
              This web receiver verifies real authenticated WebSocket input live inside this
              window. OS-wide global cursor and keyboard injection outside the browser requires a
              native desktop companion using Windows <span className="font-mono">SendInput</span>,
              macOS <span className="font-mono">CGEvent</span>, or Linux{' '}
              <span className="font-mono">uinput</span>/<span className="font-mono">XTest</span>.
            </p>
          </section>
        </div>

        {/* Right column: Live Verification Surface */}
        <div className="space-y-5 min-w-0">
          {/* Live Pointer Surface */}
          <section className="hw-panel rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">Live Pointer Surface</h2>
                <p className="text-xs text-[var(--text-muted)]">
                  Real cursor position driven by paired Precision Cursor and Motion Mouse packets
                </p>
              </div>
              <div className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                X {Math.round(receiver.cursor.x * 100)}% · Y {Math.round(receiver.cursor.y * 100)}% ·
                Scroll {receiver.cursor.scrollX}/{receiver.cursor.scrollY}
              </div>
            </div>

            <div className="hw-trackpad-surface rounded-xl h-[210px] sm:h-[280px] lg:h-[340px] relative overflow-hidden">
              {/* Live cursor pointer */}
              <div
                style={{
                  left: `${receiver.cursor.x * 100}%`,
                  top: `${receiver.cursor.y * 100}%`,
                }}
                className="absolute -translate-x-1 -translate-y-1 pointer-events-none transition-[left,top] duration-75 ease-out"
              >
                <svg width="20" height="24" viewBox="0 0 20 24" aria-hidden="true">
                  <polygon
                    points="1,1 1,19 6,14 10,22 13,20.5 9,12.5 16,12.5"
                    fill="#e0632a"
                    stroke="#0d0e10"
                    strokeWidth="1.2"
                  />
                </svg>
                {receiver.cursor.pressedButtons.length > 0 && (
                  <span className="mt-0.5 block font-mono text-[10px] text-[#e0632a] whitespace-nowrap">
                    {receiver.cursor.pressedButtons.join('+')} held
                  </span>
                )}
              </div>

              {receiver.cursor.lastClick && (
                <div className="absolute bottom-3 left-3 font-mono text-[11px] text-[var(--text-secondary)]">
                  Last button: {receiver.cursor.lastClick.button}
                </div>
              )}
            </div>
          </section>

          {/* Live Keyboard & Media Verification Row */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            {/* Live Text Pad */}
            <section className="hw-panel rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">Keyboard Output</h2>
                <button
                  type="button"
                  onClick={() => receiver.setTypedText('')}
                  className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  Clear
                </button>
              </div>
              <textarea
                readOnly
                value={receiver.typedText}
                placeholder="Keystrokes and Unicode text from the paired phone appear here..."
                className="w-full h-32 rounded-xl hw-well p-3 font-mono text-xs resize-none outline-none"
              />
              <div className="text-[11px] text-[var(--text-muted)] font-mono truncate">
                Held keys: {receiver.heldKeys.length > 0 ? receiver.heldKeys.join(', ') : 'none'}
              </div>
            </section>

            {/* Live Media & Presentation State */}
            <section className="hw-panel rounded-2xl p-5 space-y-4">
              <h2 className="text-sm font-semibold">Media &amp; Presentation State</h2>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="hw-well rounded-xl p-3 flex items-center gap-2.5">
                  {receiver.media.playing ? (
                    <Play className="w-4 h-4 text-[#e0632a]" />
                  ) : (
                    <Pause className="w-4 h-4 text-[var(--text-muted)]" />
                  )}
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">Playback</div>
                    <div className="font-medium">
                      {receiver.media.playing ? 'Playing' : 'Paused'}
                    </div>
                  </div>
                </div>
                <div className="hw-well rounded-xl p-3 flex items-center gap-2.5">
                  {receiver.media.muted ? (
                    <VolumeX className="w-4 h-4 text-[#e0632a]" />
                  ) : (
                    <Volume2 className="w-4 h-4 text-[var(--text-secondary)]" />
                  )}
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">Volume</div>
                    <div className="font-mono font-medium tabular-nums">
                      {receiver.media.muted ? 'Muted' : `${receiver.media.volume}%`}
                    </div>
                  </div>
                </div>
                <div className="hw-well rounded-xl p-3 flex items-center gap-2.5">
                  <MonitorOff
                    className={`w-4 h-4 ${
                      receiver.media.blackScreen ? 'text-[#e0632a]' : 'text-[var(--text-muted)]'
                    }`}
                  />
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">Slide</div>
                    <div className="font-mono font-medium tabular-nums">
                      #{receiver.media.slideIndex}
                      {receiver.media.blackScreen ? ' (black)' : ''}
                    </div>
                  </div>
                </div>
                <div className="hw-well rounded-xl p-3 flex items-center gap-2.5">
                  <Maximize2
                    className={`w-4 h-4 ${
                      receiver.media.fullscreenRequested
                        ? 'text-[#e0632a]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  />
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">Display</div>
                    <div className="font-medium">
                      {receiver.media.fullscreenRequested ? 'Fullscreen' : 'Windowed'}
                    </div>
                  </div>
                </div>
              </div>
              <div className="text-[11px] text-[var(--text-muted)] font-mono">
                Last media command: {receiver.media.lastCommand ?? 'none'}
              </div>

              {/* Real local media/video/artwork thumbnail sync to phone Control tab */}
              <div className="pt-3 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-[var(--text-secondary)] truncate min-w-0 flex-1">
                  {receiver.media.title ? `Synced: ${receiver.media.title}` : 'No artwork synced'}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <label className="hw-cap min-h-[34px] px-3 rounded-lg text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                    <Upload className="w-3.5 h-3.5" />
                    Load Thumbnail
                    <input
                      type="file"
                      accept="image/*,video/*,audio/*"
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void receiver.loadMediaThumbnail(file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {(receiver.media.title || receiver.media.thumbnailDataUrl) && (
                    <button
                      type="button"
                      onClick={receiver.clearMediaPreview}
                      aria-label="Clear synced media"
                      className="hw-cap min-h-[34px] min-w-[34px] rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[#e0632a]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </section>
          </div>

          {/* Authenticated Packet Log */}
          <section className="hw-panel rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Received Event Log</h2>
              <button
                type="button"
                onClick={receiver.clearLog}
                className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                Clear log
              </button>
            </div>
            <div className="hw-well rounded-xl max-h-56 overflow-y-auto divide-y divide-[var(--border-hairline)] font-mono text-[11px]">
              {receiver.eventLog.length === 0 ? (
                <div className="p-4 text-[var(--text-muted)]">
                  No authenticated input packets received yet.
                </div>
              ) : (
                receiver.eventLog.map((entry) => (
                  <div key={entry.id} className="px-3 py-2 flex items-center gap-3">
                    <span className="text-[var(--text-muted)] tabular-nums w-10 shrink-0">
                      #{entry.seq}
                    </span>
                    <span className="text-[#e0632a] w-28 truncate shrink-0">{entry.type}</span>
                    <span className="text-[var(--text-primary)] truncate flex-1">
                      {entry.summary}
                    </span>
                    <span className="text-[var(--text-muted)] tabular-nums shrink-0 hidden sm:inline">
                      {new Date(entry.at).toLocaleTimeString()}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
