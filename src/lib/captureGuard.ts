import type { SecurityEventType } from '../types/meeting';
import { scanVirtualCaptureDevices } from './deviceAudit';

export interface CaptureAlertPayload {
  alertType: SecurityEventType;
  severity: 'warn' | 'critical';
  message: string;
  detail: string;
}

export interface CaptureGuardOptions {
  /** Returns true when an intentional browser picker (e.g. screen share) is open to avoid false alerts */
  shouldSuppressFocusAlert?: () => boolean;
  /** Called immediately when the call viewport should blackout like a banking app privacy curtain */
  onPrivacyCurtainChange?: (active: boolean, reason?: string) => void;
  /** Returns the active local microphone track to detect OS audio-capture interruption on mobile */
  getLocalAudioTrack?: () => MediaStreamTrack | null;
}

declare global {
  interface Window {
    __SENTINELA_NATIVE_SECURITY__?: {
      reportCapture: (kind: 'screenshot' | 'recording', detail?: string) => void;
    };
  }
}

/**
 * Monitors the active call tab for screenshot shortcuts, screen-recording triggers,
 * mobile Control Center / Quick Settings / App Switcher overlays (bank-style privacy curtain),
 * unexpected OS microphone interruption during mobile recording, viewport bar changes,
 * virtual capture devices added mid-call, Picture-in-Picture, DevTools, and native app bridges.
 */
export function startCaptureGuard(
  participantName: string,
  onAlert: (alert: CaptureAlertPayload) => void,
  options: CaptureGuardOptions = {}
): () => void {
  const lastFired = new Map<string, number>();
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

  const emitThrottled = (key: string, cooldownMs: number, payload: CaptureAlertPayload) => {
    const now = Date.now();
    const prev = lastFired.get(key) || 0;
    if (now - prev < cooldownMs) return;
    lastFired.set(key, now);
    onAlert(payload);
  };

  // 0. Native Mobile App Bridge (Capacitor / Android FLAG_SECURE / iOS UIScreen.isCaptured)
  window.__SENTINELA_NATIVE_SECURITY__ = {
    reportCapture: (kind, detail) => {
      options.onPrivacyCurtainChange?.(true, 'Proteção nativa acionada por tentativa de captura');
      emitThrottled(`native-${kind}`, 2500, {
        alertType: kind === 'recording' ? 'screen_recording' : 'screenshot_key',
        severity: 'critical',
        message:
          kind === 'recording'
            ? `Gravação de tela nativa detectada em ${participantName}`
            : `Print de tela nativo detectado em ${participantName}`,
        detail: detail || 'Evento reportado diretamente pela camada nativa do aplicativo.',
      });
    },
  };

  // 1. Screenshot & Screen-Recording Keyboard Traps (Desktop & External Mobile Keyboards)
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
      options.onPrivacyCurtainChange?.(true, 'Tecla de captura de tela detectada');
      window.setTimeout(() => {
        if (document.hasFocus() && document.visibilityState === 'visible') {
          options.onPrivacyCurtainChange?.(false);
        }
      }, 2200);
      emitThrottled('printscreen', 4000, {
        alertType: 'screenshot_key',
        severity: 'critical',
        message: `${participantName} pressionou PrintScreen (captura de tela)`,
        detail: 'Tecla de captura de tela interceptada durante a videochamada.',
      });
    } else if (isMacScreenshot) {
      const isRec = key === '5';
      options.onPrivacyCurtainChange?.(true, 'Atalho de captura/gravação detectado');
      window.setTimeout(() => {
        if (document.hasFocus() && document.visibilityState === 'visible') {
          options.onPrivacyCurtainChange?.(false);
        }
      }, 2200);
      emitThrottled('mac-capture', 4000, {
        alertType: isRec ? 'screen_recording' : 'screenshot_key',
        severity: 'critical',
        message: isRec
          ? `${participantName} acionou o gravador/captura do macOS (⌘+Shift+5)`
          : `${participantName} acionou captura de tela no macOS (⌘+Shift+${key})`,
        detail: 'Atalho nativo de captura/gravação detectado no navegador.',
      });
    } else if (isWinSnip) {
      options.onPrivacyCurtainChange?.(true, 'Ferramenta de recorte detectada');
      window.setTimeout(() => {
        if (document.hasFocus() && document.visibilityState === 'visible') {
          options.onPrivacyCurtainChange?.(false);
        }
      }, 2200);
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

  // 2. Bank-Style Privacy Curtain + Mobile System Bar / Screen Recorder Overlay Detection
  let blurStartedAt = 0;
  let hiddenStartedAt = 0;

  const handleWindowBlur = () => {
    if (options.shouldSuppressFocusAlert?.()) return;
    blurStartedAt = Date.now();
    // Immediately black out the video & chat when mobile Control Center / Quick Settings / overlay opens
    options.onPrivacyCurtainChange?.(
      true,
      isMobile
        ? 'Tela ocultada automaticamente ao abrir barra do sistema ou sobreposição'
        : 'Tela ocultada enquanto a janela está fora de foco'
    );
    if (isMobile) {
      emitThrottled('mobile-overlay-blur', 8000, {
        alertType: 'screen_recording',
        severity: 'critical',
        message: `Barra do sistema / possível gravador de tela aberto no celular de ${participantName}`,
        detail:
          'O celular perdeu foco para a Central de Controle, barra de notificações ou sobreposição externa. A cortina preta de privacidade foi ativada automaticamente.',
      });
    }
  };

  const handleWindowFocus = () => {
    options.onPrivacyCurtainChange?.(false);
    if (!blurStartedAt) return;
    const elapsed = Date.now() - blurStartedAt;
    blurStartedAt = 0;
    if (options.shouldSuppressFocusAlert?.()) return;

    if (!isMobile && elapsed >= 250 && elapsed <= 6000 && document.visibilityState === 'visible') {
      emitThrottled('overlay-blur', 12000, {
        alertType: 'window_capture_blur',
        severity: 'warn',
        message: `Sobreposição externa ou perda rápida de foco em ${participantName}`,
        detail: `A janela perdeu foco por ${(elapsed / 1000).toFixed(1)}s mantendo o vídeo visível (comum em ferramentas de recorte/captura).`,
      });
    }
  };

  const handleVisibilityChange = () => {
    if (options.shouldSuppressFocusAlert?.()) return;
    if (document.visibilityState === 'hidden') {
      hiddenStartedAt = Date.now();
      options.onPrivacyCurtainChange?.(
        true,
        'Tela protegida enquanto o navegador está em segundo plano'
      );
      if (isMobile) {
        emitThrottled('mobile-visibility-hidden', 5000, {
          alertType: 'screen_recording',
          severity: 'critical',
          message: `Tela suspensa ou barra de gravação acionada no celular de ${participantName}`,
          detail:
            'O celular abriu um painel externo, alternou de aplicativo ou acionou o gravador de tela do sistema. A tela foi ocultada automaticamente.',
        });
      }
    } else {
      options.onPrivacyCurtainChange?.(false);
      if (hiddenStartedAt) {
        const elapsed = Date.now() - hiddenStartedAt;
        hiddenStartedAt = 0;
        if (isMobile && elapsed >= 400 && elapsed <= 20000) {
          emitThrottled('mobile-return-from-overlay', 8000, {
            alertType: 'screen_recording',
            severity: 'warn',
            message: `${participantName} retornou após abrir painel/app externo (${(elapsed / 1000).toFixed(1)}s)`,
            detail:
              'Verifique se o participante iniciou um gravador de tela ou captura externa durante o afastamento.',
          });
        }
      }
    }
  };

  // 2b. Mobile Pagehide + 3-Finger Screenshot Gesture + Top-Edge Quick Settings / Control Center Swipe
  let topEdgeTouchAt = 0;

  const handleTouchStart = (e: TouchEvent) => {
    if (!isMobile || options.shouldSuppressFocusAlert?.()) return;
    if (e.touches.length >= 3) {
      options.onPrivacyCurtainChange?.(true, 'Gesto de captura de tela com 3 dedos bloqueado');
      window.setTimeout(() => {
        if (document.hasFocus() && document.visibilityState === 'visible') {
          options.onPrivacyCurtainChange?.(false);
        }
      }, 2800);
      emitThrottled('mobile-3finger-screenshot', 4000, {
        alertType: 'screenshot_key',
        severity: 'critical',
        message: `Tentativa de print com 3 dedos detectada no celular de ${participantName}`,
        detail: 'Gesto multitoque típico de captura de tela no Android interceptado; cortina preta acionada.',
      });
      return;
    }
    const first = e.touches[0];
    if (first && first.clientY <= 56) {
      topEdgeTouchAt = Date.now();
    }
  };

  const handleSystemTouchCancel = () => {
    if (!isMobile || options.shouldSuppressFocusAlert?.()) return;
    const fromTopEdge = topEdgeTouchAt > 0 && Date.now() - topEdgeTouchAt < 2500;
    topEdgeTouchAt = 0;
    if (fromTopEdge) {
      options.onPrivacyCurtainChange?.(
        true,
        'Barra de notificações ou Central de Controle aberta no celular'
      );
      window.setTimeout(() => {
        if (document.hasFocus() && document.visibilityState === 'visible') {
          options.onPrivacyCurtainChange?.(false);
        }
      }, 2600);
      emitThrottled('mobile-top-shade-cancel', 6000, {
        alertType: 'screen_recording',
        severity: 'critical',
        message: `Painel superior / possível gravador aberto no celular de ${participantName}`,
        detail:
          'Deslize na borda superior interrompido pelo sistema operacional (comum ao abrir o gravador de tela ou print pelo painel rápido).',
      });
    }
  };

  const handlePageHide = () => {
    if (!isMobile || options.shouldSuppressFocusAlert?.()) return;
    options.onPrivacyCurtainChange?.(true, 'Tela protegida enquanto o navegador está suspenso');
    emitThrottled('mobile-pagehide', 5000, {
      alertType: 'screen_recording',
      severity: 'critical',
      message: `Navegador suspenso ou sobreposto no celular de ${participantName}`,
      detail: 'Evento de suspensão do sistema operacional detectado durante a chamada.',
    });
  };

  // 3. Mobile VisualViewport System Recording Bar / Split-Screen Heuristic
  let baselineViewportHeight = window.visualViewport?.height || window.innerHeight;
  let baselineViewportWidth = window.visualViewport?.width || window.innerWidth;

  const handleViewportResize = () => {
    if (!isMobile || !window.visualViewport) return;
    const activeEl = document.activeElement;
    const isKeyboardOpen =
      activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement;
    if (isKeyboardOpen) return;

    const currentH = window.visualViewport.height;
    const currentW = window.visualViewport.width;
    const sameOrientation = Math.abs(currentW - baselineViewportWidth) < 40;
    const heightDrop = baselineViewportHeight - currentH;

    // Recording status bar / floating recorder banner typically shrinks height by 18px-110px without orientation change
    if (sameOrientation && heightDrop >= 18 && heightDrop <= 110) {
      emitThrottled('mobile-recording-bar', 15000, {
        alertType: 'screen_recording',
        severity: 'warn',
        message: `Alteração de barra do sistema detectada no celular de ${participantName}`,
        detail: `A altura útil da tela reduziu ${Math.round(heightDrop)}px sem teclado ativo (padrão compatível com barra de gravação de tela ou sobreposição).`,
      });
    } else if (!sameOrientation || currentH > baselineViewportHeight) {
      baselineViewportHeight = currentH;
      baselineViewportWidth = currentW;
    }
  };

  // 4. Mobile Unexpected Microphone Interruption (OS Screen Recorder Audio Focus Grab)
  let monitoredAudioTrack: MediaStreamTrack | null = null;
  const handleAudioTrackMute = () => {
    if (!isMobile || !monitoredAudioTrack || !monitoredAudioTrack.enabled) return;
    if (options.shouldSuppressFocusAlert?.()) return;
    emitThrottled('mobile-audio-interrupt', 12000, {
      alertType: 'screen_recording',
      severity: 'critical',
      message: `Captura de áudio/gravador de tela interferiu no microfone de ${participantName}`,
      detail:
        'O sistema operacional interrompeu momentaneamente o microfone da chamada (comportamento comum ao iniciar gravação de tela com áudio no celular).',
    });
  };

  const attachAudioTrackMonitor = () => {
    const nextTrack = options.getLocalAudioTrack?.() || null;
    if (nextTrack === monitoredAudioTrack) return;
    if (monitoredAudioTrack) {
      monitoredAudioTrack.removeEventListener('mute', handleAudioTrackMute);
    }
    monitoredAudioTrack = nextTrack;
    if (monitoredAudioTrack) {
      monitoredAudioTrack.addEventListener('mute', handleAudioTrackMute);
    }
  };
  attachAudioTrackMonitor();
  const trackPollTimer = window.setInterval(attachAudioTrackMonitor, 2500);

  // 5. Mid-Call Virtual Camera / Audio Loopback Recorder Detection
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

  // 6. DevTools Docked Window Dimension Heuristic (desktop only)
  let devtoolsAlerted = false;
  const devtoolsTimer = window.setInterval(() => {
    const widthDelta = Math.abs(window.outerWidth - window.innerWidth);
    const heightDelta = Math.abs(window.outerHeight - window.innerHeight);
    const isLikelyDockedDevtools =
      !isMobile && window.outerWidth > 640 && (widthDelta > 220 || heightDelta > 260);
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

  // 7. Picture-in-Picture Monitoring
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
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('touchstart', handleTouchStart, { passive: true, capture: true });
  window.addEventListener('touchcancel', handleSystemTouchCancel, { passive: true, capture: true });
  document.addEventListener('visibilitychange', handleVisibilityChange);
  document.addEventListener('enterpictureinpicture', handlePip, true);
  window.visualViewport?.addEventListener('resize', handleViewportResize);
  navigator.mediaDevices?.addEventListener?.('devicechange', handleDeviceChange);

  return () => {
    window.clearInterval(devtoolsTimer);
    window.clearInterval(trackPollTimer);
    if (monitoredAudioTrack) {
      monitoredAudioTrack.removeEventListener('mute', handleAudioTrackMute);
    }
    delete window.__SENTINELA_NATIVE_SECURITY__;
    window.removeEventListener('keydown', handleKeyEvent, true);
    window.removeEventListener('keyup', handleKeyEvent, true);
    window.removeEventListener('blur', handleWindowBlur);
    window.removeEventListener('focus', handleWindowFocus);
    window.removeEventListener('pagehide', handlePageHide);
    window.removeEventListener('touchstart', handleTouchStart, true);
    window.removeEventListener('touchcancel', handleSystemTouchCancel, true);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    document.removeEventListener('enterpictureinpicture', handlePip, true);
    window.visualViewport?.removeEventListener('resize', handleViewportResize);
    navigator.mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange);
  };
}
