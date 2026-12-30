import {useCallback, useEffect, useRef, useState} from 'react';
import {AlertCircle, Camera, Check, Trash2, X} from 'lucide-react';
import type {
  ActiveHostSessionSummary,
  ConnectionState,
  HostInfo,
  SavedDevice,
} from '../shared/protocol';
import type {RuntimeCapabilities} from '../lib/capabilities';

const LAST_ENDPOINT_KEY = 'cursorh:last-desktop-endpoint';

interface ConnectionModalProps {
  open: boolean;
  onClose: () => void;
  state: ConnectionState;
  errorMessage: string | null;
  hostInfo: HostInfo | null;
  discoveredHosts: ActiveHostSessionSummary[];
  isDiscovering: boolean;
  savedDevices: SavedDevice[];
  capabilities: RuntimeCapabilities;
  onDiscover: (endpointBase?: string) => void;
  onPair: (params: {
    pin: string;
    endpointBase?: string;
    fallbackBases?: string[];
    sessionId?: string;
    deviceName?: string;
  }) => Promise<boolean>;
  onDisconnect: () => void;
  onForgetDevice: (id: string) => void;
}

function normalizeEndpoint(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^wss?:\/\//i.test(trimmed)) {
    return trimmed.replace(/^ws/i, 'http').replace(/\/ws$/i, '');
  }
  return `http://${trimmed}`;
}

export function ConnectionModal({
  open,
  onClose,
  state,
  errorMessage,
  hostInfo,
  savedDevices,
  capabilities,
  onPair,
  onDisconnect,
  onForgetDevice,
}: ConnectionModalProps) {
  const [scanning, setScanning] = useState(false);
  const [startingCamera, setStartingCamera] = useState(false);
  const [qrError, setQrError] = useState<string | null>(null);
  const [deviceName, setDeviceName] = useState('');
  const [manualPin, setManualPin] = useState('');
  const [manualEndpoint, setManualEndpoint] = useState(() => {
    try {
      return window.localStorage.getItem(LAST_ENDPOINT_KEY) || '';
    } catch {
      return '';
    }
  });

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const zxingStopRef = useRef<(() => void) | null>(null);
  const sessionActiveRef = useRef(false);
  const busyRef = useRef(false);
  const pairedRef = useRef(false);

  const stopCamera = useCallback(() => {
    sessionActiveRef.current = false;
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (zxingStopRef.current) {
      try {
        zxingStopRef.current();
      } catch {
        // ignore stop errors
      }
      zxingStopRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    busyRef.current = false;
    setStartingCamera(false);
    setScanning(false);
  }, []);

  useEffect(() => {
    if (!open) stopCamera();
    return () => stopCamera();
  }, [open, stopCamera]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const rememberEndpoint = (endpoint: string) => {
    try {
      window.localStorage.setItem(LAST_ENDPOINT_KEY, endpoint);
    } catch {
      // ignore storage quota/privacy errors
    }
  };

  const handleQrText = useCallback(
    async (raw: string) => {
      setQrError(null);
      try {
        const parsed = JSON.parse(raw.trim()) as {
          v?: string;
          s?: string;
          p?: string;
          u?: string;
          ips?: string[];
          port?: number;
        };
        if (
          parsed.v !== '1.0.0' ||
          !parsed.p ||
          !/^\d{6}$/.test(parsed.p) ||
          (!parsed.u && (!Array.isArray(parsed.ips) || parsed.ips.length === 0))
        ) {
          throw new Error('This QR code is not a valid CURSORH desktop pairing code.');
        }

        const primaryBase = parsed.u ? normalizeEndpoint(parsed.u) : '';
        const fallbackBases: string[] = [];
        const port = typeof parsed.port === 'number' && parsed.port > 0 ? parsed.port : 47832;
        if (Array.isArray(parsed.ips)) {
          for (const ip of parsed.ips) {
            if (typeof ip !== 'string' || !ip.trim()) continue;
            const candidate = `http://${ip.trim()}:${port}`;
            if (candidate !== primaryBase && !fallbackBases.includes(candidate)) {
              fallbackBases.push(candidate);
            }
          }
        }
        const endpointBase = primaryBase || fallbackBases.shift() || '';
        const url = new URL(endpointBase);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
          throw new Error('Unsupported desktop connection address.');
        }

        rememberEndpoint(endpointBase);
        setManualEndpoint(endpointBase);

        const ok = await onPair({
          pin: parsed.p,
          sessionId: parsed.s,
          endpointBase,
          fallbackBases,
          deviceName: deviceName.trim() || undefined,
        });
        if (ok) {
          pairedRef.current = true;
          stopCamera();
          onClose();
        }
      } catch (e) {
        setQrError(
          e instanceof Error ? e.message : 'Unable to read this CURSORH pairing QR code.',
        );
      }
    },
    [deviceName, onClose, onPair, stopCamera],
  );

  const startCamera = async () => {
    setQrError(null);
    pairedRef.current = false;

    if (!capabilities.camera || !capabilities.secureContext) {
      setQrError(
        'Camera scanning requires camera access in a secure app context (HTTPS or the Android app).',
      );
      return;
    }

    stopCamera();
    sessionActiveRef.current = true;
    setStartingCamera(true);
    setScanning(true);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: {ideal: 'environment'},
          width: {ideal: 1280},
          height: {ideal: 720},
        },
        audio: false,
      });

      // User may have closed the modal or tapped Stop while awaiting permission.
      if (!sessionActiveRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) {
        stream.getTracks().forEach((track) => track.stop());
        throw new Error('Camera preview could not initialize. Try again.');
      }

      video.srcObject = stream;
      video.setAttribute('playsinline', 'true');
      video.muted = true;
      await video.play();

      if (!sessionActiveRef.current) {
        stopCamera();
        return;
      }

      setStartingCamera(false);

      const handleDecoded = (text: string) => {
        if (!sessionActiveRef.current || pairedRef.current || busyRef.current || !text) return;
        busyRef.current = true;
        void handleQrText(text).finally(() => {
          busyRef.current = false;
        });
      };

      // Prefer native BarcodeDetector when available (fastest on Android Chrome / WebView).
      const NativeDetector = (
        window as unknown as {
          BarcodeDetector?: new (opts: {formats: string[]}) => {
            detect: (source: HTMLVideoElement) => Promise<Array<{rawValue?: string}>>;
          };
        }
      ).BarcodeDetector;

      let usingNative = false;
      if (typeof NativeDetector === 'function') {
        try {
          const detector = new NativeDetector({formats: ['qr_code']});
          usingNative = true;
          let lastDetectAt = 0;
          const scanFrame = (now: number) => {
            if (!sessionActiveRef.current || pairedRef.current) return;
            if (video.readyState >= 2 && now - lastDetectAt >= 180 && !busyRef.current) {
              lastDetectAt = now;
              detector
                .detect(video)
                .then((codes) => {
                  const first = codes[0]?.rawValue;
                  if (first) handleDecoded(first);
                })
                .catch(() => {
                  // Ignore single-frame detection failures.
                });
            }
            rafRef.current = window.requestAnimationFrame(scanFrame);
          };
          rafRef.current = window.requestAnimationFrame(scanFrame);
        } catch {
          usingNative = false;
        }
      }

      if (!usingNative) {
        const {BrowserMultiFormatReader} = await import('@zxing/browser');
        if (!sessionActiveRef.current) {
          stopCamera();
          return;
        }
        const reader = new BrowserMultiFormatReader();
        const controls = await reader.decodeFromStream(stream, video, (result) => {
          if (result) handleDecoded(result.getText());
        });
        if (!sessionActiveRef.current) {
          controls.stop();
          return;
        }
        zxingStopRef.current = () => controls.stop();
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (/notallowed|permission|denied/i.test(msg)) {
        setQrError('Camera permission was denied. Allow camera access in your device settings and try again.');
      } else if (/notfound|device|unavailable/i.test(msg)) {
        setQrError('No usable camera was found on this device. Pair with the 6-digit code below.');
      } else {
        setQrError(msg || 'Could not start the camera scanner.');
      }
      stopCamera();
    }
  };

  const handleManualPair = async () => {
    const normalized = normalizeEndpoint(manualEndpoint);
    if (!normalized) {
      setQrError('Enter your computer address, for example 192.168.1.20:47832.');
      return;
    }
    setQrError(null);
    rememberEndpoint(normalized);
    setManualEndpoint(normalized);
    const ok = await onPair({
      pin: manualPin,
      endpointBase: normalized,
      deviceName: deviceName.trim() || undefined,
    });
    if (ok) {
      stopCamera();
      onClose();
    }
  };

  if (!open) return null;
  const busy = state === 'pairing' || state === 'connecting' || state === 'authenticating';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Pair CURSORH desktop"
    >
      <div className="hw-panel w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl max-h-[90dvh] flex flex-col overflow-hidden pb-safe">
        <div className="flex items-center justify-between px-4 sm:px-5 py-4 border-b border-[var(--border-hairline)] shrink-0">
          <div>
            <h2 className="font-display text-base font-semibold tracking-tight">Connect CURSORH</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Scan the QR or enter the code from your desktop app.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/5"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {state === 'connected' && hostInfo && (
            <div className="rounded-xl p-4 hw-well flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                  <span className="truncate">{hostInfo.hostname}</span>
                </div>
                <p className="text-xs text-[var(--text-muted)] mt-1">
                  {hostInfo.platform} · Connected
                </p>
              </div>
              <button
                type="button"
                onClick={onDisconnect}
                className="hw-cap min-h-[40px] px-3 rounded-lg text-xs whitespace-nowrap"
              >
                Disconnect
              </button>
            </div>
          )}

          {errorMessage && (
            <div className="rounded-lg p-3 border border-red-500/40 bg-red-500/10 text-xs flex gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div className="rounded-2xl border border-[var(--border-hairline)] p-4 space-y-4">
            <div className="text-center space-y-1">
              <div className="text-sm font-semibold">Scan the QR on your computer</div>
              <p className="text-xs text-[var(--text-muted)]">
                Open CURSORH Desktop on the same Wi-Fi network. Its QR code appears automatically.
              </p>
            </div>

            <div className="hw-well rounded-xl overflow-hidden aspect-[4/3] max-h-[280px] mx-auto w-full relative flex items-center justify-center">
              <video
                ref={videoRef}
                playsInline
                autoPlay
                muted
                className={`w-full h-full object-cover ${scanning ? 'block' : 'hidden'}`}
              />
              {scanning && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex items-center justify-center"
                >
                  <div className="w-44 h-44 sm:w-48 sm:h-48 relative">
                    <span className="absolute top-0 left-0 w-7 h-7 border-t-2 border-l-2 border-[#2878f0] rounded-tl-lg" />
                    <span className="absolute top-0 right-0 w-7 h-7 border-t-2 border-r-2 border-[#2878f0] rounded-tr-lg" />
                    <span className="absolute bottom-0 left-0 w-7 h-7 border-b-2 border-l-2 border-[#2878f0] rounded-bl-lg" />
                    <span className="absolute bottom-0 right-0 w-7 h-7 border-b-2 border-r-2 border-[#2878f0] rounded-br-lg" />
                  </div>
                </div>
              )}
              {scanning && startingCamera && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/50 text-xs text-white">
                  Starting camera…
                </div>
              )}
              {!scanning && (
                <div className="p-6 text-center space-y-3">
                  <Camera className="w-9 h-9 mx-auto text-[var(--text-muted)]" />
                  <p className="text-xs text-[var(--text-secondary)]">
                    Point your camera at the QR code shown by CURSORH Desktop.
                  </p>
                  <button
                    type="button"
                    onClick={() => void startCamera()}
                    disabled={busy}
                    className="hw-cap-accent min-h-[44px] px-5 rounded-xl text-xs font-semibold"
                  >
                    Open QR Scanner
                  </button>
                </div>
              )}
            </div>

            {scanning && (
              <button
                type="button"
                onClick={stopCamera}
                className="w-full h-10 rounded-lg hw-cap text-xs font-medium"
              >
                Stop scanner
              </button>
            )}

            <div>
              <label
                htmlFor="cursorh-device-name"
                className="block text-xs text-[var(--text-secondary)] mb-1.5"
              >
                Phone name (optional)
              </label>
              <input
                id="cursorh-device-name"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                maxLength={40}
                placeholder="My phone"
                className="w-full h-10 px-3 rounded-lg hw-well text-xs outline-none focus:border-[#2878f0]"
              />
            </div>

            {qrError && (
              <div className="rounded-lg p-3 border border-red-500/40 bg-red-500/10 text-xs flex gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{qrError}</span>
              </div>
            )}

            <div className="border-t border-[var(--border-hairline)] pt-4 space-y-2.5">
              <div className="text-xs font-semibold">Pair with a code instead</div>
              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                Enter the local address and 6-digit code shown in CURSORH Desktop (for example{' '}
                <span className="font-mono">192.168.1.20:47832</span>).
              </p>
              <input
                aria-label="Desktop address"
                value={manualEndpoint}
                onChange={(e) => setManualEndpoint(e.target.value)}
                placeholder="192.168.1.20:47832"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                className="w-full h-10 px-3 rounded-lg hw-well text-xs font-mono outline-none focus:border-[#2878f0]"
              />
              <div className="flex gap-2">
                <input
                  aria-label="Six-digit pairing code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={manualPin}
                  onChange={(e) => setManualPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="6-digit code"
                  className="min-w-0 flex-1 h-10 px-3 rounded-lg hw-well text-xs font-mono outline-none tracking-[0.2em] focus:border-[#2878f0]"
                />
                <button
                  type="button"
                  disabled={busy || manualPin.length !== 6 || !manualEndpoint.trim()}
                  onClick={() => void handleManualPair()}
                  className="hw-cap-accent min-h-[40px] px-5 rounded-lg text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
                >
                  {busy ? 'Pairing…' : 'Pair'}
                </button>
              </div>
            </div>

          </div>

          <div className="flex items-center justify-center text-xs text-[var(--text-muted)]">
            <a
              href="https://cursorh.vercel.app/download/desktop"
              target="_blank"
              rel="noreferrer"
              className="min-h-[36px] px-4 inline-flex items-center gap-1.5 hover:text-[var(--text-primary)] underline underline-offset-4 transition-colors whitespace-nowrap"
            >
              Download desktop
            </a>
          </div>

          {savedDevices.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-medium text-[var(--text-secondary)]">Paired devices</div>
              {savedDevices.map((dev) => (
                <div
                  key={dev.id}
                  className="hw-well rounded-xl px-3 py-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium truncate">{dev.hostName}</div>
                    <div className="text-[11px] text-[var(--text-muted)] truncate">{dev.hostOs}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onForgetDevice(dev.id)}
                    aria-label={`Forget ${dev.hostName}`}
                    className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[#2878f0]"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
