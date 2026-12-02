import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  MicOff,
  Monitor,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { ParticipantInfo } from '../types/meeting';

interface VideoTileProps {
  participant: ParticipantInfo;
  stream: MediaStream | null;
  isLocal: boolean;
  facingMode?: 'user' | 'environment';
  canFlipCamera?: boolean;
  onFlipCamera?: () => void;
  volumeBoost: boolean;
  audioOutputId?: string;
  outputVolume?: number;
  watermarkEnabled: boolean;
  viewerWatermarkText: string;
  spotlight?: boolean;
}

export function VideoTile({
  participant,
  stream,
  isLocal,
  facingMode = 'user',
  canFlipCamera = false,
  onFlipCamera,
  volumeBoost,
  audioOutputId = '',
  outputVolume = 1,
  watermarkEnabled,
  viewerWatermarkText,
  spotlight = false,
}: VideoTileProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const boostedAudioRef = useRef<HTMLAudioElement | null>(null);
  const [isPortrait, setIsPortrait] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const hasVideo = Boolean(
    stream &&
      stream.getVideoTracks().some((t) => t.readyState === 'live' && (t.enabled || participant.screenSharing)) &&
      (participant.camEnabled || participant.screenSharing)
  );

  // Attach video stream, force playback, and detect portrait vs landscape orientation
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (videoEl.srcObject !== stream) {
      videoEl.srcObject = stream;
    }
    if (stream) {
      videoEl.play().catch(() => {});
    }

    const checkOrientation = () => {
      if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
        setIsPortrait(videoEl.videoHeight > videoEl.videoWidth);
      }
    };
    videoEl.addEventListener('loadedmetadata', checkOrientation);
    videoEl.addEventListener('resize', checkOrientation);
    checkOrientation();

    return () => {
      videoEl.removeEventListener('loadedmetadata', checkOrientation);
      videoEl.removeEventListener('resize', checkOrientation);
    };
  }, [stream, hasVideo, participant.screenSharing]);

  // Apply chosen output volume & audio sink (speaker/headset) on remote streams
  useEffect(() => {
    if (isLocal) return;
    const clampedVol = Math.min(1, Math.max(0, outputVolume));
    const applySink = (el: HTMLMediaElement | null) => {
      if (!el) return;
      el.volume = clampedVol;
      const sinkEl = el as HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> };
      if (audioOutputId && typeof sinkEl.setSinkId === 'function') {
        sinkEl.setSinkId(audioOutputId).catch(() => {});
      }
    };
    applySink(videoRef.current);
    applySink(boostedAudioRef.current);
  }, [isLocal, audioOutputId, outputVolume, stream]);

  // Active speaker audio-level detector
  useEffect(() => {
    if (!stream || !participant.micEnabled || stream.getAudioTracks().length === 0) {
      setIsSpeaking(false);
      return;
    }
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;

    let ctx: AudioContext | null = null;
    let timer = 0;
    try {
      ctx = new Ctx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const buffer = new Uint8Array(analyser.frequencyBinCount);

      timer = window.setInterval(() => {
        analyser.getByteFrequencyData(buffer);
        let sum = 0;
        for (let i = 0; i < buffer.length; i++) sum += buffer[i];
        const avg = sum / buffer.length;
        setIsSpeaking(avg > 22);
      }, 180);
    } catch {
      // ignore audio context errors
    }

    return () => {
      window.clearInterval(timer);
      ctx?.close().catch(() => {});
    };
  }, [stream, participant.micEnabled]);

  // Mobile +10dB Volume Boost routed through <audio> element to preserve device echo cancellation
  useEffect(() => {
    if (isLocal || !stream || !volumeBoost || stream.getAudioTracks().length === 0) {
      if (videoRef.current && !isLocal) {
        videoRef.current.muted = false;
      }
      return;
    }

    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;

    let ctx: AudioContext | null = null;
    try {
      ctx = new Ctx();
      const source = ctx.createMediaStreamSource(stream);
      const gain = ctx.createGain();
      gain.gain.value = 3.0; // ~+9.5 dB boost

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -8;
      limiter.knee.value = 4;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.15;

      const dest = ctx.createMediaStreamDestination();
      source.connect(gain);
      gain.connect(limiter);
      limiter.connect(dest);

      if (boostedAudioRef.current) {
        boostedAudioRef.current.srcObject = dest.stream;
        boostedAudioRef.current
          .play()
          .then(() => {
            // Mute raw video element only once boosted playback is confirmed active
            if (videoRef.current) videoRef.current.muted = true;
          })
          .catch(() => {
            if (videoRef.current) videoRef.current.muted = false;
          });
      }
    } catch {
      if (videoRef.current) videoRef.current.muted = false;
    }

    return () => {
      if (videoRef.current && !isLocal) videoRef.current.muted = false;
      if (boostedAudioRef.current) boostedAudioRef.current.srcObject = null;
      ctx?.close().catch(() => {});
    };
  }, [isLocal, stream, volumeBoost]);

  const initials = participant.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  const shouldMirror = isLocal && !participant.screenSharing && facingMode === 'user';
  const frameClass =
    !spotlight && isPortrait ? 'video-frame-portrait' : 'video-frame-landscape';

  return (
    <div className="video-cell">
      <div
        className={`relative ${frameClass} rounded-xl overflow-hidden bg-[#121826] border transition-colors duration-150 ${
          isSpeaking
            ? 'border-blue-500 ring-2 ring-blue-500/45'
            : participant.alertCount > 0 || participant.audit.riskLevel === 'high'
              ? 'border-red-500/70'
              : 'border-slate-800'
        }`}
      >
        {/* Single persistent video element prevents srcObject loss when switching between camera, avatar, and screen share */}
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={isLocal}
          disablePictureInPicture
          className={`w-full h-full object-contain bg-black ${shouldMirror ? '-scale-x-100' : ''} ${
            hasVideo ? 'block' : 'hidden'
          }`}
        />

        {!hasVideo && (
          <div className="w-full h-full flex flex-col items-center justify-center gap-3 bg-[#121826]">
            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-xl sm:text-2xl font-semibold text-blue-300">
              {initials}
            </div>
            {participant.shieldActive && (
              <span className="text-xs text-blue-300 inline-flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5" />
                Escudo de privacidade ativo
              </span>
            )}
          </div>
        )}

        {/* Hidden boosted audio element for mobile high-volume mode */}
        {!isLocal && <audio ref={boostedAudioRef} autoPlay playsInline className="hidden" />}

        {/* Forensic Anti-Capture Watermark on video feeds */}
        {watermarkEnabled && !isLocal && (
          <div
            aria-hidden="true"
            className="forensic-watermark absolute inset-0 overflow-hidden flex flex-wrap items-center justify-center gap-12 p-6 opacity-[0.16]"
          >
            {Array.from({ length: 6 }).map((_, idx) => (
              <span
                key={idx}
                className="text-[11px] font-mono text-slate-200 tracking-wider whitespace-nowrap"
              >
                {viewerWatermarkText}
              </span>
            ))}
          </div>
        )}

        {/* Top-left flip camera button (mobile with 2+ cameras) */}
        {isLocal && canFlipCamera && participant.camEnabled && !participant.screenSharing && onFlipCamera && (
          <button
            type="button"
            onClick={onFlipCamera}
            aria-label="Inverter câmera"
            title="Inverter câmera"
            className="absolute top-3 left-3 w-10 h-10 rounded-full bg-slate-950/75 hover:bg-slate-900 border border-slate-700/80 text-slate-100 flex items-center justify-center transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        )}

        {/* Bottom Scrim with Name & Verification Status */}
        <div className="absolute inset-x-0 bottom-0 px-3 py-2 bg-gradient-to-t from-black/85 via-black/45 to-transparent flex items-center justify-between gap-2">
          <div className="min-w-0 flex items-center gap-2 text-xs text-slate-100">
            {participant.screenSharing && <Monitor className="w-3.5 h-3.5 text-blue-400 shrink-0" />}
            <span className="font-medium truncate">
              {participant.screenSharing ? `Tela de ${participant.name}` : participant.name}
              {isLocal ? ' (você)' : ''}
            </span>
            {participant.role === 'host' && (
              <span className="text-[11px] text-blue-300 shrink-0">· Anfitrião</span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0 text-[11px]">
            {participant.alertCount > 0 || participant.audit.riskLevel === 'high' ? (
              <span
                title="Alerta de segurança ou captura detectado"
                className="inline-flex items-center gap-1 text-red-400 font-medium"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Alerta</span>
              </span>
            ) : participant.audit.riskLevel === 'attention' ? (
              <span
                title="Atenção na verificação do aparelho"
                className="inline-flex items-center gap-1 text-amber-400"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
              </span>
            ) : (
              <span title="Aparelho verificado e E2EE ativo" className="text-emerald-400">
                <ShieldCheck className="w-3.5 h-3.5" />
              </span>
            )}

            {!participant.micEnabled && (
              <span title="Microfone mudo" className="text-red-400">
                <MicOff className="w-3.5 h-3.5" />
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
