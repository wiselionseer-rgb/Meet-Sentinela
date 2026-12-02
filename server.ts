import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  AdminDeviceRecord,
  DeviceAuditReport,
  EncryptedChatMessage,
  ParticipantInfo,
  PendingGuest,
  SecurityEvent,
  SecurityEventType,
  WhiteboardElement,
} from './src/types/meeting.ts';

const RAW_PORT = process.env.PORT?.trim();
const PORT: string | number = RAW_PORT ? (/^\d+$/.test(RAW_PORT) ? Number(RAW_PORT) : RAW_PORT) : 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Ephemeral in-memory fallback for APP_SECRET so signing works immediately without hardcoded strings
const APP_SECRET = process.env.APP_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const ROOM_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
const ROOM_ID_REGEX = /^[a-z2-9]{3}-[a-z2-9]{4}-[a-z2-9]{3}-[a-z2-9]{10}$/;
const MAX_PARTICIPANTS = 8;
const MAX_BOARD_ELEMENTS = 20_000;
const MAX_AUDIT_RECORDS = 300;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const APP_ROOT = path.resolve(process.env.SENTINELA_ROOT || process.cwd());
const DATA_ROOT = path.resolve(process.env.DATA_DIR || path.join(APP_ROOT, 'data'));
const BOARD_DIR = path.resolve(DATA_ROOT, 'boards');
const AUDIT_LOG_FILE = path.resolve(DATA_ROOT, 'audit-log.json');
const USERS_FILE = path.resolve(DATA_ROOT, 'users.json');

// Safe optional data directory creation
try {
  fs.mkdirSync(BOARD_DIR, { recursive: true });
} catch {
  // Fallback to in-memory only if filesystem is read-only
}

// ---------- Regular User Accounts (Cannot Access Admin Area) ----------
interface StoredUser {
  id: string;
  name: string;
  email: string;
  salt: string;
  hashHex: string;
  createdAt: number;
}

const usersByEmail = new Map<string, StoredUser>();
const usersById = new Map<string, StoredUser>();

function loadUsersFromDisk(): void {
  try {
    if (!fs.existsSync(USERS_FILE)) return;
    const raw = fs.readFileSync(USERS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    for (const u of parsed) {
      if (
        u &&
        typeof u.id === 'string' &&
        typeof u.name === 'string' &&
        typeof u.email === 'string' &&
        typeof u.salt === 'string' &&
        typeof u.hashHex === 'string'
      ) {
        const user: StoredUser = {
          id: u.id,
          name: u.name.slice(0, 60),
          email: u.email.toLowerCase(),
          salt: u.salt,
          hashHex: u.hashHex,
          createdAt: typeof u.createdAt === 'number' ? u.createdAt : Date.now(),
        };
        usersByEmail.set(user.email, user);
        usersById.set(user.id, user);
      }
    }
  } catch {
    // Ignore corrupt file; start clean in memory
  }
}

function saveUsersToDisk(): void {
  try {
    fs.mkdirSync(DATA_ROOT, { recursive: true });
    fs.writeFileSync(USERS_FILE, JSON.stringify(Array.from(usersById.values()), null, 2), 'utf8');
  } catch {
    // Read-only fallback
  }
}

loadUsersFromDisk();

// ---------- Admin Password State (First-run claim + env override) ----------
let claimedAdminPasswordHash: { salt: string; hashHex: string } | null = null;

function getConfiguredAdminPassword(): string {
  return (process.env.ADMIN_PASSWORD || process.env.TEAM_PASSWORD || '').trim();
}

function isEnvAdminPasswordConfigured(): boolean {
  return getConfiguredAdminPassword().length > 0;
}

function needsAdminInitialSetup(): boolean {
  return !isEnvAdminPasswordConfigured() && claimedAdminPasswordHash === null;
}

function hashPasswordScrypt(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function verifyScryptHash(password: string, salt: string, expectedHex: string): boolean {
  const derived = Buffer.from(hashPasswordScrypt(password, salt), 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function verifyAdminPassword(candidate: string): boolean {
  if (typeof candidate !== 'string' || candidate.length === 0 || candidate.length > 256) {
    return false;
  }
  if (isEnvAdminPasswordConfigured()) {
    const expected = getConfiguredAdminPassword();
    const a = crypto.createHash('sha256').update(candidate).digest();
    const b = crypto.createHash('sha256').update(expected).digest();
    return crypto.timingSafeEqual(a, b);
  }
  if (!claimedAdminPasswordHash) {
    return false;
  }
  return verifyScryptHash(candidate, claimedAdminPasswordHash.salt, claimedAdminPasswordHash.hashHex);
}

// ---------- HMAC Utilities ----------
function hmacBase32(input: string, length: number): string {
  const digest = crypto.createHmac('sha256', APP_SECRET).update(input).digest();
  let out = '';
  for (let i = 0; i < length; i++) {
    out += ROOM_ALPHABET[digest[i] % ROOM_ALPHABET.length];
  }
  return out;
}

function safeEqualHex(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || a.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function generateRoomId(): string {
  const bytes = crypto.randomBytes(10);
  let raw = '';
  for (let i = 0; i < 10; i++) {
    raw += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
  }
  const core = `${raw.slice(0, 3)}-${raw.slice(3, 7)}-${raw.slice(7, 10)}`;
  const sig = hmacBase32(`room:${core}`, 10);
  return `${core}-${sig}`;
}

function verifyRoomId(roomId: string): boolean {
  if (typeof roomId !== 'string' || !ROOM_ID_REGEX.test(roomId)) return false;
  const parts = roomId.split('-');
  if (parts.length !== 4) return false;
  const core = `${parts[0]}-${parts[1]}-${parts[2]}`;
  const providedSig = parts[3];
  const expectedSig = hmacBase32(`room:${core}`, 10);
  return crypto.timingSafeEqual(Buffer.from(providedSig), Buffer.from(expectedSig));
}

type SessionRole = 'user' | 'admin';

interface VerifiedSession {
  role: SessionRole;
  userId: string;
}

function signSessionToken(role: SessionRole, userId: string): string {
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const nonce = crypto.randomBytes(12).toString('hex');
  const safeUserId = userId.replace(/[^a-zA-Z0-9_-]/g, '');
  const payload = `${role}.${safeUserId}.${expiresAt}.${nonce}`;
  const sig = crypto.createHmac('sha256', APP_SECRET).update(`session:${payload}`).digest('hex');
  return `${payload}.${sig}`;
}

function parseSessionToken(token: string | undefined): VerifiedSession | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 5) return null;
  const [role, userId, expStr, nonce, providedSig] = parts;
  if (role !== 'admin' && role !== 'user') return null;
  if (!/^[a-zA-Z0-9_-]{2,40}$/.test(userId)) return null;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now() || !/^[a-f0-9]{24}$/.test(nonce)) return null;
  const expectedSig = crypto
    .createHmac('sha256', APP_SECRET)
    .update(`session:${role}.${userId}.${expStr}.${nonce}`)
    .digest('hex');
  if (providedSig.length !== expectedSig.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(providedSig), Buffer.from(expectedSig))) return null;
  if (role === 'user' && !usersById.has(userId)) return null;
  return { role, userId };
}

function signHostToken(roomId: string): string {
  const issuedAt = Date.now();
  const payload = `${roomId}.${issuedAt}`;
  const sig = crypto.createHmac('sha256', APP_SECRET).update(`host:${payload}`).digest('hex');
  return `${payload}.${sig}`;
}

function verifyHostToken(roomId: string, token: string | undefined): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [tokenRoomId, issuedStr, providedSig] = parts;
  if (tokenRoomId !== roomId) return false;
  const issued = Number(issuedStr);
  if (!Number.isFinite(issued) || Date.now() - issued > 24 * 60 * 60 * 1000) return false;
  const expectedSig = crypto
    .createHmac('sha256', APP_SECRET)
    .update(`host:${tokenRoomId}.${issuedStr}`)
    .digest('hex');
  if (providedSig.length !== expectedSig.length) return false;
  return crypto.timingSafeEqual(Buffer.from(providedSig), Buffer.from(expectedSig));
}

function getBearerToken(req: express.Request): string | undefined {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return undefined;
  return header.slice(7).trim();
}

function getClientIp(req: http.IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim().length > 0) {
    return xff.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function maskNetworkId(ip: string): string {
  const hash = crypto.createHmac('sha256', APP_SECRET).update(`net:${ip}`).digest('hex');
  return `Rede #${hash.slice(0, 6).toUpperCase()}`;
}

// ---------- Per-IP Rate Limiter ----------
interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

function checkRateLimit(key: string, maxRequests: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (bucket.count >= maxRequests) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
  }
  bucket.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function rateLimitMiddleware(prefix: string, maxRequests: number, windowMs: number): express.RequestHandler {
  return (req, res, next) => {
    const ip = getClientIp(req);
    const result = checkRateLimit(`${prefix}:${ip}`, maxRequests, windowMs);
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns instantes e tente novamente.' });
      return;
    }
    next();
  };
}

// ---------- Room & Whiteboard State ----------
interface ConnectedClient {
  ws: WebSocket;
  participant: ParticipantInfo;
  networkId: string;
  alertSecret: string;
}

interface PendingClient {
  ws: WebSocket;
  guest: PendingGuest;
  publicKeyJwk?: JsonWebKey;
  mediaState: { micEnabled: boolean; camEnabled: boolean; blurEnabled: boolean };
  networkId: string;
}

interface RoomState {
  id: string;
  locked: boolean;
  createdAt: number;
  clients: Map<string, ConnectedClient>;
  pendingGuests: Map<string, PendingClient>;
  events: SecurityEvent[];
  recentAlertIds: Map<string, number>;
  boardElements: Map<string, WhiteboardElement>;
  e2eeRoomSalt: string;
}

const rooms = new Map<string, RoomState>();

// ---------- Admin Audit Log Persistence ----------
let adminRecords: AdminDeviceRecord[] = [];
const globalRecentEvents: SecurityEvent[] = [];

function loadAuditLogFromDisk(): void {
  try {
    if (fs.existsSync(AUDIT_LOG_FILE)) {
      const raw = fs.readFileSync(AUDIT_LOG_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        adminRecords = parsed.slice(-MAX_AUDIT_RECORDS) as AdminDeviceRecord[];
      }
    }
  } catch {
    adminRecords = [];
  }
}

function saveAuditLogToDisk(): void {
  try {
    const tmp = `${AUDIT_LOG_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(adminRecords.slice(-MAX_AUDIT_RECORDS)), 'utf8');
    fs.renameSync(tmp, AUDIT_LOG_FILE);
  } catch {
    // Keep in-memory state if filesystem is read-only
  }
}

loadAuditLogFromDisk();

function sanitizeAuditReport(raw: unknown, networkId: string): DeviceAuditReport {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const checksRaw = Array.isArray(obj.checks) ? obj.checks.slice(0, 14) : [];
  const validCategories = ['clone', 'tracking', 'capture', 'crypto', 'malware', 'hardware'];
  const checks = checksRaw
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
    .map((c) => ({
      id: String(c.id || '').slice(0, 40),
      label: String(c.label || '').slice(0, 90),
      category: (validCategories.includes(String(c.category))
        ? String(c.category)
        : 'clone') as DeviceAuditReport['checks'][number]['category'],
      status: (['pass', 'warn', 'alert'].includes(String(c.status))
        ? String(c.status)
        : 'warn') as DeviceAuditReport['checks'][number]['status'],
      detail: String(c.detail || '').slice(0, 260),
    }));

  const virtualDevices = Array.isArray(obj.virtualDevices)
    ? obj.virtualDevices.slice(0, 12).map((d) => String(d).slice(0, 90))
    : [];
  const injectedSources = Array.isArray(obj.injectedSources)
    ? obj.injectedSources.slice(0, 12).map((d) => String(d).slice(0, 90))
    : [];
  const tamperedApis = Array.isArray(obj.tamperedApis)
    ? obj.tamperedApis.slice(0, 12).map((d) => String(d).slice(0, 60))
    : [];

  const passedCount = checks.filter((c) => c.status === 'pass').length;
  const warnCount = checks.filter((c) => c.status === 'warn').length;
  const alertCount = checks.filter((c) => c.status === 'alert').length;
  const riskLevel = alertCount > 0 ? 'high' : warnCount > 0 ? 'attention' : 'safe';

  return {
    fingerprintHash:
      String(obj.fingerprintHash || 'UNKNOWN')
        .replace(/[^A-Fa-f0-9]/g, '')
        .slice(0, 32) || 'UNKNOWN',
    deviceSummary: String(obj.deviceSummary || 'Navegador').slice(0, 90),
    browserName: String(obj.browserName || 'Navegador').slice(0, 32),
    osName: String(obj.osName || 'Sistema').slice(0, 32),
    isMobile: Boolean(obj.isMobile),
    riskLevel,
    checks,
    passedCount,
    warnCount,
    alertCount,
    permissionsGranted: Boolean(obj.permissionsGranted),
    deepScanCompleted: Boolean(obj.deepScanCompleted),
    virtualDevices,
    injectedSources,
    tamperedApis,
    gpuRenderer: String(obj.gpuRenderer || '').slice(0, 80),
    hardwareCores: Number.isFinite(Number(obj.hardwareCores)) ? Number(obj.hardwareCores) : 0,
    serverObservedNetworkId: networkId,
    proxyDetected: Boolean(obj.proxyDetected),
    clonedSessionDetected: Boolean(obj.clonedSessionDetected),
    e2eeSupported: Boolean(obj.e2eeSupported),
    insertableStreamsSupported: Boolean(obj.insertableStreamsSupported),
    scannedAt: typeof obj.scannedAt === 'number' ? obj.scannedAt : Date.now(),
  };
}

function upsertAdminRecord(
  roomId: string,
  participantName: string,
  role: 'host' | 'guest',
  stage: 'prejoin' | 'in_call',
  audit: DeviceAuditReport
): AdminDeviceRecord {
  const now = Date.now();
  const keyMatch = adminRecords.find(
    (r) =>
      r.roomId === roomId &&
      r.audit.fingerprintHash === audit.fingerprintHash &&
      now - r.lastSeenAt < 6 * 60 * 60 * 1000
  );

  if (keyMatch) {
    keyMatch.participantName = participantName || keyMatch.participantName;
    if (role === 'host') keyMatch.role = 'host';
    if (stage === 'in_call') keyMatch.stage = 'in_call';
    keyMatch.audit = audit;
    keyMatch.lastSeenAt = now;
    saveAuditLogToDisk();
    return keyMatch;
  }

  const record: AdminDeviceRecord = {
    id: crypto.randomUUID(),
    roomId,
    participantName: participantName || 'Visitante',
    role,
    stage,
    connectedAt: now,
    lastSeenAt: now,
    audit,
    liveAlertCount: 0,
    liveAlerts: [],
  };
  adminRecords.push(record);
  if (adminRecords.length > MAX_AUDIT_RECORDS) {
    adminRecords.splice(0, adminRecords.length - MAX_AUDIT_RECORDS);
  }
  saveAuditLogToDisk();
  return record;
}

function appendAdminAlert(roomId: string, fingerprintHash: string, event: SecurityEvent): void {
  globalRecentEvents.push(event);
  if (globalRecentEvents.length > 200) {
    globalRecentEvents.splice(0, globalRecentEvents.length - 200);
  }
  const match = [...adminRecords]
    .reverse()
    .find((r) => r.roomId === roomId && r.audit.fingerprintHash === fingerprintHash);
  if (match) {
    if (event.severity === 'critical' || event.severity === 'warn') {
      match.liveAlertCount += 1;
    }
    match.liveAlerts.push({
      type: event.type,
      severity: event.severity,
      message: event.message,
      detail: event.detail,
      timestamp: event.timestamp,
    });
    if (match.liveAlerts.length > 40) {
      match.liveAlerts.splice(0, match.liveAlerts.length - 40);
    }
    match.lastSeenAt = Date.now();
    saveAuditLogToDisk();
  }
}

function getBoardFilePath(roomId: string): string | null {
  if (!verifyRoomId(roomId)) return null;
  const resolved = path.resolve(BOARD_DIR, `${roomId}.json`);
  if (!resolved.startsWith(BOARD_DIR + path.sep)) return null;
  return resolved;
}

function loadBoardFromDisk(roomId: string): Map<string, WhiteboardElement> {
  const map = new Map<string, WhiteboardElement>();
  const filePath = getBoardFilePath(roomId);
  if (!filePath) return map;
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const el of parsed) {
          if (el && typeof el.id === 'string' && typeof el.version === 'number') {
            map.set(el.id, el as WhiteboardElement);
          }
        }
      }
    }
  } catch {
    // Ignore corrupt board file
  }
  return map;
}

function saveBoardToDisk(roomId: string, elements: Map<string, WhiteboardElement>): void {
  const filePath = getBoardFilePath(roomId);
  if (!filePath) return;
  try {
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(Array.from(elements.values())), 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch {
    // Keep in-memory state if disk write fails
  }
}

function getOrCreateRoom(roomId: string): RoomState {
  let room = rooms.get(roomId);
  if (!room) {
    room = {
      id: roomId,
      locked: true,
      createdAt: Date.now(),
      clients: new Map(),
      pendingGuests: new Map(),
      events: [],
      recentAlertIds: new Map(),
      boardElements: loadBoardFromDisk(roomId),
      e2eeRoomSalt: crypto.createHmac('sha256', APP_SECRET).update(`e2ee:${roomId}`).digest('hex'),
    };
    rooms.set(roomId, room);
  }
  return room;
}

const ALLOWED_SECURITY_EVENT_TYPES = new Set<SecurityEventType>([
  'join',
  'leave',
  'screenshot_key',
  'screen_recording',
  'window_capture_blur',
  'virtual_device',
  'devtools_open',
  'clone_detected',
  'tracking_anomaly',
  'room_locked',
  'participant_kicked',
]);

function emitSecurityAlert(
  room: RoomState,
  client: ConnectedClient,
  raw: {
    alertId?: unknown;
    alertType?: unknown;
    severity?: unknown;
    message?: unknown;
    detail?: unknown;
  }
): SecurityEvent | null {
  const now = Date.now();
  // Prune old deduplication IDs (> 60s)
  if (room.recentAlertIds.size > 200) {
    for (const [k, ts] of room.recentAlertIds) {
      if (now - ts > 60_000) room.recentAlertIds.delete(k);
    }
  }
  const alertId = typeof raw.alertId === 'string' ? raw.alertId.trim().slice(0, 64) : '';
  if (alertId) {
    const seenAt = room.recentAlertIds.get(alertId);
    if (seenAt && now - seenAt < 60_000) {
      return null;
    }
    room.recentAlertIds.set(alertId, now);
  }

  const candidateType = String(raw.alertType || 'window_capture_blur') as SecurityEventType;
  const alertType: SecurityEventType = ALLOWED_SECURITY_EVENT_TYPES.has(candidateType)
    ? candidateType
    : 'window_capture_blur';
  const severity: 'info' | 'warn' | 'critical' =
    raw.severity === 'critical' ? 'critical' : raw.severity === 'warn' ? 'warn' : 'info';
  const message = String(raw.message || 'Atividade suspeita de captura detectada').slice(0, 180);
  const detail = typeof raw.detail === 'string' ? raw.detail.slice(0, 280) : undefined;

  if (severity === 'critical' || severity === 'warn') {
    client.participant.alertCount += 1;
  }

  const event = recordRoomEvent(
    room,
    client.participant.id,
    client.participant.name,
    alertType,
    severity,
    message,
    detail
  );
  appendAdminAlert(room.id, client.participant.audit.fingerprintHash, event);
  broadcastRoom(room, {
    type: 'security:event',
    event,
    participant: client.participant,
  });
  return event;
}

function sanitizeName(name: unknown): string {
  if (typeof name !== 'string') return '';
  return name.replace(/[\r\n\t<>]/g, '').trim().slice(0, 40);
}

function validateBoardElement(el: unknown): el is WhiteboardElement {
  if (!el || typeof el !== 'object') return false;
  const item = el as Record<string, unknown>;
  if (typeof item.id !== 'string' || item.id.length === 0 || item.id.length > 64) return false;
  if (!['pen', 'rect', 'ellipse', 'line', 'arrow', 'text'].includes(String(item.type))) return false;
  if (typeof item.version !== 'number' || !Number.isInteger(item.version) || item.version < 0) return false;
  if (typeof item.x !== 'number' || typeof item.y !== 'number') return false;
  if (typeof item.color !== 'string' || item.color.length > 32) return false;
  if (typeof item.strokeWidth !== 'number' || item.strokeWidth < 1 || item.strokeWidth > 40) return false;
  return true;
}

function mergeBoardElements(room: RoomState, incoming: WhiteboardElement[]): WhiteboardElement[] {
  const updated: WhiteboardElement[] = [];
  for (const el of incoming) {
    if (!validateBoardElement(el)) continue;
    const existing = room.boardElements.get(el.id);
    if (!existing || el.version > existing.version) {
      if (room.boardElements.size >= MAX_BOARD_ELEMENTS && !existing) continue;
      room.boardElements.set(el.id, el);
      updated.push(el);
    }
  }
  if (updated.length > 0) {
    saveBoardToDisk(room.id, room.boardElements);
  }
  return updated;
}

function recordRoomEvent(
  room: RoomState,
  participantId: string,
  participantName: string,
  type: SecurityEventType,
  severity: 'info' | 'warn' | 'critical',
  message: string,
  detail?: string
): SecurityEvent {
  const event: SecurityEvent = {
    id: crypto.randomUUID(),
    roomId: room.id,
    participantId,
    participantName,
    type,
    severity,
    message,
    detail,
    timestamp: Date.now(),
  };
  room.events.push(event);
  if (room.events.length > 200) {
    room.events.splice(0, room.events.length - 200);
  }
  return event;
}

function sendJson(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastRoom(room: RoomState, payload: unknown, excludeId?: string): void {
  const serialized = JSON.stringify(payload);
  for (const [id, client] of room.clients.entries()) {
    if (excludeId && id === excludeId) continue;
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(serialized);
    }
  }
}

function sendToHosts(room: RoomState, payload: unknown): void {
  const serialized = JSON.stringify(payload);
  for (const client of room.clients.values()) {
    if (client.participant.role === 'host' && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(serialized);
    }
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);

  // Security headers (frame-friendly for AI Studio preview)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self)');
    next();
  });

  // Strict JSON size limits (2MB only for boards, 16KB for standard API routes)
  const smallJson = express.json({ limit: '16kb' });
  const boardJson = express.json({ limit: '2mb' });

  // ---------- REST API ----------
  app.get('/api/session', (req, res) => {
    const parsed = parseSessionToken(getBearerToken(req));
    const userName =
      parsed?.role === 'admin'
        ? 'Administrador'
        : parsed?.role === 'user'
        ? usersById.get(parsed.userId)?.name || 'Usuário'
        : null;
    res.json({
      authenticated: parsed !== null,
      role: parsed ? parsed.role : null,
      userName,
      needsAdminSetup: needsAdminInitialSetup(),
      envConfigured: isEnvAdminPasswordConfigured(),
    });
  });

  // Public self-registration for regular users (ALWAYS role='user', NEVER admin)
  app.post('/api/register', rateLimitMiddleware('register', 10, 15 * 60 * 1000), smallJson, (req, res) => {
    const rawName = typeof req.body?.name === 'string' ? req.body.name.replace(/[\r\n\t]+/g, ' ').trim() : '';
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (rawName.length < 2 || rawName.length > 60) {
      res.status(400).json({ error: 'Informe um nome com entre 2 e 60 caracteres.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(rawEmail) || rawEmail.length > 120) {
      res.status(400).json({ error: 'Informe um e-mail válido.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Defina uma senha com pelo menos 6 caracteres.' });
      return;
    }
    if (usersByEmail.has(rawEmail)) {
      res.status(409).json({ error: 'Já existe uma conta cadastrada com este e-mail.' });
      return;
    }
    if (usersById.size >= 5000) {
      res.status(503).json({ error: 'Limite de cadastros atingido no momento.' });
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const user: StoredUser = {
      id: `usr_${crypto.randomBytes(8).toString('hex')}`,
      name: rawName,
      email: rawEmail,
      salt,
      hashHex: hashPasswordScrypt(password, salt),
      createdAt: Date.now(),
    };
    usersByEmail.set(user.email, user);
    usersById.set(user.id, user);
    saveUsersToDisk();

    const token = signSessionToken('user', user.id);
    res.status(201).json({ authenticated: true, role: 'user', userName: user.name, token });
  });

  // Regular user login (ALWAYS role='user', NEVER grants Admin access)
  app.post('/api/user-login', rateLimitMiddleware('user-login', 10, 15 * 60 * 1000), smallJson, (req, res) => {
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const user = usersByEmail.get(rawEmail);
    if (!user || !verifyScryptHash(password, user.salt, user.hashHex)) {
      res.status(401).json({ error: 'E-mail ou senha incorretos.' });
      return;
    }
    const token = signSessionToken('user', user.id);
    res.json({ authenticated: true, role: 'user', userName: user.name, token });
  });

  // First-run one-time admin password claim when ADMIN_PASSWORD/TEAM_PASSWORD env var is unset
  app.post('/api/setup', rateLimitMiddleware('setup', 10, 15 * 60 * 1000), smallJson, (req, res) => {
    if (!needsAdminInitialSetup()) {
      res.status(409).json({ error: 'A senha de administrador já foi configurada.' });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Defina uma senha de administrador com pelo menos 6 caracteres.' });
      return;
    }
    const salt = crypto.randomBytes(16).toString('hex');
    claimedAdminPasswordHash = {
      salt,
      hashHex: hashPasswordScrypt(password, salt),
    };
    const token = signSessionToken('admin', 'admin');
    res.status(201).json({ authenticated: true, role: 'admin', userName: 'Administrador', token });
  });

  // Dedicated Admin-only login (requires ADMIN_PASSWORD / TEAM_PASSWORD)
  app.post('/api/login', rateLimitMiddleware('login', 10, 15 * 60 * 1000), smallJson, (req, res) => {
    if (needsAdminInitialSetup()) {
      res.status(400).json({ error: 'Configure primeiro a senha de administrador.' });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!verifyAdminPassword(password)) {
      res.status(401).json({ error: 'Senha de administrador incorreta.' });
      return;
    }
    const token = signSessionToken('admin', 'admin');
    res.json({ authenticated: true, role: 'admin', userName: 'Administrador', token });
  });

  // Both registered users and admins can generate meeting links (mandatory host approval enabled by default)
  app.post('/api/rooms', rateLimitMiddleware('rooms', 30, 60 * 1000), smallJson, (req, res) => {
    const parsed = parseSessionToken(getBearerToken(req));
    if (!parsed) {
      res.status(401).json({ error: 'Entre na sua conta para criar uma reunião.' });
      return;
    }
    const id = generateRoomId();
    const room = getOrCreateRoom(id);
    room.locked = typeof req.body?.locked === 'boolean' ? req.body.locked : true;
    const hostToken = signHostToken(id);
    res.status(201).json({ id, hostToken, locked: room.locked });
  });

  app.get('/api/rooms/:id', rateLimitMiddleware('room-check', 60, 60 * 1000), (req, res) => {
    const { id } = req.params;
    if (!verifyRoomId(id)) {
      res.status(404).json({ error: 'Link de reunião inválido.' });
      return;
    }
    const existing = rooms.get(id);
    res.json({
      id,
      participantCount: existing ? existing.clients.size : 0,
      locked: existing ? existing.locked : true,
      maxParticipants: MAX_PARTICIPANTS,
    });
  });

  // Real server-side network, proxy, and session-clone verification
  app.post('/api/device-check', rateLimitMiddleware('device-check', 60, 60 * 1000), smallJson, (req, res) => {
    const roomId = typeof req.body?.roomId === 'string' ? req.body.roomId : '';
    const fingerprintHash = typeof req.body?.fingerprintHash === 'string' ? req.body.fingerprintHash.slice(0, 64) : '';
    if (!verifyRoomId(roomId) || !fingerprintHash) {
      res.status(400).json({ error: 'Dados de verificação inválidos.' });
      return;
    }

    const ip = getClientIp(req);
    const networkId = maskNetworkId(ip);

    // Inspect real HTTP proxy / interception headers
    const xffHeader = typeof req.headers['x-forwarded-for'] === 'string' ? req.headers['x-forwarded-for'] : '';
    const forwardedHops = xffHeader
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const hasProxyHeaders = Boolean(
      req.headers['via'] ||
        req.headers['forwarded'] ||
        req.headers['x-proxy-id'] ||
        req.headers['proxy-connection']
    );
    // Cloud Run itself adds 1-2 hops; > 3 hops or explicit Via/Proxy headers suggests intermediate proxy/MITM
    const proxyDetected = hasProxyHeaders || forwardedHops.length > 3;

    // Check if the same hardware fingerprint is already active in this room (possible clone / duplicate session)
    const room = rooms.get(roomId);
    let clonedSessionDetected = false;
    let cloneDetail = 'Nenhuma sessão duplicada ou clonada detectada para este aparelho.';
    if (room) {
      for (const client of room.clients.values()) {
        if (client.participant.audit.fingerprintHash === fingerprintHash) {
          clonedSessionDetected = true;
          cloneDetail =
            client.networkId !== networkId
              ? `Assinatura de hardware idêntica já ativa em outra rede (${client.networkId}). Possível clonagem de sessão.`
              : `Este aparelho já possui uma sessão ativa nesta sala (${client.participant.name}).`;
          break;
        }
      }
    }

    res.json({
      serverObservedNetworkId: networkId,
      proxyDetected,
      proxyDetail: proxyDetected
        ? 'Cabeçalhos de proxy intermediário ou múltiplos saltos detectados na conexão.'
        : 'Conexão direta TLS sem cabeçalhos de proxy suspeitos.',
      clonedSessionDetected,
      cloneDetail,
      serverTimestamp: Date.now(),
    });
  });

  // Persist completed pre-join / post-permission deep device audit for the Admin Dashboard
  app.post('/api/device-audit-report', rateLimitMiddleware('device-audit', 90, 60 * 1000), smallJson, (req, res) => {
    const roomId = typeof req.body?.roomId === 'string' ? req.body.roomId : '';
    if (!verifyRoomId(roomId)) {
      res.status(400).json({ error: 'Sala inválida.' });
      return;
    }
    const ip = getClientIp(req);
    const networkId = maskNetworkId(ip);
    const name = sanitizeName(req.body?.participantName) || 'Visitante (Pré-entrada)';
    const audit = sanitizeAuditReport(req.body?.audit, networkId);
    upsertAdminRecord(roomId, name, 'guest', 'prejoin', audit);
    res.json({ ok: true });
  });

  // Reliable HTTP keepalive fallback for mobile security alerts when OS pauses WebSocket
  app.post('/api/security-alert', rateLimitMiddleware('security-alert', 60, 60 * 1000), smallJson, (req, res) => {
    const roomId = typeof req.body?.roomId === 'string' ? req.body.roomId : '';
    const participantId = typeof req.body?.participantId === 'string' ? req.body.participantId : '';
    const alertSecret = typeof req.body?.alertSecret === 'string' ? req.body.alertSecret : '';
    if (!verifyRoomId(roomId) || !participantId || !alertSecret) {
      res.status(400).json({ error: 'Dados de alerta inválidos.' });
      return;
    }
    const room = rooms.get(roomId);
    const client = room?.clients.get(participantId);
    if (!room || !client) {
      res.status(404).json({ error: 'Participante não encontrado na sala.' });
      return;
    }
    if (!safeEqualHex(client.alertSecret, alertSecret)) {
      res.status(403).json({ error: 'Assinatura de alerta inválida.' });
      return;
    }
    const event = emitSecurityAlert(room, client, {
      alertId: req.body?.alertId,
      alertType: req.body?.alertType,
      severity: req.body?.severity,
      message: req.body?.message,
      detail: req.body?.detail,
    });
    res.json({ ok: true, deduplicated: event === null });
  });

  // Healthcheck for Hostinger / Docker
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, uptime: Math.round(process.uptime()) });
  });

  // Authenticated Admin Dashboard Audit Feed (STRICTLY role === 'admin')
  app.get('/api/admin/audit', rateLimitMiddleware('admin', 120, 60 * 1000), (req, res) => {
    const token = getBearerToken(req);
    const parsed = parseSessionToken(token);
    if (!parsed) {
      res.status(401).json({ error: 'Login de administrador necessário.' });
      return;
    }
    if (parsed.role !== 'admin') {
      res.status(403).json({ error: 'Acesso restrito ao administrador.' });
      return;
    }
    let activeParticipantsCount = 0;
    let activeRoomsCount = 0;
    for (const r of rooms.values()) {
      if (r.clients.size > 0) {
        activeRoomsCount += 1;
        activeParticipantsCount += r.clients.size;
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      records: [...adminRecords].reverse(),
      activeRoomsCount,
      activeParticipantsCount,
      recentEvents: [...globalRecentEvents].reverse().slice(0, 80),
    });
  });

  app.delete('/api/admin/audit', rateLimitMiddleware('admin', 20, 60 * 1000), (req, res) => {
    const token = getBearerToken(req);
    const parsed = parseSessionToken(token);
    if (!parsed) {
      res.status(401).json({ error: 'Login de administrador necessário.' });
      return;
    }
    if (parsed.role !== 'admin') {
      res.status(403).json({ error: 'Acesso restrito ao administrador.' });
      return;
    }
    adminRecords = [];
    globalRecentEvents.length = 0;
    saveAuditLogToDisk();
    res.json({ ok: true });
  });

  app.get('/api/boards/:id', rateLimitMiddleware('boards', 240, 60 * 1000), (req, res) => {
    const { id } = req.params;
    if (!verifyRoomId(id)) {
      res.status(404).json({ error: 'Link de reunião inválido.' });
      return;
    }
    const room = getOrCreateRoom(id);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ elements: Array.from(room.boardElements.values()) });
  });

  app.post('/api/boards/:id', rateLimitMiddleware('boards', 240, 60 * 1000), boardJson, (req, res) => {
    const { id } = req.params;
    if (!verifyRoomId(id)) {
      res.status(404).json({ error: 'Link de reunião inválido.' });
      return;
    }
    const elements = req.body?.elements;
    if (!Array.isArray(elements)) {
      res.status(400).json({ error: 'Formato do quadro inválido.' });
      return;
    }
    const room = getOrCreateRoom(id);
    mergeBoardElements(room, elements as WhiteboardElement[]);
    res.json({ count: room.boardElements.size });
  });

  // Payload too large handler
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && (err as { type: string }).type === 'entity.too.large') {
      res.status(413).json({ error: 'O quadro atingiu o limite de tamanho.' });
      return;
    }
    next(err);
  });

  // ---------- HTTP + WebSocket Server ----------
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 512 * 1024 });

  const sanitizeJwk = (raw: unknown): JsonWebKey | undefined => {
    if (!raw || typeof raw !== 'object') return undefined;
    const obj = raw as Record<string, unknown>;
    if (obj.kty !== 'EC' || obj.crv !== 'P-256' || typeof obj.x !== 'string' || typeof obj.y !== 'string') {
      return undefined;
    }
    return {
      kty: 'EC',
      crv: 'P-256',
      x: obj.x.slice(0, 128),
      y: obj.y.slice(0, 128),
    };
  };

  const admitParticipant = (
    room: RoomState,
    targetWs: WebSocket,
    targetNetworkId: string,
    id: string,
    name: string,
    role: 'host' | 'guest',
    rawAudit: DeviceAuditReport,
    publicKeyJwk: JsonWebKey | undefined,
    mediaState: { micEnabled: boolean; camEnabled: boolean; blurEnabled: boolean }
  ) => {
    const audit = sanitizeAuditReport(rawAudit, targetNetworkId);
    // Real-time fingerprint clone check on admission
    let cloneFound: ConnectedClient | null = null;
    for (const existing of room.clients.values()) {
      if (
        existing.participant.id !== id &&
        existing.participant.audit.fingerprintHash !== 'UNKNOWN' &&
        existing.participant.audit.fingerprintHash === audit.fingerprintHash
      ) {
        cloneFound = existing;
        break;
      }
    }

    const enrichedAudit: DeviceAuditReport = {
      ...audit,
      serverObservedNetworkId: targetNetworkId,
      clonedSessionDetected: Boolean(audit.clonedSessionDetected || cloneFound),
      riskLevel:
        cloneFound || audit.riskLevel === 'high'
          ? 'high'
          : audit.proxyDetected || audit.virtualDevices.length > 0 || audit.riskLevel === 'attention'
            ? 'attention'
            : 'safe',
    };

    const participant: ParticipantInfo = {
      id,
      name,
      role,
      joinedAt: Date.now(),
      micEnabled: mediaState.micEnabled,
      camEnabled: mediaState.camEnabled,
      screenSharing: false,
      blurEnabled: mediaState.blurEnabled,
      shieldActive: false,
      publicKeyJwk: sanitizeJwk(publicKeyJwk),
      audit: enrichedAudit,
      alertCount: cloneFound ? 1 : 0,
    };

    const alertSecret = crypto.randomBytes(16).toString('hex');
    room.clients.set(id, { ws: targetWs, participant, networkId: targetNetworkId, alertSecret });
    upsertAdminRecord(room.id, name, role, 'in_call', enrichedAudit);

    // Send full room snapshot ONLY to newly admitted participant's WebSocket
    sendJson(targetWs, {
      type: 'room:joined',
      selfId: id,
      alertSecret,
      role,
      roomId: room.id,
      locked: room.locked,
      e2eeRoomSalt: room.e2eeRoomSalt,
      participants: Array.from(room.clients.values()).map((c) => c.participant),
      pendingGuests: role === 'host' ? Array.from(room.pendingGuests.values()).map((p) => p.guest) : [],
      events: room.events.slice(-60),
      boardElements: Array.from(room.boardElements.values()),
    });

    // Notify existing participants of new join + emit entry event
    const joinEvent = recordRoomEvent(
      room,
      id,
      name,
      'join',
      enrichedAudit.riskLevel === 'high' ? 'warn' : 'info',
      `${name} entrou na chamada`,
      `${enrichedAudit.deviceSummary} · ${targetNetworkId} · Verificação: ${
        enrichedAudit.riskLevel === 'safe'
          ? 'Íntegro'
          : enrichedAudit.riskLevel === 'attention'
            ? 'Atenção'
            : 'Alerta de risco'
      }`
    );

    broadcastRoom(
      room,
      {
        type: 'participant:joined',
        participant,
        event: joinEvent,
      },
      id
    );

    // If hardware/session clone was detected, fire critical alert to the whole room
    if (cloneFound) {
      const cloneEvent = recordRoomEvent(
        room,
        id,
        name,
        'clone_detected',
        'critical',
        `Possível aparelho ou sessão clonada detectada (${name})`,
        `Assinatura de hardware idêntica à de ${cloneFound.participant.name} (${cloneFound.networkId} ↔ ${targetNetworkId}).`
      );
      broadcastRoom(room, { type: 'security:event', event: cloneEvent });
    }

    // If virtual camera/audio wiretap devices were detected at join, notify room
    if (enrichedAudit.virtualDevices.length > 0) {
      const virtEvent = recordRoomEvent(
        room,
        id,
        name,
        'virtual_device',
        'warn',
        `Dispositivo virtual de captura detectado em ${name}`,
        `Dispositivos encontrados: ${enrichedAudit.virtualDevices.join(', ')}`
      );
      broadcastRoom(room, { type: 'security:event', event: virtEvent });
    }

    // If proxy/tracking anomaly detected at join, notify room
    if (enrichedAudit.proxyDetected) {
      const trackEvent = recordRoomEvent(
        room,
        id,
        name,
        'tracking_anomaly',
        'warn',
        `Anomalia de rede ou proxy detectada em ${name}`,
        `Rede ${targetNetworkId} apresentou cabeçalhos de proxy intermediário.`
      );
      broadcastRoom(room, { type: 'security:event', event: trackEvent });
    }
  };

  wss.on('connection', (ws, req) => {
    const clientIp = getClientIp(req);
    const networkId = maskNetworkId(clientIp);
    let activeRoom: RoomState | null = null;
    let participantId: string | null = null;

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      const type = String(msg.type || '');

      if (type === 'join') {
        const roomId = String(msg.roomId || '');
        const name = sanitizeName(msg.name);
        if (!verifyRoomId(roomId)) {
          sendJson(ws, { type: 'error', error: 'Link de reunião inválido.' });
          ws.close();
          return;
        }
        if (!name) {
          sendJson(ws, { type: 'error', error: 'Informe seu nome para entrar.' });
          return;
        }

        const room = getOrCreateRoom(roomId);
        if (room.clients.size >= MAX_PARTICIPANTS) {
          sendJson(ws, { type: 'error', error: 'A sala atingiu o limite máximo de 8 participantes.' });
          ws.close();
          return;
        }

        activeRoom = room;
        participantId = crypto.randomUUID();
        const hostToken = typeof msg.hostToken === 'string' ? msg.hostToken : undefined;
        const sessionToken = typeof msg.sessionToken === 'string' ? msg.sessionToken : undefined;
        const hasValidSession = Boolean(parseSessionToken(sessionToken));
        const hasHostInRoom = Array.from(room.clients.values()).some((c) => c.participant.role === 'host');
        // Guests NEVER bypass room.locked even if they arrive before the host
        const isHost =
          verifyHostToken(roomId, hostToken) ||
          (hasValidSession && !hasHostInRoom) ||
          (!room.locked && room.clients.size === 0);
        const role: 'host' | 'guest' = isHost ? 'host' : 'guest';
        const audit = msg.audit as DeviceAuditReport;
        const publicKeyJwk = msg.publicKeyJwk as JsonWebKey | undefined;
        const mediaState = {
          micEnabled: Boolean(msg.micEnabled),
          camEnabled: Boolean(msg.camEnabled),
          blurEnabled: Boolean(msg.blurEnabled),
        };

        // If room requires approval and user is not host, place in host approval queue
        if (room.locked && role !== 'host') {
          const sanitizedPendingAudit = sanitizeAuditReport(audit, networkId);
          const guest: PendingGuest = {
            id: participantId,
            name,
            requestedAt: Date.now(),
            audit: { ...sanitizedPendingAudit, serverObservedNetworkId: networkId },
          };
          room.pendingGuests.set(participantId, {
            ws,
            guest,
            publicKeyJwk,
            mediaState,
            networkId,
          });
          sendJson(ws, { type: 'room:waiting', selfId: participantId });
          sendToHosts(room, { type: 'guest:waiting', guest });
          return;
        }

        admitParticipant(room, ws, networkId, participantId, name, role, audit, publicKeyJwk, mediaState);
        return;
      }

      if (!activeRoom || !participantId || activeRoom.pendingGuests.has(participantId)) return;
      const selfClient = activeRoom.clients.get(participantId);
      if (!selfClient) return;

      // WebRTC Signaling Relay (Offer / Answer / ICE)
      if (type === 'rtc:offer' || type === 'rtc:answer' || type === 'rtc:ice') {
        const targetId = String(msg.targetId || '');
        const target = activeRoom.clients.get(targetId);
        if (!target) return;
        sendJson(target.ws, {
          type,
          fromId: participantId,
          payload: msg.payload,
        });
        return;
      }

      // Media State Sync
      if (type === 'media:state') {
        if (typeof msg.micEnabled === 'boolean') selfClient.participant.micEnabled = msg.micEnabled;
        if (typeof msg.camEnabled === 'boolean') selfClient.participant.camEnabled = msg.camEnabled;
        if (typeof msg.screenSharing === 'boolean') selfClient.participant.screenSharing = msg.screenSharing;
        if (typeof msg.blurEnabled === 'boolean') selfClient.participant.blurEnabled = msg.blurEnabled;
        if (typeof msg.shieldActive === 'boolean') selfClient.participant.shieldActive = msg.shieldActive;
        broadcastRoom(activeRoom, {
          type: 'participant:updated',
          participant: selfClient.participant,
        });
        return;
      }

      // Real-Time Security Alerts (Screenshot key, recording, virtual cam, DevTools, mobile overlay, etc.)
      if (type === 'security:alert') {
        emitSecurityAlert(activeRoom, selfClient, {
          alertId: msg.alertId,
          alertType: msg.alertType,
          severity: msg.severity,
          message: msg.message,
          detail: msg.detail,
        });
        return;
      }

      // End-to-End Encrypted Ephemeral Chat Relay (server never reads or stores messages)
      if (type === 'chat:message') {
        const ciphertext = typeof msg.ciphertext === 'string' ? msg.ciphertext.slice(0, 8192) : '';
        const iv = typeof msg.iv === 'string' ? msg.iv.slice(0, 64) : '';
        if (!ciphertext || !iv) return;
        const burnRaw = Number(msg.burnAfterSeconds);
        const burnAfterSeconds: 5 | 10 | 30 = burnRaw === 5 ? 5 : burnRaw === 30 ? 30 : 10;
        const chatMsg: EncryptedChatMessage = {
          id: typeof msg.id === 'string' ? msg.id.slice(0, 64) : crypto.randomUUID(),
          senderId: participantId,
          senderName: selfClient.participant.name,
          ciphertext,
          iv,
          timestamp: Date.now(),
          encrypted: true,
          burnAfterSeconds,
        };
        broadcastRoom(activeRoom, { type: 'chat:message', message: chatMsg });
        return;
      }

      // Ephemeral message opened receipt (triggers synchronized destruction on sender side too)
      if (type === 'chat:opened') {
        const messageId = typeof msg.messageId === 'string' ? msg.messageId.slice(0, 64) : '';
        if (!messageId) return;
        broadcastRoom(
          activeRoom,
          {
            type: 'chat:opened',
            messageId,
            openedBy: participantId,
            openedAt: Date.now(),
          },
          participantId
        );
        return;
      }

      // Collaborative Whiteboard Sync
      if (type === 'board:update') {
        const elements = Array.isArray(msg.elements) ? (msg.elements as WhiteboardElement[]) : [];
        const updated = mergeBoardElements(activeRoom, elements);
        if (updated.length > 0) {
          broadcastRoom(activeRoom, { type: 'board:update', elements: updated }, participantId);
        }
        return;
      }

      if (type === 'board:clear') {
        const now = Date.now();
        const tombstones: WhiteboardElement[] = [];
        for (const el of activeRoom.boardElements.values()) {
          if (!el.deleted) {
            const tomb = { ...el, deleted: true, version: Math.max(el.version + 1, now) };
            activeRoom.boardElements.set(el.id, tomb);
            tombstones.push(tomb);
          }
        }
        saveBoardToDisk(activeRoom.id, activeRoom.boardElements);
        broadcastRoom(activeRoom, { type: 'board:update', elements: tombstones });
        return;
      }

      if (type === 'board:pointer') {
        broadcastRoom(
          activeRoom,
          {
            type: 'board:pointer',
            pointer: {
              participantId,
              name: selfClient.participant.name,
              color: typeof msg.color === 'string' ? msg.color.slice(0, 20) : '#3B82F6',
              x: Number(msg.x) || 0,
              y: Number(msg.y) || 0,
              tool: String(msg.tool || 'pen'),
              active: Boolean(msg.active),
              updatedAt: Date.now(),
            },
          },
          participantId
        );
        return;
      }

      // Host-only moderation & security controls
      if (selfClient.participant.role === 'host') {
        if (type === 'host:toggle-lock') {
          activeRoom.locked = !activeRoom.locked;
          const event = recordRoomEvent(
            activeRoom,
            participantId,
            selfClient.participant.name,
            'room_locked',
            'info',
            activeRoom.locked
              ? `${selfClient.participant.name} ativou a aprovação obrigatória de entrada`
              : `${selfClient.participant.name} liberou a entrada direta na sala`
          );
          broadcastRoom(activeRoom, {
            type: 'room:lock-changed',
            locked: activeRoom.locked,
            event,
          });
          return;
        }

        if (type === 'host:approve-guest') {
          const guestId = String(msg.guestId || '');
          const pending = activeRoom.pendingGuests.get(guestId);
          if (!pending) return;
          activeRoom.pendingGuests.delete(guestId);
          admitParticipant(
            activeRoom,
            pending.ws,
            pending.networkId,
            guestId,
            pending.guest.name,
            'guest',
            pending.guest.audit,
            pending.publicKeyJwk,
            pending.mediaState
          );
          sendToHosts(activeRoom, { type: 'guest:resolved', guestId });
          return;
        }

        if (type === 'host:reject-guest') {
          const guestId = String(msg.guestId || '');
          const pending = activeRoom.pendingGuests.get(guestId);
          if (!pending) return;
          activeRoom.pendingGuests.delete(guestId);
          sendJson(pending.ws, { type: 'room:rejected', reason: 'O anfitrião recusou a entrada na sala.' });
          pending.ws.close();
          sendToHosts(activeRoom, { type: 'guest:resolved', guestId });
          return;
        }

        if (type === 'host:kick') {
          const targetId = String(msg.targetId || '');
          if (targetId === participantId) return;
          const target = activeRoom.clients.get(targetId);
          if (!target) return;
          const kickedName = target.participant.name;
          sendJson(target.ws, { type: 'room:kicked', reason: 'Você foi removido da sala pelo anfitrião.' });
          target.ws.close();
          const event = recordRoomEvent(
            activeRoom,
            participantId,
            selfClient.participant.name,
            'participant_kicked',
            'warn',
            `${kickedName} foi removido da reunião por ${selfClient.participant.name}`
          );
          broadcastRoom(activeRoom, { type: 'security:event', event });
          return;
        }
      }
    });

    ws.on('close', () => {
      if (!activeRoom || !participantId) return;
      if (activeRoom.pendingGuests.has(participantId)) {
        activeRoom.pendingGuests.delete(participantId);
        sendToHosts(activeRoom, { type: 'guest:resolved', guestId: participantId });
        return;
      }
      const leaving = activeRoom.clients.get(participantId);
      if (!leaving) return;
      activeRoom.clients.delete(participantId);

      // Promote next participant to host if host left
      if (leaving.participant.role === 'host' && activeRoom.clients.size > 0) {
        const nextHost = activeRoom.clients.values().next().value;
        if (nextHost) {
          nextHost.participant.role = 'host';
          sendJson(nextHost.ws, {
            type: 'role:promoted',
            pendingGuests: Array.from(activeRoom.pendingGuests.values()).map((p) => p.guest),
          });
          broadcastRoom(activeRoom, { type: 'participant:updated', participant: nextHost.participant });
        }
      }

      const leaveEvent = recordRoomEvent(
        activeRoom,
        participantId,
        leaving.participant.name,
        'leave',
        'info',
        `${leaving.participant.name} saiu da chamada`
      );
      broadcastRoom(activeRoom, {
        type: 'participant:left',
        participantId,
        event: leaveEvent,
      });
    });
  });

  // ---------- Vite Dev Middleware / Static Production Files ----------
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(APP_ROOT, 'dist');
    app.use(express.static(distDir, { maxAge: '1y', index: false }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  if (typeof PORT === 'string') {
    server.listen(PORT, () => {
      console.log(`Servidor ativo no socket ${PORT}`);
    });
  } else if (IS_PROD) {
    server.listen(PORT, () => {
      console.log(`Servidor ativo na porta ${PORT}`);
    });
  } else {
    server.listen(PORT, '0.0.0.0', () => {
      console.log(`Servidor ativo em http://0.0.0.0:${PORT}`);
    });
  }
}

startServer().catch((err) => {
  console.error('Falha ao iniciar servidor:', err);
  process.exit(1);
});
