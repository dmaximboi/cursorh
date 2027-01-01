import {App as CapacitorApp} from '@capacitor/app';
import {ScreenOrientation, type OrientationLockType} from '@capacitor/screen-orientation';
import {Capacitor} from '@capacitor/core';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Home,
  Keyboard,
  Move3d,
  MousePointer2,
  SlidersHorizontal,
  Settings,
  QrCode,
  Lock,
  LockOpen,
  Move,
  Sparkles,
} from 'lucide-react';
import type {SavedDevice, SurfaceId} from './shared/protocol';
import {
  DEFAULT_SETTINGS,
  applyTheme,
  loadSavedDevices,
  loadSettings,
  saveSavedDevices,
  saveSettings,
  type CursorhSettings,
} from './lib/settings';
import {detectCapabilities} from './lib/capabilities';
import {triggerHaptic} from './lib/audioHaptics';
import {useControllerTransport} from './hooks/useControllerTransport';
import {Adjustable} from './components/Adjustable';
import {HomeSurface} from './components/HomeSurface';
import {KeyboardSurface} from './components/KeyboardSurface';
import {MotionMouseSurface} from './components/MotionMouseSurface';
import {PrecisionCursorSurface} from './components/PrecisionCursorSurface';
import {ControlSurface} from './components/ControlSurface';
import {AiSurface} from './components/AiSurface';
import {ConnectionModal} from './components/ConnectionModal';
import {UpdateChecker, useAndroidUpdates} from './components/UpdateChecker';
import {SettingsView} from './components/SettingsView';

const SURFACE_ORDER: SurfaceId[] = ['home', 'keyboard', 'mouse', 'cursor', 'control', 'ai'];

const SURFACE_META: Record<
  SurfaceId,
  {label: string; icon: React.ComponentType<{className?: string}>}
> = {
  home: {label: 'Home', icon: Home},
  keyboard: {label: 'Keyboard', icon: Keyboard},
  mouse: {label: 'Mouse', icon: Move3d},
  cursor: {label: 'Cursor', icon: MousePointer2},
  control: {label: 'Control', icon: SlidersHorizontal},
  ai: {label: 'AI', icon: Sparkles},
};

export default function App() {
  const capabilities = useMemo(() => detectCapabilities(), []);
  const androidUpdates = useAndroidUpdates();

  const [settings, setSettings] = useState<CursorhSettings>(() => loadSettings());
  const [savedDevices, setSavedDevices] = useState<SavedDevice[]>(() => loadSavedDevices());
  const [activeSurface, setActiveSurface] = useState<SurfaceId>(() => {
    const initial = loadSettings();
    return initial.restoreLastSurface ? initial.lastSurface : 'home';
  });
  const [connectOpen, setConnectOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [touchpadActive, setTouchpadActive] = useState(false);

  const swipeStartRef = useRef<{x: number; y: number} | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    applyTheme(settings.theme);
    saveSettings(settings);
    if (settings.theme === 'system' && window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = () => applyTheme('system');
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
  }, [settings]);

  const updateSettings = useCallback((patch: Partial<CursorhSettings>) => {
    setSettings((prev) => ({...prev, ...patch}));
  }, []);

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
  }, []);

  const handlePairedSaved = useCallback((device: SavedDevice) => {
    setSavedDevices((prev) => {
      const filtered = prev.filter(
        (d) => !(d.hostName === device.hostName && d.endpointUrl === device.endpointUrl),
      );
      const next = [device, ...filtered].slice(0, 10);
      saveSavedDevices(next);
      return next;
    });
  }, []);

  const handleForgetDevice = useCallback((id: string) => {
    setSavedDevices((prev) => {
      const next = prev.filter((d) => d.id !== id);
      saveSavedDevices(next);
      return next;
    });
  }, []);

  const transport = useControllerTransport({
    autoReconnect: settings.autoReconnect,
    timeoutSec: settings.connectionTimeoutSec,
    onPairedSaved: handlePairedSaved,
  });


  useEffect(() => {
    if (mainRef.current) {
      mainRef.current.scrollTop = 0;
      mainRef.current.scrollLeft = 0;
    }
    window.scrollTo(0, 0);
  }, [activeSurface]);

  // Lock mode: stay on this tab so a stray touch can't switch away.
  const [locked, setLocked] = useState(false);
  const [editing, setEditing] = useState(false);

  const navigateSurface = useCallback(
    (next: SurfaceId) => {
      if (locked || next === activeSurface) return;
      setEditing(false);
      triggerHaptic(settings.haptics, 5);
      setActiveSurface(next);
      updateSettings({lastSurface: next});
    },
    [activeSurface, locked, settings.haptics, updateSettings],
  );

  // Auto tilt: sideways opens the chosen screen; upright returns to where you were.
  const portraitSurface = useRef<SurfaceId>(activeSurface);
  const surfaceRef = useRef<SurfaceId>(activeSurface);
  surfaceRef.current = activeSurface;
  const landscapeRef = useRef(settings.landscapeSurface);
  landscapeRef.current = settings.landscapeSurface;
  const navigateRef = useRef(navigateSurface);
  navigateRef.current = navigateSurface;
  const side = useRef<OrientationLockType>('portrait-primary');
  // Auto tilt reads gravity itself, so it works with the phone's auto-rotate off.
  useEffect(() => {
    if (!settings.autoTilt) return;
    let candidate = side.current;
    let since = 0;
    const onMotion = (ev: DeviceMotionEvent) => {
      const g = ev.accelerationIncludingGravity;
      if (!g || g.x === null || g.y === null) return;
      let next = side.current;
      // Lying flat or in between keeps the current side.
      if (Math.abs(g.x) > 6.5 && Math.abs(g.y) < 5) next = g.x > 0 ? 'landscape-primary' : 'landscape-secondary';
      else if (g.y > 6.5 && Math.abs(g.x) < 5) next = 'portrait-primary';
      const now = performance.now();
      if (next !== candidate) {
        candidate = next;
        since = now;
        return;
      }
      if (next === side.current || now - since < 250) return;
      const wasSideways = side.current.startsWith('landscape');
      const sideways = next.startsWith('landscape');
      side.current = next;
      if (Capacitor.isNativePlatform()) void ScreenOrientation.lock({orientation: next}).catch(() => {});
      if (wasSideways === sideways) return;
      (document.activeElement as HTMLElement | null)?.blur();
      if (sideways) {
        portraitSurface.current = surfaceRef.current;
        // The game pad is already sideways, so turning the phone keeps it open.
        navigateRef.current(surfaceRef.current === 'control' ? 'control' : landscapeRef.current);
      } else {
        navigateRef.current(portraitSurface.current);
      }
    };
    window.addEventListener('devicemotion', onMotion);
    return () => {
      window.removeEventListener('devicemotion', onMotion);
      side.current = 'portrait-primary';
      if (Capacitor.isNativePlatform()) void ScreenOrientation.unlock().catch(() => {});
    };
  }, [settings.autoTilt]);

  useEffect(() => {
    if (!side.current.startsWith('landscape')) return;
    if (activeSurface === 'keyboard' || activeSurface === 'control' || activeSurface === 'cursor') {
      updateSettings({landscapeSurface: activeSurface});
    }
  }, [activeSurface]);

  // Android's back button and gesture go back one screen.
  const backRef = useRef(() => {});
  backRef.current = () => {
    if (connectOpen) setConnectOpen(false);
    else if (settingsOpen) setSettingsOpen(false);
    else if (editing) setEditing(false);
    else if (locked) setLocked(false);
    else if (activeSurface !== 'home') navigateSurface('home');
    else void CapacitorApp.minimizeApp();
  };
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const listener = CapacitorApp.addListener('backButton', () => backRef.current());
    return () => void listener.then((l) => l.remove());
  }, []);

  const handleSwipeStart = (e: React.TouchEvent) => {
    if (!settings.swipeEnabled || touchpadActive || activeSurface !== 'home' && activeSurface !== 'keyboard') {
      swipeStartRef.current = null;
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target && target.closest('input, textarea, select, [role="application"], [data-space-scrub]')) {
      swipeStartRef.current = null;
      return;
    }
    const t = e.touches[0];
    if (t && e.touches.length === 1) {
      swipeStartRef.current = {x: t.clientX, y: t.clientY};
    }
  };

  const handleSwipeEnd = (e: React.TouchEvent) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || !settings.swipeEnabled || touchpadActive) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < 64 || Math.abs(dy) > Math.abs(dx) * 0.7) return;
    const idx = SURFACE_ORDER.indexOf(activeSurface);
    if (dx < 0 && idx < SURFACE_ORDER.length - 1) {
      navigateSurface(SURFACE_ORDER[idx + 1]);
    } else if (dx > 0 && idx > 0) {
      navigateSurface(SURFACE_ORDER[idx - 1]);
    }
  };

  const activeIndex = SURFACE_ORDER.indexOf(activeSurface);

  return (
    <div className="fixed inset-0 w-full flex flex-col hw-canvas overflow-hidden">
      {/* Unified hardware bar: compact top bar on mobile non-Home, full single-line nav bar on tablet/desktop (>=768px) */}
      <header
        className={`${
          activeSurface === 'home' ? 'hidden md:flex' : 'flex'
        } relative box-content h-10 pt-[max(env(safe-area-inset-top),24px)] md:box-border md:h-12 md:pt-0 [@media(max-height:500px)]:h-10 [@media(max-height:500px)]:pt-0 px-3 sm:px-5 items-center justify-between gap-2 sm:gap-4 border-b border-[var(--border-hairline)] bg-[var(--surface-panel)] shrink-0 z-20`}
      >
        <button
          type="button"
          onClick={() => navigateSurface('home')}
          aria-label="CURSORH home"
          className="font-display text-xs sm:text-sm font-bold tracking-[0.14em] whitespace-nowrap shrink-0 min-h-[28px] flex items-center gap-2"
        >
          <img src="/cursorh-logo-white.svg" alt="" className="h-6 w-7 object-contain bg-[#050505] rounded-md p-0.5" />
          <span className="hidden md:inline">CURSORH</span>
        </button>

        {/* Mobile centered brand name (logo stays at top-left) */}
        <span
          className="md:hidden pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-3 [@media(max-height:500px)]:bottom-3 font-display text-xs font-bold tracking-[0.16em] whitespace-nowrap"
          aria-hidden="true"
        >
          CURSORH
        </span>

        {/* Tablet/desktop primary surface switcher (single-line, always visible at top) */}
        <nav
          aria-label="Peripheral surfaces"
          className="hidden md:flex items-center h-full gap-1 lg:gap-2"
        >
          {SURFACE_ORDER.map((id) => {
            const {label, icon: Icon} = SURFACE_META[id];
            const active = activeSurface === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => navigateSurface(id)}
                disabled={locked && !active}
                aria-current={active ? 'page' : undefined}
                className={`relative h-full px-3 lg:px-4 inline-flex items-center gap-1.5 text-xs lg:text-[13px] font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'text-[var(--text-primary)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                }`}
              >
                <Icon className="w-[15px] h-[15px] shrink-0" />
                <span>{label}</span>
                {active && (
                  <span
                    className="absolute bottom-0 left-3 right-3 h-0.5 bg-[#2878f0] rounded-full"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={() => setEditing((v) => !v)}
          aria-pressed={editing}
          aria-label={editing ? 'Finish adjusting layout' : 'Adjust layout'}
          className={`ml-auto h-8 w-8 shrink-0 rounded-xl flex items-center justify-center ${editing ? 'hw-cap-accent' : 'text-[var(--text-secondary)]'}`}
        >
          <Move className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            triggerHaptic(settings.haptics, 12);
            setLocked((v) => !v);
          }}
          aria-pressed={locked}
          aria-label={locked ? 'Unlock tabs' : 'Lock this tab'}
          className={`-ml-1 h-8 w-8 shrink-0 rounded-xl flex items-center justify-center ${locked ? 'hw-cap-accent' : 'text-[var(--text-secondary)]'}`}
        >
          {locked ? <Lock className="w-4 h-4" /> : <LockOpen className="w-4 h-4" />}
        </button>

        {/* Right utility cluster */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setConnectOpen(true)}
            className="md:hidden min-h-[34px] px-2 rounded-lg inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] whitespace-nowrap"
          >
            {transport.isConnected && transport.hostOnline ? (
              <span className="inline-block w-2 h-2 rounded-full bg-[#2878f0]" aria-hidden="true" />
            ) : (
              <QrCode className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline truncate max-w-[90px]">
              {transport.isConnected && transport.hostInfo
                ? transport.hostInfo.hostname
                : transport.state === 'reconnecting'
                  ? 'Reconnecting'
                  : 'Connect'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setConnectOpen(true)}
            className="hidden md:inline-flex min-h-[36px] px-2.5 rounded-lg items-center gap-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 whitespace-nowrap transition-colors"
          >
            {transport.isConnected && transport.hostOnline ? (
              <span className="inline-block w-2 h-2 rounded-full bg-[#2878f0]" aria-hidden="true" />
            ) : (
              <QrCode className="w-3.5 h-3.5" />
            )}
            <span className="truncate max-w-[120px]">
              {transport.isConnected && transport.hostInfo
                ? transport.hostInfo.hostname
                : transport.state === 'reconnecting'
                  ? 'Reconnecting'
                  : 'Connect'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="Open settings"
            className="min-h-[30px] min-w-[30px] rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-black/5 dark:hover:bg-white/5 shrink-0 transition-colors"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Horizontal swipeable pager stage */}
      <main
        ref={mainRef}
        className="flex-1 min-h-0 relative overflow-hidden"
        onTouchStart={handleSwipeStart}
        onTouchEnd={handleSwipeEnd}
      >
        <div
          className={`h-full min-h-0 flex ${
            settings.transitionStyle === 'smooth'
              ? 'transition-transform duration-150 ease-[cubic-bezier(0.16,1,0.3,1)]'
              : ''
          }`}
          style={{
            width: `${SURFACE_ORDER.length * 100}%`,
            transform: `translateX(-${activeIndex * (100 / SURFACE_ORDER.length)}%)`,
          }}
        >
          <div
            aria-hidden={activeSurface !== 'home'}
            inert={activeSurface !== 'home'}
            className="h-full min-h-0 shrink-0 overflow-y-auto"
            style={{width: `${100 / SURFACE_ORDER.length}%`}}
          >
            <HomeSurface
              connectionState={transport.state}
              hostInfo={transport.hostInfo}
              hostOnline={transport.hostOnline}
              latencyMs={transport.latencyMs}
              recentDevice={savedDevices[0] ?? null}
              onConnectClick={() => setConnectOpen(true)}
              onDisconnectClick={transport.disconnect}
              onOpenSettings={() => setSettingsOpen(true)}
              onNavigateKeyboard={() => navigateSurface('keyboard')}
            />
          </div>

          <div
            aria-hidden={activeSurface !== 'keyboard'}
            inert={activeSurface !== 'keyboard'}
            className="h-full min-h-0 shrink-0 overflow-hidden"
            style={{width: `${100 / SURFACE_ORDER.length}%`}}
          >
            <Adjustable id="keyboard" editing={editing && activeSurface === 'keyboard'}>
            <KeyboardSurface
              connected={transport.isConnected}
              isActive={activeSurface === 'keyboard'}
              settings={settings}
              onUpdateSettings={updateSettings}
              onSendInput={transport.sendInput}
              onReleaseAll={transport.releaseAll}
            />
            </Adjustable>
          </div>

          <div
            aria-hidden={activeSurface !== 'mouse'}
            inert={activeSurface !== 'mouse'}
            className="h-full min-h-0 shrink-0 overflow-hidden"
            style={{width: `${100 / SURFACE_ORDER.length}%`}}
          >
            <Adjustable id="mouse" editing={editing && activeSurface === 'mouse'}>
            <MotionMouseSurface
              connected={transport.isConnected}
              isActive={activeSurface === 'mouse'}
              settings={settings}
              onUpdateSettings={updateSettings}
              onSendInput={transport.sendInput}
              onQueueMove={transport.queueMouseMove}
              onReleaseAll={transport.releaseAll}
            />
            </Adjustable>
          </div>

          <div
            aria-hidden={activeSurface !== 'cursor'}
            inert={activeSurface !== 'cursor'}
            className="h-full min-h-0 shrink-0 overflow-hidden"
            style={{width: `${100 / SURFACE_ORDER.length}%`}}
          >
            <Adjustable id="cursor" editing={editing && activeSurface === 'cursor'}>
            <PrecisionCursorSurface
              onUpdateSettings={updateSettings}
              connected={transport.isConnected}
              settings={settings}
              onSendInput={transport.sendInput}
              onQueueMove={transport.queueMouseMove}
              onTouchActiveChange={setTouchpadActive}
            />
            </Adjustable>
          </div>

          <div
            aria-hidden={activeSurface !== 'control'}
            inert={activeSurface !== 'control'}
            className="h-full min-h-0 shrink-0 overflow-hidden"
            style={{width: `${100 / SURFACE_ORDER.length}%`}}
          >
            <Adjustable id="control" editing={editing && activeSurface === 'control'}>
            <ControlSurface
              locked={locked}
              connected={transport.isConnected}
              settings={settings}
              nowPlaying={transport.nowPlaying}
              onSendInput={transport.sendInput}
              onReleaseAll={transport.releaseAll}
            />
            </Adjustable>
          </div>

          <div
            aria-hidden={activeSurface !== 'ai'}
            inert={activeSurface !== 'ai'}
            className="h-full min-h-0 shrink-0 overflow-hidden"
            style={{width: `${100 / SURFACE_ORDER.length}%`}}
          >
            <AiSurface
              connected={transport.isConnected}
              isActive={activeSurface === 'ai'}
              aiState={transport.aiState}
              aiError={transport.aiError}
              aiTranscript={transport.aiTranscript}
              aiTranscribing={transport.aiTranscribing}
              onConnectClick={() => setConnectOpen(true)}
              onRequestStatus={transport.requestAiStatus}
              onSendTask={transport.sendAiTask}
              onSendVoice={transport.sendAiVoice}
              onStop={transport.sendAiStop}
              onApprove={transport.sendAiApproval}
              onAnswer={transport.sendAiAnswer}
              onClearError={transport.clearAiError}
              onClearTranscript={transport.clearAiTranscript}
            />
          </div>
        </div>
      </main>

      {/* Bottom hardware surface switcher (mobile <768px only; tablet/desktop uses unified top nav bar) */}
      <nav
        aria-label="Peripheral surfaces"
        className="md:hidden shrink-0 z-20 border-t border-[var(--border-hairline)] bg-[var(--surface-panel)] pb-safe"
      >
        <div className="max-w-2xl mx-auto grid grid-cols-6 h-12 sm:h-14 [@media(max-height:500px)]:h-10">
          {SURFACE_ORDER.map((id) => {
            const {label, icon: Icon} = SURFACE_META[id];
            const active = activeSurface === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => navigateSurface(id)}
                disabled={locked && !active}
                aria-current={active ? 'page' : undefined}
                className={`relative min-h-[40px] [@media(max-height:500px)]:min-h-[36px] flex flex-col [@media(max-height:500px)]:flex-row items-center justify-center gap-0.5 sm:gap-1 [@media(max-height:500px)]:gap-1.5 transition-colors whitespace-nowrap px-0.5 ${
                  active
                    ? 'text-[var(--text-primary)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                }`}
              >
                {active && (
                  <span
                    className="absolute top-0 left-1/2 -translate-x-1/2 w-6 h-0.5 bg-[#2878f0] rounded-full"
                    aria-hidden="true"
                  />
                )}
                <Icon className="w-[16px] h-[16px] sm:w-[18px] sm:h-[18px] shrink-0" />
                <span className="text-[10px] sm:text-[11px] font-medium tracking-tight truncate">
                  {label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Global API key change/delete approval prompt pushed from PC */}
      {transport.isConnected && transport.aiState?.pendingKeyApproval && (() => {
        const pk = transport.aiState.pendingKeyApproval;
        const isDelete = pk.action === 'delete';
        const label = pk.providerLabel || pk.provider;
        return (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="key-approval-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4"
          >
            <div className="w-full max-w-sm rounded-xl border border-[#2878f0] bg-[var(--surface-panel)] p-4 shadow-lg">
              <p className="text-[11px] font-medium uppercase tracking-wide text-[#2878f0]">
                Security check
              </p>
              <h2
                id="key-approval-title"
                className="mt-1 font-display text-base font-semibold text-[var(--text-primary)]"
              >
                {isDelete
                  ? `Do you want to delete your ${label} API key?`
                  : `Do you want to change this ${label} API key?`}
              </h2>
              <p className="mt-2 text-xs text-[var(--text-secondary)] leading-relaxed">
                {isDelete
                  ? 'Your PC asked to remove the saved encrypted key from the operating system credential store.'
                  : 'Your PC asked to replace the saved encrypted key. The key itself stays on your PC and is never sent to this phone.'}
              </p>
              <div className="mt-4 flex gap-2">
                <button
                  type="button"
                  onClick={() => transport.sendAiKeyApprove(pk.id, true)}
                  className="flex-1 h-9 rounded-lg bg-[#2878f0] text-white text-xs font-semibold hover:bg-[#1f63ca] transition-colors"
                >
                  Allow
                </button>
                <button
                  type="button"
                  onClick={() => transport.sendAiKeyApprove(pk.id, false)}
                  className="flex-1 h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-well)] text-[var(--text-primary)] text-xs font-semibold hover:border-[var(--border-strong)] transition-colors"
                >
                  Deny
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Connection / Pairing Modal */}
      <ConnectionModal
        open={connectOpen}
        onClose={() => setConnectOpen(false)}
        state={transport.state}
        errorMessage={transport.errorMessage}
        hostInfo={transport.hostInfo}
        discoveredHosts={transport.discoveredHosts}
        isDiscovering={transport.isDiscovering}
        savedDevices={savedDevices}
        capabilities={capabilities}
        onDiscover={transport.discoverHosts}
        onPair={transport.pairAndConnect}
        onDisconnect={transport.disconnect}
        onForgetDevice={handleForgetDevice}
      />

      {/* Full Settings Overlay */}
      {settingsOpen && (
        <SettingsView
          settings={settings}
          onUpdateSettings={updateSettings}
          onResetSettings={resetSettings}
          onClose={() => setSettingsOpen(false)}
          connectionState={transport.state}
          hostInfo={transport.hostInfo}
          latencyMs={transport.latencyMs}
          packetsSent={transport.packetsSent}
          lastDisconnectReason={transport.lastDisconnectReason}
          savedDevices={savedDevices}
          capabilities={capabilities}
          onForgetDevice={handleForgetDevice}
          onDisconnectAll={transport.unpairCurrent}
          onRemoveAll={() => {
            void transport.unpairCurrent();
            setSavedDevices([]);
            saveSavedDevices([]);
          }}
          onOpenConnect={() => {
            setSettingsOpen(false);
            setConnectOpen(true);
          }}
          appVersion={androidUpdates.installedVersion}
          updateAvailable={androidUpdates.update}
          updateStatus={androidUpdates.status}
          checkingForUpdates={androidUpdates.checking}
          onCheckForUpdates={androidUpdates.check}
        />
      )}

      {/* Update Available Overlay Popup */}
      <UpdateChecker
        update={androidUpdates.update}
        dismissed={androidUpdates.dismissed}
        onDismiss={androidUpdates.dismiss}
      />
    </div>
  );
}
