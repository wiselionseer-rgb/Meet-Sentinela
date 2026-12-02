import React, { useRef, useState } from 'react';
import { ArrowRight, BarChart3, KeyRound, Lock, Plus, Video } from 'lucide-react';
import { createRoom, loginTeam, setupInitialPassword, type SessionStatus } from '../lib/api';
import { BrandMark } from './BrandMark';

interface HomePageProps {
  session: SessionStatus;
  onSessionChange: () => Promise<void>;
  onOpenRoom: (roomId: string) => void;
  onOpenAdmin: () => void;
}

export function HomePage({ session, onSessionChange, onOpenRoom, onOpenAdmin }: HomePageProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [joinInput, setJoinInput] = useState('');
  const [lockOnCreate, setLockOnCreate] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAdminLogin, setShowAdminLogin] = useState(session.needsSetup);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  const openAccessForm = () => {
    setShowAdminLogin(true);
    window.setTimeout(() => {
      passwordInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      passwordInputRef.current?.focus();
    }, 60);
  };

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.trim().length < 6) {
      setError('Defina uma senha com pelo menos 6 caracteres.');
      return;
    }
    if (password !== confirmPassword) {
      setError('As senhas digitadas não coincidem.');
      return;
    }
    setLoading(true);
    try {
      await setupInitialPassword(password);
      setPassword('');
      setConfirmPassword('');
      await onSessionChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar a senha.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await loginTeam(password);
      setPassword('');
      await onSessionChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Senha incorreta.');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateRoom = async () => {
    setError(null);
    setLoading(true);
    try {
      const room = await createRoom(lockOnCreate);
      onOpenRoom(room.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível criar a reunião.');
    } finally {
      setLoading(false);
    }
  };

  const handleJoinExisting = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleaned = joinInput.trim();
    if (!cleaned) return;
    const match = cleaned.match(/\/r\/([a-z2-9-]+)$/i);
    const roomId = match ? match[1].toLowerCase() : cleaned.toLowerCase();
    onOpenRoom(roomId);
  };

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      {/* Clean Friendly 3-Zone Top Bar */}
      <header className="w-full border-b border-slate-800/80 bg-[#0B0F17]/95 backdrop-blur-sm">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
          <a href="/" onClick={(e) => e.preventDefault()} className="whitespace-nowrap shrink-0">
            <BrandMark />
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm text-slate-400">
            <a href="#como-funciona" className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
              Como funciona
            </a>
            <a href="#recursos" className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
              Recursos
            </a>
            <a href="#dispositivos" className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
              Celular e computador
            </a>
            {session.authenticated && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="text-blue-400 hover:text-blue-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Painel Admin
              </button>
            )}
          </nav>

          <div className="shrink-0">
            {session.authenticated ? (
              <button
                type="button"
                onClick={handleCreateRoom}
                disabled={loading}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Nova reunião
              </button>
            ) : (
              <button
                type="button"
                onClick={openAccessForm}
                className="px-4 py-2 text-sm font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-2 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                Área da equipe
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Friendly Split Layout */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-12 lg:py-16 grid grid-cols-1 md:grid-cols-12 gap-10 lg:gap-14 items-start">
        {/* Right on desktop, First on narrow/mobile: Clean Meeting Action Card */}
        <section className="order-first md:order-last md:col-span-5">
          <div className="bg-[#121826] border border-slate-800 rounded-xl p-6 sm:p-7 space-y-6">
            {session.authenticated ? (
              <div className="space-y-5">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-blue-400 text-sm font-medium">
                    <Video className="w-4 h-4" />
                    Área da equipe
                  </div>
                  <h2 className="text-xl font-semibold text-slate-100">
                    Iniciar uma nova reunião
                  </h2>
                  <p className="text-sm text-slate-400">
                    Gere um link instantâneo para compartilhar com seus convidados. Sem precisar baixar aplicativos.
                  </p>
                </div>

                <label className="flex items-start gap-3 py-1 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={lockOnCreate}
                    onChange={(e) => setLockOnCreate(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-[#0B0F17] text-blue-600 focus:ring-blue-500"
                  />
                  <span className="text-sm text-slate-300 leading-snug">
                    Aprovar manualmente quem solicita entrada na sala
                  </span>
                </label>

                {error && (
                  <p role="alert" className="text-sm text-red-400">
                    {error}
                  </p>
                )}

                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={handleCreateRoom}
                    disabled={loading}
                    className="w-full py-3 px-4 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-medium text-sm rounded-lg transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    {loading ? 'Criando sala...' : 'Nova reunião'}
                  </button>

                  <button
                    type="button"
                    onClick={onOpenAdmin}
                    className="w-full py-2.5 px-4 bg-[#0B0F17] hover:bg-slate-800 border border-slate-700/80 text-slate-200 font-medium text-sm rounded-lg transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <BarChart3 className="w-4 h-4 text-blue-400" />
                    Abrir Painel Administrativo
                  </button>
                </div>
              </div>
            ) : showAdminLogin || session.needsSetup ? (
              session.needsSetup ? (
                <form onSubmit={handleSetup} className="space-y-5">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-blue-400 text-sm font-medium">
                      <KeyRound className="w-4 h-4" />
                      Primeiro acesso
                    </div>
                    <h2 className="text-xl font-semibold text-slate-100">
                      Defina a senha da equipe
                    </h2>
                    <p className="text-sm text-slate-400">
                      Crie a senha administrativa para criar salas e acessar o painel de controle.
                    </p>
                  </div>

                  <div className="space-y-3">
                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-slate-300">Senha da equipe</span>
                      <input
                        ref={passwordInputRef}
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
                    {loading ? 'Salvando...' : 'Salvar e acessar'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleLogin} className="space-y-5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <h2 className="text-xl font-semibold text-slate-100">Acesso da equipe</h2>
                      <p className="text-sm text-slate-400">
                        Entre com sua senha para criar novas reuniões ou abrir o painel administrativo.
                      </p>
                    </div>
                  </div>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-300">Senha da equipe</span>
                    <input
                      ref={passwordInputRef}
                      autoFocus
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Digite a senha"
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

                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={loading}
                      className="flex-1 py-2.5 px-4 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-medium text-sm rounded-lg transition-colors cursor-pointer"
                    >
                      {loading ? 'Entrando...' : 'Entrar'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAdminLogin(false);
                        setError(null);
                      }}
                      className="py-2.5 px-3.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm rounded-lg transition-colors cursor-pointer"
                    >
                      Voltar
                    </button>
                  </div>
                </form>
              )
            ) : (
              <div className="space-y-5">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-blue-400 text-sm font-medium">
                    <Video className="w-4 h-4" />
                    Participar de uma reunião
                  </div>
                  <h2 className="text-xl font-semibold text-slate-100">
                    Entre com seu convite
                  </h2>
                  <p className="text-sm text-slate-400">
                    Cole o link ou código enviado pelo organizador para entrar direto pelo navegador.
                  </p>
                </div>

                <form onSubmit={handleJoinExisting} className="space-y-3">
                  <input
                    type="text"
                    value={joinInput}
                    onChange={(e) => setJoinInput(e.target.value)}
                    placeholder="Cole o link ou código da reunião"
                    className="w-full px-3.5 py-2.5 bg-[#0B0F17] border border-slate-700/80 rounded-lg text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 font-mono"
                  />
                  <button
                    type="submit"
                    disabled={!joinInput.trim()}
                    className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-medium text-sm rounded-lg transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    Entrar na sala
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>

                <div className="pt-4 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
                  <span>Organizador ou equipe?</span>
                  <button
                    type="button"
                    onClick={openAccessForm}
                    className="text-blue-400 hover:text-blue-300 font-medium cursor-pointer"
                  >
                    Acessar painel e criar salas
                  </button>
                </div>
              </div>
            )}

            {/* Join existing link quick box when authenticated or on login view */}
            {(session.authenticated || showAdminLogin || session.needsSetup) && (
              <div className="pt-5 border-t border-slate-800 space-y-3">
                <p className="text-xs font-medium text-slate-400">
                  Entrar em uma sala existente
                </p>
                <form onSubmit={handleJoinExisting} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={joinInput}
                    onChange={(e) => setJoinInput(e.target.value)}
                    placeholder="Cole o link ou código da sala"
                    className="flex-1 min-w-0 px-3.5 py-2 bg-[#0B0F17] border border-slate-700/80 rounded-lg text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 font-mono"
                  />
                  <button
                    type="submit"
                    className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-medium rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Abrir
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              </div>
            )}
          </div>
        </section>

        {/* Left on desktop: Warm, Friendly Everyday Video Calling Presentation (Zero security jargon!) */}
        <section className="md:col-span-7 space-y-8">
          <div className="space-y-4">
            <p className="text-xs font-medium text-blue-400 tracking-wide">
              Videochamadas no navegador · Sem cadastro · Celular e computador
            </p>
            <h1 className="text-3xl sm:text-4xl lg:text-[2.75rem] font-bold tracking-tight text-slate-50 leading-[1.15] [text-wrap:balance]">
              Reuniões em vídeo leves, claras e sem complicação.
            </h1>
            <p className="text-base text-slate-400 leading-relaxed max-w-2xl">
              Converse com sua equipe e convidados em segundos. Basta abrir o link no celular ou no computador,
              ajustar sua câmera e começar a reunião com áudio nítido, chat integrado e quadro para anotações ao vivo.
            </p>
          </div>

          <div id="como-funciona" className="divide-y divide-slate-800/80 border-t border-b border-slate-800/80">
            <div id="recursos" className="py-4 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4">
              <div className="sm:col-span-4 text-sm font-semibold text-slate-200">
                01. Entrada em um clique
              </div>
              <p className="sm:col-span-8 text-sm text-slate-400 leading-relaxed">
                Seus convidados não precisam criar conta nem instalar nenhum aplicativo. Basta digitar o nome e
                participar direto pelo navegador.
              </p>
            </div>

            <div className="py-4 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4">
              <div className="sm:col-span-4 text-sm font-semibold text-slate-200">
                02. Vídeo nítido e desfoque
              </div>
              <p className="sm:col-span-8 text-sm text-slate-400 leading-relaxed">
                Ajuste microfone e câmera antes de entrar, ative o desfoque de fundo e compartilhe sua tela com
                destaque automático durante apresentações.
              </p>
            </div>

            <div className="py-4 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4">
              <div className="sm:col-span-4 text-sm font-semibold text-slate-200">
                03. Quadro colaborativo e chat
              </div>
              <p className="sm:col-span-8 text-sm text-slate-400 leading-relaxed">
                Desenhe ideias em conjunto no quadro ao vivo salvo por sala e troque mensagens rápidas durante a
                conversa sem sair da tela de vídeo.
              </p>
            </div>

            <div id="dispositivos" className="py-4 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4">
              <div className="sm:col-span-4 text-sm font-semibold text-slate-200">
                04. Feito para celular também
              </div>
              <p className="sm:col-span-8 text-sm text-slate-400 leading-relaxed">
                Alterne entre câmera frontal e traseira com um toque, use o modo de volume reforçado para ambientes
                barulhentos e reconecte automaticamente se o sinal oscilar.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-800/60 py-5 px-6">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>Sentinela Meet · Reuniões online no navegador</span>
          <span>Compatível com Chrome, Safari, Edge e Firefox</span>
        </div>
      </footer>
    </div>
  );
}
