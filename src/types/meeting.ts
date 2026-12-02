export type SecurityCheckStatus = 'pass' | 'warn' | 'alert';

export type SecurityCheckCategory = 'clone' | 'tracking' | 'capture' | 'crypto';

export interface DeviceCheckItem {
  id: string;
  label: string;
  category: SecurityCheckCategory;
  status: SecurityCheckStatus;
  detail: string;
}

export interface DeviceAuditReport {
  fingerprintHash: string;
  deviceSummary: string;
  browserName: string;
  osName: string;
  isMobile: boolean;
  riskLevel: 'safe' | 'attention' | 'high';
  checks: DeviceCheckItem[];
  virtualDevices: string[];
  serverObservedNetworkId: string;
  proxyDetected: boolean;
  clonedSessionDetected: boolean;
  e2eeSupported: boolean;
  insertableStreamsSupported: boolean;
  scannedAt: number;
}

export interface ParticipantInfo {
  id: string;
  name: string;
  role: 'host' | 'guest';
  joinedAt: number;
  micEnabled: boolean;
  camEnabled: boolean;
  screenSharing: boolean;
  blurEnabled: boolean;
  shieldActive: boolean;
  publicKeyJwk?: JsonWebKey;
  audit: DeviceAuditReport;
  alertCount: number;
}

export interface PendingGuest {
  id: string;
  name: string;
  requestedAt: number;
  audit: DeviceAuditReport;
}

export type SecurityEventType =
  | 'join'
  | 'leave'
  | 'screenshot_key'
  | 'screen_recording'
  | 'virtual_device'
  | 'window_capture_blur'
  | 'devtools_open'
  | 'clone_detected'
  | 'tracking_anomaly'
  | 'room_locked'
  | 'participant_kicked'
  | 'shield_enabled'
  | 'e2ee_verified';

export interface SecurityEvent {
  id: string;
  roomId: string;
  participantId: string;
  participantName: string;
  type: SecurityEventType;
  severity: 'info' | 'warn' | 'critical';
  message: string;
  detail?: string;
  timestamp: number;
}

export interface EncryptedChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  ciphertext: string;
  iv: string;
  timestamp: number;
  encrypted: boolean;
  burnAfterSeconds: 5 | 10 | 30;
}

export interface DecryptedChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: number;
  encrypted: boolean;
  verified: boolean;
  burnAfterSeconds: 5 | 10 | 30;
  sealed: boolean;
  openedAt?: number;
  expiresAt?: number;
  openedByRemote?: boolean;
}

export type WhiteboardTool = 'pen' | 'rect' | 'ellipse' | 'line' | 'arrow' | 'text' | 'eraser' | 'laser';

export interface WhiteboardElement {
  id: string;
  type: 'pen' | 'rect' | 'ellipse' | 'line' | 'arrow' | 'text';
  points?: { x: number; y: number }[];
  x: number;
  y: number;
  width?: number;
  height?: number;
  x2?: number;
  y2?: number;
  text?: string;
  color: string;
  strokeWidth: number;
  version: number;
  deleted?: boolean;
  authorId: string;
}

export interface BoardPointer {
  participantId: string;
  name: string;
  color: string;
  x: number;
  y: number;
  tool: WhiteboardTool;
  active: boolean;
  updatedAt: number;
}
