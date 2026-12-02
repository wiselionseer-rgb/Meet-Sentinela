import React, { useState } from 'react';
import { ArrowRight, KeyRound, Lock, Plus, ShieldCheck } from 'lucide-react';
import { createRoom, loginTeam, setupInitialPassword, type SessionStatus } from '../lib/api';
import { BrandMark } from './BrandMark';

interface HomePageProps {
  session: SessionStatus;
  onSessionChange: () => Promise<void>;
  onOpenRoom: (roomId: string) => void;
}

export function HomePage({ session, onSessionChange, onOpenRoom }: HomePageProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [joinInput, setJoinInput] = useState('');
  const [lockOnCreate, setLockOnCreate] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const passwordInputRef = React.useRef<HTMLInputElement | null>(null);

  const focusAccessCard = () => {
    passwordInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    passwordInputRef.current?.focus();
  };

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      {/* Top Bar Contract: 3 clean single-line zones */}
      <header className="w-full border-b border-slate-800/80 bg-[#0B0F17]/95 backdrop-blur-sm">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
          <a href="/" onClick={(e) => e.preventDefault()} className="whitespace-nowrap shrink-0">
            <BrandMark />
          </a>

          <nav className="hidden lg:flex items-center gap-6 text-sm text-slate-400">
            <a href="#criptografia" className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
              Criptografia
            </a>
            <a href="#integridade" className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
              Verificação do aparelho
            </a>
            <a href="#captura" className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
              Alerta de captura
            </a>
            <a href="#colaboracao" className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
              Quadro ao vivo
            </a>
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
                onClick={focusAccessCard}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-2 cursor-pointer"
              >
                <Lock className="w-4 h-4" />
                {session.needsSetup ? 'Configurar acesso' : 'Acessar e criar sala'}
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Split Workspace — Action panel prioritized above the fold on all widths */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-10 lg:py-16 grid grid-cols-1 md:grid-cols-12 gap-8 lg:gap-14 items-start">
        {/* Action Panel: First on mobile/split-pane, right column on desktop */}
        <section className="order-first md:order-last md:col-span-5">
          <div className="bg-[#121826] border border-slate-800 rounded-xl p-6 sm:p-7 space-y-6">
            {session.needsSetup ? (
              <form onSubmit={handleSetup} className="space-y-5">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-blue-400 text-sm font-medium">
                    <KeyRound className="w-4 h-4" />
                    Configuração inicial
                  </div>
                  <h2 className="text-xl font-semibold text-slate-100">
                    Defina a senha da equipe
                  </h2>
                  <p className="text-sm text-slate-400 leading-relaxed">
                    Esta senha libera o botão para criar novas reuniões. Convidados entram apenas com o link.
                  </p>
                </div>

                <div className="space-y-3">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-300">Nova senha da equipe</span>
                    <input
                      ref={passwordInputRef}
                      autoFocus
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Mínimo de 6 caracteres"
                      autoComplete="new-password"
                      required
                      className="w-full px-3.5 py-2.5 bg-[#0B0F17] border border-slate-700/80 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 transition-colors"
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
                      className="w-full px-3.5 py-2.5 bg-[#0B0F17] border border-slate-700/80 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 transition-colors"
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
                  {loading ? 'Salvando...' : 'Salvar senha e continuar'}
                </button>
              </form>
            ) : !session.authenticated ? (
              <form onSubmit={handleLogin} className="space-y-5">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-blue-400 text-sm font-medium">
                    <Lock className="w-4 h-4" />
                    Acesso da equipe
                  </div>
                  <h2 className="text-xl font-semibold text-slate-100">
                    Entrar para criar videochamadas
                  </h2>
                  <p className="text-sm text-slate-400">
                    Digite a senha da equipe para liberar o botão <strong className="text-slate-200 font-medium">Nova reunião</strong> e gerar links assinados.
                  </p>
                </div>

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-300">Senha da equipe</span>
                  <input
                    ref={passwordInputRef}
                    autoFocus
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Digite a senha da equipe"
                    autoComplete="current-password"
                    required
                    className="w-full px-3.5 py-2.5 bg-[#0B0F17] border border-slate-700/80 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 transition-colors"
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
                  {loading ? 'Verificando...' : 'Entrar e criar reuniões'}
                </button>
              </form>
            ) : (
              <div className="space-y-5">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-emerald-400 text-sm font-medium">
                    <ShieldCheck className="w-4 h-4" />
                    Sessão autenticada
                  </div>
                  <h2 className="text-xl font-semibold text-slate-100">
                    Criar nova videochamada
                  </h2>
                  <p className="text-sm text-slate-400">
                    O link gerado é assinado por HMAC e nunca expira. Qualquer pessoa com o link passa pela
                    verificação do aparelho antes de entrar.
                  </p>
                </div>

                <label className="flex items-start gap-3 py-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={lockOnCreate}
                    onChange={(e) => setLockOnCreate(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-[#0B0F17] text-blue-600 focus:ring-blue-500"
                  />
                  <span className="text-sm text-slate-300 leading-snug">
                    Exigir aprovação manual do anfitrião para cada convidado entrar
                  </span>
                </label>

                {error && (
                  <p role="alert" className="text-sm text-red-400">
                    {error}
                  </p>
                )}

                <button
                  type="button"
                  onClick={handleCreateRoom}
                  disabled={loading}
                  className="w-full py-3 px-4 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-medium text-sm rounded-lg transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  {loading ? 'Gerando link assinado...' : 'Nova reunião'}
                </button>
              </div>
            )}

            {/* Join existing link divider */}
            <div className="pt-5 border-t border-slate-800 space-y-3">
              <p className="text-xs font-medium text-slate-400">
                Recebeu um link ou código de reunião?
              </p>
              <form onSubmit={handleJoinExisting} className="flex items-center gap-2">
                <input
                  type="text"
                  value={joinInput}
                  onChange={(e) => setJoinInput(e.target.value)}
                  placeholder="Cole o link ou código da sala"
                  className="flex-1 min-w-0 px-3.5 py-2 bg-[#0B0F17] border border-slate-700/80 rounded-lg text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 transition-colors font-mono"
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
          </div>
        </section>

        {/* Left on desktop / Below panel on narrow screens: Overview & Security Capabilities */}
        <section className="md:col-span-7 space-y-8">
          <div className="space-y-4">
            <p className="text-xs font-medium text-blue-400 tracking-wide">
              Reuniões privadas no navegador · Sem cadastro para convidados · Até 8 participantes
            </p>
            <h1 className="text-3xl sm:text-4xl lg:text-[2.6rem] font-bold tracking-tight text-slate-50 leading-[1.15] [text-wrap:balance]">
              Videochamadas criptografadas com auditoria ativa do aparelho.
            </h1>
            <p className="text-base text-slate-400 leading-relaxed max-w-2xl">
              Crie salas com links assinados criptograficamente. Antes de qualquer pessoa entrar, o navegador
              executa uma verificação de integridade contra clonagem de sessão, proxies suspeitos e dispositivos
              virtuais de gravação, com alertas em tempo real durante toda a chamada.
            </p>
          </div>

          <div className="divide-y divide-slate-800/80 border-t border-b border-slate-800/80">
            <div id="criptografia" className="py-4 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4">
              <div className="sm:col-span-4 text-sm font-semibold text-slate-200">
                01. Criptografia Ponta a Ponta
              </div>
              <p className="sm:col-span-8 text-sm text-slate-400 leading-relaxed">
                Troca de chaves ECDH P-256, código de segurança verificável entre participantes, mídia WebRTC
                protegida via DTLS-SRTP e chat criptografado em AES-256-GCM com frase secreta opcional.
              </p>
            </div>

            <div id="integridade" className="py-4 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4">
              <div className="sm:col-span-4 text-sm font-semibold text-slate-200">
                02. Verificação de Aparelho e Clonagem
              </div>
              <p className="sm:col-span-8 text-sm text-slate-400 leading-relaxed">
                Ao abrir o link, o sistema gera a assinatura de hardware do dispositivo, confere se existe outra
                sessão clonada ativa, identifica automação, hooks em APIs de mídia e proxies intermediários.
              </p>
            </div>

            <div id="captura" className="py-4 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4">
              <div className="sm:col-span-4 text-sm font-semibold text-slate-200">
                03. Alerta de Entrada, Print e Gravação
              </div>
              <p className="sm:col-span-8 text-sm text-slate-400 leading-relaxed">
                Aviso sonoro e visual sempre que alguém entrar, detecção imediata de teclas de captura de tela,
                gravadores virtuais (OBS, Loopback), DevTools, marca d’água forense e Escudo de Vídeo em 1 clique.
              </p>
            </div>

            <div id="colaboracao" className="py-4 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4">
              <div className="sm:col-span-4 text-sm font-semibold text-slate-200">
                04. Sala Completa no Navegador
              </div>
              <p className="sm:col-span-8 text-sm text-slate-400 leading-relaxed">
                Compartilhamento de tela com destaque automático, desfoque de fundo, quadro colaborativo salvo por
                sala, troca de câmera no celular, reforço de volume e reconexão automática.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-800/60 py-5 px-6">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>Sentinela Meet · Videochamadas internas privadas</span>
          <span>Mídia criptografada por DTLS-SRTP · Chat e dados em AES-256-GCM</span>
        </div>
      </footer>
    </div>
  );
}
