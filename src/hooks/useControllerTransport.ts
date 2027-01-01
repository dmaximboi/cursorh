import {useCallback, useEffect, useRef, useState} from 'react';
import {
  PROTOCOL_VERSION,
  type ActiveHostSessionSummary,
  type AiStateSnapshot,
  type ClientEnvelope,
  type ConnectionState,
  type HostInfo,
  type InputPayload,
  type MotionSource,
  type NowPlayingState,
  type SavedDevice,
  type ServerEnvelope,
} from '../shared/protocol';
import {buildHttpBase, buildWsUrl, getSuggestedDeviceName} from '../lib/capabilities';
import {SecureSocket} from '../lib/secureSocket';

interface ControllerSessionCredentials {
  sessionId: string;
  deviceId: string;
  deviceToken: string;
  wsUrl: string;
  hostInfo: HostInfo;
  /** The PC's public key; a different one means it is not the same PC. */
  serverKey?: string;
  /** Only while pairing, never stored. */
  pin?: string;
  deviceName?: string;
  reached?: boolean;
}

export interface UseControllerTransportOptions {
  autoReconnect: boolean;
  timeoutSec: number;
  onPairedSaved: (device: SavedDevice) => void;
}

const CREDS_KEY = 'cursorh.session';

function loadCreds(): ControllerSessionCredentials | null {
  try {
    const saved = JSON.parse(localStorage.getItem(CREDS_KEY) || 'null');
    // Pairings made before encryption have no key and must be redone.
    return saved?.serverKey ? saved : null;
  } catch {
    return null;
  }
}

function storeCreds(creds: ControllerSessionCredentials | null) {
  try {
    if (creds) localStorage.setItem(CREDS_KEY, JSON.stringify(creds));
    else localStorage.removeItem(CREDS_KEY);
  } catch {
    // Storage unavailable: pairing still works until the app closes.
  }
}

export function useControllerTransport(options: UseControllerTransportOptions) {
  const {autoReconnect, timeoutSec, onPairedSaved} = options;

  const [state, setState] = useState<ConnectionState>('disconnected');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [hostInfo, setHostInfo] = useState<HostInfo | null>(null);
  const [hostOnline, setHostOnline] = useState<boolean>(false);
  const [nowPlaying, setNowPlaying] = useState<NowPlayingState | null>(null);
  const [aiState, setAiState] = useState<AiStateSnapshot | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiTranscript, setAiTranscript] = useState<string | null>(null);
  const [aiTranscribing, setAiTranscribing] = useState<boolean>(false);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [endpointUrl, setEndpointUrl] = useState<string>('');
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  // A ref, not state: one update per pointer message must not redraw the app.
  const packetsRef = useRef(0);
  const [discoveredHosts, setDiscoveredHosts] = useState<ActiveHostSessionSummary[]>([]);
  const [isDiscovering, setIsDiscovering] = useState<boolean>(false);
  const [lastDisconnectReason, setLastDisconnectReason] = useState<string | null>(null);

  // Kept on the phone so a locked screen or app restart can reconnect.
  // Cleared on unpair, revoke or rejected authentication.
  const credsRef = useRef<ControllerSessionCredentials | null>(loadCreds());
  const lastPongRef = useRef<number>(0);
  const wsRef = useRef<SecureSocket | null>(null);
  const seqRef = useRef<number>(0);
  const pingTimerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef<number>(0);
  const manualDisconnectRef = useRef<boolean>(false);

  // Coalesced relative pointer movement buffer for low-overhead transmission.
  const pendingMoveRef = useRef<{dx: number; dy: number; source: MotionSource} | null>(null);
  const moveRafRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (pingTimerRef.current !== null) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (moveRafRef.current !== null) {
      window.cancelAnimationFrame(moveRafRef.current);
      moveRafRef.current = null;
    }
  }, []);

  const rawSend = useCallback((envelope: ClientEnvelope): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(envelope));
      return true;
    } catch {
      return false;
    }
  }, []);

  const sendInput = useCallback(
    (payload: InputPayload): boolean => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return false;
      const nextSeq = seqRef.current + 1;
      seqRef.current = nextSeq;
      const ok = rawSend({
        v: PROTOCOL_VERSION,
        type: 'input',
        seq: nextSeq,
        payload,
      });
      if (ok) {
        packetsRef.current += 1;
      }
      return ok;
    },
    [rawSend],
  );

  const flushPendingMove = useCallback(() => {
    moveRafRef.current = null;
    const pending = pendingMoveRef.current;
    if (!pending) return;
    pendingMoveRef.current = null;
    if (Math.abs(pending.dx) < 0.05 && Math.abs(pending.dy) < 0.05) return;
    sendInput({
      type: 'mouse_move',
      dx: Math.max(-600, Math.min(600, Number(pending.dx.toFixed(2)))),
      dy: Math.max(-600, Math.min(600, Number(pending.dy.toFixed(2)))),
      source: pending.source,
    });
  }, [sendInput]);

  const queueMouseMove = useCallback(
    (dx: number, dy: number, source: MotionSource) => {
      if (wsRef.current?.readyState !== WebSocket.OPEN) return;
      const current = pendingMoveRef.current;
      if (current && current.source === source) {
        current.dx += dx;
        current.dy += dy;
      } else {
        if (current) {
          flushPendingMove();
        }
        pendingMoveRef.current = {dx, dy, source};
      }
      if (moveRafRef.current === null) {
        moveRafRef.current = window.requestAnimationFrame(flushPendingMove);
      }
    },
    [flushPendingMove],
  );

  const releaseAll = useCallback(() => {
    pendingMoveRef.current = null;
    if (moveRafRef.current !== null) {
      window.cancelAnimationFrame(moveRafRef.current);
      moveRafRef.current = null;
    }
    sendInput({type: 'release_all'});
  }, [sendInput]);

  const requestAiStatus = useCallback(() => {
    rawSend({v: PROTOCOL_VERSION, type: 'ai_status_get'});
  }, [rawSend]);

  const sendAiTask = useCallback(
    (task: string): boolean => {
      setAiError(null);
      return rawSend({v: PROTOCOL_VERSION, type: 'ai_task', task});
    },
    [rawSend],
  );

  const sendAiStop = useCallback((): boolean => {
    return rawSend({v: PROTOCOL_VERSION, type: 'ai_stop'});
  }, [rawSend]);

  const sendAiApproval = useCallback(
    (id: string, allow: boolean): boolean => {
      return rawSend({v: PROTOCOL_VERSION, type: 'ai_approve', id, allow});
    },
    [rawSend],
  );

  const sendAiKeyApprove = useCallback(
    (id: string, allow: boolean): boolean => {
      return rawSend({v: PROTOCOL_VERSION, type: 'ai_key_approve', id, allow});
    },
    [rawSend],
  );

  const sendAiAnswer = useCallback(
    (id: string, text: string): boolean => {
      return rawSend({v: PROTOCOL_VERSION, type: 'ai_answer', id, text});
    },
    [rawSend],
  );

  const clearAiError = useCallback(() => {
    setAiError(null);
  }, []);

  const clearAiTranscript = useCallback(() => {
    setAiTranscript(null);
    setAiTranscribing(false);
  }, []);

  const sendAiVoice = useCallback(
    (mimeType: string, data: string): boolean => {
      setAiError(null);
      setAiTranscript(null);
      const sent = rawSend({v: PROTOCOL_VERSION, type: 'ai_voice', mimeType, data});
      if (sent) {
        setAiTranscribing(true);
      }
      return sent;
    },
    [rawSend],
  );

  const openSocket = useCallback(
    (creds: ControllerSessionCredentials, isReconnect = false) => {
      clearTimers();
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }

      manualDisconnectRef.current = false;
      setErrorMessage(null);
      setState(isReconnect ? 'reconnecting' : 'connecting');

      return new Promise<boolean>((resolve) => {
      let settled = false;
      let authenticated = false;
      let resolved = false;
      const finish = (ok: boolean) => {
        if (resolved) return;
        resolved = true;
        resolve(ok);
      };
      const ws = new SecureSocket(creds.wsUrl, creds.serverKey);
      wsRef.current = ws;

      let connectTimeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            ws.close();
          } catch {
            // ignore
          }
          setState('failed');
          setErrorMessage(`Connection timed out after ${timeoutSec}s while authenticating with the desktop engine.`);
          finish(false);
        }
      }, Math.max(3, timeoutSec) * 1000);

      ws.addEventListener('open', () => {
        setState('authenticating');
        seqRef.current = 0;
        creds.reached = true;
        const device = {
          deviceName: creds.deviceName || getSuggestedDeviceName(),
          devicePlatform: navigator.platform || 'Browser',
        };
        ws.send(
          JSON.stringify(
            creds.pin
              ? {v: PROTOCOL_VERSION, type: 'pair', pin: creds.pin, sessionId: creds.sessionId, ...device}
              : {v: PROTOCOL_VERSION, type: 'auth', role: 'controller', sessionId: creds.sessionId, token: creds.deviceToken, ...device},
          ),
        );
      });

      ws.addEventListener('message', (event) => {
        let msg: ServerEnvelope;
        try {
          msg = JSON.parse(String(event.data)) as ServerEnvelope;
        } catch {
          return;
        }

        if (msg.type === 'auth_ok' && msg.role === 'controller') {
          settled = true;
          authenticated = true;
          const paired = msg as {deviceToken?: string | null; sessionId: string; deviceId?: string};
          if (paired.deviceToken) {
            creds.deviceToken = paired.deviceToken;
            creds.sessionId = paired.sessionId;
            creds.deviceId = paired.deviceId ?? '';
            creds.hostInfo = msg.hostInfo;
            creds.serverKey = ws.serverKey;
            delete creds.pin;
          }
          credsRef.current = creds;
          storeCreds({...creds, reached: undefined});
          finish(true);
          window.clearTimeout(connectTimeout);
          reconnectAttemptsRef.current = 0;
          setState('connected');
          setErrorMessage(null);
          setHostInfo(msg.hostInfo);
          setHostOnline(Boolean(msg.hostOnline));
          setNowPlaying(msg.nowPlaying ?? null);
          setDeviceId(msg.deviceId ?? creds.deviceId);
          setSessionId(msg.sessionId);
          setEndpointUrl(creds.wsUrl);
          setLastDisconnectReason(null);

          // Start real ping/pong latency measurements.
          const sendPing = () => {
            rawSend({v: PROTOCOL_VERSION, type: 'ping', t: performance.now()});
          };
          sendPing();
          pingTimerRef.current = window.setInterval(sendPing, 3000);
          return;
        }

        if (msg.type === 'approval_wait') {
          // Give the person at the PC time to answer.
          window.clearTimeout(connectTimeout);
          connectTimeout = window.setTimeout(() => ws.close(), 70000);
          setErrorMessage(`Check that your PC shows ${ws.code}, then tap Allow there.`);
          return;
        }

        if (msg.type === 'busy') {
          // Keep the pairing: a saved phone retries until the other one leaves.
          window.clearTimeout(connectTimeout);
          setErrorMessage(msg.message);
          if (!isReconnect) {
            settled = true;
            setState('failed');
            finish(false);
          }
          return;
        }

        if (msg.type === 'auth_error') {
          settled = true;
          window.clearTimeout(connectTimeout);
          setState('failed');
          setErrorMessage(msg.message);
          manualDisconnectRef.current = true;
          // A mistyped code must not wipe an existing pairing.
          if (!creds.pin) {
            credsRef.current = null;
            storeCreds(null);
          }
          finish(false);
          return;
        }

        if (msg.type === 'pong') {
          lastPongRef.current = performance.now();
          const rtt = Math.max(0, Math.round(performance.now() - msg.t));
          setLatencyMs(rtt);
          return;
        }

        if (msg.type === 'host_status') {
          setHostOnline(msg.online);
          if (!msg.online) setNowPlaying(null);
          return;
        }

        if (msg.type === 'media_state') {
          setNowPlaying(msg.state);
          return;
        }

        if (msg.type === 'ai_status') {
          setAiState(msg.state);
          if (msg.state.running) setAiError(null);
          return;
        }

        if (msg.type === 'ai_transcript') {
          setAiTranscribing(false);
          setAiTranscript(msg.text);
          setAiError(null);
          return;
        }

        if (msg.type === 'ai_error') {
          setAiTranscribing(false);
          setAiError(msg.message);
          return;
        }

        if (msg.type === 'device_revoked') {
          manualDisconnectRef.current = true;
          credsRef.current = null;
          storeCreds(null);
          setHostOnline(false);
          setState('disconnected');
          setLastDisconnectReason(msg.reason);
          setErrorMessage(msg.reason);
          return;
        }

        if (msg.type === 'error') {
          setErrorMessage(msg.message);
        }
      });

      ws.addEventListener('close', (ev) => {
        window.clearTimeout(connectTimeout);
        // A socket we already replaced must not cancel the new one's timers.
        if (wsRef.current !== ws) {
          finish(false);
          return;
        }
        clearTimers();
        wsRef.current = null;
        setLatencyMs(null);

        if (manualDisconnectRef.current) {
          setState('disconnected');
          setHostOnline(false);
          return;
        }

        if (!authenticated && !isReconnect) {
          if (!settled) {
            setState('failed');
            setErrorMessage(ev.reason || 'The desktop closed the connection before authenticating this phone.');
          }
          finish(false);
          return;
        }

        const reason = ev.reason || 'Connection lost.';
        setLastDisconnectReason(reason);
        setHostOnline(false);

        if (autoReconnect && credsRef.current && ev.code !== 4003) {
          const attempt = reconnectAttemptsRef.current + 1;
          reconnectAttemptsRef.current = attempt;
          const delayMs = Math.min(8000, 1000 * Math.pow(1.6, attempt - 1));
          setState('reconnecting');
          reconnectTimerRef.current = window.setTimeout(() => {
            if (credsRef.current && !manualDisconnectRef.current) {
              openSocket(credsRef.current, true);
            }
          }, delayMs);
        } else {
          setState('disconnected');
        }
      });

      ws.addEventListener('error', () => {
        if (!settled) {
          setErrorMessage('WebSocket transport error. The PIN was checked, but the phone could not authenticate with the desktop engine. Check the desktop firewall and local network.');
        }
      });
      });
    },
    [autoReconnect, clearTimers, rawSend, timeoutSec],
  );

  const discoverHosts = useCallback(async (endpointBase?: string) => {
    setIsDiscovering(true);
    setErrorMessage(null);
    const httpBase = buildHttpBase(endpointBase);
    try {
      const res = await fetch(`${httpBase}/api/discover`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {hosts?: ActiveHostSessionSummary[]};
      setDiscoveredHosts(Array.isArray(data.hosts) ? data.hosts : []);
    } catch {
      setDiscoveredHosts([]);
      setErrorMessage('Unable to query active receivers at that address.');
    } finally {
      setIsDiscovering(false);
    }
  }, []);

  const pairAndConnect = useCallback(
    async (params: {
      pin: string;
      endpointBase?: string;
      fallbackBases?: string[];
      sessionId?: string;
      deviceName?: string;
      serverKey?: string;
    }): Promise<boolean> => {
      const cleanPin = params.pin.replace(/\s+/g, '');
      if (!/^\d{6}$/.test(cleanPin)) {
        setState('failed');
        setErrorMessage('Enter a valid 6-digit pairing PIN.');
        return false;
      }

      const candidates = [
        params.endpointBase,
        ...(params.fallbackBases ?? []),
      ]
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .filter((v, i, arr) => arr.indexOf(v) === i);

      if (candidates.length === 0) {
        candidates.push('');
      }

      setState('pairing');
      setErrorMessage(null);

      for (const candidate of candidates) {
        const creds: ControllerSessionCredentials = {
          sessionId: params.sessionId || '',
          deviceId: '',
          deviceToken: '',
          wsUrl: buildWsUrl(candidate || undefined),
          hostInfo: {} as HostInfo,
          serverKey: params.serverKey,
          pin: cleanPin,
          deviceName: params.deviceName?.trim(),
        };
        if (await openSocket(creds, false)) {
          const now = Date.now();
          onPairedSaved({
            id: `${creds.sessionId}:${creds.deviceId}`,
            sessionId: creds.sessionId,
            hostName: creds.hostInfo.hostname,
            hostOs: creds.hostInfo.platform,
            endpointUrl: creds.wsUrl,
            pairedAt: now,
            lastConnectedAt: now,
          });
          return true;
        }
        // The PC answered and said no: another address would not help.
        if (creds.reached) return false;
      }

      setState('failed');
      setErrorMessage(
        `Could not reach CURSORH Desktop. Check that both devices are on the same Wi-Fi network, the desktop app is open, and firewall allows port 47832.`,
      );
      return false;
    },
    [onPairedSaved, openSocket],
  );

  const disconnect = useCallback(() => {
    manualDisconnectRef.current = true;
    clearTimers();
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      sendInput({type: 'release_all'});
      rawSend({v: PROTOCOL_VERSION, type: 'disconnect'});
      try {
        wsRef.current.close(1000, 'User disconnected');
      } catch {
        // ignore
      }
    }
    wsRef.current = null;
    setState('disconnected');
    setHostOnline(false);
    setAiState(null);
    setAiError(null);
    setAiTranscript(null);
    setAiTranscribing(false);
    setLatencyMs(null);
    setLastDisconnectReason('Disconnected by user');
  }, [clearTimers, rawSend, sendInput]);

  const unpairCurrent = useCallback(async () => {
    // Ask the PC to forget this phone while the link is still up.
    rawSend({v: PROTOCOL_VERSION, type: 'unpair'} as unknown as ClientEnvelope);
    disconnect();
    credsRef.current = null;
    storeCreds(null);
    setHostInfo(null);
    setDeviceId(null);
    setSessionId(null);
  }, [disconnect, rawSend]);

  const reconnectLast = useCallback(() => {
    if (!credsRef.current) return false;
    openSocket(credsRef.current, true);
    return true;
  }, [openSocket]);

  // Reconnect on app start, when the screen comes back on, or when Wi-Fi returns.
  useEffect(() => {
    const revive = () => {
      if (document.visibilityState !== 'visible' || !autoReconnect) return;
      if (!credsRef.current || manualDisconnectRef.current) return;
      const ws = wsRef.current;
      if (!ws || ws.readyState >= WebSocket.CLOSING) {
        reconnectAttemptsRef.current = 0;
        void openSocket(credsRef.current, true);
      } else if (ws.readyState === WebSocket.OPEN) {
        // A socket can look open but be dead after sleep.
        const sentAt = performance.now();
        rawSend({v: PROTOCOL_VERSION, type: 'ping', t: sentAt});
        window.setTimeout(() => {
          if (wsRef.current === ws && lastPongRef.current < sentAt) {
            wsRef.current = null;
            ws.close();
            if (credsRef.current) void openSocket(credsRef.current, true);
          }
        }, 2500);
      }
    };
    revive();
    document.addEventListener('visibilitychange', revive);
    window.addEventListener('online', revive);
    return () => {
      document.removeEventListener('visibilitychange', revive);
      window.removeEventListener('online', revive);
    };
  }, [autoReconnect, openSocket, rawSend]);

  // Keep the screen awake while controlling the PC.
  useEffect(() => {
    if (state !== 'connected') return;
    let lock: {release: () => Promise<void>} | null = null;
    let stopped = false;
    const nav = navigator as Navigator & {wakeLock?: {request: (t: 'screen') => Promise<{release: () => Promise<void>}>}};
    const acquire = () => {
      if (document.visibilityState !== 'visible') return;
      nav.wakeLock?.request('screen').then((l) => {
        if (stopped) void l.release();
        else lock = l;
      }).catch(() => {});
    };
    acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release().catch(() => {});
    };
  }, [state]);

  // Safety: release all held keys/buttons when tab is hidden or unloaded.
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden' && wsRef.current?.readyState === WebSocket.OPEN) {
        releaseAll();
      }
    };
    const handleUnload = () => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        rawSend({
          v: PROTOCOL_VERSION,
          type: 'input',
          seq: seqRef.current + 1,
          payload: {type: 'release_all'},
        });
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('beforeunload', handleUnload);
      clearTimers();
    };
  }, [clearTimers, rawSend, releaseAll]);

  return {
    state,
    isConnected: state === 'connected',
    hostInfo,
    hostOnline,
    nowPlaying,
    aiState,
    aiError,
    aiTranscript,
    aiTranscribing,
    deviceId,
    sessionId,
    endpointUrl,
    latencyMs,
    packetsSent: packetsRef.current,
    errorMessage,
    lastDisconnectReason,
    discoveredHosts,
    isDiscovering,
    canReconnect: credsRef.current !== null,
    discoverHosts,
    pairAndConnect,
    disconnect,
    unpairCurrent,
    reconnectLast,
    sendInput,
    queueMouseMove,
    releaseAll,
    requestAiStatus,
    sendAiTask,
    sendAiStop,
    sendAiApproval,
    sendAiKeyApprove,
    sendAiAnswer,
    sendAiVoice,
    clearAiError,
    clearAiTranscript,
  };
}
