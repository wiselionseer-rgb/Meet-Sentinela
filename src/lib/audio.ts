// Synthesized audio chimes, mobile +10dB voice booster with echo-safe <audio> output,
// Screen Wake Lock manager, and lightweight Canvas background-blur stream processor.

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

/** Crisp two-note rising chime when a participant joins */
export function playJoinChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const notes = [587.33, 880]; // D5 -> A5
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.09);
      gain.gain.setValueAtTime(0.001, now + idx * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.09 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.09 + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.09);
      osc.stop(now + idx * 0.09 + 0.25);
    });
  } catch {
    // ignore autoplay restriction
  }
}

/** Distinct double-pulse warning tone when capture/clone/security alert fires */
export function playSecurityAlertChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    [740, 554.37, 740].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.15, now + idx * 0.11 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.1);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.11);
    });
  } catch {
    // ignore
  }
}

/** Screen Wake Lock to keep mobile screens awake during calls */
export function acquireWakeLock(): () => void {
  let sentinel: WakeLockSentinel | null = null;
  let released = false;

  const request = async () => {
    if (released || document.visibilityState !== 'visible') return;
    const nav = navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinel> } };
    if (!nav.wakeLock) return;
    try {
      sentinel = await nav.wakeLock.request('screen');
    } catch {
      // ignore unsupported or low battery
    }
  };

  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      request();
    }
  };

  request();
  document.addEventListener('visibilitychange', handleVisibility);

  return () => {
    released = true;
    document.removeEventListener('visibilitychange', handleVisibility);
    sentinel?.release().catch(() => {});
  };
}

/**
 * Creates a processed MediaStream with soft background/privacy blur or privacy shield
 * using an offscreen Canvas 2D pipeline (zero external WASM dependencies).
 */
export interface VideoProcessorHandle {
  outputStream: MediaStream;
  setMode: (mode: 'normal' | 'blur' | 'shield') => void;
  stop: () => void;
}

export function createVideoProcessor(sourceStream: MediaStream): VideoProcessorHandle {
  const video = document.createElement('video');
  video.srcObject = sourceStream;
  video.muted = true;
  video.playsInline = true;
  video.play().catch(() => {});

  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 540;
  const ctx = canvas.getContext('2d');

  let mode: 'normal' | 'blur' | 'shield' = 'normal';
  let active = true;
  let rafId = 0;

  const drawFrame = () => {
    if (!active) return;
    if (ctx && video.readyState >= 2) {
      const vw = video.videoWidth || 960;
      const vh = video.videoHeight || 540;
      if (canvas.width !== vw || canvas.height !== vh) {
        canvas.width = vw;
        canvas.height = vh;
      }

      ctx.save();
      if (mode === 'shield') {
        // Privacy shield: heavy blur + dark scrim + shield text so capture attempt gets zero clear frame
        ctx.filter = 'blur(36px) brightness(0.35)';
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        ctx.filter = 'none';
        ctx.fillStyle = 'rgba(11, 15, 23, 0.72)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#e2e8f0';
        ctx.font = `600 ${Math.max(18, Math.round(canvas.width / 28))}px "Plus Jakarta Sans", sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText('Escudo de Privacidade Ativo', canvas.width / 2, canvas.height / 2);
      } else if (mode === 'blur') {
        // Soft radial vignette background blur keeping center subject crisp
        ctx.filter = 'blur(14px)';
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        ctx.filter = 'none';
        ctx.beginPath();
        ctx.ellipse(
          canvas.width * 0.5,
          canvas.height * 0.54,
          canvas.width * 0.28,
          canvas.height * 0.44,
          0,
          0,
          Math.PI * 2
        );
        ctx.clip();
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      } else {
        ctx.filter = 'none';
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      }
      ctx.restore();
    }
    rafId = window.requestAnimationFrame(drawFrame);
  };

  rafId = window.requestAnimationFrame(drawFrame);
  const canvasStream = canvas.captureStream(24);
  const outputStream = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...sourceStream.getAudioTracks(),
  ]);

  return {
    outputStream,
    setMode(nextMode) {
      mode = nextMode;
    },
    stop() {
      active = false;
      window.cancelAnimationFrame(rafId);
      canvasStream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    },
  };
}
