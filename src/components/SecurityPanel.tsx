import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  UserCheck,
  UserMinus,
  UserX,
  X,
} from 'lucide-react';
import type { ParticipantInfo, PendingGuest, SecurityEvent } from '../types/meeting';

interface SecurityPanelProps {
  selfId: string;
  isHost: boolean;
  roomLocked: boolean;
  safetyNumber: string;
  hasCustomPassphrase: boolean;
  watermarkEnabled: boolean;
  autoShieldOnAlert: boolean;
  participants: ParticipantInfo[];
  pendingGuests: PendingGuest[];
  events: SecurityEvent[];
  onToggleLock: () => void;
  onToggleWatermark: () => void;
  onToggleAutoShield: () => void;
  onApproveGuest: (guestId: string) => void;
  onRejectGuest: (guestId: string) => void;
  onKickParticipant: (targetId: string) => void;
  onSimulateTestAlert: () => void;
  onClose: () => void;
}

type SecurityTab = 'alerts' | 'devices' | 'crypto';

function formatTimeBr(ts: number): string {
  return new Date(ts).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function SecurityPanel({
  selfId,
  isHost,
  roomLocked,
  safetyNumber,
  hasCustomPassphrase,
  watermarkEnabled,
  autoShieldOnAlert,
  participants,
  pendingGuests,
  events,
  onToggleLock,
  onToggleWatermark,
  onToggleAutoShield,
  onApproveGuest,
  onRejectGuest,
  onKickParticipant,
  onSimulateTestAlert,
  onClose,
}: SecurityPanelProps) {
  const [tab, setTab] = useState<SecurityTab>(pendingGuests.length > 0 ? 'devices' : 'alerts');

  return (
    <aside className="w-full lg:w-[360px] shrink-0 h-full bg-[#121826] border-l border-slate-800 flex flex-col">
      {/* Header */}
      <div className="px-4 h-14 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <Shield className="w-4 h-4 text-blue-400" />
          Central de Segurança
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar painel de segurança"
          className="p-1.5 text-slate-400 hover:text-slate-100 rounded-lg transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Segmented Tabs */}
      <div className="p-3 border-b border-slate-800 shrink-0">
        <div className="grid grid-cols-3 gap-1 p-1 bg-[#0B0F17] rounded-lg">
          <button
            type="button"
            onClick={() => setTab('alerts')}
            className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'alerts' ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Alertas ({events.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('devices')}
            className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'devices' ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Aparelhos ({participants.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('crypto')}
            className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'crypto' ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Criptografia
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {tab === 'alerts' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-slate-400">
                Monitoramento em tempo real de entradas, prints, gravações e clonagem.
              </p>
            </div>

            {events.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                Nenhum evento registrado ainda nesta sala.
              </div>
            ) : (
              <div className="divide-y divide-slate-800/80 border-t border-slate-800/80">
                {[...events].reverse().map((ev) => (
                  <div key={ev.id} className="py-3 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span
                        className={`font-medium inline-flex items-center gap-1.5 ${
                          ev.severity === 'critical'
                            ? 'text-red-400'
                            : ev.severity === 'warn'
                              ? 'text-amber-400'
                              : 'text-slate-200'
                        }`}
                      >
                        {ev.severity === 'critical' ? (
                          <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                        ) : ev.severity === 'warn' ? (
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        )}
                        {ev.message}
                      </span>
                    </div>
                    {ev.detail && (
                      <p className="text-[11px] text-slate-400 leading-snug pl-5">{ev.detail}</p>
                    )}
                    <div className="text-[11px] font-mono tabular-nums text-slate-500 pl-5">
                      {formatTimeBr(ev.timestamp)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'devices' && (
          <div className="space-y-5">
            {/* Waiting guests queue (Host only) */}
            {isHost && pendingGuests.length > 0 && (
              <div className="space-y-2 pb-4 border-b border-slate-800">
                <h3 className="text-xs font-semibold text-amber-400">
                  Aguardando aprovação ({pendingGuests.length})
                </h3>
                {pendingGuests.map((guest) => (
                  <div
                    key={guest.id}
                    className="p-3 rounded-lg bg-[#0B0F17] border border-amber-500/40 space-y-2.5"
                  >
                    <div className="space-y-0.5">
                      <div className="text-sm font-medium text-slate-100">{guest.name}</div>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {guest.audit.deviceSummary} · {guest.audit.serverObservedNetworkId}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Risco:{' '}
                        <span
                          className={
                            guest.audit.riskLevel === 'high'
                              ? 'text-red-400 font-medium'
                              : guest.audit.riskLevel === 'attention'
                                ? 'text-amber-400 font-medium'
                                : 'text-emerald-400 font-medium'
                          }
                        >
                          {guest.audit.riskLevel === 'high'
                            ? 'Alerta elevado'
                            : guest.audit.riskLevel === 'attention'
                              ? 'Atenção'
                              : 'Íntegro'}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onApproveGuest(guest.id)}
                        className="flex-1 py-1.5 px-3 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium rounded-md inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        Aprovar
                      </button>
                      <button
                        type="button"
                        onClick={() => onRejectGuest(guest.id)}
                        className="flex-1 py-1.5 px-3 bg-slate-800 hover:bg-red-600 text-slate-200 hover:text-white text-xs font-medium rounded-md inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <UserX className="w-3.5 h-3.5" />
                        Recusar
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Active participants audit reports */}
            <div className="divide-y divide-slate-800/80">
              {participants.map((p) => (
                <div key={p.id} className="py-3.5 first:pt-0 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-100 truncate">
                        {p.name}
                        {p.id === selfId ? ' (você)' : ''}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                        {p.audit.deviceSummary} · {p.audit.serverObservedNetworkId}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        Assinatura #{p.audit.fingerprintHash.slice(0, 8)}
                      </div>
                    </div>

                    {isHost && p.id !== selfId && (
                      <button
                        type="button"
                        onClick={() => onKickParticipant(p.id)}
                        title="Remover participante da chamada"
                        className="px-2.5 py-1 text-xs text-red-400 hover:bg-red-500/15 border border-red-500/30 rounded-md inline-flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                        Remover
                      </button>
                    )}
                  </div>

                  {/* Per-participant checks summary */}
                  <div className="space-y-1 pt-1">
                    {p.audit.checks.map((chk) => (
                      <div key={chk.id} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-slate-400 truncate">{chk.label}</span>
                        <span
                          className={`shrink-0 font-medium ${
                            chk.status === 'pass'
                              ? 'text-emerald-400'
                              : chk.status === 'warn'
                                ? 'text-amber-400'
                                : 'text-red-400'
                          }`}
                        >
                          {chk.status === 'pass' ? 'OK' : chk.status === 'warn' ? 'Atenção' : 'Alerta'}
                        </span>
                      </div>
                    ))}
                    {p.alertCount > 0 && (
                      <div className="pt-1 text-[11px] text-red-400 font-medium">
                        {p.alertCount} {p.alertCount === 1 ? 'alerta disparado' : 'alertas disparados'} durante esta chamada
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'crypto' && (
          <div className="space-y-5">
            {/* Safety Number / Verification Code */}
            <div className="p-4 rounded-lg bg-[#0B0F17] border border-slate-800 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
                <ShieldCheck className="w-4 h-4" />
                Criptografia Ponta a Ponta Ativa
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Compare este código de segurança em voz alta com os demais participantes para confirmar ausência de
                interceptação (MITM):
              </p>
              <div className="py-2.5 px-3 rounded bg-[#121826] border border-slate-800 font-mono text-sm text-center text-slate-100 tracking-wider tabular-nums select-all">
                {safetyNumber}
              </div>
              <div className="text-[11px] text-slate-500">
                Protocolos: ECDH P-256 · AES-256-GCM · WebRTC DTLS-SRTP
                {hasCustomPassphrase ? ' · Chave extra ativa' : ''}
              </div>
            </div>

            {/* Active Defenses */}
            <div className="divide-y divide-slate-800/80 border-t border-slate-800/80">
              <div className="py-3.5 flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-medium text-slate-200">Marca d’água forense</div>
                  <div className="text-[11px] text-slate-400">
                    Sobrepor ID e horário no vídeo remoto para rastrear prints externos.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onToggleWatermark}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium shrink-0 cursor-pointer transition-colors ${
                    watermarkEnabled ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {watermarkEnabled ? 'Ativa' : 'Desligada'}
                </button>
              </div>

              <div className="py-3.5 flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-medium text-slate-200">Escudo automático de vídeo</div>
                  <div className="text-[11px] text-slate-400">
                    Borrão imediato na sua câmera se alguém disparar alerta de captura.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onToggleAutoShield}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium shrink-0 cursor-pointer transition-colors ${
                    autoShieldOnAlert ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {autoShieldOnAlert ? 'Ativo' : 'Desligado'}
                </button>
              </div>

              {isHost && (
                <div className="py-3.5 flex items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-xs font-medium text-slate-200">Aprovação de entrada</div>
                    <div className="text-[11px] text-slate-400">
                      Exige que você revise o aparelho do convidado antes de liberar a sala.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onToggleLock}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                      roomLocked ? 'bg-amber-600 text-white' : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {roomLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                    {roomLocked ? 'Trancada' : 'Aberta'}
                  </button>
                </div>
              )}

              <div className="pt-4">
                <button
                  type="button"
                  onClick={onSimulateTestAlert}
                  className="w-full py-2 px-3 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg transition-colors cursor-pointer"
                >
                  Testar alerta sonoro e visual de captura
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
