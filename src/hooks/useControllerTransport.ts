import {useCallback, useEffect, useRef, useState} from 'react';
import {
  PROTOCOL_VERSION,
  type ActiveHostSessionSummary,
  type ClientEnvelope,
  type ConnectionState,
  type HostInfo,
  type InputPayload,
  type MotionSource,
  type NowPlayingState,
  type PairingVerifyResponse,
  type SavedDevice,
  type ServerEnvelope,
} from '../shared/protocol';
import {buildHttpBase, buildWsUrl, getSuggestedDeviceName} from '../lib/capabilities';

interface ControllerSessionCredentials {
  sessionId: string;
  deviceId: string;
  deviceToken: string;
  wsUrl: string;
  httpBase: string;
  hostInfo: HostInfo;
}

export interface UseControllerTransportOptions {
  autoReconnect: boolean;
  timeoutSec: number;
  onPairedSaved: (device: SavedDevice) => void;
}

export function useControllerTransport(options: UseControllerTransportOptions) {
  const {autoReconnect, timeoutSec, onPairedSaved} = options;

  const [state, setState] = useState<ConnectionState>('disconnected');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [hostInfo, setHostInfo] = useState<HostInfo | null>(null);
  const [hostOnline, setHostOnline] = useState<boolean>(false);
  const [nowPlaying, setNowPlaying] = useState<NowPlayingState | null>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [endpointUrl, setEndpointUrl] = useState<string>('');
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [packetsSent, setPacketsSent] = useState<number>(0);
  const [discoveredHosts, setDiscoveredHosts] = useState<ActiveHostSessionSummary[]>([]);
  const [isDiscovering, setIsDiscovering] = useState<boolean>(false);
  const [lastDisconnectReason, setLastDisconnectReason] = useState<string | null>(null);

  // Credentials remain strictly in memory (never written to localStorage).
  const credsRef = useRef<ControllerSessionCredentials | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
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
        setPacketsSent((prev) => prev + 1);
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
      const ws = new WebSocket(creds.wsUrl);
      wsRef.current = ws;

      const connectTimeout = window.setTimeout(() => {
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
        const authMsg: ClientEnvelope = {
          v: PROTOCOL_VERSION,
          type: 'auth',
          role: 'controller',
          sessionId: creds.sessionId,
          token: creds.deviceToken,
          deviceName: getSuggestedDeviceName(),
          devicePlatform: navigator.platform || 'Browser',
        };
        ws.send(JSON.stringify(authMsg));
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
          finish(true);
          window.clearTimeout(connectTimeout);
          reconnectAttemptsRef.current = 0;
          setState('connected');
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

        if (msg.type === 'auth_error') {
          settled = true;
          window.clearTimeout(connectTimeout);
          setState('failed');
          setErrorMessage(msg.message);
          manualDisconnectRef.current = true;
          credsRef.current = null;
          finish(false);
          return;
        }

        if (msg.type === 'pong') {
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

        if (msg.type === 'device_revoked') {
          manualDisconnectRef.current = true;
          credsRef.current = null;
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
        clearTimers();
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        setLatencyMs(null);

        if (manualDisconnectRef.current) {
          setState('disconnected');
          setHostOnline(false);
          return;
        }

        if (!authenticated) {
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

        if (autoReconnect && credsRef.current && reconnectAttemptsRef.current < 5 && ev.code !== 4003) {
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

      let lastNetworkError = '';
      for (const candidate of candidates) {
        const httpBase = buildHttpBase(candidate || undefined);
        const wsUrl = buildWsUrl(candidate || undefined);
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 6000);

        try {
          const res = await fetch(`${httpBase}/api/pair/verify`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({
              pin: cleanPin,
              sessionId: params.sessionId || undefined,
              deviceName: params.deviceName?.trim() || getSuggestedDeviceName(),
              devicePlatform: navigator.platform || 'Browser',
            }),
            signal: controller.signal,
          });
          window.clearTimeout(timer);

          const data = (await res.json()) as Partial<PairingVerifyResponse> & {error?: string};
          if (!res.ok || !data.deviceToken || !data.sessionId || !data.deviceId || !data.hostInfo) {
            setState('failed');
            setErrorMessage(data.error || 'Pairing failed. Check the 6-digit code and try again.');
            return false;
          }

          const creds: ControllerSessionCredentials = {
            sessionId: data.sessionId,
            deviceId: data.deviceId,
            deviceToken: data.deviceToken,
            wsUrl,
            httpBase,
            hostInfo: data.hostInfo,
          };
          credsRef.current = creds;

          const now = Date.now();
          const connected = await openSocket(creds, false);
          if (!connected) {
            credsRef.current = null;
            return false;
          }

          onPairedSaved({
            id: `${data.sessionId}:${data.deviceId}`,
            sessionId: data.sessionId,
            hostName: data.hostInfo.hostname,
            hostOs: data.hostInfo.platform,
            endpointUrl: wsUrl,
            pairedAt: now,
            lastConnectedAt: now,
          });
          return true;
        } catch (err) {
          window.clearTimeout(timer);
          lastNetworkError =
            err instanceof Error && err.name === 'AbortError'
              ? 'Timed out'
              : 'Network or CORS blocked';
        }
      }

      setState('failed');
      setErrorMessage(
        `Could not reach CURSORH Desktop (${lastNetworkError || 'unreachable'}). Check that both devices are on the same Wi-Fi network, the desktop app is open, and firewall allows port 47832.`,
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
    setLatencyMs(null);
    setLastDisconnectReason('Disconnected by user');
  }, [clearTimers, rawSend, sendInput]);

  const unpairCurrent = useCallback(async () => {
    const creds = credsRef.current;
    disconnect();
    if (creds) {
      try {
        await fetch(`${creds.httpBase}/api/pair/revoke`, {
          method: 'DELETE',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${creds.deviceToken}`,
          },
          body: JSON.stringify({
            sessionId: creds.sessionId,
            deviceId: creds.deviceId,
          }),
        });
      } catch {
        // ignore network error on best-effort remote revoke
      }
      credsRef.current = null;
    }
    setHostInfo(null);
    setDeviceId(null);
    setSessionId(null);
  }, [disconnect]);

  const reconnectLast = useCallback(() => {
    if (!credsRef.current) return false;
    openSocket(credsRef.current, true);
    return true;
  }, [openSocket]);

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
    deviceId,
    sessionId,
    endpointUrl,
    latencyMs,
    packetsSent,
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
  };
}
