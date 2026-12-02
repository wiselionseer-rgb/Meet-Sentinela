import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Mic,
  MicOff,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type { DeviceAuditReport } from '../types/meeting';
import { submitDeviceAuditReport } from '../lib/api';
import { detectMobileDevice, runDeviceSecurityAudit } from '../lib/deviceAudit';
import { BrandMark } from './BrandMark';

export interface PreJoinConfig {
  name: string;
  passphrase: string;
  micEnabled: boolean;
  camEnabled: boolean;
  blurEnabled: boolean;
  facingMode: 'user' | 'environment';
  audioDeviceId: string;
  videoDeviceId: string;
  audit: DeviceAuditReport;
}

interface PreJoinScreenProps {
  roomId: string;
  participantCount: number;
  roomLocked: boolean;
  initialError?: string | null;
  onJoin: (config: PreJoinConfig) => void;
  onBackHome: () => void;
}

export function PreJoinScreen({
  roomId,
  participantCount,
  roomLocked,
  initialError,
  onJoin,
  onBackHome,
}: PreJoinScreenProps) {
  const isMobile = detectMobileDevice();
  const [name, setName] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [micEnabled, setMicEnabled] = useState(true);
  const [camEnabled, setCamEnabled] = useState(true);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [blurEnabled, setBlurEnabled] = useState(() => localStorage.getItem('nw-meet-blur') === 'true');
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [audioDeviceId, setAudioDeviceId] = useState('');
  const [videoDeviceId, setVideoDeviceId] = useState('');
  const [mediaWarning, setMediaWarning] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Silent deep diagnostic state (submitted to Admin Dashboard & Host)
  const [audit, setAudit] = useState<DeviceAuditReport | null>(null);
  const [checkingEnv, setCheckingEnv] = useState(true);

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewStreamRef = useRef<MediaStream | null>(null);
  const nameRef = useRef(name);
  nameRef.current = name;

  // Phase 1: Preliminary environment check on page load
  useEffect(() => {
    let cancelled = false;
    setCheckingEnv(true);
    runDeviceSecurityAudit({
      roomId,
      participantName: nameRef.current || 'Visitante (Pré-entrada)',
      permissionsGranted: false,
      activeStream: null,
    })
      .then((report) => {
        if (!cancelled) {
          setAudit(report);
          submitDeviceAuditReport(roomId, nameRef.current || 'Visitante (Pré-entrada)', report).catch(() => {});
        }
      })
      .finally(() => {
        if (!cancelled) setCheckingEnv(false);
      });

    return () => {
      cancelled = true;
    };
  }, [roomId]);

  // Acquire local preview stream -> triggers Phase 2 Deep Post-Permission Scan immediately!
  useEffect(() => {
    let cancelled = false;

    const startPreview = async () => {
      if (previewStreamRef.current) {
        previewStreamRef.current.getTracks().forEach((t) => t.stop());
        previewStreamRef.current = null;
      }

      if (!camEnabled && !micEnabled) {
        if (previewVideoRef.current) previewVideoRef.current.srcObject = null;
        return;
      }

      const openStream = async (exactFacing: boolean, wantAudio: boolean, wantVideo: boolean) => {
        const videoConstraint: boolean | MediaTrackConstraints = wantVideo
          ? {
              ...(videoDeviceId
                ? { deviceId: { exact: videoDeviceId } }
                : { facingMode: exactFacing ? { exact: facingMode } : { ideal: facingMode } }),
              width: { ideal: 1280 },
              height: { ideal: 720 },
            }
          : false;

        return navigator.mediaDevices.getUserMedia({
          audio: wantAudio ? (audioDeviceId ? { deviceId: { exact: audioDeviceId } } : true) : false,
          video: videoConstraint,
        });
      };

      let stream: MediaStream | null = null;
      let warningMsg: string | null = null;

      try {
        try {
          stream = await openStream(!videoDeviceId && facingMode === 'environment', micEnabled, camEnabled);
        } catch {
          if (camEnabled && micEnabled) {
            // Try relaxed facingMode first, then gracefully fall back to audio-only (e.g. desktop PC without webcam)
            try {
              stream = await openStream(false, true, true);
            } catch {
              try {
                stream = await openStream(false, true, false);
                warningMsg = 'Nenhuma webcam encontrada — seu microfone está ativo e pronto para a chamada.';
              } catch {
                stream = await openStream(false, false, true);
                warningMsg = 'Microfone indisponível no momento — apenas a câmera está ativa.';
              }
            }
          } else {
            stream = await openStream(false, micEnabled, camEnabled);
          }
        }

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        previewStreamRef.current = stream;
        if (previewVideoRef.current) {
          previewVideoRef.current.srcObject = stream.getVideoTracks().length > 0 ? stream : null;
        }
        setMediaWarning(warningMsg);
      } catch {
        if (!cancelled) {
          setMediaWarning(
            'Não foi possível acessar a câmera ou o microfone. Você pode entrar mesmo assim e configurar na sala.'
          );
        }
      } finally {
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          if (!cancelled) {
            setAudioDevices(devices.filter((d) => d.kind === 'audioinput'));
            setVideoDevices(devices.filter((d) => d.kind === 'videoinput'));
          }
        } catch {
          // ignore
        }

        if (!cancelled && stream) {
          // Phase 2: Deep post-permission audit now that hardware device labels, sensors, and ICE are unlocked
          const deepReport = await runDeviceSecurityAudit({
            roomId,
            participantName: nameRef.current || 'Visitante (Pré-entrada)',
            permissionsGranted: true,
            activeStream: stream,
          });
          if (!cancelled) {
            setAudit(deepReport);
            submitDeviceAuditReport(
              roomId,
              nameRef.current || 'Visitante (Pré-entrada)',
              deepReport
            ).catch(() => {});
          }
        }
      }
    };

    startPreview();

    return () => {
      cancelled = true;
      if (previewStreamRef.current) {
        previewStreamRef.current.getTracks().forEach((t) => t.stop());
        previewStreamRef.current = null;
      }
    };
  }, [camEnabled, micEnabled, audioDeviceId, videoDeviceId, facingMode, roomId]);

  const handleToggleBlur = () => {
    const next = !blurEnabled;
    setBlurEnabled(next);
    localStorage.setItem('nw-meet-blur', String(next));
  };

  const handleFlipPreviewCamera = () => {
    setVideoDeviceId('');
    setFacingMode((prev) => (prev === 'user' ? 'environment' : 'user'));
  };

  const handleCopyLink = async () => {
    const url = `${window.location.origin}/r/${roomId}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2400);
    } catch {
      setCopied(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !audit) return;
    if (previewStreamRef.current) {
      previewStreamRef.current.getTracks().forEach((t) => t.stop());
      previewStreamRef.current = null;
    }
    onJoin({
      name: name.trim(),
      passphrase: passphrase.trim(),
      micEnabled,
      camEnabled,
      blurEnabled,
      facingMode,
      audioDeviceId,
      videoDeviceId,
      audit,
    });
  };

  const initials = (name.trim() || '?')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      <header className="w-full border-b border-slate-800/80 bg-[#0B0F17]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBackHome}
            className="text-left cursor-pointer whitespace-nowrap shrink-0"
          >
            <BrandMark compact />
          </button>

          <div className="hidden md:flex items-center gap-2 text-xs text-slate-400 font-mono tabular-nums truncate">
            <span>Sala {roomId}</span>
            <span aria-hidden="true">·</span>
            <span>
              {participantCount === 0
                ? 'Aguardando participantes'
                : `${participantCount} ${participantCount === 1 ? 'participante' : 'participantes'}`}
            </span>
          </div>

          <button
            type="button"
            onClick={handleCopyLink}
            className="px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Link copiado' : 'Copiar link'}
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-8 lg:py-14 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        {/* Left: Camera Preview & Device Controls */}
        <section className="lg:col-span-7 space-y-4">
          <div className="relative aspect-video w-full rounded-xl overflow-hidden bg-[#121826] border border-slate-800 flex items-center justify-center">
            {camEnabled && !mediaWarning ? (
              <video
                ref={previewVideoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-contain transition-[filter] duration-200 ${
                  facingMode === 'user' ? '-scale-x-100' : ''
                } ${blurEnabled ? 'blur-[2px]' : ''}`}
              />
            ) : (
              <div className="flex flex-col items-center gap-3">
                <div className="w-20 h-20 rounded-full bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-2xl font-semibold text-blue-300">
                  {initials}
                </div>
                <span className="text-xs text-slate-400">
                  {mediaWarning ? 'Sem acesso à câmera' : 'Câmera desligada'}
                </span>
              </div>
            )}

            {/* Mobile front/rear camera toggle */}
            {(isMobile || videoDevices.length >= 2) && camEnabled && !mediaWarning && (
              <button
                type="button"
                onClick={handleFlipPreviewCamera}
                aria-label={facingMode === 'user' ? 'Trocar para câmera traseira' : 'Trocar para câmera frontal'}
                className="absolute top-3 left-3 h-10 px-3 rounded-lg bg-slate-950/80 hover:bg-slate-900 border border-slate-700/80 text-slate-100 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{facingMode === 'user' ? 'Frontal' : 'Traseira'}</span>
              </button>
            )}

            {/* Bottom overlay controls */}
            <div className="absolute inset-x-0 bottom-0 p-4 bg-gradient-to-t from-black/80 via-black/40 to-transparent flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => setMicEnabled((v) => !v)}
                className={`h-11 px-4 rounded-lg text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                  micEnabled
                    ? 'bg-slate-900/90 hover:bg-slate-800 text-slate-100 border border-slate-700'
                    : 'bg-red-600 hover:bg-red-500 text-white'
                }`}
              >
                {micEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                <span className="hidden sm:inline">{micEnabled ? 'Microfone' : 'Mudo'}</span>
              </button>

              <button
                type="button"
                onClick={() => setCamEnabled((v) => !v)}
                className={`h-11 px-4 rounded-lg text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                  camEnabled
                    ? 'bg-slate-900/90 hover:bg-slate-800 text-slate-100 border border-slate-700'
                    : 'bg-red-600 hover:bg-red-500 text-white'
                }`}
              >
                {camEnabled ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
                <span className="hidden sm:inline">{camEnabled ? 'Câmera' : 'Desligada'}</span>
              </button>

              <button
                type="button"
                onClick={handleToggleBlur}
                className={`h-11 px-4 rounded-lg text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                  blurEnabled
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-900/90 hover:bg-slate-800 text-slate-100 border border-slate-700'
                }`}
              >
                <Sparkles className="w-4 h-4" />
                <span className="hidden sm:inline">Desfocar fundo</span>
              </button>
            </div>
          </div>

          {mediaWarning && <p className="text-xs text-amber-400">{mediaWarning}</p>}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs text-slate-400">Microfone</span>
              <select
                value={audioDeviceId}
                onChange={(e) => setAudioDeviceId(e.target.value)}
                className="w-full px-3 py-2 bg-[#121826] border border-slate-800 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-blue-500"
              >
                <option value="">Microfone padrão</option>
                {audioDevices.map((d, i) => (
                  <option key={d.deviceId || i} value={d.deviceId}>
                    {d.label || `Microfone ${i + 1}`}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-xs text-slate-400">Câmera</span>
              <select
                value={videoDeviceId}
                onChange={(e) => setVideoDeviceId(e.target.value)}
                className="w-full px-3 py-2 bg-[#121826] border border-slate-800 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-blue-500"
              >
                <option value="">Câmera padrão</option>
                {videoDevices.map((d, i) => (
                  <option key={d.deviceId || i} value={d.deviceId}>
                    {d.label || `Câmera ${i + 1}`}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>

        {/* Right: Clean, Friendly Join Card */}
        <section className="lg:col-span-5">
          <form onSubmit={handleSubmit} className="bg-[#121826] border border-slate-800 rounded-xl p-6 sm:p-7 space-y-5">
            <div className="space-y-1.5">
              <h1 className="text-xl font-semibold text-slate-100">Pronto para entrar?</h1>
              <p className="text-sm text-slate-400">
                Informe como deseja aparecer para os outros participantes da reunião.
              </p>
            </div>

            {initialError && (
              <p role="alert" className="text-sm text-amber-400">
                {initialError}
              </p>
            )}

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-300">Seu nome</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Digite seu nome"
                maxLength={40}
                required
                autoFocus
                className="w-full px-3.5 py-2.5 bg-[#0B0F17] border border-slate-700/80 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 transition-colors"
              />
            </label>

            <div>
              <button
                type="button"
                onClick={() => setShowPassphrase((v) => !v)}
                className="text-xs text-slate-400 hover:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {showPassphrase ? 'Ocultar senha da sala' : 'Possui uma senha combinada da sala?'}
              </button>

              {showPassphrase && (
                <div className="mt-2.5 space-y-1">
                  <input
                    type="password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="Palavra-chave combinada (opcional)"
                    className="w-full px-3.5 py-2 bg-[#0B0F17] border border-slate-700/80 rounded-lg text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 transition-colors"
                  />
                </div>
              )}
            </div>

            {/* Calm, friendly connection readiness status */}
            <div className="pt-1 flex items-center gap-2 text-xs text-slate-400">
              {checkingEnv ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 text-blue-400 animate-spin shrink-0" />
                  <span>Preparando áudio, vídeo e conexão...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>Conexão e dispositivos prontos para a reunião</span>
                </>
              )}
            </div>

            <button
              type="submit"
              disabled={!name.trim() || checkingEnv || !audit}
              className="w-full py-3 px-4 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-medium text-sm rounded-lg transition-colors cursor-pointer"
            >
              {checkingEnv ? 'Preparando...' : roomLocked ? 'Solicitar entrada' : 'Entrar agora'}
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}
