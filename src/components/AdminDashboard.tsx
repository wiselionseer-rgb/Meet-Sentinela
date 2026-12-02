import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  LogOut,
  Monitor,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import type { AdminDashboardData, AdminDeviceRecord, SecurityCheckCategory } from '../types/meeting';
import { clearAdminAudit, createRoom, fetchAdminAudit } from '../lib/api';
import { BrandMark } from './BrandMark';

interface AdminDashboardProps {
  onBackHome: () => void;
  onOpenRoom: (roomId: string) => void;
  onLogout?: () => void;
}

const CATEGORY_LABELS: Record<SecurityCheckCategory, string> = {
  clone: 'Clonagem / Remoto',
  malware: 'Hooks / Extensões',
  capture: 'Gravadores Virtuais',
  hardware: 'Sensores Físicos',
  tracking: 'Proxy / Rede',
  crypto: 'Criptografia E2EE',
};

function formatDateTimeBr(ts: number): string {
  return new Date(ts).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatTimeBr(ts: number): string {
  return new Date(ts).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function AdminDashboard({ onBackHome, onOpenRoom, onLogout }: AdminDashboardProps) {
  const [data, setData] = useState<AdminDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [riskFilter, setRiskFilter] = useState<'all' | 'safe' | 'attention' | 'high'>('all');
  const [selectedRecord, setSelectedRecord] = useState<AdminDeviceRecord | null>(null);
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const res = await fetchAdminAudit();
      setData(res);
      setSelectedRecord((prev) =>
        prev ? res.records.find((r) => r.id === prev.id) || prev : null
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível carregar o painel.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
    const interval = window.setInterval(loadData, 10000);
    return () => window.clearInterval(interval);
  }, [loadData]);

  const handleQuickCreateRoom = async () => {
    setCreatingRoom(true);
    try {
      const room = await createRoom(false);
      onOpenRoom(room.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar sala.');
    } finally {
      setCreatingRoom(false);
    }
  };

  const handleExportReport = () => {
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `auditoria-aparelhos-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleClearLog = async () => {
    try {
      await clearAdminAudit();
      setSelectedRecord(null);
      setConfirmClear(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao limpar registros.');
    }
  };

  const records = data?.records || [];

  // Aggregate real metrics for charts
  const stats = useMemo(() => {
    const total = records.length;
    const safe = records.filter((r) => r.audit.riskLevel === 'safe' && r.liveAlertCount === 0).length;
    const high = records.filter((r) => r.audit.riskLevel === 'high' || r.liveAlertCount > 0).length;
    const attention = Math.max(0, total - safe - high);
    const deepVerified = records.filter((r) => r.audit.deepScanCompleted).length;
    const totalAlerts = records.reduce((acc, r) => acc + r.liveAlertCount + r.audit.alertCount, 0);

    // Per-category check breakdown across all scanned devices
    const categories: SecurityCheckCategory[] = ['clone', 'malware', 'capture', 'hardware', 'tracking', 'crypto'];
    const byCategory = categories.map((cat) => {
      let pass = 0;
      let warn = 0;
      let alert = 0;
      for (const rec of records) {
        for (const chk of rec.audit.checks) {
          if (chk.category !== cat) continue;
          if (chk.status === 'pass') pass += 1;
          else if (chk.status === 'warn') warn += 1;
          else alert += 1;
        }
      }
      const sum = pass + warn + alert;
      return { category: cat, label: CATEGORY_LABELS[cat], pass, warn, alert, sum };
    });

    // Recent device-by-device integrity bars (up to 12 most recent connections)
    const timeline = [...records]
      .slice(0, 12)
      .reverse()
      .map((rec) => {
        const totalChecks = Math.max(1, rec.audit.checks.length);
        const passPct = Math.round((rec.audit.passedCount / totalChecks) * 100);
        return {
          id: rec.id,
          label: rec.participantName.slice(0, 12),
          passPct,
          riskLevel: rec.liveAlertCount > 0 ? 'high' : rec.audit.riskLevel,
          passed: rec.audit.passedCount,
          totalChecks,
          record: rec,
        };
      });

    return { total, safe, attention, high, deepVerified, totalAlerts, byCategory, timeline };
  }, [records]);

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      const effectiveRisk = r.liveAlertCount > 0 ? 'high' : r.audit.riskLevel;
      if (riskFilter !== 'all' && effectiveRisk !== riskFilter) return false;
      if (!q) return true;
      return (
        r.participantName.toLowerCase().includes(q) ||
        r.roomId.toLowerCase().includes(q) ||
        r.audit.deviceSummary.toLowerCase().includes(q) ||
        r.audit.fingerprintHash.toLowerCase().includes(q) ||
        r.audit.serverObservedNetworkId.toLowerCase().includes(q)
      );
    });
  }, [records, search, riskFilter]);

  // Donut SVG geometry
  const donutRadius = 54;
  const donutCirc = 2 * Math.PI * donutRadius;
  const safeArc = stats.total > 0 ? (stats.safe / stats.total) * donutCirc : 0;
  const warnArc = stats.total > 0 ? (stats.attention / stats.total) * donutCirc : 0;
  const highArc = stats.total > 0 ? (stats.high / stats.total) * donutCirc : 0;

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      {/* Top Bar */}
      <header className="w-full border-b border-slate-800/80 bg-[#0B0F17] sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackHome}
              className="p-2 -ml-2 text-slate-400 hover:text-slate-100 rounded-lg transition-colors cursor-pointer shrink-0"
              aria-label="Voltar ao início"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <BrandMark compact />
            <span className="text-slate-700 hidden sm:inline" aria-hidden="true">
              /
            </span>
            <span className="text-sm font-medium text-slate-300 hidden sm:inline truncate">
              Painel Administrativo de Auditoria
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadData}
              className="px-3 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Atualizar</span>
            </button>
            <button
              type="button"
              onClick={handleExportReport}
              disabled={records.length === 0}
              className="px-3 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Exportar</span>
            </button>
            <button
              type="button"
              onClick={handleQuickCreateRoom}
              disabled={creatingRoom}
              className="px-3.5 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Nova reunião
            </button>
            {onLogout && (
              <button
                type="button"
                onClick={onLogout}
                title="Sair do modo administrador"
                className="p-2 text-slate-400 hover:text-slate-100 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
                aria-label="Sair do modo administrador"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-8">
        {error && (
          <div role="alert" className="p-4 rounded-xl bg-red-950/60 border border-red-500/50 text-sm text-red-200">
            {error}
          </div>
        )}

        {/* KPI Summary Strip */}
        <section className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          <div className="bg-[#121826] border border-slate-800 rounded-xl p-4 space-y-1">
            <div className="text-xs text-slate-400">Aparelhos auditados</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-100">{stats.total}</div>
            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
              {stats.deepVerified} inspeções profundas
            </div>
          </div>

          <div className="bg-[#121826] border border-slate-800 rounded-xl p-4 space-y-1">
            <div className="text-xs text-slate-400">Íntegros (sem anomalias)</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-emerald-400">{stats.safe}</div>
            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
              {stats.total > 0 ? `${Math.round((stats.safe / stats.total) * 100)}% do total` : '0%'}
            </div>
          </div>

          <div className="bg-[#121826] border border-slate-800 rounded-xl p-4 space-y-1">
            <div className="text-xs text-slate-400">Pontos de atenção</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-amber-400">{stats.attention}</div>
            <div className="text-[11px] text-slate-500">Extensões, VM ou parcial</div>
          </div>

          <div className="bg-[#121826] border border-slate-800 rounded-xl p-4 space-y-1">
            <div className="text-xs text-slate-400">Risco / Infiltração</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-red-400">{stats.high}</div>
            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
              {stats.totalAlerts} alertas registrados
            </div>
          </div>

          <div className="col-span-2 lg:col-span-1 bg-[#121826] border border-slate-800 rounded-xl p-4 space-y-1">
            <div className="text-xs text-slate-400">Salas ativas agora</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-blue-400">
              {data?.activeRoomsCount ?? 0}
            </div>
            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
              {data?.activeParticipantsCount ?? 0} online no momento
            </div>
          </div>
        </section>

        {/* Charts Grid */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Chart 1: Integrity Distribution Donut */}
          <div className="lg:col-span-4 bg-[#121826] border border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-5">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Integridade dos aparelhos</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Classificação geral após inspeção de hardware, rede e APIs
              </p>
            </div>

            <div className="flex items-center justify-center py-2">
              <div className="relative w-36 h-36 flex items-center justify-center">
                <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90">
                  <circle cx="70" cy="70" r={donutRadius} fill="none" stroke="#1E293B" strokeWidth="14" />
                  {stats.total > 0 && (
                    <>
                      <circle
                        cx="70"
                        cy="70"
                        r={donutRadius}
                        fill="none"
                        stroke="#10B981"
                        strokeWidth="14"
                        strokeDasharray={`${safeArc} ${donutCirc}`}
                        strokeDashoffset={0}
                      />
                      <circle
                        cx="70"
                        cy="70"
                        r={donutRadius}
                        fill="none"
                        stroke="#F59E0B"
                        strokeWidth="14"
                        strokeDasharray={`${warnArc} ${donutCirc}`}
                        strokeDashoffset={-safeArc}
                      />
                      <circle
                        cx="70"
                        cy="70"
                        r={donutRadius}
                        fill="none"
                        stroke="#EF4444"
                        strokeWidth="14"
                        strokeDasharray={`${highArc} ${donutCirc}`}
                        strokeDashoffset={-(safeArc + warnArc)}
                      />
                    </>
                  )}
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="text-2xl font-bold font-mono tabular-nums text-slate-100">
                    {stats.total > 0 ? `${Math.round((stats.safe / stats.total) * 100)}%` : '--'}
                  </span>
                  <span className="text-[11px] text-slate-400">Íntegros</span>
                </div>
              </div>
            </div>

            <div className="space-y-2 border-t border-slate-800/80 pt-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-emerald-400 font-medium">Íntegros</span>
                <span className="font-mono tabular-nums text-slate-200">{stats.safe}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-amber-400 font-medium">Atenção</span>
                <span className="font-mono tabular-nums text-slate-200">{stats.attention}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-red-400 font-medium">Risco / Alerta</span>
                <span className="font-mono tabular-nums text-slate-200">{stats.high}</span>
              </div>
            </div>
          </div>

          {/* Chart 2: 6-Category Verification Breakdown Stacked Bars */}
          <div className="lg:col-span-4 bg-[#121826] border border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Verificações por vetor de risco</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Proporção de aprovação, atenção e alerta em cada camada
              </p>
            </div>

            <div className="space-y-3.5 my-auto">
              {stats.byCategory.map((row) => {
                const passW = row.sum > 0 ? (row.pass / row.sum) * 100 : 0;
                const warnW = row.sum > 0 ? (row.warn / row.sum) * 100 : 0;
                const alertW = row.sum > 0 ? (row.alert / row.sum) * 100 : 0;
                return (
                  <div key={row.category} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300">{row.label}</span>
                      <span className="font-mono tabular-nums text-[11px] text-slate-400">
                        {row.pass} OK · {row.warn} At · {row.alert} Al
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded bg-slate-800/90 overflow-hidden flex">
                      {row.sum > 0 && (
                        <>
                          <div style={{ width: `${passW}%` }} className="bg-emerald-500 h-full" />
                          <div style={{ width: `${warnW}%` }} className="bg-amber-500 h-full" />
                          <div style={{ width: `${alertW}%` }} className="bg-red-500 h-full" />
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="text-[11px] text-slate-500 border-t border-slate-800/80 pt-3">
              OK = Íntegro · At = Atenção · Al = Alerta crítico
            </div>
          </div>

          {/* Chart 3: Device-by-Device Integrity Score Chart */}
          <div className="lg:col-span-4 bg-[#121826] border border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Histórico por aparelho conectado</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Clique em uma barra para abrir o laudo técnico completo
              </p>
            </div>

            {stats.timeline.length === 0 ? (
              <div className="flex-1 flex items-center justify-center text-xs text-slate-500 py-10">
                Aguardando primeira conexão para gerar o gráfico.
              </div>
            ) : (
              <div className="flex-1 flex items-end gap-2 pt-4 pb-1 min-h-[170px]">
                {stats.timeline.map((bar) => (
                  <button
                    key={bar.id}
                    type="button"
                    onClick={() => setSelectedRecord(bar.record)}
                    title={`${bar.record.participantName}: ${bar.passed}/${bar.totalChecks} verificações OK`}
                    className="flex-1 min-w-0 flex flex-col items-center gap-1.5 group cursor-pointer"
                  >
                    <span className="text-[10px] font-mono tabular-nums text-slate-400 group-hover:text-slate-100">
                      {bar.passPct}%
                    </span>
                    <div className="w-full h-28 bg-slate-800/60 rounded-t-md flex items-end overflow-hidden">
                      <div
                        style={{ height: `${Math.max(12, bar.passPct)}%` }}
                        className={`w-full rounded-t-md transition-opacity group-hover:opacity-90 ${
                          bar.riskLevel === 'high'
                            ? 'bg-red-500'
                            : bar.riskLevel === 'attention'
                              ? 'bg-amber-500'
                              : 'bg-emerald-500'
                        }`}
                      />
                    </div>
                    <span className="text-[10px] text-slate-400 truncate w-full text-center">
                      {bar.label}
                    </span>
                  </button>
                ))}
              </div>
            )}

            <div className="text-[11px] text-slate-500 border-t border-slate-800/80 pt-3">
              Últimos {stats.timeline.length} dispositivos verificados
            </div>
          </div>
        </section>

        {/* Detailed Device Audit Table */}
        <section className="bg-[#121826] border border-slate-800 rounded-xl overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-100">
                Dispositivos conectados e verificações individuais
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Inspeção aprofundada disparada automaticamente após liberação das permissões de acesso.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar nome, sala, ID..."
                  className="pl-8 pr-3 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded-lg text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 w-48 sm:w-56"
                />
              </div>

              <div className="inline-flex items-center gap-1 p-1 bg-[#0B0F17] rounded-lg border border-slate-800">
                {(
                  [
                    ['all', 'Todos'],
                    ['safe', 'Íntegros'],
                    ['attention', 'Atenção'],
                    ['high', 'Risco'],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setRiskFilter(val)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      riskFilter === val
                        ? 'bg-slate-800 text-slate-100'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {records.length > 0 &&
                (confirmClear ? (
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={handleClearLog}
                      className="px-2.5 py-1.5 bg-red-600 hover:bg-red-500 text-white text-xs font-medium rounded-lg cursor-pointer"
                    >
                      Confirmar limpeza
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClear(false)}
                      className="px-2 py-1.5 bg-slate-800 text-slate-300 text-xs rounded-lg cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClear(true)}
                    title="Limpar histórico de auditoria"
                    className="p-2 text-slate-400 hover:text-red-400 rounded-lg transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                ))}
            </div>
          </div>

          {filteredRecords.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <p className="text-sm text-slate-300 font-medium">
                {records.length === 0
                  ? 'Nenhum aparelho auditado ainda.'
                  : 'Nenhum aparelho corresponde ao filtro atual.'}
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Assim que alguém abrir um link de reunião e aceitar as permissões de câmera/microfone, o laudo
                completo de 10 pontos aparecerá aqui em tempo real.
              </p>
              {records.length === 0 && (
                <button
                  type="button"
                  onClick={handleQuickCreateRoom}
                  className="mt-2 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Criar primeira reunião
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                    <th className="py-3 px-4">Participante</th>
                    <th className="py-3 px-4">Aparelho e Rede</th>
                    <th className="py-3 px-4">Assinatura</th>
                    <th className="py-3 px-4">Inspeção</th>
                    <th className="py-3 px-4">Verificações</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Horário</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-xs">
                  {filteredRecords.map((rec) => {
                    const effectiveRisk = rec.liveAlertCount > 0 ? 'high' : rec.audit.riskLevel;
                    const totalChecks = rec.audit.checks.length || 10;
                    return (
                      <tr
                        key={rec.id}
                        onClick={() => setSelectedRecord(rec)}
                        className="hover:bg-slate-800/40 transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-100">{rec.participantName}</div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            Sala {rec.roomId.slice(0, 12)} · {rec.stage === 'in_call' ? 'Entrou na sala' : 'Pré-entrada'}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="inline-flex items-center gap-1.5 text-slate-200">
                            {rec.audit.isMobile ? (
                              <Smartphone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            ) : (
                              <Monitor className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            )}
                            <span>{rec.audit.deviceSummary}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {rec.audit.serverObservedNetworkId}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-300">
                          #{rec.audit.fingerprintHash.slice(0, 8)}
                        </td>
                        <td className="py-3 px-4">
                          <span className={rec.audit.deepScanCompleted ? 'text-blue-400' : 'text-slate-400'}>
                            {rec.audit.deepScanCompleted ? 'Profunda (c/ permissões)' : 'Preliminar'}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-200">
                          {rec.audit.passedCount}/{totalChecks} OK
                          {rec.liveAlertCount > 0 && (
                            <span className="ml-2 text-red-400">· {rec.liveAlertCount} alertas</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          {effectiveRisk === 'high' ? (
                            <span className="inline-flex items-center gap-1.5 text-red-400 font-medium whitespace-nowrap">
                              <ShieldAlert className="w-3.5 h-3.5" />
                              Risco / Alerta
                            </span>
                          ) : effectiveRisk === 'attention' ? (
                            <span className="inline-flex items-center gap-1.5 text-amber-400 font-medium whitespace-nowrap">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              Atenção
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium whitespace-nowrap">
                              <ShieldCheck className="w-3.5 h-3.5" />
                              Íntegro
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-400 whitespace-nowrap">
                          {formatDateTimeBr(rec.lastSeenAt)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Honest technical scope note for Admin */}
        <p className="text-[11px] text-slate-500 leading-relaxed">
          Escopo técnico da inspeção: o navegador verifica assinatura de hardware/GPU, clonagem de sessão,
          automação/acesso remoto, hooks maliciosos em APIs de mídia/rede, extensões e scripts injetados no DOM,
          Service Workers ocultos, drivers virtuais de captura/áudio (após permissão), integridade dos sensores e
          cabeçalhos de proxy. Ameaças no kernel fora do navegador exigem software antivírus/EDR nativo no aparelho.
        </p>
      </main>

      {/* Slide-over Full Forensic Device Report Drawer */}
      {selectedRecord && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex justify-end"
          onClick={() => setSelectedRecord(null)}
        >
          <div
            className="w-full max-w-xl h-full bg-[#121826] border-l border-slate-800 flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 h-16 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-100 truncate">
                  Laudo do Aparelho — {selectedRecord.participantName}
                </h3>
                <p className="text-[11px] text-slate-400 font-mono truncate">
                  #{selectedRecord.audit.fingerprintHash} · {selectedRecord.audit.serverObservedNetworkId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRecord(null)}
                aria-label="Fechar laudo"
                className="p-1.5 text-slate-400 hover:text-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-6">
              {/* Hardware Summary */}
              <div className="grid grid-cols-2 gap-3 text-xs border-b border-slate-800 pb-5">
                <div>
                  <div className="text-slate-500">Sistema / Navegador</div>
                  <div className="text-slate-200 font-medium mt-0.5">{selectedRecord.audit.deviceSummary}</div>
                </div>
                <div>
                  <div className="text-slate-500">GPU / Renderizador</div>
                  <div className="text-slate-200 font-mono text-[11px] mt-0.5 break-words">
                    {selectedRecord.audit.gpuRenderer || 'Não exposto'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Nível de inspeção</div>
                  <div className="text-slate-200 mt-0.5">
                    {selectedRecord.audit.deepScanCompleted
                      ? 'Profunda (permissões liberadas)'
                      : 'Preliminar (antes das permissões)'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Sala acessada</div>
                  <div className="text-slate-200 font-mono text-[11px] mt-0.5">{selectedRecord.roomId}</div>
                </div>
              </div>

              {/* 10-Point Diagnostic Checklist */}
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-slate-200">
                  Verificações executadas ({selectedRecord.audit.checks.length})
                </h4>
                <div className="divide-y divide-slate-800/80 border-t border-b border-slate-800/80">
                  {selectedRecord.audit.checks.map((chk) => (
                    <div key={chk.id} className="py-3 flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-xs font-medium text-slate-200">{chk.label}</div>
                        <div className="text-xs text-slate-400 leading-snug">{chk.detail}</div>
                      </div>
                      <span
                        className={`shrink-0 inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap ${
                          chk.status === 'pass'
                            ? 'text-emerald-400'
                            : chk.status === 'warn'
                              ? 'text-amber-400'
                              : 'text-red-400'
                        }`}
                      >
                        {chk.status === 'pass' ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : chk.status === 'warn' ? (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        ) : (
                          <ShieldAlert className="w-3.5 h-3.5" />
                        )}
                        {chk.status === 'pass' ? 'OK' : chk.status === 'warn' ? 'Atenção' : 'Alerta'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Live In-Call Capture / Security Alerts */}
              {selectedRecord.liveAlerts.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-red-400">
                    Alertas em tempo real durante a chamada ({selectedRecord.liveAlerts.length})
                  </h4>
                  <div className="divide-y divide-slate-800/80 border-t border-b border-slate-800/80">
                    {selectedRecord.liveAlerts.map((al, i) => (
                      <div key={i} className="py-2.5 space-y-0.5 text-xs">
                        <div className={al.severity === 'critical' ? 'text-red-400 font-medium' : 'text-amber-400 font-medium'}>
                          {al.message}
                        </div>
                        {al.detail && <div className="text-[11px] text-slate-400">{al.detail}</div>}
                        <div className="text-[10px] font-mono text-slate-500">{formatTimeBr(al.timestamp)}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
