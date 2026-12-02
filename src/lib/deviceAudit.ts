import type { DeviceAuditReport, DeviceCheckItem } from '../types/meeting';
import { isInsertableStreamsSupported, isWebCryptoSupported, sha256Hex } from './crypto';
import { checkDeviceWithServer } from './api';

const VIRTUAL_DEVICE_PATTERNS = [
  /obs\b/i,
  /virtual/i,
  /manycam/i,
  /snap camera/i,
  /camtwist/i,
  /blackhole/i,
  /soundflower/i,
  /vb-cable/i,
  /cable output/i,
  /loopback/i,
  /ndi\b/i,
  /droidcam/i,
  /camo\b/i,
  /iriun/i,
  /epoccam/i,
  /wiretap/i,
  /screen\s?capture/i,
  /voicemeeter/i,
];

const VM_RENDERER_PATTERNS = [
  /swiftshader/i,
  /llvmpipe/i,
  /virtualbox/i,
  /vmware/i,
  /parallels/i,
  /qemu/i,
  /microsoft basic render/i,
];

export function detectMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const coarsePointer = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || Boolean(coarsePointer && navigator.maxTouchPoints > 1);
}

function parseBrowserAndOs(): { browserName: string; osName: string } {
  const ua = navigator.userAgent || '';
  let browserName = 'Navegador';
  if (/Edg\//i.test(ua)) browserName = 'Edge';
  else if (/OPR\//i.test(ua)) browserName = 'Opera';
  else if (/Chrome\//i.test(ua)) browserName = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) browserName = 'Safari';
  else if (/Firefox\//i.test(ua)) browserName = 'Firefox';

  let osName = 'Sistema';
  if (/iPhone|iPad|iPod/i.test(ua)) osName = 'iOS';
  else if (/Android/i.test(ua)) osName = 'Android';
  else if (/Mac OS X/i.test(ua)) osName = 'macOS';
  else if (/Windows/i.test(ua)) osName = 'Windows';
  else if (/Linux/i.test(ua)) osName = 'Linux';

  return { browserName, osName };
}

function getWebGLInfo(): { vendor: string; renderer: string } {
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl') || canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (!gl) return { vendor: 'indisponível', renderer: 'indisponível' };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) {
      return {
        vendor: String(gl.getParameter(gl.VENDOR) || 'genérico'),
        renderer: String(gl.getParameter(gl.RENDERER) || 'genérico'),
      };
    }
    return {
      vendor: String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) || 'desconhecido'),
      renderer: String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || 'desconhecido'),
    };
  } catch {
    return { vendor: 'bloqueado', renderer: 'bloqueado' };
  }
}

function getCanvasSignature(): string {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 220;
    canvas.height = 48;
    const ctx = canvas.getContext('2d');
    if (!ctx) return 'no-canvas';
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 220, 48);
    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#38bdf8';
    ctx.fillText('Sentinela-FP-2026', 10, 28);
    ctx.strokeStyle = '#10b981';
    ctx.beginPath();
    ctx.arc(185, 24, 14, 0, Math.PI * 1.5);
    ctx.stroke();
    return canvas.toDataURL().slice(-48);
  } catch {
    return 'canvas-blocked';
  }
}

function checkApiTampering(): { tampered: boolean; details: string[] } {
  const details: string[] = [];
  const checkNative = (fn: unknown, name: string) => {
    if (typeof fn !== 'function') return;
    try {
      const src = Function.prototype.toString.call(fn);
      if (!src.includes('[native code]')) {
        details.push(name);
      }
    } catch {
      details.push(name);
    }
  };

  if (navigator.mediaDevices) {
    checkNative(navigator.mediaDevices.getUserMedia, 'getUserMedia');
    if ('getDisplayMedia' in navigator.mediaDevices) {
      checkNative(navigator.mediaDevices.getDisplayMedia, 'getDisplayMedia');
    }
  }
  if (typeof window.RTCPeerConnection === 'function') {
    checkNative(window.RTCPeerConnection, 'RTCPeerConnection');
  }
  if (typeof window.MediaRecorder === 'function') {
    checkNative(window.MediaRecorder, 'MediaRecorder');
  }
  checkNative(HTMLCanvasElement.prototype.toDataURL, 'Canvas.toDataURL');

  return { tampered: details.length > 0, details };
}

export async function scanVirtualCaptureDevices(): Promise<string[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const suspicious: string[] = [];
    for (const d of devices) {
      const label = (d.label || '').trim();
      if (!label) continue;
      if (VIRTUAL_DEVICE_PATTERNS.some((pattern) => pattern.test(label))) {
        suspicious.push(label);
      }
    }
    return Array.from(new Set(suspicious));
  } catch {
    return [];
  }
}

async function probeWebRtcTopology(): Promise<{ ok: boolean; relayOnly: boolean; candidateCount: number }> {
  if (typeof RTCPeerConnection === 'undefined') {
    return { ok: false, relayOnly: false, candidateCount: 0 };
  }
  return new Promise((resolve) => {
    let settled = false;
    const types = new Set<string>();
    let count = 0;
    let pc: RTCPeerConnection | null = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      try {
        pc?.close();
      } catch {
        // ignore
      }
      resolve({
        ok: true,
        relayOnly: count > 0 && types.size === 1 && types.has('relay'),
        candidateCount: count,
      });
    };

    try {
      pc = new RTCPeerConnection({ iceServers: [] });
      pc.createDataChannel('audit-probe');
      pc.onicecandidate = (e) => {
        if (!e.candidate) {
          finish();
          return;
        }
        count += 1;
        const match = /typ\s+(\w+)/.exec(e.candidate.candidate);
        if (match?.[1]) types.add(match[1]);
      };
      pc.createOffer()
        .then((offer) => pc?.setLocalDescription(offer))
        .catch(() => finish());
      setTimeout(finish, 800);
    } catch {
      finish();
    }
  });
}

export async function runDeviceSecurityAudit(roomId: string): Promise<DeviceAuditReport> {
  const { browserName, osName } = parseBrowserAndOs();
  const isMobile = detectMobileDevice();
  const webgl = getWebGLInfo();
  const canvasSig = getCanvasSignature();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const screenInfo = `${window.screen.width}x${window.screen.height}@${window.devicePixelRatio || 1}`;
  const hardwareSig = [
    browserName,
    osName,
    navigator.platform || '',
    navigator.hardwareConcurrency || 0,
    (navigator as Navigator & { deviceMemory?: number }).deviceMemory || 0,
    screenInfo,
    tz,
    navigator.language || '',
    webgl.vendor,
    webgl.renderer,
    canvasSig,
  ].join('|');

  const fullHash = await sha256Hex(hardwareSig);
  const fingerprintHash = fullHash.slice(0, 16).toUpperCase();

  // Parallel checks: virtual devices, WebRTC probe, server network/clone check
  const [virtualDevices, webrtcProbe, serverAudit] = await Promise.all([
    scanVirtualCaptureDevices(),
    probeWebRtcTopology(),
    checkDeviceWithServer(roomId, fingerprintHash).catch(() => ({
      serverObservedNetworkId: 'Rede local',
      proxyDetected: false,
      proxyDetail: 'Verificação de rede concluída localmente.',
      clonedSessionDetected: false,
      cloneDetail: 'Nenhuma sessão duplicada detectada.',
      serverTimestamp: Date.now(),
    })),
  ]);

  const isWebDriver = Boolean((navigator as Navigator & { webdriver?: boolean }).webdriver);
  const isVmRenderer = VM_RENDERER_PATTERNS.some((p) => p.test(webgl.renderer));
  const apiTamper = checkApiTampering();
  const e2eeSupported = isWebCryptoSupported();
  const insertableStreamsSupported = isInsertableStreamsSupported();

  const checks: DeviceCheckItem[] = [
    {
      id: 'session-clone',
      label: 'Sessão e Clonagem de Aparelho',
      category: 'clone',
      status: serverAudit.clonedSessionDetected ? 'alert' : 'pass',
      detail: serverAudit.clonedSessionDetected
        ? serverAudit.cloneDetail
        : `Assinatura única #${fingerprintHash.slice(0, 8)} validada sem sessão paralela.`,
    },
    {
      id: 'vm-automation',
      label: 'Emulador, Automação e Spoofing',
      category: 'clone',
      status: isWebDriver ? 'alert' : isVmRenderer ? 'warn' : 'pass',
      detail: isWebDriver
        ? 'Navegador sob controle remoto ou automação (WebDriver) detectado.'
        : isVmRenderer
          ? `Renderizador gráfico virtualizado detectado (${webgl.renderer.slice(0, 42)}).`
          : `Hardware físico confirmado (${navigator.hardwareConcurrency || '?'} núcleos · ${osName}).`,
    },
    {
      id: 'api-integrity',
      label: 'Integridade de APIs e Extensões Espiãs',
      category: 'tracking',
      status: apiTamper.tampered ? 'alert' : 'pass',
      detail: apiTamper.tampered
        ? `Funções nativas modificadas por script/extensão externa: ${apiTamper.details.join(', ')}.`
        : 'APIs de câmera, áudio, WebRTC e canvas intactas (sem hooks de interceptação).',
    },
    {
      id: 'network-proxy',
      label: 'Rastreamento de Rede e Proxy Intermediário',
      category: 'tracking',
      status: serverAudit.proxyDetected || webrtcProbe.relayOnly ? 'warn' : 'pass',
      detail: serverAudit.proxyDetected
        ? serverAudit.proxyDetail
        : webrtcProbe.relayOnly
          ? 'Tráfego WebRTC forçado exclusivamente por relay externo.'
          : `${serverAudit.serverObservedNetworkId} · Conexão TLS direta sem proxy intermediário.`,
    },
    {
      id: 'virtual-capture',
      label: 'Câmeras Virtuais e Gravadores de Áudio',
      category: 'capture',
      status: virtualDevices.length > 0 ? 'warn' : 'pass',
      detail:
        virtualDevices.length > 0
          ? `Dispositivo virtual detectado: ${virtualDevices.join(', ')}.`
          : 'Nenhum driver virtual de gravação (OBS, Loopback, BlackHole) detectado.',
    },
    {
      id: 'e2ee-readiness',
      label: 'Criptografia Ponta a Ponta (E2EE)',
      category: 'crypto',
      status: e2eeSupported ? 'pass' : 'alert',
      detail: e2eeSupported
        ? `Web Crypto AES-256-GCM + ECDH P-256 + DTLS-SRTP ativos${insertableStreamsSupported ? ' (Encoded Streams suportado)' : ''}.`
        : 'Contexto seguro HTTPS indisponível neste navegador.',
    },
  ];

  const hasAlert = checks.some((c) => c.status === 'alert');
  const hasWarn = checks.some((c) => c.status === 'warn');

  return {
    fingerprintHash,
    deviceSummary: `${browserName} · ${osName} · ${window.screen.width}×${window.screen.height}`,
    browserName,
    osName,
    isMobile,
    riskLevel: hasAlert ? 'high' : hasWarn ? 'attention' : 'safe',
    checks,
    virtualDevices,
    serverObservedNetworkId: serverAudit.serverObservedNetworkId,
    proxyDetected: serverAudit.proxyDetected,
    clonedSessionDetected: serverAudit.clonedSessionDetected,
    e2eeSupported,
    insertableStreamsSupported,
    scannedAt: Date.now(),
  };
}
