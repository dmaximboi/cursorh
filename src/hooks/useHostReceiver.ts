import {useCallback, useEffect, useRef, useState} from 'react';
import {
  PROTOCOL_VERSION,
  type ClientEnvelope,
  type ConnectedControllerSummary,
  type ConnectionState,
  type ForwardedInputEvent,
  type HostInfo,
  type MediaCommand,
  type NowPlayingState,
  type PairingCreateResponse,
  type ServerEnvelope,
} from '../shared/protocol';
import {buildHttpBase, buildWsUrl} from '../lib/capabilities';

export interface ReceiverCursorState {
  x: number;
  y: number;
  pressedButtons: string[];
  lastClick: {x: number; y: number; button: string; at: number} | null;
  scrollX: number;
  scrollY: number;
}

export interface ReceiverMediaState {
  title: string;
  kind: 'audio' | 'video' | 'none';
  thumbnailDataUrl: string | null;
  playing: boolean;
  muted: boolean;
  volume: number;
  lastCommand: MediaCommand | null;
  lastCommandAt: number | null;
  slideIndex: number;
  blackScreen: boolean;
  fullscreenRequested: boolean;
}

export interface ReceiverEventLogItem {
  id: number;
  seq: number;
  at: number;
  from: string;
  type: string;
  summary: string;
}

export function useHostReceiver() {
  const [state, setState] = useState<ConnectionState>('disconnected');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [pin, setPin] = useState<string | null>(null);
  const [pinExpiresAt, setPinExpiresAt] = useState<number | null>(null);
  const [qrPayload, setQrPayload] = useState<string | null>(null);
  const [hostInfo, setHostInfo] = useState<HostInfo | null>(null);
  const [controllers, setControllers] = useState<ConnectedControllerSummary[]>([]);
  const [serviceActive, setServiceActive] = useState<boolean>(false);

  const [cursor, setCursor] = useState<ReceiverCursorState>({
    x: 0.5,
    y: 0.5,
    pressedButtons: [],
    lastClick: null,
    scrollX: 0,
    scrollY: 0,
  });

  const [typedText, setTypedText] = useState<string>('');
  const [heldKeys, setHeldKeys] = useState<string[]>([]);
  const [media, setMedia] = useState<ReceiverMediaState>({
    title: '',
    kind: 'none',
    thumbnailDataUrl: null,
    playing: false,
    muted: false,
    volume: 50,
    lastCommand: null,
    lastCommandAt: null,
    slideIndex: 1,
    blackScreen: false,
    fullscreenRequested: false,
  });
  const [eventLog, setEventLog] = useState<ReceiverEventLogItem[]>([]);

  const hostTokenRef = useRef<string | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const logIdRef = useRef<number>(0);

  const appendLog = useCallback((seq: number, from: string, type: string, summary: string) => {
    const id = (logIdRef.current += 1);
    setEventLog((prev) => [{id, seq, at: Date.now(), from, type, summary}, ...prev].slice(0, 80));
  }, []);

  const broadcastMediaState = useCallback((next: ReceiverMediaState) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const payload: ClientEnvelope = {
      v: PROTOCOL_VERSION,
      type: 'media_state',
      state: {
        title: next.title,
        kind: next.kind,
        playing: next.playing,
        muted: next.muted,
        volume: next.volume,
        thumbnailDataUrl: next.thumbnailDataUrl,
      } satisfies NowPlayingState,
    };
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Socket closed mid-send.
    }
  }, []);

  const handleInputEvent = useCallback(
    (ev: ForwardedInputEvent) => {
      const p = ev.payload;

      if (p.type === 'mouse_move') {
        setCursor((prev) => ({
          ...prev,
          x: Math.max(0.01, Math.min(0.99, prev.x + p.dx / 900)),
          y: Math.max(0.01, Math.min(0.99, prev.y + p.dy / 560)),
        }));
        appendLog(ev.seq, ev.fromDeviceName, `move:${p.source}`, `dx ${p.dx.toFixed(1)}, dy ${p.dy.toFixed(1)}`);
        return;
      }

      if (p.type === 'mouse_button') {
        setCursor((prev) => {
          let nextPressed = prev.pressedButtons;
          if (p.action === 'down') {
            nextPressed = prev.pressedButtons.includes(p.button)
              ? prev.pressedButtons
              : [...prev.pressedButtons, p.button];
          } else if (p.action === 'up') {
            nextPressed = prev.pressedButtons.filter((b) => b !== p.button);
          }
          const isClick = p.action === 'click' || p.action === 'dblclick' || p.action === 'down';
          return {
            ...prev,
            pressedButtons: nextPressed,
            lastClick: isClick ? {x: prev.x, y: prev.y, button: `${p.button} ${p.action}`, at: Date.now()} : prev.lastClick,
          };
        });
        appendLog(ev.seq, ev.fromDeviceName, 'mouse_button', `${p.button} ${p.action}`);
        return;
      }

      if (p.type === 'mouse_scroll') {
        setCursor((prev) => ({
          ...prev,
          scrollX: Math.round(prev.scrollX + p.sx),
          scrollY: Math.round(prev.scrollY + p.sy),
        }));
        appendLog(ev.seq, ev.fromDeviceName, 'scroll', `sx ${p.sx.toFixed(1)}, sy ${p.sy.toFixed(1)}`);
        return;
      }

      if (p.type === 'key_event') {
        if (p.action === 'down') {
          setHeldKeys((prev) => (prev.includes(p.code) ? prev : [...prev, p.code]));
          if (!p.modifiers.ctrl && !p.modifiers.alt && !p.modifiers.meta) {
            if (p.key === 'Backspace') {
              setTypedText((t) => t.slice(0, -1));
            } else if (p.key === 'Enter') {
              setTypedText((t) => `${t}\n`);
            } else if (p.key === 'Tab') {
              setTypedText((t) => `${t}\t`);
            } else if (p.key === ' ') {
              setTypedText((t) => `${t} `);
            } else if (p.key.length === 1) {
              setTypedText((t) => `${t}${p.key}`);
            }
          }
        } else {
          setHeldKeys((prev) => prev.filter((k) => k !== p.code));
        }
        const mods = [
          p.modifiers.ctrl ? 'Ctrl' : '',
          p.modifiers.alt ? 'Alt' : '',
          p.modifiers.shift ? 'Shift' : '',
          p.modifiers.meta ? 'Meta' : '',
        ]
          .filter(Boolean)
          .join('+');
        appendLog(ev.seq, ev.fromDeviceName, `key:${p.action}`, mods ? `${mods}+${p.key}` : p.key);
        return;
      }

      if (p.type === 'text_input') {
        setTypedText((t) => `${t}${p.text}`);
        appendLog(ev.seq, ev.fromDeviceName, 'text_input', `"${p.text.slice(0, 24)}"`);
        return;
      }

      if (p.type === 'media') {
        setMedia((prev) => {
          const next = {...prev, lastCommand: p.command, lastCommandAt: Date.now()};
          switch (p.command) {
            case 'play_pause':
              next.playing = !prev.playing;
              break;
            case 'stop':
              next.playing = false;
              break;
            case 'mute':
              next.muted = !prev.muted;
              break;
            case 'vol_up':
              next.muted = false;
              next.volume = Math.min(100, prev.volume + 5);
              break;
            case 'vol_down':
              next.volume = Math.max(0, prev.volume - 5);
              break;
            default:
              break;
          }
          broadcastMediaState(next);
          return next;
        });
        appendLog(ev.seq, ev.fromDeviceName, 'media', p.command);
        return;
      }

      if (p.type === 'shortcut') {
        setMedia((prev) => {
          const next = {...prev};
          if (p.id === 'slide_next') next.slideIndex = prev.slideIndex + 1;
          else if (p.id === 'slide_prev') next.slideIndex = Math.max(1, prev.slideIndex - 1);
          else if (p.id === 'present_start') next.blackScreen = false;
          else if (p.id === 'present_end') next.blackScreen = false;
          else if (p.id === 'black_screen') next.blackScreen = !prev.blackScreen;
          else if (p.id === 'fullscreen') next.fullscreenRequested = !prev.fullscreenRequested;
          return next;
        });
        appendLog(ev.seq, ev.fromDeviceName, 'shortcut', p.id);
        return;
      }

      if (p.type === 'gamepad') {
        const detail =
          p.action === 'axis'
            ? p.value !== undefined
              ? `${p.control} ${Math.round(p.value * 100)}%`
              : `${p.control} (${(p.x ?? 0).toFixed(2)}, ${(p.y ?? 0).toFixed(2)})`
            : `${p.control} ${p.action}`;
        appendLog(ev.seq, ev.fromDeviceName, 'gamepad', detail);
        return;
      }

      if (p.type === 'presentation') {
        setMedia((prev) => {
          const next = {...prev};
          if (p.command === 'next') next.slideIndex = prev.slideIndex + 1;
          else if (p.command === 'prev') next.slideIndex = Math.max(1, prev.slideIndex - 1);
          else if (p.command === 'black_screen') next.blackScreen = !prev.blackScreen;
          else if (p.command === 'start' || p.command === 'end' || p.command === 'white_screen') {
            next.blackScreen = false;
          }
          return next;
        });
        const detail =
          p.command === 'laser_move' && p.x !== undefined && p.y !== undefined
            ? `laser (${Math.round(p.x * 100)}%, ${Math.round(p.y * 100)}%)`
            : p.command;
        appendLog(ev.seq, ev.fromDeviceName, 'presentation', detail);
        return;
      }

      if (p.type === 'power') {
        appendLog(
          ev.seq,
          ev.fromDeviceName,
          'power',
          p.delaySec && p.delaySec > 0 ? `${p.action} (in ${p.delaySec}s)` : p.action,
        );
        return;
      }

      if (p.type === 'display') {
        const detail = p.mode
          ? `${p.action} ${p.mode}`
          : p.value !== undefined
            ? `${p.action} ${p.value}`
            : p.action;
        appendLog(ev.seq, ev.fromDeviceName, 'display', detail);
        return;
      }

      if (p.type === 'system') {
        if (p.action === 'volume_set' && p.value !== undefined) {
          setMedia((prev) => {
            const next = {...prev, muted: false, volume: Math.max(0, Math.min(100, p.value!))};
            broadcastMediaState(next);
            return next;
          });
        } else if (p.action === 'volume_mute') {
          setMedia((prev) => {
            const next = {...prev, muted: !prev.muted};
            broadcastMediaState(next);
            return next;
          });
        }
        appendLog(
          ev.seq,
          ev.fromDeviceName,
          'system',
          p.value !== undefined ? `${p.action} ${p.value}` : p.action,
        );
        return;
      }

      if (p.type === 'calibrate') {
        setCursor((prev) => ({...prev, x: 0.5, y: 0.5}));
        appendLog(
          ev.seq,
          ev.fromDeviceName,
          'calibrate',
          `α${p.neutralAlpha.toFixed(0)} β${p.neutralBeta.toFixed(0)} γ${p.neutralGamma.toFixed(0)}`,
        );
        return;
      }

      if (p.type === 'release_all') {
        setHeldKeys([]);
        setCursor((prev) => ({...prev, pressedButtons: []}));
        appendLog(ev.seq, ev.fromDeviceName, 'release_all', 'Released all held inputs');
      }
    },
    [appendLog, broadcastMediaState],
  );

  const stopService = useCallback(() => {
    if (wsRef.current) {
      try {
        wsRef.current.close(1000, 'Host stopped service');
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    setServiceActive(false);
    setState('disconnected');
    setControllers([]);
    setHeldKeys([]);
    setCursor((prev) => ({...prev, pressedButtons: []}));
  }, []);

  const startService = useCallback(async () => {
    stopService();
    setState('connecting');
    setErrorMessage(null);

    try {
      const httpBase = buildHttpBase();
      const res = await fetch(`${httpBase}/api/pair/create`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({baseUrl: httpBase}),
      });
      if (!res.ok) {
        throw new Error(`Server returned HTTP ${res.status}`);
      }
      const data = (await res.json()) as PairingCreateResponse;
      hostTokenRef.current = data.hostToken;
      sessionIdRef.current = data.sessionId;
      setSessionId(data.sessionId);
      setPin(data.pin);
      setPinExpiresAt(data.expiresAt);
      setQrPayload(data.qrPayload);
      setHostInfo(data.hostInfo);

      const ws = new WebSocket(buildWsUrl());
      wsRef.current = ws;

      ws.addEventListener('open', () => {
        setState('authenticating');
        const auth: ClientEnvelope = {
          v: PROTOCOL_VERSION,
          type: 'auth',
          role: 'host',
          sessionId: data.sessionId,
          token: data.hostToken,
        };
        ws.send(JSON.stringify(auth));
      });

      ws.addEventListener('message', (event) => {
        let msg: ServerEnvelope;
        try {
          msg = JSON.parse(String(event.data)) as ServerEnvelope;
        } catch {
          return;
        }

        if (msg.type === 'auth_ok' && msg.role === 'host') {
          setServiceActive(true);
          setState('connected');
          setHostInfo(msg.hostInfo);
          setControllers(msg.controllers ?? []);
          return;
        }

        if (msg.type === 'auth_error') {
          setState('failed');
          setErrorMessage(msg.message);
          setServiceActive(false);
          return;
        }

        if (msg.type === 'controller_joined') {
          setControllers((prev) => {
            const exists = prev.some((c) => c.deviceId === msg.controller.deviceId);
            if (exists) {
              return prev.map((c) => (c.deviceId === msg.controller.deviceId ? msg.controller : c));
            }
            return [...prev, msg.controller];
          });
          appendLog(0, msg.controller.name, 'connected', `Paired controller joined (${msg.controller.platform})`);
          return;
        }

        if (msg.type === 'controller_left') {
          setControllers((prev) => prev.filter((c) => c.deviceId !== msg.deviceId));
          setHeldKeys([]);
          setCursor((prev) => ({...prev, pressedButtons: []}));
          appendLog(0, msg.deviceId.slice(0, 6), 'disconnected', msg.reason);
          return;
        }

        if (msg.type === 'release_all') {
          setHeldKeys([]);
          setCursor((prev) => ({...prev, pressedButtons: []}));
          appendLog(0, 'system', 'release_all', `Safety release (${msg.reason})`);
          return;
        }

        if (msg.type === 'input_event') {
          handleInputEvent(msg.event);
        }
      });

      ws.addEventListener('close', () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        setServiceActive(false);
        setState('disconnected');
        setHeldKeys([]);
        setCursor((prev) => ({...prev, pressedButtons: []}));
      });

      ws.addEventListener('error', () => {
        setState('failed');
        setErrorMessage('WebSocket connection to CURSORH service failed.');
      });
    } catch (err) {
      setState('failed');
      setErrorMessage(err instanceof Error ? err.message : 'Unable to start receiver service.');
    }
  }, [appendLog, handleInputEvent, stopService]);

  const regeneratePin = useCallback(async () => {
    const token = hostTokenRef.current;
    const sid = sessionIdRef.current;
    if (!token || !sid) return;
    try {
      const httpBase = buildHttpBase();
      const res = await fetch(`${httpBase}/api/pair/regenerate-pin`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({sessionId: sid, baseUrl: httpBase}),
      });
      if (!res.ok) throw new Error('Could not rotate pairing PIN.');
      const data = (await res.json()) as {pin: string; expiresAt: number; qrPayload: string};
      setPin(data.pin);
      setPinExpiresAt(data.expiresAt);
      setQrPayload(data.qrPayload);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'PIN rotation failed.');
    }
  }, []);

  const revokeController = useCallback(async (deviceId?: string) => {
    const token = hostTokenRef.current;
    const sid = sessionIdRef.current;
    if (!token || !sid) return;
    try {
      await fetch(`${buildHttpBase()}/api/pair/revoke`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          sessionId: sid,
          deviceId: deviceId || undefined,
          all: !deviceId,
        }),
      });
      if (!deviceId) {
        setControllers([]);
      } else {
        setControllers((prev) => prev.filter((c) => c.deviceId !== deviceId));
      }
      setHeldKeys([]);
      setCursor((prev) => ({...prev, pressedButtons: []}));
    } catch {
      setErrorMessage('Failed to revoke controller.');
    }
  }, []);

  const loadMediaThumbnail = useCallback(
    async (file: File) => {
      const cleanTitle = file.name.replace(/\.[^.]+$/, '').slice(0, 80);
      const isVideo = file.type.startsWith('video/');
      const isAudio = file.type.startsWith('audio/');
      const isImage = file.type.startsWith('image/');

      const compressToJpeg = (source: HTMLImageElement | HTMLVideoElement, w: number, h: number) => {
        const maxW = 360;
        const scale = w > maxW ? maxW / w : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
        const url = canvas.toDataURL('image/jpeg', 0.72);
        return url.length <= 96_000 ? url : canvas.toDataURL('image/jpeg', 0.45);
      };

      let thumbnailDataUrl: string | null = null;
      const objUrl = URL.createObjectURL(file);
      try {
        if (isImage) {
          const img = await new Promise<HTMLImageElement>((res, rej) => {
            const el = new Image();
            el.onload = () => res(el);
            el.onerror = rej;
            el.src = objUrl;
          });
          thumbnailDataUrl = compressToJpeg(img, img.naturalWidth, img.naturalHeight);
        } else if (isVideo) {
          const video = await new Promise<HTMLVideoElement>((res, rej) => {
            const el = document.createElement('video');
            el.muted = true;
            el.playsInline = true;
            el.onloadeddata = () => {
              el.currentTime = Math.min(0.5, (el.duration || 1) * 0.1);
            };
            el.onseeked = () => res(el);
            el.onerror = rej;
            el.src = objUrl;
          });
          thumbnailDataUrl = compressToJpeg(video, video.videoWidth, video.videoHeight);
        }
      } catch {
        thumbnailDataUrl = null;
      } finally {
        URL.revokeObjectURL(objUrl);
      }

      setMedia((prev) => {
        const next: ReceiverMediaState = {
          ...prev,
          title: cleanTitle || prev.title,
          kind: isVideo ? 'video' : isAudio ? 'audio' : prev.kind === 'none' ? 'audio' : prev.kind,
          thumbnailDataUrl: thumbnailDataUrl ?? prev.thumbnailDataUrl,
        };
        broadcastMediaState(next);
        return next;
      });
    },
    [broadcastMediaState],
  );

  const clearMediaPreview = useCallback(() => {
    setMedia((prev) => {
      const next: ReceiverMediaState = {
        ...prev,
        title: '',
        kind: 'none',
        thumbnailDataUrl: null,
      };
      broadcastMediaState(next);
      return next;
    });
  }, [broadcastMediaState]);

  useEffect(() => {
    return () => {
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, []);

  return {
    state,
    serviceActive,
    errorMessage,
    sessionId,
    pin,
    pinExpiresAt,
    qrPayload,
    hostInfo,
    controllers,
    cursor,
    typedText,
    setTypedText,
    heldKeys,
    media,
    eventLog,
    clearLog: () => setEventLog([]),
    startService,
    stopService,
    regeneratePin,
    revokeController,
    loadMediaThumbnail,
    clearMediaPreview,
  };
}
