import {useEffect, useState} from 'react';
import {
  AlertTriangle,
  Clock,
  Lock,
  LogOut,
  Moon,
  Power,
  RotateCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {InputPayload, PowerAction} from '../../shared/protocol';
import type {CursorhSettings} from '../../lib/settings';
import {triggerHaptic, triggerMechanicalClick} from '../../lib/audioHaptics';
import {CompactSelect} from '../CompactSelect';

interface PowerControlsSurfaceProps {
  connected: boolean;
  settings: CursorhSettings;
  onSendInput: (payload: InputPayload) => boolean;
}

interface PowerActionDef {
  id: PowerAction;
  label: string;
  description: string;
  icon: React.ComponentType<{className?: string}>;
  confirmRequired: boolean;
}

const POWER_ACTIONS: PowerActionDef[] = [
  {
    id: 'lock',
    label: 'Lock',
    description: 'Lock active user session',
    icon: Lock,
    confirmRequired: false,
  },
  {
    id: 'sleep',
    label: 'Sleep',
    description: 'Suspend system to low power',
    icon: Moon,
    confirmRequired: false,
  },
  {
    id: 'hibernate',
    label: 'Hibernate',
    description: 'Save session state to disk',
    icon: Clock,
    confirmRequired: false,
  },
  {
    id: 'sign_out',
    label: 'Sign Out',
    description: 'Close apps and end session',
    icon: LogOut,
    confirmRequired: true,
  },
  {
    id: 'restart',
    label: 'Restart',
    description: 'Reboot the paired computer',
    icon: RotateCw,
    confirmRequired: true,
  },
  {
    id: 'shutdown',
    label: 'Shut Down',
    description: 'Power off the paired computer',
    icon: Power,
    confirmRequired: true,
  },
];

const DELAY_OPTIONS = [
  {value: '0', label: 'Immediate'},
  {value: '30', label: '30 sec'},
  {value: '60', label: '1 min'},
  {value: '300', label: '5 min'},
  {value: '900', label: '15 min'},
  {value: '1800', label: '30 min'},
  {value: '3600', label: '60 min'},
];

export function PowerControlsSurface({
  connected,
  settings,
  onSendInput,
}: PowerControlsSurfaceProps) {
  const [delayStr, setDelayStr] = useState('0');
  const [pendingConfirm, setPendingConfirm] = useState<PowerActionDef | null>(null);
  const [scheduled, setScheduled] = useState<{action: PowerAction; remainingSec: number} | null>(null);
  const [lastDispatched, setLastDispatched] = useState<string | null>(null);

  useEffect(() => {
    if (!scheduled || scheduled.remainingSec <= 0) return;
    const timer = window.setInterval(() => {
      setScheduled((prev) => {
        if (!prev) return null;
        if (prev.remainingSec <= 1) return null;
        return {...prev, remainingSec: prev.remainingSec - 1};
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [scheduled]);

  const dispatch = (action: PowerAction, delaySec: number) => {
    triggerHaptic(settings.haptics, 14);
    triggerMechanicalClick(settings.soundFeedback, action === 'shutdown' ? 0.7 : 0.95);
    const sent = onSendInput({type: 'power', action, delaySec});
    setLastDispatched(
      `${action.replace('_', ' ')}${delaySec > 0 ? ` (${delaySec}s)` : ''}${sent ? '' : ' · offline'}`,
    );
    if (delaySec > 0 && (action === 'sleep' || action === 'restart' || action === 'shutdown' || action === 'hibernate')) {
      setScheduled({action, remainingSec: delaySec});
    }
    setPendingConfirm(null);
  };

  const handleActionClick = (item: PowerActionDef) => {
    if (item.confirmRequired) {
      triggerHaptic(settings.haptics, 8);
      setPendingConfirm(item);
      return;
    }
    dispatch(item.id, Number(delayStr));
  };

  const handleCancelScheduled = () => {
    triggerHaptic(settings.haptics, 8);
    onSendInput({type: 'power', action: 'cancel_scheduled'});
    setScheduled(null);
    setLastDispatched('Cancelled scheduled action');
  };

  const formatCountdown = (s: number) => {
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  };

  return (
    <div className="h-full w-full overflow-y-auto px-3 sm:px-5 py-2 sm:py-3 max-w-3xl mx-auto flex flex-col">
      <div className="space-y-3 my-auto">
        {/* Top Control Header */}
        <div className="hw-panel rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-semibold">PC Power Controls</div>
            <div className="text-[11px] text-[var(--text-muted)] truncate">
              {lastDispatched ? `Last: ${lastDispatched}` : connected ? 'Ready' : 'Offline'}
            </div>
          </div>
          <CompactSelect
            value={delayStr}
            options={DELAY_OPTIONS}
            onChange={setDelayStr}
            ariaLabel="Action delay"
            size="sm"
          />
        </div>

        {/* Active scheduled countdown banner */}
        {scheduled && (
          <div className="hw-well rounded-xl px-3.5 py-2.5 border border-[#e0632a]/50 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Clock className="w-4 h-4 text-[#e0632a] shrink-0" />
              <span className="text-xs truncate">
                Scheduled <strong className="capitalize">{scheduled.action.replace('_', ' ')}</strong> in{' '}
                <span className="font-mono tabular-nums">{formatCountdown(scheduled.remainingSec)}</span>
              </span>
            </div>
            <button
              type="button"
              onClick={handleCancelScheduled}
              className="hw-cap h-8 px-2.5 rounded-lg text-[11px] font-medium text-[#e0632a] inline-flex items-center gap-1 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              Cancel
            </button>
          </div>
        )}

        {/* Inline confirmation gate for destructive actions */}
        {pendingConfirm && (
          <div className="hw-panel rounded-xl p-3.5 border border-[#e0632a]/60 space-y-2.5">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-[#e0632a] shrink-0 mt-0.5" />
              <div className="min-w-0 text-xs">
                <div className="font-semibold">
                  Confirm {pendingConfirm.label}
                  {Number(delayStr) > 0 ? ` in ${delayStr}s` : ''}?
                </div>
                <p className="text-[var(--text-muted)] mt-0.5">
                  This sends an authenticated <span className="font-mono">{pendingConfirm.id}</span> request to the paired computer receiver.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="hw-cap h-9 px-3 rounded-lg text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => dispatch(pendingConfirm.id, Number(delayStr))}
                className="hw-cap-accent h-9 px-3.5 rounded-lg text-xs font-semibold"
              >
                Send {pendingConfirm.label}
              </button>
            </div>
          </div>
        )}

        {/* Power Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {POWER_ACTIONS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleActionClick(item)}
                className="hw-cap rounded-xl p-3.5 sm:p-4 text-left flex flex-col gap-2 min-h-[90px] justify-between"
              >
                <div className="flex items-center justify-between w-full">
                  <Icon
                    className={`w-4 h-4 sm:w-5 sm:h-5 ${
                      item.confirmRequired ? 'text-[#e0632a]' : 'text-[var(--text-primary)]'
                    }`}
                  />
                  {item.confirmRequired && (
                    <span className="text-[9px] font-mono text-[var(--text-muted)]">confirm</span>
                  )}
                </div>
                <div>
                  <div className="text-xs sm:text-sm font-semibold">{item.label}</div>
                  <div className="text-[10px] sm:text-[11px] text-[var(--text-muted)] leading-snug mt-0.5">
                    {item.description}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Honest safety boundary notice */}
        <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)] px-1">
          <ShieldCheck className="w-3.5 h-3.5 text-[#e0632a] shrink-0" />
          <span>
            Allowlisted power events are forwarded only to your authenticated desktop companion and never executed on the web server.
          </span>
        </div>
      </div>
    </div>
  );
}
