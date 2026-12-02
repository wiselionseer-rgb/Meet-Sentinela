import type { AdminDashboardData, DeviceAuditReport } from '../types/meeting';

// Typed REST API client with in-memory Bearer token management (no localStorage auth tokens)

let sessionTokenInMemory: string | null = null;
const hostTokensByRoom = new Map<string, string>();

export function setSessionToken(token: string | null): void {
  sessionTokenInMemory = token;
}

export function getSessionToken(): string | null {
  return sessionTokenInMemory;
}

export function setHostToken(roomId: string, token: string): void {
  hostTokensByRoom.set(roomId, token);
}

export function getHostToken(roomId: string): string | undefined {
  return hostTokensByRoom.get(roomId);
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (sessionTokenInMemory && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${sessionTokenInMemory}`);
  }

  const res = await fetch(url, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : 'Erro de comunicação com o servidor.');
  }
  return data as T;
}

export interface SessionStatus {
  authenticated: boolean;
  role: 'admin' | 'user' | null;
  userName: string | null;
  needsAdminSetup: boolean;
  envConfigured: boolean;
}

export function fetchSession(): Promise<SessionStatus> {
  return requestJson<SessionStatus>('/api/session');
}

export function logoutSession(): void {
  setSessionToken(null);
}

export async function registerUser(name: string, email: string, password: string): Promise<void> {
  const res = await requestJson<{ authenticated: boolean; role: 'user'; token: string }>('/api/register', {
    method: 'POST',
    body: JSON.stringify({ name, email, password }),
  });
  setSessionToken(res.token);
}

export async function loginUser(email: string, password: string): Promise<void> {
  const res = await requestJson<{ authenticated: boolean; role: 'user'; token: string }>('/api/user-login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  setSessionToken(res.token);
}

export async function setupInitialAdminPassword(password: string): Promise<void> {
  const res = await requestJson<{ authenticated: boolean; role: 'admin'; token: string }>('/api/setup', {
    method: 'POST',
    body: JSON.stringify({ password }),
  });
  setSessionToken(res.token);
}

export async function loginAdmin(password: string): Promise<void> {
  const res = await requestJson<{ authenticated: boolean; role: 'admin'; token: string }>('/api/login', {
    method: 'POST',
    body: JSON.stringify({ password }),
  });
  setSessionToken(res.token);
}

export async function createRoom(locked = false): Promise<{ id: string; hostToken: string; locked: boolean }> {
  const res = await requestJson<{ id: string; hostToken: string; locked: boolean }>('/api/rooms', {
    method: 'POST',
    body: JSON.stringify({ locked }),
  });
  setHostToken(res.id, res.hostToken);
  return res;
}

export function validateRoom(roomId: string): Promise<{
  id: string;
  participantCount: number;
  locked: boolean;
  maxParticipants: number;
}> {
  return requestJson(`/api/rooms/${encodeURIComponent(roomId)}`);
}

export function checkDeviceWithServer(
  roomId: string,
  fingerprintHash: string,
  participantName = 'Visitante'
): Promise<{
  serverObservedNetworkId: string;
  proxyDetected: boolean;
  proxyDetail: string;
  clonedSessionDetected: boolean;
  cloneDetail: string;
  serverTimestamp: number;
}> {
  return requestJson('/api/device-check', {
    method: 'POST',
    body: JSON.stringify({ roomId, fingerprintHash, participantName }),
  });
}

export function submitDeviceAuditReport(
  roomId: string,
  participantName: string,
  audit: DeviceAuditReport
): Promise<{ ok: boolean }> {
  return requestJson('/api/device-audit-report', {
    method: 'POST',
    body: JSON.stringify({ roomId, participantName, audit }),
  });
}

export function fetchAdminAudit(): Promise<AdminDashboardData> {
  return requestJson<AdminDashboardData>('/api/admin/audit');
}

export function clearAdminAudit(): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>('/api/admin/audit', {
    method: 'DELETE',
  });
}
