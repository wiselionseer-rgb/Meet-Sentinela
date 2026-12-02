import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  Headphones,
  Mic,
  MicOff,
  RefreshCw,
  SlidersHorizontal,
  Volume2,
  X,
} from 'lucide-react';

interface MediaSettingsModalProps {
  localStream: MediaStream | null;
  audioDevices: MediaDeviceInfo[];
  audioOutputDevices: MediaDeviceInfo[];
  videoDevices: MediaDeviceInfo[];
  selectedAudioId: string;
  selectedOutputId: string;
  selectedVideoId: string;
  micEnabled: boolean;
  camEnabled: boolean;
  outputVolume: number;
  onSelectAudioInput: (deviceId: string) => Promise<void>;
  onSelectAudioOutput: (deviceId: string) => void;
  onSelectVideoInput: (deviceId: string) => Promise<void>;
  onChangeOutputVolume: (vol: number) => void;
  onRequestMic: () => Promise<void>;
  onRequestCam: () => Promise<void>;
  onRefreshDevices: () => Promise<void>;
  onClose: () => void;
}

type SinkCapableElement = HTMLMediaElement & {
  setSinkId?: (sinkId: string) => Promise<void>;
};

export function MediaSettingsModal({
  localStream,
  audioDevices,
  audioOutputDevices,
  videoDevices,
  selectedAudioId,
  selectedOutputId,
  selectedVideoId,
  micEnabled,
  camEnabled,
  outputVolume,
  onSelectAudioInput,
  onSelectAudioOutput,
  onSelectVideoInput,
  onChangeOutputVolume,
  onRequestMic,
  onRequestCam,
  onRefreshDevices,
  onClose,
}: MediaSettingsModalProps) {
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const loopbackAudioRef = useRef<HTMLAudioElement | null>(null);

  const [micLevel, setMicLevel] = useState(0);
  const [testingMic, setTestingMic] = useState(false);
  const [testingSpeaker, setTestingSpeaker] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const hasLiveAudio = Boolean(
    localStream && localStream.getAudioTracks().some((t) => t.readyState === 'live')
  );
  const hasLiveVideo = Boolean(
    localStream && localStream.getVideoTracks().some((t) => t.readyState === 'live')
  );
  const supportsSinkId =
    typeof HTMLMediaElement !== 'undefined' &&
    typeof (HTMLMediaElement.prototype as SinkCapableElement).setSinkId === 'function';

  // Attach live webcam preview inside modal
  useEffect(() => {
    const videoEl = previewVideoRef.current;
    if (!videoEl) return;
    if (localStream && hasLiveVideo) {
      const previewOnly = new MediaStream(localStream.getVideoTracks());
      videoEl.srcObject = previewOnly;
      videoEl.play().catch(() => {});
    } else {
      videoEl.srcObject = null;
    }
  }, [localStream, hasLiveVideo, camEnabled]);

  // Real-time Discord-style microphone level meter
  useEffect(() => {
    if (!localStream || !hasLiveAudio) {
      setMicLevel(0);
      return;
    }
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;

    let ctx: AudioContext | null = null;
    let rafId = 0;
    try {
      ctx = new Ctx();
      const audioOnly = new MediaStream(localStream.getAudioTracks());
      const source = ctx.createMediaStreamSource(audioOnly);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.65;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) {
          const norm = (data[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / data.length);
        const pct = Math.min(100, Math.round(rms * 340));
        setMicLevel(micEnabled ? pct : 0);
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
    } catch {
      setMicLevel(0);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      ctx?.close().catch(() => {});
    };
  }, [localStream, hasLiveAudio, micEnabled]);

  // Live microphone loopback ("Ouvir minha voz", just like Discord)
  useEffect(() => {
    const audioEl = loopbackAudioRef.current as SinkCapableElement | null;
    if (!audioEl) return;

    if (!testingMic || !localStream || !hasLiveAudio) {
      audioEl.pause();
      audioEl.srcObject = null;
      return;
    }

    const audioOnly = new MediaStream(localStream.getAudioTracks());
    audioEl.srcObject = audioOnly;
    audioEl.volume = Math.min(1, Math.max(0.1, outputVolume));
    if (selectedOutputId && typeof audioEl.setSinkId === 'function') {
      audioEl.setSinkId(selectedOutputId).catch(() => {});
    }
    audioEl.play().catch(() => {
      setFeedback('Clique novamente para liberar o teste de retorno de áudio.');
      setTestingMic(false);
    });

    return () => {
      audioEl.pause();
      audioEl.srcObject = null;
    };
  }, [testingMic, localStream, hasLiveAudio, selectedOutputId, outputVolume]);

  // Play crisp 2-tone test chime through selected speaker/headset
  const handleTestSpeaker = async () => {
    setFeedback(null);
    setTestingSpeaker(true);
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;

      const ctx = new Ctx();
      const dest = ctx.createMediaStreamDestination();
      const now = ctx.currentTime;

      const playTone = (freq: number, startOffset: number, duration: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(0.22 * Math.max(0.15, outputVolume), now + startOffset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
        osc.connect(gain);
        gain.connect(dest);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration + 0.02);
      };

      playTone(587.33, 0, 0.16);
      playTone(880, 0.17, 0.24);

      const audioEl = document.createElement('audio') as SinkCapableElement;
      audioEl.srcObject = dest.stream;
      audioEl.volume = Math.min(1, Math.max(0.1, outputVolume));
      if (selectedOutputId && typeof audioEl.setSinkId === 'function') {
        await audioEl.setSinkId(selectedOutputId).catch(() => {});
      }
      await audioEl.play().catch(() => {});

      window.setTimeout(() => {
        audioEl.pause();
        audioEl.srcObject = null;
        ctx.close().catch(() => {});
        setTestingSpeaker(false);
      }, 550);
    } catch {
      setTestingSpeaker(false);
      setFeedback('Não foi possível reproduzir o som de teste.');
    }
  };

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setFeedback(null);
    setBusyAction(key);
    try {
      await fn();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Não foi possível alterar o dispositivo.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Configurações de Áudio e Vídeo"
    >
      <div className="w-full max-w-2xl max-h-[90vh] bg-[#121826] border border-slate-700/80 rounded-xl flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="w-4 h-4 text-blue-400" />
            <h2 className="text-base font-semibold text-slate-100">Voz, Áudio e Vídeo</h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => runAction('refresh', onRefreshDevices)}
              disabled={busyAction === 'refresh'}
              className="px-2.5 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'refresh' ? 'animate-spin' : ''}`} />
              Detectar dispositivos
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar configurações"
              className="p-1.5 text-slate-400 hover:text-slate-100 rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {feedback && (
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
              {feedback}
            </div>
          )}

          {/* SECTION 1: MICROPHONE */}
          <section className="space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {hasLiveAudio ? (
                  <Mic className="w-4 h-4 text-emerald-400" />
                ) : (
                  <MicOff className="w-4 h-4 text-red-400" />
                )}
                <h3 className="text-sm font-semibold text-slate-100">Microfone (Entrada)</h3>
              </div>
              <span className={`text-xs font-medium ${hasLiveAudio ? 'text-emerald-400' : 'text-amber-400'}`}>
                {hasLiveAudio ? (micEnabled ? 'Captando áudio' : 'Silenciado') : 'Microfone não conectado'}
              </span>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <select
                value={selectedAudioId}
                onChange={(e) => runAction('mic', () => onSelectAudioInput(e.target.value))}
                disabled={busyAction === 'mic'}
                aria-label="Selecionar microfone"
                className="flex-1 px-3 py-2.5 bg-[#0B0F17] border border-slate-700/80 rounded-lg text-sm text-slate-100 focus:outline-none focus:border-blue-500"
              >
                {audioDevices.length === 0 ? (
                  <option value="">Nenhum microfone listado (clique em Ativar microfone)</option>
                ) : (
                  audioDevices.map((d, idx) => (
                    <option key={d.deviceId || idx} value={d.deviceId}>
                      {d.label || `Microfone ${idx + 1}`}
                    </option>
                  ))
                )}
              </select>

              {!hasLiveAudio && (
                <button
                  type="button"
                  onClick={() => runAction('req-mic', onRequestMic)}
                  disabled={busyAction === 'req-mic'}
                  className="px-3.5 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium rounded-lg whitespace-nowrap cursor-pointer"
                >
                  {busyAction === 'req-mic' ? 'Ativando...' : 'Ativar microfone'}
                </button>
              )}
            </div>

            {/* Live Discord-Style Voice Level Meter + Loopback Test */}
            <div className="p-3.5 rounded-lg bg-[#0B0F17] border border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-slate-400">
                  Teste de voz — fale algo para ver a barra se mover
                </span>
                <span className="text-xs font-mono tabular-nums text-slate-300">{micLevel}%</span>
              </div>

              {/* 24-segment meter bar */}
              <div className="grid grid-cols-24 gap-1 h-3 items-center" aria-hidden="true">
                {Array.from({ length: 24 }).map((_, i) => {
                  const threshold = ((i + 1) / 24) * 100;
                  const active = micLevel >= threshold - 3;
                  const barColor =
                    i >= 20 ? 'bg-red-500' : i >= 15 ? 'bg-amber-400' : 'bg-emerald-500';
                  return (
                    <div
                      key={i}
                      className={`h-full rounded-[2px] transition-colors duration-75 ${
                        active ? barColor : 'bg-slate-800'
                      }`}
                    />
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={!hasLiveAudio}
                  onClick={() => setTestingMic((v) => !v)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 ${
                    testingMic
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                  }`}
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  {testingMic ? 'Parar teste de voz' : 'Testar microfone (Ouvir minha voz)'}
                </button>
                {testingMic && (
                  <span className="text-[11px] text-emerald-400 inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Ouvindo retorno do seu microfone
                  </span>
                )}
              </div>
            </div>
            <audio ref={loopbackAudioRef} playsInline className="hidden" />
          </section>

          {/* SECTION 2: AUDIO OUTPUT (SPEAKER / HEADSET) */}
          <section className="space-y-3.5 pt-4 border-t border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Headphones className="w-4 h-4 text-blue-400" />
                <h3 className="text-sm font-semibold text-slate-100">Saída de Áudio (Fone / Alto-falante)</h3>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <select
                value={selectedOutputId}
                onChange={(e) => onSelectAudioOutput(e.target.value)}
                disabled={!supportsSinkId || audioOutputDevices.length === 0}
                aria-label="Selecionar saída de áudio"
                className="flex-1 px-3 py-2.5 bg-[#0B0F17] border border-slate-700/80 rounded-lg text-sm text-slate-100 focus:outline-none focus:border-blue-500 disabled:opacity-60"
              >
                {!supportsSinkId || audioOutputDevices.length === 0 ? (
                  <option value="">Saída padrão do sistema</option>
                ) : (
                  audioOutputDevices.map((d, idx) => (
                    <option key={d.deviceId || idx} value={d.deviceId}>
                      {d.label || `Alto-falante ${idx + 1}`}
                    </option>
                  ))
                )}
              </select>

              <button
                type="button"
                onClick={handleTestSpeaker}
                disabled={testingSpeaker}
                className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-100 text-xs font-medium rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5 text-blue-400" />
                {testingSpeaker ? 'Tocando...' : 'Testar som'}
              </button>
            </div>

            <label className="block space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Volume da chamada</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {Math.round(outputVolume * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(outputVolume * 100)}
                onChange={(e) => onChangeOutputVolume(Number(e.target.value) / 100)}
                className="w-full accent-blue-500 cursor-pointer"
              />
            </label>
          </section>

          {/* SECTION 3: WEBCAM / VIDEO */}
          <section className="space-y-3.5 pt-4 border-t border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {hasLiveVideo ? (
                  <Camera className="w-4 h-4 text-emerald-400" />
                ) : (
                  <CameraOff className="w-4 h-4 text-slate-400" />
                )}
                <h3 className="text-sm font-semibold text-slate-100">Vídeo / Webcam</h3>
              </div>
              <span className="text-xs text-slate-400">
                {hasLiveVideo ? (camEnabled ? 'Câmera ativa' : 'Câmera pausada') : 'Sem vídeo ativo'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
              <div className="sm:col-span-5 aspect-video rounded-lg overflow-hidden bg-[#0B0F17] border border-slate-800 flex items-center justify-center">
                {hasLiveVideo && camEnabled ? (
                  <video
                    ref={previewVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover -scale-x-100"
                  />
                ) : (
                  <div className="text-center px-3 space-y-1">
                    <CameraOff className="w-6 h-6 text-slate-600 mx-auto" />
                    <p className="text-[11px] text-slate-500">
                      {videoDevices.length === 0
                        ? 'Nenhuma webcam detectada'
                        : 'Câmera desligada'}
                    </p>
                  </div>
                )}
              </div>

              <div className="sm:col-span-7 space-y-2.5">
                <select
                  value={selectedVideoId}
                  onChange={(e) => runAction('cam', () => onSelectVideoInput(e.target.value))}
                  disabled={busyAction === 'cam'}
                  aria-label="Selecionar webcam"
                  className="w-full px-3 py-2.5 bg-[#0B0F17] border border-slate-700/80 rounded-lg text-sm text-slate-100 focus:outline-none focus:border-blue-500"
                >
                  {videoDevices.length === 0 ? (
                    <option value="">Nenhuma webcam encontrada</option>
                  ) : (
                    videoDevices.map((d, idx) => (
                      <option key={d.deviceId || idx} value={d.deviceId}>
                        {d.label || `Câmera ${idx + 1}`}
                      </option>
                    ))
                  )}
                </select>

                {!hasLiveVideo && (
                  <button
                    type="button"
                    onClick={() => runAction('req-cam', onRequestCam)}
                    disabled={busyAction === 'req-cam'}
                    className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-100 text-xs font-medium rounded-lg cursor-pointer"
                  >
                    {busyAction === 'req-cam' ? 'Tentando ligar...' : 'Tentar ligar webcam'}
                  </button>
                )}

                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Mesmo sem webcam conectada no computador, seu microfone e apresentação de tela continuam funcionando
                  normalmente.
                </p>
              </div>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-800 flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium rounded-lg transition-colors cursor-pointer"
          >
            Concluir
          </button>
        </div>
      </div>
    </div>
  );
}
