import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Mic,
  MicOff,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { DeviceAuditReport } from '../types/meeting';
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

  // Device security audit state
  const [audit, setAudit] = useState<DeviceAuditReport | null>(null);
  const [scanning, setScanning] = useState(true);

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewStreamRef = useRef<MediaStream | null>(null);

  const runScan = async () => {
    setScanning(true);
    try {
      const report = await runDeviceSecurityAudit(roomId);
      setAudit(report);
    } finally {
      setScanning(false);
    }
  };

  // Run automatic device verification on mount
  useEffect(() => {
    runScan();
  }, [roomId]);

  // Acquire local preview stream & enumerate devices
  useEffect(() => {
    let cancelled = false;

    const startPreview = async () => {
      // Stop existing tracks FIRST so mobile OS releases camera sensor before switching front/rear
      if (previewStreamRef.current) {
        previewStreamRef.current.getTracks().forEach((t) => t.stop());
        previewStreamRef.current = null;
      }

      if (!camEnabled && !micEnabled) {
        if (previewVideoRef.current) previewVideoRef.current.srcObject = null;
        return;
      }

      const openStream = async (exactFacing: boolean) => {
        const videoConstraint: boolean | MediaTrackConstraints = camEnabled
          ? {
              ...(videoDeviceId
                ? { deviceId: { exact: videoDeviceId } }
                : { facingMode: exactFacing ? { exact: facingMode } : { ideal: facingMode } }),
              width: { ideal: 1280 },
              height: { ideal: 720 },
            }
          : false;

        return navigator.mediaDevices.getUserMedia({
          audio: micEnabled ? (audioDeviceId ? { deviceId: { exact: audioDeviceId } } : true) : false,
          video: videoConstraint,
        });
      };

      try {
        let stream: MediaStream;
        try {
          stream = await openStream(!videoDeviceId && facingMode === 'environment');
        } catch {
          stream = await openStream(false);
        }

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        previewStreamRef.current = stream;
        if (previewVideoRef.current) {
          previewVideoRef.current.srcObject = stream;
        }
        setMediaWarning(null);

        // Refresh device list (now with readable labels after permission grant) and re-scan virtual devices
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (!cancelled) {
          setAudioDevices(devices.filter((d) => d.kind === 'audioinput'));
          setVideoDevices(devices.filter((d) => d.kind === 'videoinput'));
          runDeviceSecurityAudit(roomId).then((updated) => {
            if (!cancelled) setAudit(updated);
          });
        }
      } catch {
        if (!cancelled) {
          setMediaWarning(
            'Não foi possível acessar a câmera ou o microfone. Você ainda pode entrar para assistir e ouvir.'
          );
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
                ? 'Sala vazia'
                : `${participantCount} ${participantCount === 1 ? 'participante' : 'participantes'}`}
            </span>
            {roomLocked && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-400">Aprovação ativa</span>
              </>
            )}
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

      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Video Preview + Media Controls */}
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

            {/* Top-left flip front/rear camera button on mobile */}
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

          {mediaWarning && (
            <p className="text-xs text-amber-400">{mediaWarning}</p>
          )}

          {/* Device selectors */}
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

        {/* Right: Device Security Verification + Name Form */}
        <section className="lg:col-span-5 space-y-6">
          {/* Device Verification Panel */}
          <div className="bg-[#121826] border border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                  {scanning ? (
                    <RefreshCw className="w-4 h-4 text-blue-400 animate-spin" />
                  ) : audit?.riskLevel === 'high' ? (
                    <ShieldAlert className="w-4 h-4 text-red-400" />
                  ) : audit?.riskLevel === 'attention' ? (
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                  ) : (
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  )}
                  Verificação do aparelho
                </div>
                <p className="text-xs text-slate-400 font-mono tabular-nums">
                  {scanning
                    ? 'Analisando assinatura de hardware, rede e dispositivos...'
                    : audit
                      ? `${audit.deviceSummary} · ID #${audit.fingerprintHash.slice(0, 8)}`
                      : 'Aguardando verificação'}
                </p>
              </div>

              <button
                type="button"
                onClick={runScan}
                disabled={scanning}
                className="text-xs text-slate-400 hover:text-slate-100 transition-colors inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
                Reverificar
              </button>
            </div>

            <div className="divide-y divide-slate-800/80 border-t border-slate-800/80">
              {scanning && !audit ? (
                <div className="py-6 text-xs text-slate-400 text-center">
                  Executando diagnósticos de integridade, clonagem e criptografia...
                </div>
              ) : (
                audit?.checks.map((item) => (
                  <div key={item.id} className="py-2.5 flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs font-medium text-slate-200">{item.label}</div>
                      <div className="text-xs text-slate-400 leading-snug">{item.detail}</div>
                    </div>
                    <div className="shrink-0 flex items-center gap-1 text-xs font-medium whitespace-nowrap pt-0.5">
                      {item.status === 'pass' ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                          <span className="text-emerald-400">OK</span>
                        </>
                      ) : item.status === 'warn' ? (
                        <>
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                          <span className="text-amber-400">Atenção</span>
                        </>
                      ) : (
                        <>
                          <ShieldAlert className="w-3.5 h-3.5 text-red-400" />
                          <span className="text-red-400">Alerta</span>
                        </>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            <p className="text-[11px] text-slate-500 leading-relaxed">
              O relatório desta verificação é compartilhado com o anfitrião ao entrar na sala. Por segurança dos
              navegadores, a auditoria cobre assinatura de hardware, sessão clonada, proxies, APIs de mídia e
              drivers virtuais de gravação.
            </p>
          </div>

          {/* Join Form */}
          <form onSubmit={handleSubmit} className="bg-[#121826] border border-slate-800 rounded-xl p-5 space-y-4">
            <h1 className="text-lg font-semibold text-slate-100">Pronto para entrar?</h1>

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
                placeholder="Como você aparecerá na chamada"
                maxLength={40}
                required
                className="w-full px-3.5 py-2.5 bg-[#0B0F17] border border-slate-700/80 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 transition-colors"
              />
            </label>

            <div>
              <button
                type="button"
                onClick={() => setShowPassphrase((v) => !v)}
                className="text-xs text-blue-400 hover:text-blue-300 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {showPassphrase ? 'Ocultar chave extra de criptografia' : 'Usar chave extra de criptografia (E2EE)'}
              </button>

              {showPassphrase && (
                <div className="mt-2.5 space-y-1">
                  <input
                    type="password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="Frase secreta combinada entre os participantes"
                    className="w-full px-3.5 py-2 bg-[#0B0F17] border border-slate-700/80 rounded-lg text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 transition-colors"
                  />
                  <p className="text-[11px] text-slate-500">
                    Todos na sala precisam digitar a mesma frase para decifrar o chat ponta a ponta.
                  </p>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={!name.trim() || scanning || !audit}
              className="w-full py-3 px-4 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-medium text-sm rounded-lg transition-colors cursor-pointer"
            >
              {scanning ? 'Concluindo verificação...' : roomLocked ? 'Solicitar entrada' : 'Entrar agora'}
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}
