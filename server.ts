import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import express from 'express';
import {WebSocketServer, WebSocket} from 'ws';
import {
  ALLOWED_DISPLAY_ACTIONS,
  ALLOWED_DISPLAY_MODES,
  ALLOWED_GAMEPAD_CONTROLS,
  ALLOWED_MEDIA_COMMANDS,
  ALLOWED_POWER_ACTIONS,
  ALLOWED_PRESENTATION_COMMANDS,
  ALLOWED_SHORTCUT_IDS,
  ALLOWED_SYSTEM_ACTIONS,
  PROTOCOL_VERSION,
} from './src/shared/protocol.ts';
import type {
  ActiveHostSessionSummary,
  ClientEnvelope,
  ConnectedControllerSummary,
  DisplayAction,
  DisplayMode,
  GamepadControlId,
  HostInfo,
  InputPayload,
  MediaCommand,
  ModifierState,
  MouseButton,
  MouseButtonAction,
  MotionSource,
  NowPlayingState,
  PowerAction,
  PresentationCommand,
  SafeShortcutId,
  ServerEnvelope,
  SystemAction,
} from './src/shared/protocol.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const PIN_TTL_MS = 5 * 60 * 1000;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_PIN_ATTEMPTS = 5;
const WS_HEARTBEAT_INTERVAL_MS = 20_000;
const WS_MAX_PAYLOAD_BYTES = 128 * 1024;
const MAX_THUMBNAIL_LENGTH = 96_000;
const SAFE_IMAGE_DATA_URL = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const INPUT_RATE_BURST = 200;
const INPUT_RATE_REFILL_PER_SEC = 150;

interface ControllerRecord {
  deviceId: string;
  tokenHash: string;
  name: string;
  platform: string;
  pairedAt: number;
  expiresAt: number;
  lastSeq: number;
  ws: WebSocket | null;
  connectedAt: number | null;
  heldKeys: Set<string>;
  heldButtons: Set<string>;
}

interface HostSession {
  sessionId: string;
  hostTokenHash: string;
  hostName: string;
  hostOs: string;
  pinHash: string;
  pinExpiresAt: number;
  pinAttempts: number;
  nonce: string;
  createdAt: number;
  expiresAt: number;
  hostWs: WebSocket | null;
  nowPlaying: NowPlayingState | null;
  controllers: Map<string, ControllerRecord>;
}

interface SocketMeta {
  role: 'controller' | 'host' | null;
  sessionId: string | null;
  deviceId: string | null;
  isAlive: boolean;
  rateTokens: number;
  lastRefillAt: number;
}

const sessions = new Map<string, HostSession>();
const verifyIpAttempts = new Map<string, {count: number; resetAt: number}>();

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function timingSafeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function generatePin(): string {
  return String(crypto.randomInt(100000, 1000000));
}

function getLocalIpv4Addresses(): string[] {
  const interfaces = os.networkInterfaces();
  const ips: string[] = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal && entry.address) {
        ips.push(entry.address);
      }
    }
  }
  return ips;
}

function getHostInfo(): HostInfo {
  return {
    hostname: os.hostname(),
    platform: os.platform(),
    release: os.release(),
    arch: os.arch(),
    localIps: getLocalIpv4Addresses(),
    protocolVersion: PROTOCOL_VERSION,
    port: PORT,
  };
}

function getBearerToken(req: express.Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

function getClientIp(req: express.Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string') {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.socket.remoteAddress || 'unknown';
}

function checkIpVerifyRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = verifyIpAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    verifyIpAttempts.set(ip, {count: 1, resetAt: now + 60_000});
    return true;
  }
  if (entry.count >= 15) return false;
  entry.count += 1;
  return true;
}

function sendJson(ws: WebSocket | null, envelope: ServerEnvelope): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(envelope));
  } catch {
    // Socket likely closed mid-send; cleanup runs on close handler.
  }
}

function sanitizeString(value: unknown, maxLen: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLen) return null;
  return trimmed;
}

function clampNumber(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.max(min, Math.min(max, value));
}

function validateModifiers(raw: unknown): ModifierState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.ctrl !== 'boolean' ||
    typeof obj.alt !== 'boolean' ||
    typeof obj.shift !== 'boolean' ||
    typeof obj.meta !== 'boolean'
  ) {
    return null;
  }
  return {
    ctrl: obj.ctrl,
    alt: obj.alt,
    shift: obj.shift,
    meta: obj.meta,
  };
}

function validateInputPayload(raw: unknown): InputPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const type = obj.type;

  switch (type) {
    case 'mouse_move': {
      const dx = clampNumber(obj.dx, -600, 600);
      const dy = clampNumber(obj.dy, -600, 600);
      const source = obj.source;
      if (dx === null || dy === null) return null;
      if (source !== 'touchpad' && source !== 'air' && source !== 'desk') return null;
      return {type: 'mouse_move', dx, dy, source: source as MotionSource};
    }
    case 'mouse_button': {
      const button = obj.button;
      const action = obj.action;
      if (button !== 'left' && button !== 'right' && button !== 'middle') return null;
      if (action !== 'down' && action !== 'up' && action !== 'click' && action !== 'dblclick') {
        return null;
      }
      return {
        type: 'mouse_button',
        button: button as MouseButton,
        action: action as MouseButtonAction,
      };
    }
    case 'mouse_scroll': {
      const sx = clampNumber(obj.sx, -300, 300);
      const sy = clampNumber(obj.sy, -300, 300);
      if (sx === null || sy === null) return null;
      return {type: 'mouse_scroll', sx, sy};
    }
    case 'key_event': {
      const code = typeof obj.code === 'string' && obj.code.length > 0 && obj.code.length <= 32 ? obj.code : null;
      const key = typeof obj.key === 'string' && obj.key.length > 0 && obj.key.length <= 32 ? obj.key : null;
      const action = obj.action;
      const modifiers = validateModifiers(obj.modifiers);
      if (!code || !key || !modifiers) return null;
      if (action !== 'down' && action !== 'up') return null;
      return {type: 'key_event', code, key, action, modifiers};
    }
    case 'text_input': {
      if (typeof obj.text !== 'string') return null;
      if (obj.text.length === 0 || obj.text.length > 128) return null;
      return {type: 'text_input', text: obj.text};
    }
    case 'media': {
      if (typeof obj.command !== 'string' || !ALLOWED_MEDIA_COMMANDS.has(obj.command)) {
        return null;
      }
      return {type: 'media', command: obj.command as MediaCommand};
    }
    case 'shortcut': {
      if (typeof obj.id !== 'string' || !ALLOWED_SHORTCUT_IDS.has(obj.id)) {
        return null;
      }
      return {type: 'shortcut', id: obj.id as SafeShortcutId};
    }
    case 'gamepad': {
      if (typeof obj.control !== 'string' || !ALLOWED_GAMEPAD_CONTROLS.has(obj.control)) {
        return null;
      }
      const action = obj.action;
      if (action !== 'down' && action !== 'up' && action !== 'axis') return null;
      const out: Extract<InputPayload, {type: 'gamepad'}> = {
        type: 'gamepad',
        control: obj.control as GamepadControlId,
        action,
      };
      if (obj.x !== undefined) {
        const x = clampNumber(obj.x, -1, 1);
        if (x === null) return null;
        out.x = x;
      }
      if (obj.y !== undefined) {
        const y = clampNumber(obj.y, -1, 1);
        if (y === null) return null;
        out.y = y;
      }
      if (obj.value !== undefined) {
        const value = clampNumber(obj.value, 0, 1);
        if (value === null) return null;
        out.value = value;
      }
      return out;
    }
    case 'presentation': {
      if (typeof obj.command !== 'string' || !ALLOWED_PRESENTATION_COMMANDS.has(obj.command)) {
        return null;
      }
      const out: Extract<InputPayload, {type: 'presentation'}> = {
        type: 'presentation',
        command: obj.command as PresentationCommand,
      };
      if (obj.x !== undefined) {
        const x = clampNumber(obj.x, 0, 1);
        if (x === null) return null;
        out.x = x;
      }
      if (obj.y !== undefined) {
        const y = clampNumber(obj.y, 0, 1);
        if (y === null) return null;
        out.y = y;
      }
      return out;
    }
    case 'power': {
      if (typeof obj.action !== 'string' || !ALLOWED_POWER_ACTIONS.has(obj.action)) {
        return null;
      }
      const out: Extract<InputPayload, {type: 'power'}> = {
        type: 'power',
        action: obj.action as PowerAction,
      };
      if (obj.delaySec !== undefined) {
        const delaySec = clampNumber(obj.delaySec, 0, 3600);
        if (delaySec === null) return null;
        out.delaySec = Math.round(delaySec);
      }
      return out;
    }
    case 'display': {
      if (typeof obj.action !== 'string' || !ALLOWED_DISPLAY_ACTIONS.has(obj.action)) {
        return null;
      }
      const out: Extract<InputPayload, {type: 'display'}> = {
        type: 'display',
        action: obj.action as DisplayAction,
      };
      if (obj.value !== undefined) {
        const value = clampNumber(obj.value, -100, 100);
        if (value === null) return null;
        out.value = Math.round(value);
      }
      if (obj.mode !== undefined) {
        if (typeof obj.mode !== 'string' || !ALLOWED_DISPLAY_MODES.has(obj.mode)) {
          return null;
        }
        out.mode = obj.mode as DisplayMode;
      }
      return out;
    }
    case 'system': {
      if (typeof obj.action !== 'string' || !ALLOWED_SYSTEM_ACTIONS.has(obj.action)) {
        return null;
      }
      const out: Extract<InputPayload, {type: 'system'}> = {
        type: 'system',
        action: obj.action as SystemAction,
      };
      if (obj.value !== undefined) {
        const value = clampNumber(obj.value, 0, 100);
        if (value === null) return null;
        out.value = Math.round(value);
      }
      return out;
    }
    case 'calibrate': {
      const neutralAlpha = clampNumber(obj.neutralAlpha, -360, 360);
      const neutralBeta = clampNumber(obj.neutralBeta, -360, 360);
      const neutralGamma = clampNumber(obj.neutralGamma, -360, 360);
      if (neutralAlpha === null || neutralBeta === null || neutralGamma === null) return null;
      return {type: 'calibrate', neutralAlpha, neutralBeta, neutralGamma};
    }
    case 'release_all':
      return {type: 'release_all'};
    default:
      return null;
  }
}

function validateNowPlaying(raw: unknown): NowPlayingState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 100) : '';
  const kind = obj.kind;
  if (kind !== 'audio' && kind !== 'video' && kind !== 'none') return null;
  if (typeof obj.playing !== 'boolean' || typeof obj.muted !== 'boolean') return null;
  const volume = clampNumber(obj.volume, 0, 100);
  if (volume === null) return null;
  let thumbnailDataUrl: string | null = null;
  if (obj.thumbnailDataUrl !== null && obj.thumbnailDataUrl !== undefined) {
    if (
      typeof obj.thumbnailDataUrl === 'string' &&
      obj.thumbnailDataUrl.length <= MAX_THUMBNAIL_LENGTH &&
      SAFE_IMAGE_DATA_URL.test(obj.thumbnailDataUrl)
    ) {
      thumbnailDataUrl = obj.thumbnailDataUrl;
    } else {
      return null;
    }
  }
  return {title, kind, playing: obj.playing, muted: obj.muted, volume, thumbnailDataUrl};
}

function summarizeController(c: ControllerRecord): ConnectedControllerSummary {
  return {
    deviceId: c.deviceId,
    name: c.name,
    platform: c.platform,
    connectedAt: c.connectedAt ?? c.pairedAt,
    lastSeq: c.lastSeq,
    heldKeys: Array.from(c.heldKeys),
    heldButtons: Array.from(c.heldButtons),
  };
}

function releaseControllerInputs(session: HostSession, controller: ControllerRecord, reason: string): void {
  const hadHeld = controller.heldKeys.size > 0 || controller.heldButtons.size > 0;
  controller.heldKeys.clear();
  controller.heldButtons.clear();
  if (hadHeld && session.hostWs) {
    sendJson(session.hostWs, {
      v: PROTOCOL_VERSION,
      type: 'release_all',
      reason,
    });
  }
}

function pruneExpiredSessions(): void {
  const now = Date.now();
  for (const [sessionId, session] of sessions.entries()) {
    if (now > session.expiresAt) {
      for (const controller of session.controllers.values()) {
        if (controller.ws) {
          sendJson(controller.ws, {
            v: PROTOCOL_VERSION,
            type: 'error',
            code: 'session_expired',
            message: 'Host session expired.',
          });
          controller.ws.close(4001, 'Session expired');
        }
      }
      if (session.hostWs) {
        session.hostWs.close(4001, 'Session expired');
      }
      sessions.delete(sessionId);
    }
  }
}

setInterval(pruneExpiredSessions, 60_000).unref();

async function createServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({limit: '32kb'}));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      protocolVersion: PROTOCOL_VERSION,
      activeSessions: sessions.size,
      timestamp: Date.now(),
    });
  });

  app.get('/api/host-info', (_req, res) => {
    res.json(getHostInfo());
  });

  // Public discovery endpoint exposes only non-sensitive metadata (no PINs or tokens).
  app.get('/api/discover', (_req, res) => {
    pruneExpiredSessions();
    const now = Date.now();
    const list: ActiveHostSessionSummary[] = [];
    for (const session of sessions.values()) {
      if (now < session.expiresAt) {
        list.push({
          sessionId: session.sessionId,
          hostName: session.hostName,
          hostOs: session.hostOs,
          online: session.hostWs !== null && session.hostWs.readyState === WebSocket.OPEN,
          expiresAt: session.expiresAt,
        });
      }
    }
    res.json({hosts: list});
  });

  app.post('/api/pair/create', (req, res) => {
    pruneExpiredSessions();
    const hostInfo = getHostInfo();
    const body = (req.body ?? {}) as Record<string, unknown>;
    const hostName = sanitizeString(body.hostName, 64) ?? hostInfo.hostname;
    const hostOs = sanitizeString(body.hostOs, 64) ?? `${hostInfo.platform} ${hostInfo.release}`;
    const baseUrl = sanitizeString(body.baseUrl, 256);

    const sessionId = crypto.randomBytes(12).toString('hex');
    const hostToken = crypto.randomBytes(32).toString('hex');
    const pin = generatePin();
    const nonce = crypto.randomBytes(16).toString('hex');
    const now = Date.now();

    const session: HostSession = {
      sessionId,
      hostTokenHash: sha256Hex(hostToken),
      hostName,
      hostOs,
      pinHash: sha256Hex(pin),
      pinExpiresAt: now + PIN_TTL_MS,
      pinAttempts: 0,
      nonce,
      createdAt: now,
      expiresAt: now + SESSION_TTL_MS,
      hostWs: null,
      nowPlaying: null,
      controllers: new Map(),
    };

    sessions.set(sessionId, session);

    const qrData = {
      v: PROTOCOL_VERSION,
      s: sessionId,
      p: pin,
      n: nonce,
      h: hostName,
      u: baseUrl ?? '',
    };

    res.status(201).json({
      sessionId,
      hostToken,
      pin,
      nonce,
      expiresAt: session.pinExpiresAt,
      hostInfo: {...hostInfo, hostname: hostName},
      qrPayload: JSON.stringify(qrData),
    });
  });

  app.post('/api/pair/regenerate-pin', (req, res) => {
    const token = getBearerToken(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const sessionId = sanitizeString(body.sessionId, 64);
    const baseUrl = sanitizeString(body.baseUrl, 256);

    if (!token || !sessionId) {
      res.status(401).json({error: 'Missing session credentials.'});
      return;
    }

    const session = sessions.get(sessionId);
    if (!session || !timingSafeEqualHex(session.hostTokenHash, sha256Hex(token))) {
      res.status(401).json({error: 'Invalid host credentials.'});
      return;
    }

    const pin = generatePin();
    const nonce = crypto.randomBytes(16).toString('hex');
    session.pinHash = sha256Hex(pin);
    session.pinExpiresAt = Date.now() + PIN_TTL_MS;
    session.pinAttempts = 0;
    session.nonce = nonce;

    const qrPayload = JSON.stringify({
      v: PROTOCOL_VERSION,
      s: session.sessionId,
      p: pin,
      n: nonce,
      h: session.hostName,
      u: baseUrl ?? '',
    });

    res.json({
      sessionId: session.sessionId,
      pin,
      nonce,
      expiresAt: session.pinExpiresAt,
      qrPayload,
    });
  });

  app.post('/api/pair/verify', (req, res) => {
    const ip = getClientIp(req);
    if (!checkIpVerifyRateLimit(ip)) {
      res.status(429).json({error: 'Too many pairing attempts. Wait 60 seconds and try again.'});
      return;
    }

    pruneExpiredSessions();
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawPin = typeof body.pin === 'string' ? body.pin.replace(/\s+/g, '') : '';
    const deviceName = sanitizeString(body.deviceName, 64) ?? 'Mobile Controller';
    const devicePlatform = sanitizeString(body.devicePlatform, 64) ?? 'Browser';
    const requestedSessionId = sanitizeString(body.sessionId, 64);

    if (!/^\d{6}$/.test(rawPin)) {
      res.status(400).json({error: 'Enter a valid 6-digit pairing PIN.'});
      return;
    }

    const candidatePinHash = sha256Hex(rawPin);
    const now = Date.now();
    let matchedSession: HostSession | null = null;

    if (requestedSessionId) {
      const session = sessions.get(requestedSessionId);
      if (!session) {
        res.status(404).json({error: 'Pairing session not found or expired.'});
        return;
      }
      if (now > session.pinExpiresAt) {
        res.status(410).json({error: 'Pairing PIN has expired. Generate a new PIN on the computer.'});
        return;
      }
      if (session.pinAttempts >= MAX_PIN_ATTEMPTS) {
        res.status(429).json({error: 'Maximum PIN attempts reached. Generate a new PIN on the computer.'});
        return;
      }
      if (timingSafeEqualHex(session.pinHash, candidatePinHash)) {
        matchedSession = session;
      } else {
        session.pinAttempts += 1;
        res.status(403).json({
          error:
            session.pinAttempts >= MAX_PIN_ATTEMPTS
              ? 'PIN locked after repeated failed attempts. Generate a new PIN on the computer.'
              : `Incorrect pairing PIN. ${MAX_PIN_ATTEMPTS - session.pinAttempts} attempts remaining.`,
        });
        return;
      }
    } else {
      for (const session of sessions.values()) {
        if (now > session.pinExpiresAt || session.pinAttempts >= MAX_PIN_ATTEMPTS) continue;
        if (timingSafeEqualHex(session.pinHash, candidatePinHash)) {
          matchedSession = session;
          break;
        }
      }
      if (!matchedSession) {
        res.status(403).json({error: 'No active computer receiver matched that 6-digit PIN.'});
        return;
      }
    }

    // Consume PIN after successful pairing to prevent unauthorized reuse.
    matchedSession.pinExpiresAt = 0;
    matchedSession.pinAttempts = 0;

    const deviceId = crypto.randomBytes(8).toString('hex');
    const deviceToken = crypto.randomBytes(32).toString('hex');
    const expiresAt = now + SESSION_TTL_MS;

    const record: ControllerRecord = {
      deviceId,
      tokenHash: sha256Hex(deviceToken),
      name: deviceName,
      platform: devicePlatform,
      pairedAt: now,
      expiresAt,
      lastSeq: 0,
      ws: null,
      connectedAt: null,
      heldKeys: new Set(),
      heldButtons: new Set(),
    };

    matchedSession.controllers.set(deviceId, record);

    res.status(201).json({
      sessionId: matchedSession.sessionId,
      deviceId,
      deviceToken,
      expiresAt,
      hostInfo: {
        ...getHostInfo(),
        hostname: matchedSession.hostName,
        platform: matchedSession.hostOs,
      },
    });
  });

  app.get('/api/sessions/:sessionId/controllers', (req, res) => {
    const token = getBearerToken(req);
    const session = sessions.get(req.params.sessionId);
    if (!token || !session || !timingSafeEqualHex(session.hostTokenHash, sha256Hex(token))) {
      res.status(401).json({error: 'Unauthorized.'});
      return;
    }
    const controllers = Array.from(session.controllers.values()).map(summarizeController);
    res.json({controllers});
  });

  app.delete('/api/pair/revoke', (req, res) => {
    const token = getBearerToken(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const sessionId = sanitizeString(body.sessionId, 64);
    const deviceId = sanitizeString(body.deviceId, 64);
    const revokeAll = body.all === true;

    if (!token || !sessionId) {
      res.status(401).json({error: 'Missing authorization credentials.'});
      return;
    }

    const session = sessions.get(sessionId);
    if (!session) {
      res.status(404).json({error: 'Session not found.'});
      return;
    }

    const tokenHash = sha256Hex(token);
    const isHost = timingSafeEqualHex(session.hostTokenHash, tokenHash);

    if (isHost) {
      const targets = revokeAll
        ? Array.from(session.controllers.values())
        : deviceId && session.controllers.has(deviceId)
          ? [session.controllers.get(deviceId)!]
          : [];

      for (const ctrl of targets) {
        releaseControllerInputs(session, ctrl, 'device_revoked');
        sendJson(ctrl.ws, {
          v: PROTOCOL_VERSION,
          type: 'device_revoked',
          deviceId: ctrl.deviceId,
          reason: 'Access revoked by host computer.',
        });
        ctrl.ws?.close(4003, 'Revoked by host');
        session.controllers.delete(ctrl.deviceId);
        sendJson(session.hostWs, {
          v: PROTOCOL_VERSION,
          type: 'controller_left',
          deviceId: ctrl.deviceId,
          reason: 'Revoked by host',
        });
      }

      res.json({revoked: targets.length});
      return;
    }

    // Allow a controller to revoke only itself using its own Bearer token.
    if (deviceId) {
      const ctrl = session.controllers.get(deviceId);
      if (ctrl && timingSafeEqualHex(ctrl.tokenHash, tokenHash)) {
        releaseControllerInputs(session, ctrl, 'device_unpaired');
        ctrl.ws?.close(1000, 'Device unpaired');
        session.controllers.delete(deviceId);
        sendJson(session.hostWs, {
          v: PROTOCOL_VERSION,
          type: 'controller_left',
          deviceId,
          reason: 'Controller unpaired',
        });
        res.json({revoked: 1});
        return;
      }
    }

    res.status(401).json({error: 'Invalid credentials.'});
  });

  const server = http.createServer(app);

  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: WS_MAX_PAYLOAD_BYTES,
  });

  const socketMeta = new WeakMap<WebSocket, SocketMeta>();

  wss.on('connection', (ws) => {
    const meta: SocketMeta = {
      role: null,
      sessionId: null,
      deviceId: null,
      isAlive: true,
      rateTokens: INPUT_RATE_BURST,
      lastRefillAt: Date.now(),
    };
    socketMeta.set(ws, meta);

    // Close unauthenticated sockets after 10 seconds.
    const authTimeout = setTimeout(() => {
      if (!meta.role) {
        sendJson(ws, {
          v: PROTOCOL_VERSION,
          type: 'auth_error',
          code: 'auth_timeout',
          message: 'Authentication timed out.',
        });
        ws.close(4000, 'Auth timeout');
      }
    }, 10_000);

    ws.on('pong', () => {
      meta.isAlive = true;
    });

    ws.on('message', (data) => {
      let parsed: ClientEnvelope;
      try {
        parsed = JSON.parse(data.toString('utf8')) as ClientEnvelope;
      } catch {
        sendJson(ws, {
          v: PROTOCOL_VERSION,
          type: 'error',
          code: 'invalid_json',
          message: 'Malformed message payload.',
        });
        return;
      }

      if (!parsed || typeof parsed !== 'object' || parsed.v !== PROTOCOL_VERSION) {
        sendJson(ws, {
          v: PROTOCOL_VERSION,
          type: 'error',
          code: 'protocol_mismatch',
          message: `Expected protocol version ${PROTOCOL_VERSION}.`,
        });
        return;
      }

      if (parsed.type === 'ping') {
        const t = typeof parsed.t === 'number' && Number.isFinite(parsed.t) ? parsed.t : Date.now();
        sendJson(ws, {v: PROTOCOL_VERSION, type: 'pong', t, serverTime: Date.now()});
        return;
      }

      if (parsed.type === 'auth') {
        const session = sessions.get(parsed.sessionId);
        if (!session || Date.now() > session.expiresAt) {
          sendJson(ws, {
            v: PROTOCOL_VERSION,
            type: 'auth_error',
            code: 'invalid_session',
            message: 'Session not found or expired.',
          });
          ws.close(4001, 'Invalid session');
          return;
        }

        if (typeof parsed.token !== 'string' || parsed.token.length < 16) {
          sendJson(ws, {
            v: PROTOCOL_VERSION,
            type: 'auth_error',
            code: 'invalid_token',
            message: 'Invalid authentication token.',
          });
          ws.close(4003, 'Invalid token');
          return;
        }

        const tokenHash = sha256Hex(parsed.token);

        if (parsed.role === 'host') {
          if (!timingSafeEqualHex(session.hostTokenHash, tokenHash)) {
            sendJson(ws, {
              v: PROTOCOL_VERSION,
              type: 'auth_error',
              code: 'unauthorized',
              message: 'Host token rejected.',
            });
            ws.close(4003, 'Unauthorized');
            return;
          }

          clearTimeout(authTimeout);
          if (session.hostWs && session.hostWs !== ws) {
            session.hostWs.close(1000, 'Replaced by new host connection');
          }
          session.hostWs = ws;
          meta.role = 'host';
          meta.sessionId = session.sessionId;

          const controllers = Array.from(session.controllers.values())
            .filter((c) => c.ws !== null && c.ws.readyState === WebSocket.OPEN)
            .map(summarizeController);

          sendJson(ws, {
            v: PROTOCOL_VERSION,
            type: 'auth_ok',
            role: 'host',
            sessionId: session.sessionId,
            hostInfo: {
              ...getHostInfo(),
              hostname: session.hostName,
              platform: session.hostOs,
            },
            controllers,
          });

          for (const ctrl of session.controllers.values()) {
            sendJson(ctrl.ws, {
              v: PROTOCOL_VERSION,
              type: 'host_status',
              online: true,
            });
          }
          return;
        }

        if (parsed.role === 'controller') {
          let matched: ControllerRecord | null = null;
          for (const ctrl of session.controllers.values()) {
            if (Date.now() > ctrl.expiresAt) continue;
            if (timingSafeEqualHex(ctrl.tokenHash, tokenHash)) {
              matched = ctrl;
              break;
            }
          }

          if (!matched) {
            sendJson(ws, {
              v: PROTOCOL_VERSION,
              type: 'auth_error',
              code: 'unauthorized',
              message: 'Controller token is invalid, expired, or revoked.',
            });
            ws.close(4003, 'Unauthorized');
            return;
          }

          clearTimeout(authTimeout);
          if (matched.ws && matched.ws !== ws) {
            releaseControllerInputs(session, matched, 'reconnected');
            matched.ws.close(1000, 'Replaced by reconnecting session');
          }

          matched.ws = ws;
          matched.connectedAt = Date.now();
          matched.lastSeq = 0;
          if (parsed.deviceName) {
            matched.name = sanitizeString(parsed.deviceName, 64) ?? matched.name;
          }
          if (parsed.devicePlatform) {
            matched.platform = sanitizeString(parsed.devicePlatform, 64) ?? matched.platform;
          }

          meta.role = 'controller';
          meta.sessionId = session.sessionId;
          meta.deviceId = matched.deviceId;

          const hostOnline = session.hostWs !== null && session.hostWs.readyState === WebSocket.OPEN;

          sendJson(ws, {
            v: PROTOCOL_VERSION,
            type: 'auth_ok',
            role: 'controller',
            sessionId: session.sessionId,
            deviceId: matched.deviceId,
            hostInfo: {
              ...getHostInfo(),
              hostname: session.hostName,
              platform: session.hostOs,
            },
            hostOnline,
            nowPlaying: session.nowPlaying,
          });

          sendJson(session.hostWs, {
            v: PROTOCOL_VERSION,
            type: 'controller_joined',
            controller: summarizeController(matched),
          });
          return;
        }
      }

      if (!meta.role || !meta.sessionId) {
        sendJson(ws, {
          v: PROTOCOL_VERSION,
          type: 'auth_error',
          code: 'not_authenticated',
          message: 'Authenticate before sending commands.',
        });
        return;
      }

      const session = sessions.get(meta.sessionId);
      if (!session) {
        ws.close(4001, 'Session closed');
        return;
      }

      if (parsed.type === 'disconnect') {
        if (meta.role === 'controller' && meta.deviceId) {
          const ctrl = session.controllers.get(meta.deviceId);
          if (ctrl) {
            releaseControllerInputs(session, ctrl, 'client_disconnect');
            ctrl.ws = null;
          }
          sendJson(session.hostWs, {
            v: PROTOCOL_VERSION,
            type: 'controller_left',
            deviceId: meta.deviceId,
            reason: 'Disconnected by user',
          });
        }
        ws.close(1000, 'Disconnected');
        return;
      }

      if (parsed.type === 'input' && meta.role === 'controller' && meta.deviceId) {
        const ctrl = session.controllers.get(meta.deviceId);
        if (!ctrl) {
          ws.close(4003, 'Device revoked');
          return;
        }

        // Token-bucket rate limiting per socket
        const now = Date.now();
        const elapsedSec = Math.max(0, (now - meta.lastRefillAt) / 1000);
        meta.lastRefillAt = now;
        meta.rateTokens = Math.min(INPUT_RATE_BURST, meta.rateTokens + elapsedSec * INPUT_RATE_REFILL_PER_SEC);
        if (meta.rateTokens < 1) {
          return;
        }
        meta.rateTokens -= 1;

        // Monotonic sequence number replay protection
        const seq = parsed.seq;
        if (typeof seq !== 'number' || !Number.isInteger(seq) || seq <= ctrl.lastSeq) {
          sendJson(ws, {
            v: PROTOCOL_VERSION,
            type: 'error',
            code: 'replay_rejected',
            message: 'Out-of-order or duplicate input sequence rejected.',
          });
          return;
        }

        const payload = validateInputPayload(parsed.payload);
        if (!payload) {
          sendJson(ws, {
            v: PROTOCOL_VERSION,
            type: 'error',
            code: 'invalid_payload',
            message: 'Rejected malformed input command.',
          });
          return;
        }

        ctrl.lastSeq = seq;

        // Track held inputs server-side so disconnects never leave keys/buttons stuck.
        if (payload.type === 'key_event') {
          if (payload.action === 'down') ctrl.heldKeys.add(payload.code);
          if (payload.action === 'up') ctrl.heldKeys.delete(payload.code);
        } else if (payload.type === 'mouse_button') {
          if (payload.action === 'down') ctrl.heldButtons.add(payload.button);
          if (payload.action === 'up') ctrl.heldButtons.delete(payload.button);
        } else if (payload.type === 'gamepad') {
          if (payload.action === 'down') ctrl.heldButtons.add(`pad:${payload.control}`);
          if (payload.action === 'up') ctrl.heldButtons.delete(`pad:${payload.control}`);
        } else if (payload.type === 'release_all') {
          ctrl.heldKeys.clear();
          ctrl.heldButtons.clear();
        }

        sendJson(session.hostWs, {
          v: PROTOCOL_VERSION,
          type: 'input_event',
          event: {
            seq,
            fromDeviceId: ctrl.deviceId,
            fromDeviceName: ctrl.name,
            receivedAt: now,
            payload,
          },
        });
        return;
      }

      if (parsed.type === 'media_state' && meta.role === 'host') {
        const validated = validateNowPlaying(parsed.state);
        if (!validated) {
          sendJson(ws, {
            v: PROTOCOL_VERSION,
            type: 'error',
            code: 'invalid_media_state',
            message: 'Rejected invalid media state payload.',
          });
          return;
        }
        session.nowPlaying = validated;
        for (const ctrl of session.controllers.values()) {
          sendJson(ctrl.ws, {
            v: PROTOCOL_VERSION,
            type: 'media_state',
            state: validated,
          });
        }
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (!meta.sessionId || !meta.role) return;
      const session = sessions.get(meta.sessionId);
      if (!session) return;

      if (meta.role === 'host' && session.hostWs === ws) {
        session.hostWs = null;
        for (const ctrl of session.controllers.values()) {
          releaseControllerInputs(session, ctrl, 'host_disconnected');
          sendJson(ctrl.ws, {
            v: PROTOCOL_VERSION,
            type: 'host_status',
            online: false,
          });
        }
      } else if (meta.role === 'controller' && meta.deviceId) {
        const ctrl = session.controllers.get(meta.deviceId);
        if (ctrl && ctrl.ws === ws) {
          releaseControllerInputs(session, ctrl, 'connection_lost');
          ctrl.ws = null;
          sendJson(session.hostWs, {
            v: PROTOCOL_VERSION,
            type: 'controller_left',
            deviceId: meta.deviceId,
            reason: 'Connection closed',
          });
        }
      }
    });
  });

  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      const meta = socketMeta.get(client);
      if (!meta) continue;
      if (!meta.isAlive) {
        client.terminate();
        continue;
      }
      meta.isAlive = false;
      client.ping();
    }
  }, WS_HEARTBEAT_INTERVAL_MS);

  wss.on('close', () => clearInterval(heartbeat));

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');

  if (!isProd) {
    app.use((_req, res, next) => {
      const noStore = 'no-store, no-cache, must-revalidate, proxy-revalidate';
      res.setHeader('Cache-Control', noStore);
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      const origSetHeader = res.setHeader.bind(res);
      res.setHeader = (name: string, value: number | string | readonly string[]) => {
        if (name.toLowerCase() === 'cache-control') {
          return origSetHeader(name, noStore);
        }
        return origSetHeader(name, value);
      };
      next();
    });
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(
      express.static(distDir, {
        index: false,
      }),
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, HOST, () => {
    console.log(`CURSORH server listening on http://${HOST}:${PORT} (ws path: /ws)`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start CURSORH server:', err);
  process.exit(1);
});
