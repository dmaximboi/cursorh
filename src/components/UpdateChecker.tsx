import {useCallback, useEffect, useRef, useState} from 'react';
import {Capacitor} from '@capacitor/core';
import {App} from '@capacitor/app';
import {Download, X} from 'lucide-react';
import pkg from '../../package.json';

type ReleaseAsset = {name: string; browser_download_url: string};
type Release = {tag_name: string; draft: boolean; published_at: string | null; assets: ReleaseAsset[]};

const AUTO_CHECK_COOLDOWN_MS = 30 * 60 * 1000;

function compareVersions(a: string, b: string) {
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split(/[.+-]/)
      .slice(0, 4)
      .map((x) => Number.parseInt(x, 10) || 0);
  const av = parse(a);
  const bv = parse(b);
  for (let i = 0; i < 4; i += 1) {
    if ((av[i] ?? 0) !== (bv[i] ?? 0)) return (av[i] ?? 0) - (bv[i] ?? 0);
  }
  return 0;
}

function findCanonicalApk(assets: ReleaseAsset[]) {
  return (
    assets.find((asset) => asset.name === 'Cursorh.apk') ??
    assets.find((asset) => asset.name === 'CURSORH-Android.apk') ??
    null
  );
}

export type AndroidUpdate = {version: string; url: string};
export type UpdateStatus = 'checking' | 'up-to-date' | 'update-available' | 'error';

export function useAndroidUpdates() {
  const isNative = Capacitor.isNativePlatform();
  const [update, setUpdate] = useState<AndroidUpdate | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState<UpdateStatus>('up-to-date');
  const [installedVersion, setInstalledVersion] = useState<string>(`${pkg.version}.${pkg.build}`);
  const checkingRef = useRef(false);
  const lastCheckedRef = useRef(0);

  const check = useCallback(
    async (manual = false) => {
      if (checkingRef.current) return;
      if (!manual && !isNative) return;
      if (!manual && Date.now() - lastCheckedRef.current < AUTO_CHECK_COOLDOWN_MS) return;

      checkingRef.current = true;
      lastCheckedRef.current = Date.now();
      setChecking(true);
      setStatus('checking');

      try {
        let currentVersion = `${pkg.version}.${pkg.build}`;
        if (isNative) {
          const info = await App.getInfo();
          currentVersion = info.version;
        }
        setInstalledVersion(currentVersion);

        const response = await fetch(
          'https://api.github.com/repos/dmaximboi/cursorh/releases?per_page=20',
          {cache: 'no-store', headers: {Accept: 'application/vnd.github+json'}},
        );
        if (!response.ok) throw new Error('Release check failed');
        const releases = (await response.json()) as Release[];
        const candidates = releases
          .filter((release) => !release.draft && findCanonicalApk(release.assets ?? []))
          .sort((a, b) => Date.parse(b.published_at ?? '') - Date.parse(a.published_at ?? ''));
        const release = candidates[0];
        const apk = release ? findCanonicalApk(release.assets ?? []) : null;

        if (release && apk && compareVersions(release.tag_name, currentVersion) > 0) {
          setUpdate({version: release.tag_name.replace(/^v/i, ''), url: apk.browser_download_url});
          setDismissed(false);
          setStatus('update-available');
        } else {
          setUpdate(null);
          setStatus('up-to-date');
        }
      } catch (error) {
        console.warn('[CURSORH] Could not check for Android updates', error);
        setStatus('error');
      } finally {
        checkingRef.current = false;
        setChecking(false);
      }
    },
    [isNative],
  );

  useEffect(() => {
    if (!isNative) return;
    let active = true;
    let removeListener: (() => void) | undefined;
    void check(false);
    void App.addListener('appStateChange', ({isActive}) => {
      if (isActive) void check(false);
    }).then((handle) => {
      if (active) {
        removeListener = () => {
          void handle.remove();
        };
      } else {
        void handle.remove();
      }
    });
    return () => {
      active = false;
      removeListener?.();
    };
  }, [check, isNative]);

  return {
    update,
    dismissed,
    checking,
    status,
    installedVersion,
    check: () => check(true),
    dismiss: () => setDismissed(true),
  };
}

export function UpdateChecker({
  update,
  dismissed,
  onDismiss,
}: {
  update: AndroidUpdate | null;
  dismissed: boolean;
  onDismiss: () => void;
}) {
  const open = Boolean(update && !dismissed);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onDismiss]);

  if (!update || dismissed) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cursorh-update-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onDismiss();
      }}
    >
      <div className="relative w-full max-w-sm rounded-2xl border border-[#2878f0]/35 bg-[var(--surface-panel)] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.65),0_0_40px_rgba(40,120,240,0.14)]">
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Close update popup"
          className="absolute top-3.5 right-3.5 min-h-[34px] min-w-[34px] rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-white/5 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex flex-col items-center text-center">
          <div className="w-14 h-14 rounded-2xl bg-[radial-gradient(circle_at_50%_35%,rgba(79,149,255,0.28)_0%,rgba(40,120,240,0.16)_52%,rgba(10,16,30,0.92)_100%)] border border-[#2878f0]/50 shadow-[0_0_24px_rgba(40,120,240,0.38)] flex items-center justify-center mb-4">
            <img
              src="/cursorh-logo-white.svg"
              alt="CURSORH"
              className="w-7 h-7 object-contain drop-shadow-[0_0_8px_rgba(91,157,255,0.85)]"
            />
          </div>

          <h2
            id="cursorh-update-title"
            className="font-display text-lg font-bold tracking-tight text-[var(--text-primary)]"
          >
            CURSORH {update.version} is available
          </h2>
          <p className="text-xs text-[var(--text-secondary)] mt-2 leading-relaxed">
            A newer version is ready. Download the latest APK to update this app.
          </p>

          <div className="w-full mt-5 flex flex-col gap-2">
            <a
              href={update.url}
              target="_blank"
              rel="noreferrer"
              className="w-full h-11 rounded-xl bg-[#2878f0] hover:bg-[#3a87f7] active:scale-[0.99] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-[0_8px_20px_rgba(40,120,240,0.35)] transition-all"
            >
              <Download className="w-4 h-4" /> Update now
            </a>
            <button
              type="button"
              onClick={onDismiss}
              className="w-full h-10 rounded-xl text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-white/5 transition-colors"
            >
              Later
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
