import {useCallback, useEffect, useRef, useState} from 'react';
import {
  Bluetooth,
  Camera,
  Check,
  Laptop,
  RefreshCw,
  Trash2,
  Wifi,
  X,
  AlertCircle,
} from 'lucide-react';
import type {
  ActiveHostSessionSummary,
  ConnectionState,
  HostInfo,
  SavedDevice,
} from '../shared/protocol';
import type {RuntimeCapabilities} from '../lib/capabilities';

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
    sessionId?: string;
    deviceName?: string;
  }) => Promise<boolean>;
  onDisconnect: () => void;
  onForgetDevice: (id: string) => void;
  onOpenReceiver?: () => void;
}

type ConnectTab = 'wifi' | 'qr' | 'bluetooth';

export function ConnectionModal({
  open,
  onClose,
  state,
  errorMessage,
  hostInfo,
  discoveredHosts,
  isDiscovering,
  savedDevices,
  capabilities,
  onDiscover,
  onPair,
  onDisconnect,
  onForgetDevice,
  onOpenReceiver,
}: ConnectionModalProps) {
  const [tab, setTab] = useState<ConnectTab>('wifi');
  const [pin, setPin] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [selectedSessionId, setSelectedSessionId] = useState<string | undefined>(undefined);
  const [deviceName, setDeviceName] = useState('');
  const [qrInput, setQrInput] = useState('');
  const [qrError, setQrError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const scanBusyRef = useRef(false);

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    scanBusyRef.current = false;
    setScanning(false);
  }, []);

  useEffect(() => {
    if (!open) {
      stopCamera();
      return;
    }
    onDiscover();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, onDiscover, stopCamera]);

  useEffect(() => {
    if (tab !== 'qr') {
      stopCamera();
    }
    return () => stopCamera();
  }, [tab, stopCamera]);

  const parseAndPairQr = useCallback(
    async (raw: string) => {
      setQrError(null);
      try {
        const parsed = JSON.parse(raw.trim()) as {
          s?: string;
          p?: string;
          u?: string;
        };
        if (!parsed.p || !/^\d{6}$/.test(parsed.p)) {
          setQrError('QR payload does not contain a valid 6-digit pairing PIN.');
          return;
        }
        const ok = await onPair({
          pin: parsed.p,
          sessionId: parsed.s,
          endpointBase: parsed.u || endpoint || undefined,
          deviceName: deviceName || undefined,
        });
        if (ok) {
          stopCamera();
          onClose();
        }
      } catch {
        setQrError('Invalid QR payload format. Expected CURSORH pairing JSON.');
      }
    },
    [deviceName, endpoint, onClose, onPair, stopCamera],
  );

  const startQrScanner = async () => {
    setQrError(null);
    if (!capabilities.camera) {
      setQrError('Camera access is not available in this browser.');
      return;
    }
    if (!capabilities.secureContext) {
      setQrError('Camera access requires HTTPS or localhost. Open the secure CURSORH website or use the Android app.');
      return;
    }
    const DetectorCtor = (window as unknown as {
      BarcodeDetector?: {
        new (opts: {formats: string[]}): {
          detect: (el: HTMLVideoElement) => Promise<Array<{rawValue?: string}>>;
        };
        getSupportedFormats?: () => Promise<string[]>;
      };
    }).BarcodeDetector;
    if (typeof DetectorCtor !== 'function') {
      setQrError('Native BarcodeDetector is unavailable in this browser. Use a supported Android Chromium browser or enter the PIN manually.');
      return;
    }
    try {
      if (DetectorCtor.getSupportedFormats) {
        const formats = await DetectorCtor.getSupportedFormats();
        if (!formats.includes('qr_code')) {
          setQrError('This device does not expose QR-code support through BarcodeDetector. Enter the 6-digit PIN in the Wi-Fi tab.');
          return;
        }
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {facingMode: {ideal: 'environment'}, width: {ideal: 1280}, height: {ideal: 720}},
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setScanning(true);

      const detector = new DetectorCtor({formats: ['qr_code']});

      scanTimerRef.current = window.setInterval(async () => {
        const video = videoRef.current;
        if (scanBusyRef.current || !video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
        scanBusyRef.current = true;
        try {
          const codes = await detector.detect(video);
          const value = codes.find((code) => typeof code.rawValue === 'string')?.rawValue;
          if (value && value.trim().startsWith('{')) {
            await parseAndPairQr(value);
          }
        } catch {
          // A camera frame can be temporarily undecodable; continue scanning.
        } finally {
          scanBusyRef.current = false;
        }
      }, 250);
    } catch {
      setQrError('Camera permission denied or unavailable.');
      stopCamera();
    }
  };

  if (!open) return null;

  const isBusy = state === 'pairing' || state === 'connecting' || state === 'authenticating';

  const handleSubmitPair = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onPair({
      pin,
      endpointBase: endpoint || undefined,
      sessionId: selectedSessionId,
      deviceName: deviceName || undefined,
    });
    if (ok) {
      setPin('');
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Connect to PC"
    >
      <div className="hw-panel w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl max-h-[90dvh] flex flex-col overflow-hidden pb-safe">
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[var(--border-hairline)]">
          <div>
            <h2 className="font-display text-base font-semibold tracking-tight">Connect to PC</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Authenticated local session · Protocol 1.0.0
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close connection dialog"
            className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:bg-black/5 dark:hover:bg-white/5"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Transport Tabs */}
        <div className="px-4 sm:px-5 pt-3">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-lg hw-well">
            <button
              type="button"
              onClick={() => setTab('wifi')}
              className={`min-h-[40px] rounded-md text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                tab === 'wifi'
                  ? 'bg-[var(--surface-cap)] text-[var(--text-primary)] shadow-sm'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Wifi className="w-3.5 h-3.5" />
              Wi-Fi
            </button>
            <button
              type="button"
              onClick={() => setTab('qr')}
              className={`min-h-[40px] rounded-md text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                tab === 'qr'
                  ? 'bg-[var(--surface-cap)] text-[var(--text-primary)] shadow-sm'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Camera className="w-3.5 h-3.5" />
              QR Code
            </button>
            <button
              type="button"
              onClick={() => setTab('bluetooth')}
              className={`min-h-[40px] rounded-md text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                tab === 'bluetooth'
                  ? 'bg-[var(--surface-cap)] text-[var(--text-primary)] shadow-sm'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Bluetooth className="w-3.5 h-3.5" />
              Bluetooth
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-3.5 space-y-4">
          {state === 'connected' && hostInfo && (
            <div className="rounded-xl p-4 hw-well flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <Check className="w-4 h-4 text-[#e0632a] shrink-0" />
                  <span className="truncate">{hostInfo.hostname}</span>
                </div>
                <p className="text-xs text-[var(--text-muted)] mt-0.5 truncate">
                  {hostInfo.platform} · Active WebSocket session
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onDisconnect();
                }}
                className="hw-cap min-h-[40px] px-3.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0"
              >
                Disconnect
              </button>
            </div>
          )}

          {errorMessage && (
            <div className="rounded-lg p-3 border border-[#e0632a]/40 bg-[#e0632a]/10 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-[#e0632a] shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {tab === 'wifi' && (
            <div className="space-y-5">
              {/* Discovered Receivers */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    Active receivers
                  </span>
                  <button
                    type="button"
                    onClick={() => onDiscover(endpoint || undefined)}
                    disabled={isDiscovering}
                    className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1 min-h-[32px] px-2 rounded"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isDiscovering ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>

                {discoveredHosts.length === 0 ? (
                  <div className="hw-well rounded-xl p-4 text-xs text-[var(--text-muted)] space-y-2">
                    <p>No active PC receiver found on this server yet.</p>
                    {onOpenReceiver && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenReceiver();
                        }}
                        className="text-[#e0632a] font-medium hover:underline"
                      >
                        Open PC Receiver on a computer to generate a pairing PIN
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {discoveredHosts.map((host) => {
                      const selected = selectedSessionId === host.sessionId;
                      return (
                        <button
                          key={host.sessionId}
                          type="button"
                          onClick={() =>
                            setSelectedSessionId(selected ? undefined : host.sessionId)
                          }
                          className={`w-full text-left rounded-xl p-3 flex items-center justify-between gap-3 transition-colors border ${
                            selected
                              ? 'border-[#e0632a] bg-[#e0632a]/10'
                              : 'border-[var(--border-hairline)] bg-[var(--surface-well)] hover:border-[var(--border-strong)]'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <Laptop className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                            <div className="min-w-0">
                              <div className="text-sm font-medium truncate">{host.hostName}</div>
                              <div className="text-xs text-[var(--text-muted)] truncate">
                                {host.hostOs} · {host.online ? 'Waiting' : 'Offline'}
                              </div>
                            </div>
                          </div>
                          {selected && (
                            <span className="text-xs font-medium text-[#e0632a] shrink-0">
                              Selected
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Manual Pair Form */}
              <form onSubmit={handleSubmitPair} className="space-y-3">
                <div>
                  <label
                    htmlFor="cursorh-pin"
                    className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                  >
                    6-digit pairing PIN
                  </label>
                  <input
                    id="cursorh-pin"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="Enter PIN shown on receiver"
                    className="w-full h-11 px-3 rounded-lg hw-well font-mono text-base tracking-[0.28em] tabular-nums placeholder:tracking-normal placeholder:font-sans placeholder:text-xs outline-none focus:border-[#e0632a]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="cursorh-endpoint"
                      className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                    >
                      Manual host address (optional)
                    </label>
                    <input
                      id="cursorh-endpoint"
                      type="text"
                      value={endpoint}
                      onChange={(e) => setEndpoint(e.target.value)}
                      placeholder="Same server (default)"
                      className="w-full h-10 px-3 rounded-lg hw-well text-xs font-mono outline-none focus:border-[#e0632a]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cursorh-device-name"
                      className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                    >
                      Device label (optional)
                    </label>
                    <input
                      id="cursorh-device-name"
                      type="text"
                      maxLength={40}
                      value={deviceName}
                      onChange={(e) => setDeviceName(e.target.value)}
                      placeholder="Auto-detected"
                      className="w-full h-10 px-3 rounded-lg hw-well text-xs outline-none focus:border-[#e0632a]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={pin.length !== 6 || isBusy}
                  className="w-full h-12 rounded-xl hw-cap-accent text-sm font-semibold disabled:opacity-45 disabled:pointer-events-none"
                >
                  {isBusy ? 'Authenticating...' : 'Pair and Connect'}
                </button>
              </form>

              {/* Saved Devices */}
              {savedDevices.length > 0 && (
                <div className="pt-2 border-t border-[var(--border-hairline)]">
                  <div className="text-xs font-medium text-[var(--text-secondary)] mb-2">
                    Previously paired
                  </div>
                  <div className="space-y-2">
                    {savedDevices.map((dev) => (
                      <div
                        key={dev.id}
                        className="hw-well rounded-xl px-3 py-2.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium truncate">{dev.hostName}</div>
                          <div className="text-[11px] text-[var(--text-muted)] truncate">
                            {dev.hostOs} · {new Date(dev.lastConnectedAt).toLocaleDateString()}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onForgetDevice(dev.id)}
                          aria-label={`Forget ${dev.hostName}`}
                          className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[#e0632a]"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'qr' && (
            <div className="space-y-4">
              <div className="hw-well rounded-xl overflow-hidden aspect-[4/3] max-h-[260px] mx-auto w-full relative flex items-center justify-center">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  className={`w-full h-full object-cover ${scanning ? 'block' : 'hidden'}`}
                />
                {!scanning && (
                  <div className="p-6 text-center space-y-3">
                    <Camera className="w-8 h-8 mx-auto text-[var(--text-muted)]" />
                    <p className="text-xs text-[var(--text-secondary)] max-w-xs mx-auto">
                      Scan the QR code displayed on the CURSORH PC Receiver to pair securely.
                    </p>
                    <button
                      type="button"
                      onClick={startQrScanner}
                      className="hw-cap min-h-[42px] px-4 rounded-lg text-xs font-medium"
                    >
                      Start Camera Scanner
                    </button>
                  </div>
                )}
              </div>

              {scanning && (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="w-full h-11 rounded-lg hw-cap text-xs font-medium"
                >
                  Stop Camera
                </button>
              )}

              {qrError && (
                <div className="rounded-lg p-3 border border-[#e0632a]/40 bg-[#e0632a]/10 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-[#e0632a] shrink-0 mt-0.5" />
                  <span>{qrError}</span>
                </div>
              )}

              <div className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
                <label
                  htmlFor="qr-payload-input"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Paste QR pairing payload
                </label>
                <div className="flex gap-2">
                  <input
                    id="qr-payload-input"
                    type="text"
                    value={qrInput}
                    onChange={(e) => setQrInput(e.target.value)}
                    placeholder='{"v":"1.0.0","s":"...","p":"..."}'
                    className="flex-1 h-10 px-3 rounded-lg hw-well text-xs font-mono outline-none focus:border-[#e0632a]"
                  />
                  <button
                    type="button"
                    disabled={!qrInput.trim() || isBusy}
                    onClick={() => parseAndPairQr(qrInput)}
                    className="hw-cap-accent min-h-[40px] px-4 rounded-lg text-xs font-medium whitespace-nowrap disabled:opacity-45"
                  >
                    Pair
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'bluetooth' && (
            <div className="space-y-4">
              <div className="hw-well rounded-xl p-4 space-y-2.5 text-xs">
                <div className="flex items-center gap-2 font-medium text-sm">
                  <Bluetooth className="w-4 h-4 text-[var(--text-secondary)]" />
                  <span>Direct Bluetooth HID Mode</span>
                </div>
                <p className="text-[var(--text-secondary)] leading-relaxed">
                  Runtime check: Web Bluetooth API is{' '}
                  <span className="font-mono font-medium text-[var(--text-primary)]">
                    {capabilities.webBluetooth ? 'present' : 'unavailable'}
                  </span>{' '}
                  on {capabilities.platformLabel}.
                </p>
                <p className="text-[var(--text-muted)] leading-relaxed">
                  Acting as a standard Bluetooth keyboard and mouse requires the native Android{' '}
                  <span className="font-mono">BluetoothHidDevice</span> profile (API 28+ with
                  manufacturer firmware support). Standard web browsers cannot register a device as
                  a Bluetooth HID peripheral.
                </p>
              </div>

              <button
                type="button"
                onClick={() => setTab('wifi')}
                className="w-full h-11 rounded-xl hw-cap-accent text-xs font-semibold"
              >
                Use Wi-Fi WebSocket Mode
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
