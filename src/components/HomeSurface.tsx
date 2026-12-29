import {Laptop, Settings, ArrowRight} from 'lucide-react';
import type {ConnectionState, HostInfo, SavedDevice} from '../shared/protocol';

interface HomeSurfaceProps {
  connectionState: ConnectionState;
  hostInfo: HostInfo | null;
  hostOnline: boolean;
  latencyMs: number | null;
  recentDevice: SavedDevice | null;
  onConnectClick: () => void;
  onDisconnectClick: () => void;
  onOpenSettings: () => void;
  onOpenReceiver: () => void;
  onNavigateKeyboard: () => void;
}

const STATE_LABEL: Record<ConnectionState, string> = {
  disconnected: 'Disconnected',
  discovering: 'Discovering receivers',
  pairing: 'Pairing',
  authenticating: 'Authenticating',
  connecting: 'Connecting',
  connected: 'Connected',
  reconnecting: 'Reconnecting',
  failed: 'Connection failed',
  permission_required: 'Permission required',
  unsupported: 'Unsupported',
};

export function HomeSurface({
  connectionState,
  hostInfo,
  hostOnline,
  latencyMs,
  recentDevice,
  onConnectClick,
  onDisconnectClick,
  onOpenSettings,
  onOpenReceiver,
  onNavigateKeyboard,
}: HomeSurfaceProps) {
  const isConnected = connectionState === 'connected';
  const showDot = isConnected && hostOnline;

  return (
    <div className="min-h-full w-full flex flex-col items-center justify-between md:justify-center md:gap-8 px-4 sm:px-6 py-4 sm:py-8 md:py-6 max-w-4xl mx-auto">
      {/* Top quiet header row (mobile only; tablet/desktop uses unified top nav bar) */}
      <div className="md:hidden w-full flex items-center justify-between gap-4">
        <img src="/cursorh-logo-white.svg" alt="CURSORH" className="h-9 w-10 object-contain" />
        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Open settings"
          className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
        >
          <Settings className="w-5 h-5" />
        </button>
      </div>

      {/* Central industrial focal anchor */}
      <div className="w-full flex flex-col items-center justify-center text-center my-auto md:my-0 py-3 sm:py-6 md:py-2">
        {/* Minimal hardware schematic representation */}
        <div className="w-full max-w-[240px] sm:max-w-[330px] md:max-w-[390px] mb-5 sm:mb-9 [@media(max-height:480px)]:max-w-[200px] [@media(max-height:480px)]:mb-3">
          <svg
            viewBox="0 0 360 190"
            className="w-full h-auto max-h-[30dvh]"
            role="img"
            aria-label="Phone linked to computer receiver"
          >
            {/* Subtle base rail */}
            <line
              x1="44"
              y1="158"
              x2="316"
              y2="158"
              stroke="currentColor"
              strokeOpacity="0.14"
              strokeWidth="1"
            />

            {/* Phone body */}
            <rect
              x="44"
              y="46"
              width="72"
              height="112"
              rx="10"
              fill="var(--surface-cap)"
              stroke="var(--border-strong)"
              strokeWidth="1.5"
            />
            <rect
              x="51"
              y="56"
              width="58"
              height="82"
              rx="4"
              fill="var(--surface-well)"
              stroke="var(--border-hairline)"
              strokeWidth="1"
            />
            <line
              x1="68"
              y1="146"
              x2="92"
              y2="146"
              stroke="currentColor"
              strokeOpacity="0.28"
              strokeWidth="2"
              strokeLinecap="round"
            />
            {/* Minimal trackpad crosshair on phone */}
            <line
              x1="80"
              y1="89"
              x2="80"
              y2="105"
              stroke={isConnected ? '#2878f0' : 'currentColor'}
              strokeOpacity={isConnected ? '0.9' : '0.28'}
              strokeWidth="1.25"
            />
            <line
              x1="72"
              y1="97"
              x2="88"
              y2="97"
              stroke={isConnected ? '#2878f0' : 'currentColor'}
              strokeOpacity={isConnected ? '0.9' : '0.28'}
              strokeWidth="1.25"
            />

            {/* Link bridge */}
            <line
              x1="126"
              y1="102"
              x2="180"
              y2="102"
              stroke={isConnected ? '#2878f0' : 'currentColor'}
              strokeOpacity={isConnected ? '0.95' : '0.22'}
              strokeWidth={isConnected ? '2' : '1.25'}
              strokeDasharray={isConnected ? undefined : '4 5'}
            />
            <circle
              cx="153"
              cy="102"
              r="3.5"
              fill={isConnected ? '#2878f0' : 'var(--surface-cap)'}
              stroke={isConnected ? '#2878f0' : 'var(--border-strong)'}
              strokeWidth="1.25"
            />

            {/* Desktop monitor chassis */}
            <rect
              x="190"
              y="34"
              width="126"
              height="92"
              rx="8"
              fill="var(--surface-cap)"
              stroke="var(--border-strong)"
              strokeWidth="1.5"
            />
            <rect
              x="198"
              y="42"
              width="110"
              height="74"
              rx="3"
              fill="var(--surface-well)"
              stroke="var(--border-hairline)"
              strokeWidth="1"
            />
            {/* Cursor mark inside monitor */}
            <polygon
              points="248,70 248,88 253,83 258,90 261,88 256,81 263,81"
              fill={isConnected ? '#2878f0' : 'currentColor'}
              fillOpacity={isConnected ? '1' : '0.32'}
            />
            {/* Monitor stand */}
            <rect
              x="244"
              y="126"
              width="18"
              height="24"
              fill="var(--surface-cap)"
              stroke="var(--border-strong)"
              strokeWidth="1.25"
            />
            <rect
              x="222"
              y="150"
              width="62"
              height="8"
              rx="2"
              fill="var(--surface-cap)"
              stroke="var(--border-strong)"
              strokeWidth="1.25"
            />
          </svg>
        </div>

        {/* Honest connection status line (no decorative pill or pulsing dot) */}
        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-[var(--text-secondary)] mb-4 sm:mb-5">
          {showDot && (
            <span
              className="inline-block w-2 h-2 rounded-full bg-[#2878f0]"
              aria-hidden="true"
            />
          )}
          <span className="font-medium">
            {isConnected && hostInfo
              ? `Connected to ${hostInfo.hostname}`
              : STATE_LABEL[connectionState]}
          </span>
          {isConnected && !hostOnline && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-[var(--text-muted)]">Waiting for receiver</span>
            </>
          )}
          {isConnected && latencyMs !== null && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-[var(--text-muted)]">
                {latencyMs} ms
              </span>
            </>
          )}
        </div>

        {/* Primary action */}
        <div className="flex flex-col sm:flex-row items-center gap-3 w-full max-w-xs sm:max-w-none justify-center">
          {isConnected ? (
            <>
              <button
                type="button"
                onClick={onNavigateKeyboard}
                className="w-full sm:w-auto hw-cap-accent min-h-[48px] px-7 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap"
              >
                Open Controls
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onDisconnectClick}
                className="w-full sm:w-auto hw-cap min-h-[48px] px-6 rounded-xl text-sm font-medium whitespace-nowrap"
              >
                Disconnect
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onConnectClick}
              className="w-full sm:w-auto hw-cap-accent min-h-[48px] px-8 rounded-xl text-sm font-semibold whitespace-nowrap"
            >
              Connect to PC
            </button>
          )}
        </div>

        {/* Optional recent device label (only shown when real paired device exists) */}
        {!isConnected && recentDevice && (
          <p className="mt-4 text-xs text-[var(--text-muted)]">
            Last paired: {recentDevice.hostName} · {recentDevice.hostOs}
          </p>
        )}
      </div>

      {/* Bottom quiet receiver link */}
      <div className="w-full flex items-center justify-center">
        <button
          type="button"
          onClick={onOpenReceiver}
          className="min-h-[44px] px-4 rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-2 transition-colors whitespace-nowrap"
        >
          <Laptop className="w-4 h-4" />
          Open PC Receiver on this screen
        </button>
      </div>
      <div className="w-full flex flex-wrap items-center justify-center gap-x-5 gap-y-2 pb-2 text-[11px] text-[var(--text-muted)]">
        <a href="https://cursorh.vercel.app/#downloads" target="_blank" rel="noreferrer" className="hover:text-[var(--text-primary)] underline underline-offset-4">
          Desktop engine downloads
        </a>
        <a href="https://cursorh.vercel.app/#downloads" target="_blank" rel="noreferrer" className="hover:text-[var(--text-primary)] underline underline-offset-4">
          Windows · Linux · macOS downloads
        </a>
        <a href="https://github.com/dmaximboi/cursorh/releases/download/v0.1.0/CURSORH-Android.apk" target="_blank" rel="noreferrer" className="hover:text-[var(--text-primary)] underline underline-offset-4">
          Get Android APK
        </a>

      </div>
    </div>
  );
}
