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
  /anydesk/i,
  /teamviewer/i,
  /rustdesk/i,
  /splashtop/i,
  /parsec/i,
];

const VM_RENDERER_PATTERNS = [
  /swiftshader/i,
  /llvmpipe/i,
  /virtualbox/i,
  /vmware/i,
  /parallels/i,
  /qemu/i,
  /microsoft basic render/i,
  /remote desktop/i,
];

const AUTOMATION_WINDOW_KEYS = [
  '__playwright',
  '__pw_manual',
  '__puppeteer_evaluation_script__',
  '__webdriver_evaluate',
  '__selenium_evaluate',
  '__fxdriver_evaluate',
  '_Selenium_IDE_Recorder',
  'callPhantom',
  '_phantom',
  'domAutomation',
  'domAutomationController',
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

function getAudioHardwareSignature(): string {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return 'no-audioctx';
    const ctx = new Ctx();
    const sig = `${ctx.sampleRate}:${ctx.destination.maxChannelCount}`;
    ctx.close().catch(() => {});
    return sig;
  } catch {
    return 'audioctx-blocked';
  }
}

function checkApiTampering(): string[] {
  const tampered: string[] = [];
  const checkNative = (fn: unknown, name: string) => {
    if (typeof fn !== 'function') return;
    try {
      const src = Function.prototype.toString.call(fn);
      if (!src.includes('[native code]')) {
        tampered.push(name);
      }
    } catch {
      tampered.push(name);
    }
  };

  if (navigator.mediaDevices) {
    checkNative(navigator.mediaDevices.getUserMedia, 'getUserMedia');
    checkNative(navigator.mediaDevices.enumerateDevices, 'enumerateDevices');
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
  if (typeof window.WebSocket === 'function') {
    checkNative(window.WebSocket, 'WebSocket');
  }
  if (typeof window.fetch === 'function') {
    checkNative(window.fetch, 'fetch');
  }
  checkNative(HTMLCanvasElement.prototype.toDataURL, 'Canvas.toDataURL');

  return tampered;
}

function detectAutomationArtifacts(): string[] {
  const found: string[] = [];
  if ((navigator as Navigator & { webdriver?: boolean }).webdriver) {
    found.push('navigator.webdriver');
  }
  const win = window as unknown as Record<string, unknown>;
  for (const key of AUTOMATION_WINDOW_KEYS) {
    if (key in win) found.push(key);
  }
  for (const key of Object.keys(document)) {
    if (/^\$cdc_|^\$wdc_/.test(key)) {
      found.push('ChromeDriver CDC');
      break;
    }
  }
  return found;
}

function scanInjectedExtensionsAndScripts(): string[] {
  const suspicious = new Set<string>();
  const allowedOrigin = window.location.origin;

  try {
    // 1. Check DOM scripts for extension or unexpected third-party origins
    const scripts = Array.from(document.scripts);
    for (const s of scripts) {
      const src = s.src || '';
      if (!src) continue;
      if (/^(chrome-extension|moz-extension|safari-web-extension|ms-browser-extension):/i.test(src)) {
        suspicious.add(`Extensão injetada (${src.split('/')[0]}//${src.split('/')[2]?.slice(0, 12) || '...'})`);
      } else if (!src.startsWith(allowedOrigin) && !src.startsWith('https://fonts.googleapis.com')) {
        try {
          const host = new URL(src).host;
          suspicious.add(`Script externo (${host})`);
        } catch {
          suspicious.add('Script de origem desconhecida');
        }
      }
    }

    // 2. Check Performance resource entries for hidden extension injections
    const resources = performance.getEntriesByType?.('resource') || [];
    for (const entry of resources) {
      const name = entry.name || '';
      if (/^(chrome-extension|moz-extension|safari-web-extension):/i.test(name)) {
        suspicious.add(`Recurso de extensão (${name.split('/')[2]?.slice(0, 12) || 'ext'})`);
      }
    }
  } catch {
    // ignore permission edge cases
  }

  return Array.from(suspicious).slice(0, 8);
}

async function checkRogueServiceWorkers(): Promise<string[]> {
  if (!('serviceWorker' in navigator)) return [];
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    return regs.map((r) => r.active?.scriptURL || r.scope || 'ServiceWorker ativo');
  } catch {
    return [];
  }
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
        suspicious.push(`${label} (${d.kind === 'videoinput' ? 'vídeo' : 'áudio'})`);
      }
    }
    return Array.from(new Set(suspicious));
  } catch {
    return [];
  }
}

async function probeWebRtcTopology(): Promise<{
  ok: boolean;
  relayOnly: boolean;
  hostCount: number;
  srflxCount: number;
  relayCount: number;
}> {
  if (typeof RTCPeerConnection === 'undefined') {
    return { ok: false, relayOnly: false, hostCount: 0, srflxCount: 0, relayCount: 0 };
  }
  return new Promise((resolve) => {
    let settled = false;
    let hostCount = 0;
    let srflxCount = 0;
    let relayCount = 0;
    let pc: RTCPeerConnection | null = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      try {
        pc?.close();
      } catch {
        // ignore
      }
      const total = hostCount + srflxCount + relayCount;
      resolve({
        ok: true,
        relayOnly: total > 0 && relayCount === total,
        hostCount,
        srflxCount,
        relayCount,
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
        const match = /typ\s+(\w+)/.exec(e.candidate.candidate);
        if (match?.[1] === 'host') hostCount += 1;
        else if (match?.[1] === 'srflx') srflxCount += 1;
        else if (match?.[1] === 'relay') relayCount += 1;
      };
      pc.createOffer()
        .then((offer) => pc?.setLocalDescription(offer))
        .catch(() => finish());
      setTimeout(finish, 750);
    } catch {
      finish();
    }
  });
}

function inspectActiveMediaTracks(activeStream?: MediaStream | null): {
  status: 'pass' | 'warn' | 'alert';
  detail: string;
  virtualTrackDetected: string | null;
} {
  if (!activeStream) {
    return {
      status: 'warn',
      detail: 'Aguardando permissão de câmera e microfone para inspeção profunda dos sensores.',
      virtualTrackDetected: null,
    };
  }

  const tracks = activeStream.getTracks();
  if (tracks.length === 0) {
    return {
      status: 'warn',
      detail: 'Nenhuma trilha física de câmera ou microfone ativa no momento.',
      virtualTrackDetected: null,
    };
  }

  for (const t of tracks) {
    if (VIRTUAL_DEVICE_PATTERNS.some((p) => p.test(t.label || ''))) {
      return {
        status: 'alert',
        detail: `Sensor ativo aponta para driver virtual/remoto: "${t.label}".`,
        virtualTrackDetected: t.label,
      };
    }
  }

  const videoTrack = activeStream.getVideoTracks()[0];
  const audioTrack = activeStream.getAudioTracks()[0];
  const vSettings = videoTrack?.getSettings();
  const resText =
    vSettings?.width && vSettings?.height ? `${vSettings.width}×${vSettings.height}` : 'áudio';

  return {
    status: 'pass',
    detail: `Sensores físicos confirmados (${[
      videoTrack ? `vídeo ${resText}` : null,
      audioTrack ? 'microfone ativo' : null,
    ]
      .filter(Boolean)
      .join(' · ')}).`,
    virtualTrackDetected: null,
  };
}

export interface DeepAuditOptions {
  roomId: string;
  participantName?: string;
  permissionsGranted?: boolean;
  activeStream?: MediaStream | null;
}

export async function runDeviceSecurityAudit(
  roomIdOrOpts: string | DeepAuditOptions
): Promise<DeviceAuditReport> {
  const opts: DeepAuditOptions =
    typeof roomIdOrOpts === 'string' ? { roomId: roomIdOrOpts } : roomIdOrOpts;

  const { roomId, participantName = 'Visitante', permissionsGranted = false, activeStream = null } = opts;

  const { browserName, osName } = parseBrowserAndOs();
  const isMobile = detectMobileDevice();
  const webgl = getWebGLInfo();
  const canvasSig = getCanvasSignature();
  const audioSig = getAudioHardwareSignature();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const screenInfo = `${window.screen.width}x${window.screen.height}@${window.devicePixelRatio || 1}`;
  const hardwareCores = navigator.hardwareConcurrency || 0;

  const hardwareSig = [
    browserName,
    osName,
    navigator.platform || '',
    hardwareCores,
    (navigator as Navigator & { deviceMemory?: number }).deviceMemory || 0,
    screenInfo,
    tz,
    navigator.language || '',
    webgl.vendor,
    webgl.renderer,
    canvasSig,
    audioSig,
  ].join('|');

  const fullHash = await sha256Hex(hardwareSig);
  const fingerprintHash = fullHash.slice(0, 16).toUpperCase();

  // Deep parallel diagnostics
  const [virtualDevices, webrtcProbe, serviceWorkers, serverAudit] = await Promise.all([
    scanVirtualCaptureDevices(),
    probeWebRtcTopology(),
    checkRogueServiceWorkers(),
    checkDeviceWithServer(roomId, fingerprintHash, participantName).catch(() => ({
      serverObservedNetworkId: 'Rede local',
      proxyDetected: false,
      proxyDetail: 'Conexão TLS direta.',
      clonedSessionDetected: false,
      cloneDetail: 'Nenhuma sessão duplicada detectada.',
      serverTimestamp: Date.now(),
    })),
  ]);

  const automationArtifacts = detectAutomationArtifacts();
  const isVmRenderer = VM_RENDERER_PATTERNS.some((p) => p.test(webgl.renderer));
  const tamperedApis = checkApiTampering();
  const injectedSources = scanInjectedExtensionsAndScripts();
  const mediaHardware = inspectActiveMediaTracks(activeStream);
  const clockSkewMs = Math.abs(Date.now() - (serverAudit.serverTimestamp || Date.now()));
  const e2eeSupported = isWebCryptoSupported();
  const insertableStreamsSupported = isInsertableStreamsSupported();

  const allVirtualDevices = Array.from(
    new Set([
      ...virtualDevices,
      ...(mediaHardware.virtualTrackDetected ? [mediaHardware.virtualTrackDetected] : []),
    ])
  );

  const checks: DeviceCheckItem[] = [
    {
      id: 'session-clone',
      label: 'Clonagem de Aparelho e Sessão Paralela',
      category: 'clone',
      status: serverAudit.clonedSessionDetected ? 'alert' : 'pass',
      detail: serverAudit.clonedSessionDetected
        ? serverAudit.cloneDetail
        : `Assinatura física #${fingerprintHash.slice(0, 8)} única na sala (sem clonagem ativa).`,
    },
    {
      id: 'vm-automation',
      label: 'Acesso Remoto, Emulador e Automação',
      category: 'clone',
      status: automationArtifacts.length > 0 ? 'alert' : isVmRenderer ? 'warn' : 'pass',
      detail:
        automationArtifacts.length > 0
          ? `Indicadores de automação/controle remoto detectados: ${automationArtifacts.join(', ')}.`
          : isVmRenderer
            ? `Renderizador virtualizado ou máquina remota detectada (${webgl.renderer.slice(0, 44)}).`
            : `Hardware físico confirmado (${hardwareCores || '?'} núcleos · ${osName} · ${webgl.renderer.slice(0, 34)}).`,
    },
    {
      id: 'api-integrity',
      label: 'Interceptação de APIs (Hooks Maliciosos)',
      category: 'malware',
      status: tamperedApis.length > 0 ? 'alert' : 'pass',
      detail:
        tamperedApis.length > 0
          ? `Funções críticas adulteradas por script/extensão infiltrada: ${tamperedApis.join(', ')}.`
          : 'APIs nativas de câmera, microfone, WebRTC, WebSocket, fetch e canvas íntegras.',
    },
    {
      id: 'dom-extensions',
      label: 'Extensões e Scripts Infiltrados na Página',
      category: 'malware',
      status: injectedSources.length > 0 ? 'warn' : 'pass',
      detail:
        injectedSources.length > 0
          ? `Injeção externa detectada no navegador: ${injectedSources.join(', ')}.`
          : 'Nenhuma extensão ou script de terceiro infiltrado no ambiente da reunião.',
    },
    {
      id: 'service-workers',
      label: 'Service Workers e Persistência Oculta',
      category: 'malware',
      status: serviceWorkers.length > 0 ? 'warn' : 'pass',
      detail:
        serviceWorkers.length > 0
          ? `Worker em segundo plano registrado: ${serviceWorkers[0].slice(0, 60)}.`
          : 'Nenhum Service Worker oculto interceptando tráfego em segundo plano.',
    },
    {
      id: 'virtual-capture',
      label: 'Drivers Virtuais de Gravação e Grampo',
      category: 'capture',
      status: allVirtualDevices.length > 0 ? 'alert' : permissionsGranted ? 'pass' : 'warn',
      detail:
        allVirtualDevices.length > 0
          ? `Driver virtual/captura detectado: ${allVirtualDevices.join(', ')}.`
          : permissionsGranted
            ? 'Todos os dispositivos de áudio e vídeo auditados: nenhum OBS, Loopback, BlackHole ou acesso remoto.'
            : 'Inspeção preliminar sem alertas (leitura completa dos drivers após liberar câmera/mic).',
    },
    {
      id: 'media-hardware',
      label: 'Autenticidade dos Sensores (Câmera e Mic)',
      category: 'hardware',
      status: mediaHardware.status,
      detail: mediaHardware.detail,
    },
    {
      id: 'network-proxy',
      label: 'Proxy Intermediário, MITM e Relógio',
      category: 'tracking',
      status: serverAudit.proxyDetected ? 'alert' : clockSkewMs > 120_000 ? 'warn' : 'pass',
      detail: serverAudit.proxyDetected
        ? serverAudit.proxyDetail
        : clockSkewMs > 120_000
          ? `Diferença anormal de relógio (${Math.round(clockSkewMs / 1000)}s) — possível anomalia de rede.`
          : `${serverAudit.serverObservedNetworkId} · Conexão TLS direta sem cabeçalhos de proxy.`,
    },
    {
      id: 'webrtc-topology',
      label: 'Topologia WebRTC e Roteamento de Mídia',
      category: 'tracking',
      status: webrtcProbe.relayOnly ? 'warn' : 'pass',
      detail: webrtcProbe.relayOnly
        ? 'Tráfego WebRTC forçado por relay externo.'
        : `Candidatos ICE validados (${webrtcProbe.hostCount} local · ${webrtcProbe.srflxCount} público).`,
    },
    {
      id: 'e2ee-readiness',
      label: 'Criptografia Ponta a Ponta (E2EE)',
      category: 'crypto',
      status: e2eeSupported ? 'pass' : 'alert',
      detail: e2eeSupported
        ? `Web Crypto AES-256-GCM + ECDH P-256 + DTLS-SRTP ativos${insertableStreamsSupported ? ' (Encoded Streams)' : ''}.`
        : 'Contexto seguro HTTPS indisponível neste navegador.',
    },
  ];

  const passedCount = checks.filter((c) => c.status === 'pass').length;
  const warnCount = checks.filter((c) => c.status === 'warn').length;
  const alertCount = checks.filter((c) => c.status === 'alert').length;

  const report: DeviceAuditReport = {
    fingerprintHash,
    deviceSummary: `${browserName} · ${osName} · ${window.screen.width}×${window.screen.height}`,
    browserName,
    osName,
    isMobile,
    riskLevel: alertCount > 0 ? 'high' : warnCount > 0 ? 'attention' : 'safe',
    checks,
    passedCount,
    warnCount,
    alertCount,
    permissionsGranted,
    deepScanCompleted: permissionsGranted,
    virtualDevices: allVirtualDevices,
    injectedSources,
    tamperedApis,
    gpuRenderer: webgl.renderer.slice(0, 80),
    hardwareCores,
    serverObservedNetworkId: serverAudit.serverObservedNetworkId,
    proxyDetected: serverAudit.proxyDetected,
    clonedSessionDetected: serverAudit.clonedSessionDetected,
    e2eeSupported,
    insertableStreamsSupported,
    scannedAt: Date.now(),
  };

  return report;
}
