import type { SecurityEventType } from '../types/meeting';
import { scanVirtualCaptureDevices } from './deviceAudit';

export interface CaptureAlertPayload {
  alertType: SecurityEventType;
  severity: 'warn' | 'critical';
  message: string;
  detail: string;
}

/**
 * Monitors the active call tab for screenshot shortcuts, screen-recording triggers,
 * sudden capture-overlay focus loss, virtual capture devices added mid-call,
 * Picture-in-Picture detachment, and DevTools inspection.
 */
export function startCaptureGuard(
  participantName: string,
  onAlert: (alert: CaptureAlertPayload) => void
): () => void {
  const lastFired = new Map<string, number>();

  const emitThrottled = (key: string, cooldownMs: number, payload: CaptureAlertPayload) => {
    const now = Date.now();
    const prev = lastFired.get(key) || 0;
    if (now - prev < cooldownMs) return;
    lastFired.set(key, now);
    onAlert(payload);
  };

  // 1. Screenshot & Screen-Recording Keyboard Traps
  const handleKeyEvent = (e: KeyboardEvent) => {
    const key = e.key;
    const isPrintScreen = key === 'PrintScreen' || e.code === 'PrintScreen';
    const isMacScreenshot = e.metaKey && e.shiftKey && ['3', '4', '5', '6'].includes(key);
    const isWinSnip = (e.metaKey || e.ctrlKey) && e.shiftKey && key.toLowerCase() === 's';
    const isGameBarRecord = e.metaKey && e.altKey && key.toLowerCase() === 'r';
    const isDevTools =
      key === 'F12' ||
      ((e.ctrlKey || e.metaKey) && e.shiftKey && ['i', 'j', 'c'].includes(key.toLowerCase()));

    if (isPrintScreen) {
      emitThrottled('printscreen', 4000, {
        alertType: 'screenshot_key',
        severity: 'critical',
        message: `${participantName} pressionou PrintScreen (captura de tela)`,
        detail: 'Tecla de captura de tela interceptada durante a videochamada.',
      });
    } else if (isMacScreenshot) {
      const isRec = key === '5';
      emitThrottled('mac-capture', 4000, {
        alertType: isRec ? 'screen_recording' : 'screenshot_key',
        severity: 'critical',
        message: isRec
          ? `${participantName} acionou o gravador/captura do macOS (⌘+Shift+5)`
          : `${participantName} acionou captura de tela no macOS (⌘+Shift+${key})`,
        detail: 'Atalho nativo de captura/gravação detectado no navegador.',
      });
    } else if (isWinSnip) {
      emitThrottled('win-snip', 4000, {
        alertType: 'screenshot_key',
        severity: 'critical',
        message: `${participantName} acionou Ferramenta de Captura (Shift+S)`,
        detail: 'Atalho de recorte/print de tela detectado durante a chamada.',
      });
    } else if (isGameBarRecord) {
      emitThrottled('gamebar-rec', 5000, {
        alertType: 'screen_recording',
        severity: 'critical',
        message: `${participantName} acionou atalho de gravação de tela (Win+Alt+R)`,
        detail: 'Atalho de gravação de vídeo da barra de jogos detectado.',
      });
    } else if (isDevTools) {
      emitThrottled('devtools-key', 8000, {
        alertType: 'devtools_open',
        severity: 'warn',
        message: `${participantName} tentou abrir o inspetor do navegador (DevTools)`,
        detail: 'Acesso ao inspetor de elementos/rede detectado durante a reunião.',
      });
    }
  };

  // 2. Sudden Window Blur + Quick Refocus Heuristic (OS snipping overlay / mobile screen record swipe)
  let blurStartedAt = 0;
  const handleWindowBlur = () => {
    blurStartedAt = Date.now();
  };
  const handleWindowFocus = () => {
    if (!blurStartedAt) return;
    const elapsed = Date.now() - blurStartedAt;
    blurStartedAt = 0;
    // Brief overlay focus loss between 250ms and 2600ms while document remained visible is characteristic of OS capture overlays
    if (elapsed >= 250 && elapsed <= 2600 && document.visibilityState === 'visible') {
      emitThrottled('overlay-blur', 15000, {
        alertType: 'window_capture_blur',
        severity: 'warn',
        message: `Sobreposição externa ou perda rápida de foco em ${participantName}`,
        detail: `A janela perdeu foco por ${(elapsed / 1000).toFixed(1)}s mantendo o vídeo visível (comum em ferramentas de recorte/captura).`,
      });
    }
  };

  // 3. Mid-Call Virtual Camera / Audio Loopback Recorder Detection
  let knownVirtualDevices = new Set<string>();
  scanVirtualCaptureDevices().then((list) => {
    knownVirtualDevices = new Set(list);
  });

  const handleDeviceChange = async () => {
    const current = await scanVirtualCaptureDevices();
    const newlyAdded = current.filter((name) => !knownVirtualDevices.has(name));
    knownVirtualDevices = new Set(current);
    if (newlyAdded.length > 0) {
      emitThrottled('virtual-device-added', 10000, {
        alertType: 'virtual_device',
        severity: 'critical',
        message: `Gravador/dispositivo virtual conectado em ${participantName}`,
        detail: `Novo dispositivo detectado durante a chamada: ${newlyAdded.join(', ')}`,
      });
    }
  };

  // 4. DevTools Docked Window Dimension Heuristic (desktop only)
  let devtoolsAlerted = false;
  const devtoolsTimer = window.setInterval(() => {
    const widthDelta = Math.abs(window.outerWidth - window.innerWidth);
    const heightDelta = Math.abs(window.outerHeight - window.innerHeight);
    const isLikelyDockedDevtools =
      window.outerWidth > 640 && (widthDelta > 220 || heightDelta > 260);
    if (isLikelyDockedDevtools && !devtoolsAlerted) {
      devtoolsAlerted = true;
      emitThrottled('devtools-dim', 30000, {
        alertType: 'devtools_open',
        severity: 'warn',
        message: `Painel de inspeção (DevTools) possivelmente aberto em ${participantName}`,
        detail: 'Diferença incomum entre a área útil e a janela externa do navegador.',
      });
    } else if (!isLikelyDockedDevtools) {
      devtoolsAlerted = false;
    }
  }, 4000);

  // 5. Picture-in-Picture Monitoring
  const handlePip = () => {
    emitThrottled('pip', 10000, {
      alertType: 'screen_recording',
      severity: 'warn',
      message: `${participantName} destacou o vídeo em Picture-in-Picture`,
      detail: 'Vídeo destacado fora da área protegida com marca d’água.',
    });
  };

  window.addEventListener('keydown', handleKeyEvent, true);
  window.addEventListener('keyup', handleKeyEvent, true);
  window.addEventListener('blur', handleWindowBlur);
  window.addEventListener('focus', handleWindowFocus);
  document.addEventListener('enterpictureinpicture', handlePip, true);
  navigator.mediaDevices?.addEventListener?.('devicechange', handleDeviceChange);

  return () => {
    window.clearInterval(devtoolsTimer);
    window.removeEventListener('keydown', handleKeyEvent, true);
    window.removeEventListener('keyup', handleKeyEvent, true);
    window.removeEventListener('blur', handleWindowBlur);
    window.removeEventListener('focus', handleWindowFocus);
    document.removeEventListener('enterpictureinpicture', handlePip, true);
    navigator.mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange);
  };
}
