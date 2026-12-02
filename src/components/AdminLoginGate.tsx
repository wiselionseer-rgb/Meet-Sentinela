import React, { useState } from 'react';
import { ArrowLeft, KeyRound, Lock, ShieldAlert } from 'lucide-react';
import { loginAdmin, setupInitialAdminPassword, type SessionStatus } from '../lib/api';
import { BrandMark } from './BrandMark';

interface AdminLoginGateProps {
  session: SessionStatus;
  onAdminAuthenticated: () => Promise<void>;
  onBackHome: () => void;
}

export function AdminLoginGate({ session, onAdminAuthenticated, onBackHome }: AdminLoginGateProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAdminSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.trim().length < 6) {
      setError('Defina uma senha de administrador com pelo menos 6 caracteres.');
      return;
    }
    if (password !== confirmPassword) {
      setError('As senhas digitadas não coincidem.');
      return;
    }
    setLoading(true);
    try {
      await setupInitialAdminPassword(password);
      setPassword('');
      setConfirmPassword('');
      await onAdminAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível definir a senha de administrador.');
    } finally {
      setLoading(false);
    }
  };

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await loginAdmin(password);
      setPassword('');
      await onAdminAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Senha de administrador incorreta.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      <header className="w-full border-b border-slate-800/80 bg-[#0B0F17]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <button type="button" onClick={onBackHome} className="cursor-pointer">
            <BrandMark compact />
          </button>
          <button
            type="button"
            onClick={onBackHome}
            className="px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-slate-100 bg-slate-800 hover:bg-slate-700 rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Voltar ao início
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="max-w-md w-full bg-[#121826] border border-slate-800 rounded-xl p-6 sm:p-8 space-y-6">
          {session.authenticated && session.role === 'user' && (
            <div className="p-3.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                Sua conta de usuário ({session.userName}) não possui permissão para esta área. Entre com a{' '}
                <strong>senha exclusiva de administrador</strong>.
              </span>
            </div>
          )}

          {session.needsAdminSetup ? (
            <form onSubmit={handleAdminSetup} className="space-y-5">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-blue-400 text-sm font-medium">
                  <KeyRound className="w-4 h-4" />
                  Configuração inicial do administrador
                </div>
                <h1 className="text-xl font-semibold text-slate-100">Defina a senha de administrador</h1>
                <p className="text-sm text-slate-400">
                  Esta senha protege exclusivamente o Painel Administrativo de auditorias. Contas criadas por novos
                  usuários nunca terão acesso a esta área.
                </p>
              </div>

              <div className="space-y-3">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-300">Senha de administrador</span>
                  <input
                    autoFocus
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Mínimo de 6 caracteres"
                    autoComplete="new-password"
                    required
                    className="w-full px-3.5 py-2.5 bg-[#0B0F17] border border-slate-700/80 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-300">Confirmar senha</span>
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Digite novamente"
                    autoComplete="new-password"
                    required
                    className="w-full px-3.5 py-2.5 bg-[#0B0F17] border border-slate-700/80 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                  />
                </label>
              </div>

              {error && (
                <p role="alert" className="text-sm text-red-400">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-medium text-sm rounded-lg transition-colors cursor-pointer"
              >
                {loading ? 'Salvando...' : 'Definir senha e abrir painel'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleAdminLogin} className="space-y-5">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-blue-400 text-sm font-medium">
                  <Lock className="w-4 h-4" />
                  Área restrita
                </div>
                <h1 className="text-xl font-semibold text-slate-100">Login do Administrador</h1>
                <p className="text-sm text-slate-400">
                  Informe a senha de administrador para acessar os gráficos e relatórios de verificação de aparelhos.
                </p>
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-300">Senha de administrador</span>
                <input
                  autoFocus
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Digite a senha do administrador"
                  autoComplete="current-password"
                  required
                  className="w-full px-3.5 py-2.5 bg-[#0B0F17] border border-slate-700/80 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                />
              </label>

              {error && (
                <p role="alert" className="text-sm text-red-400">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-medium text-sm rounded-lg transition-colors cursor-pointer"
              >
                {loading ? 'Verificando...' : 'Entrar no Painel Administrativo'}
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
