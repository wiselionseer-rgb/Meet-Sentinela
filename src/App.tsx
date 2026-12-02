import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, RefreshCw, ShieldAlert } from 'lucide-react';
import { fetchSession, logoutSession, validateRoom, type SessionStatus } from './lib/api';
import { HomePage } from './components/HomePage';
import { AdminDashboard } from './components/AdminDashboard';
import { AdminLoginGate } from './components/AdminLoginGate';
import { PreJoinScreen, type PreJoinConfig } from './components/PreJoinScreen';
import { CallRoom } from './components/CallRoom';
import { BrandMark } from './components/BrandMark';

type RouteState =
  | { view: 'home' }
  | { view: 'admin' }
  | { view: 'room'; roomId: string };

function parseRoute(pathname: string, hash = ''): RouteState {
  if (
    pathname === '/admin' ||
    pathname === '/admin/' ||
    hash === '#admin' ||
    hash === '#/admin'
  ) {
    return { view: 'admin' };
  }
  const match = pathname.match(/^\/r\/([^/]+)\/?$/);
  if (match) {
    return { view: 'room', roomId: decodeURIComponent(match[1]) };
  }
  return { view: 'home' };
}

export default function App() {
  const [route, setRoute] = useState<RouteState>(() =>
    parseRoute(window.location.pathname, window.location.hash)
  );
  const [session, setSession] = useState<SessionStatus | null>(null);

  // Room lifecycle state
  const [roomCheckState, setRoomCheckState] = useState<'idle' | 'checking' | 'valid' | 'invalid'>('idle');
  const [roomMeta, setRoomMeta] = useState<{ participantCount: number; locked: boolean }>({
    participantCount: 0,
    locked: false,
  });
  const [joinConfig, setJoinConfig] = useState<PreJoinConfig | null>(null);
  const [leftState, setLeftState] = useState<{ left: boolean; reason?: string }>({ left: false });

  const refreshSession = useCallback(async () => {
    try {
      const s = await fetchSession();
      setSession(s);
    } catch {
      setSession({
        authenticated: false,
        role: null,
        userName: null,
        needsAdminSetup: false,
        envConfigured: false,
      });
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  useEffect(() => {
    const syncRoute = () => {
      setRoute(parseRoute(window.location.pathname, window.location.hash));
      setJoinConfig(null);
      setLeftState({ left: false });
    };
    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
    };
  }, []);

  const navigateHome = useCallback(() => {
    window.history.pushState({}, '', '/');
    setRoute({ view: 'home' });
    setJoinConfig(null);
    setLeftState({ left: false });
    refreshSession();
  }, [refreshSession]);

  const navigateAdmin = useCallback(() => {
    window.history.pushState({}, '', '/admin');
    setRoute({ view: 'admin' });
    setJoinConfig(null);
    setLeftState({ left: false });
  }, []);

  const navigateRoom = useCallback((roomId: string) => {
    window.history.pushState({}, '', `/r/${encodeURIComponent(roomId)}`);
    setRoute({ view: 'room', roomId });
    setJoinConfig(null);
    setLeftState({ left: false });
  }, []);

  useEffect(() => {
    if (route.view !== 'room') {
      setRoomCheckState('idle');
      return;
    }
    let cancelled = false;
    setRoomCheckState('checking');
    validateRoom(route.roomId)
      .then((data) => {
        if (!cancelled) {
          setRoomMeta({ participantCount: data.participantCount, locked: data.locked });
          setRoomCheckState('valid');
        }
      })
      .catch(() => {
        if (!cancelled) setRoomCheckState('invalid');
      });

    return () => {
      cancelled = true;
    };
  }, [route]);

  if (route.view === 'admin') {
    if (!session) {
      return (
        <div className="min-h-screen bg-[#0B0F17] flex items-center justify-center text-slate-400 text-sm">
          Carregando painel...
        </div>
      );
    }
    if (!session.authenticated || session.role !== 'admin') {
      return (
        <AdminLoginGate
          session={session}
          onAdminAuthenticated={refreshSession}
          onBackHome={navigateHome}
        />
      );
    }
    return (
      <AdminDashboard
        onBackHome={navigateHome}
        onOpenRoom={navigateRoom}
        onLogout={async () => {
          logoutSession();
          await refreshSession();
        }}
      />
    );
  }

  if (route.view === 'home') {
    if (!session) {
      return (
        <div className="min-h-screen bg-[#0B0F17] flex items-center justify-center text-slate-400 text-sm">
          Carregando...
        </div>
      );
    }
    return (
      <HomePage
        session={session}
        onSessionChange={refreshSession}
        onOpenRoom={navigateRoom}
        onOpenAdmin={navigateAdmin}
      />
    );
  }

  // Room route states
  if (roomCheckState === 'checking' || roomCheckState === 'idle') {
    return (
      <div className="min-h-screen bg-[#0B0F17] flex items-center justify-center text-slate-400 text-sm">
        Preparando sala de reunião...
      </div>
    );
  }

  if (roomCheckState === 'invalid') {
    return (
      <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#121826] border border-slate-800 rounded-xl p-8 text-center space-y-5">
          <div className="w-12 h-12 mx-auto rounded-full bg-red-500/15 border border-red-500/40 flex items-center justify-center text-red-400">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl font-semibold text-slate-100">Link inválido</h1>
            <p className="text-sm text-slate-400">
              Peça um novo link para quem convidou você. Este endereço não existe ou foi alterado.
            </p>
          </div>
          <button
            type="button"
            onClick={navigateHome}
            className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-medium rounded-lg inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Ir para o início
          </button>
        </div>
      </div>
    );
  }

  if (leftState.left) {
    return (
      <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
        <header className="h-16 px-6 border-b border-slate-800/80 flex items-center">
          <button type="button" onClick={navigateHome} className="cursor-pointer">
            <BrandMark compact />
          </button>
        </header>
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#121826] border border-slate-800 rounded-xl p-8 text-center space-y-6">
            <div className="space-y-2">
              <h1 className="text-xl font-semibold text-slate-100">Você saiu da reunião</h1>
              <p className="text-sm text-slate-400">
                {leftState.reason || 'A chamada foi encerrada com sucesso.'}
              </p>
            </div>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setLeftState({ left: false });
                  setJoinConfig(null);
                }}
                className="w-full sm:w-auto px-4 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium rounded-lg inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                Entrar novamente
              </button>
              <button
                type="button"
                onClick={navigateHome}
                className="w-full sm:w-auto px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-medium rounded-lg transition-colors cursor-pointer"
              >
                Ir para o início
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (!joinConfig) {
    return (
      <PreJoinScreen
        roomId={route.roomId}
        participantCount={roomMeta.participantCount}
        roomLocked={roomMeta.locked}
        initialError={leftState.reason}
        onJoin={(cfg) => setJoinConfig(cfg)}
        onBackHome={navigateHome}
      />
    );
  }

  return (
    <CallRoom
      roomId={route.roomId}
      config={joinConfig}
      onLeave={(reason) => {
        setJoinConfig(null);
        setLeftState({ left: true, reason });
      }}
    />
  );
}
