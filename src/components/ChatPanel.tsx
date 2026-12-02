import React, { useEffect, useRef, useState } from 'react';
import { Eye, Flame, Lock, Send, Trash2, X } from 'lucide-react';
import type { DecryptedChatMessage } from '../types/meeting';

interface ChatPanelProps {
  messages: DecryptedChatMessage[];
  selfId: string;
  onSend: (text: string, burnAfterSeconds: 5 | 10 | 30) => Promise<void>;
  onOpenMessage: (messageId: string) => void;
  onBurnNow: (messageId: string) => void;
  onClearAll: () => void;
  onClose: () => void;
}

export function ChatPanel({
  messages,
  selfId,
  onSend,
  onOpenMessage,
  onBurnNow,
  onClearAll,
  onClose,
}: ChatPanelProps) {
  const [text, setText] = useState('');
  const [burnSeconds, setBurnSeconds] = useState<5 | 10 | 30>(10);
  const [sending, setSending] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  // Smooth 1-second tick for visible self-destruct countdowns
  useEffect(() => {
    const hasActiveCountdown = messages.some((m) => Boolean(m.expiresAt));
    if (!hasActiveCountdown) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [messages]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    setSending(true);
    try {
      await onSend(trimmed, burnSeconds);
      setText('');
    } finally {
      setSending(false);
    }
  };

  return (
    <aside className="w-full lg:w-[350px] shrink-0 h-full bg-[#121826] border-l border-slate-800 flex flex-col">
      {/* Header */}
      <div className="px-4 h-14 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="space-y-0.5 min-w-0">
          <h2 className="text-sm font-semibold text-slate-100 truncate">Chat sem rastros</h2>
          <p className="text-[11px] text-emerald-400 inline-flex items-center gap-1 whitespace-nowrap">
            <Lock className="w-3 h-3 shrink-0" />
            E2EE · Apaga após abrir
          </p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={onClearAll}
              title="Apagar todas as mensagens agora"
              className="px-2 py-1 text-[11px] text-slate-400 hover:text-red-400 rounded-md inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Limpar
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar mensagens"
            className="p-1.5 text-slate-400 hover:text-slate-100 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Zero-trace timer policy bar */}
      <div className="px-4 py-2.5 bg-[#0B0F17]/70 border-b border-slate-800/80 flex items-center justify-between gap-2 shrink-0">
        <span className="text-[11px] text-slate-400 inline-flex items-center gap-1.5 whitespace-nowrap">
          <Flame className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          Autodestruir após abrir
        </span>
        <div className="inline-flex items-center gap-1 p-0.5 bg-[#121826] border border-slate-800 rounded-md">
          {([5, 10, 30] as const).map((sec) => (
            <button
              key={sec}
              type="button"
              onClick={() => setBurnSeconds(sec)}
              className={`px-2 py-0.5 text-[11px] font-mono tabular-nums rounded transition-colors cursor-pointer ${
                burnSeconds === sec
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {sec}s
            </button>
          ))}
        </div>
      </div>

      {/* Ephemeral Messages List */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3 select-none">
        {messages.length === 0 ? (
          <div className="py-10 text-center space-y-2 px-2">
            <p className="text-xs font-medium text-slate-300">
              Nenhuma mensagem ativa na memória.
            </p>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              As mensagens chegam lacradas. Assim que alguém toca para abrir, inicia a contagem regressiva e o
              conteúdo é destruído permanentemente sem deixar histórico no aparelho ou no servidor.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isSelf = msg.senderId === selfId;
            const time = new Date(msg.timestamp).toLocaleTimeString('pt-BR', {
              hour: '2-digit',
              minute: '2-digit',
            });
            const remainingSec = msg.expiresAt
              ? Math.max(0, Math.ceil((msg.expiresAt - now) / 1000))
              : null;

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isSelf ? 'items-end' : 'items-start'} space-y-1`}
              >
                <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                  <span className="font-medium text-slate-300">
                    {isSelf ? 'Você' : msg.senderName}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{time}</span>
                </div>

                {msg.sealed && !isSelf ? (
                  <button
                    type="button"
                    onClick={() => onOpenMessage(msg.id)}
                    className="max-w-[90%] px-3.5 py-2.5 rounded-lg bg-[#0B0F17] hover:bg-slate-900 border border-blue-500/50 text-left space-y-1 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2 text-xs font-medium text-blue-300">
                      <Eye className="w-3.5 h-3.5 shrink-0" />
                      Toque para revelar mensagem
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                      Será apagada {msg.burnAfterSeconds}s após abrir
                    </div>
                  </button>
                ) : (
                  <div
                    className={`max-w-[90%] px-3 py-2.5 rounded-lg text-sm leading-snug break-words space-y-2 ${
                      !msg.verified
                        ? 'bg-amber-950/50 border border-amber-700/60 text-amber-200'
                        : isSelf
                          ? 'bg-blue-600/90 text-white'
                          : 'bg-[#0B0F17] border border-slate-700 text-slate-100'
                    }`}
                  >
                    <div>{msg.text}</div>
                    <div className="flex items-center justify-between gap-3 pt-1 border-t border-white/10 text-[10px] font-mono tabular-nums opacity-90">
                      {remainingSec !== null ? (
                        <span className="inline-flex items-center gap-1 text-amber-200">
                          <Flame className="w-3 h-3 shrink-0" />
                          Apagando em {remainingSec}s
                        </span>
                      ) : isSelf ? (
                        <span>
                          Aguardando leitura ({msg.burnAfterSeconds}s)
                        </span>
                      ) : (
                        <span>Efêmera</span>
                      )}
                      <button
                        type="button"
                        onClick={() => onBurnNow(msg.id)}
                        className="underline hover:opacity-100 opacity-80 cursor-pointer"
                      >
                        Apagar agora
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Zero-trace Composer (autocomplete/spellcheck disabled so mobile keyboards don't save history) */}
      <form
        onSubmit={handleSubmit}
        autoComplete="off"
        className="p-3 border-t border-slate-800 flex items-center gap-2 shrink-0"
      >
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Mensagem temporária..."
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="sentences"
          spellCheck={false}
          maxLength={1000}
          className="flex-1 min-w-0 px-3 py-2 bg-[#0B0F17] border border-slate-700/80 rounded-lg text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
        />
        <button
          type="submit"
          disabled={!text.trim() || sending}
          aria-label="Enviar mensagem temporária"
          className="p-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white rounded-lg transition-colors shrink-0 cursor-pointer"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </aside>
  );
}
