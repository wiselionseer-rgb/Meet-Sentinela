import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Circle,
  Download,
  Eraser,
  Minus,
  Pencil,
  Sparkles,
  Square,
  Trash2,
  Type,
} from 'lucide-react';
import type { BoardPointer, WhiteboardElement, WhiteboardTool } from '../types/meeting';

interface WhiteboardProps {
  selfId: string;
  elements: WhiteboardElement[];
  remotePointers: Record<string, BoardPointer>;
  onUpdateElements: (changed: WhiteboardElement[]) => void;
  onClearBoard: () => void;
  onPointerMove: (x: number, y: number, tool: WhiteboardTool, active: boolean) => void;
}

const COLORS = ['#F8FAFC', '#60A5FA', '#34D399', '#FBBF24', '#F87171', '#C084FC'];

export function Whiteboard({
  selfId,
  elements,
  remotePointers,
  onUpdateElements,
  onClearBoard,
  onPointerMove,
}: WhiteboardProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [tool, setTool] = useState<WhiteboardTool>('pen');
  const [color, setColor] = useState('#F8FAFC');
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [confirmClear, setConfirmClear] = useState(false);
  const [textDraft, setTextDraft] = useState<{ x: number; y: number; value: string } | null>(null);

  const drawingRef = useRef<WhiteboardElement | null>(null);
  const lastPointerSentRef = useRef(0);
  const lastElementSentRef = useRef(0);

  // Render all active elements + active draft + remote pointers
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(300, Math.floor(rect.width * dpr));
      canvas.height = Math.max(200, Math.floor(rect.height * dpr));
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawAll();
    };

    const drawElement = (ctx: CanvasRenderingContext2D, el: WhiteboardElement) => {
      if (el.deleted) return;
      ctx.save();
      ctx.strokeStyle = el.color;
      ctx.fillStyle = el.color;
      ctx.lineWidth = el.strokeWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (el.type === 'pen' && el.points && el.points.length > 0) {
        ctx.beginPath();
        ctx.moveTo(el.points[0].x, el.points[0].y);
        for (let i = 1; i < el.points.length; i++) {
          ctx.lineTo(el.points[i].x, el.points[i].y);
        }
        ctx.stroke();
      } else if (el.type === 'rect') {
        ctx.strokeRect(el.x, el.y, el.width || 0, el.height || 0);
      } else if (el.type === 'ellipse') {
        const w = el.width || 0;
        const h = el.height || 0;
        ctx.beginPath();
        ctx.ellipse(el.x + w / 2, el.y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (el.type === 'line' || el.type === 'arrow') {
        const x2 = el.x2 ?? el.x;
        const y2 = el.y2 ?? el.y;
        ctx.beginPath();
        ctx.moveTo(el.x, el.y);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        if (el.type === 'arrow') {
          const angle = Math.atan2(y2 - el.y, x2 - el.x);
          const headLen = 12 + el.strokeWidth * 1.5;
          ctx.beginPath();
          ctx.moveTo(x2, y2);
          ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
          ctx.moveTo(x2, y2);
          ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
          ctx.stroke();
        }
      } else if (el.type === 'text' && el.text) {
        ctx.font = `500 ${Math.max(15, el.strokeWidth * 5)}px "Plus Jakarta Sans", sans-serif`;
        ctx.fillText(el.text, el.x, el.y);
      }
      ctx.restore();
    };

    const drawAll = () => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const rect = container.getBoundingClientRect();
      ctx.clearRect(0, 0, rect.width, rect.height);

      // Subtle dot grid background
      ctx.fillStyle = 'rgba(148, 163, 184, 0.12)';
      const step = 28;
      for (let gx = step; gx < rect.width; gx += step) {
        for (let gy = step; gy < rect.height; gy += step) {
          ctx.fillRect(gx, gy, 1.5, 1.5);
        }
      }

      for (const el of elements) {
        drawElement(ctx, el);
      }
      if (drawingRef.current) {
        drawElement(ctx, drawingRef.current);
      }
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    return () => observer.disconnect();
  }, [elements]);

  const getCoords = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const eraseNear = (x: number, y: number) => {
    const threshold = 18;
    const toDelete: WhiteboardElement[] = [];
    for (const el of elements) {
      if (el.deleted) continue;
      let hit = false;
      if (el.type === 'pen' && el.points) {
        hit = el.points.some((pt) => Math.hypot(pt.x - x, pt.y - y) < threshold);
      } else if (el.type === 'line' || el.type === 'arrow') {
        const mx = (el.x + (el.x2 ?? el.x)) / 2;
        const my = (el.y + (el.y2 ?? el.y)) / 2;
        hit =
          Math.hypot(el.x - x, el.y - y) < threshold ||
          Math.hypot((el.x2 ?? el.x) - x, (el.y2 ?? el.y) - y) < threshold ||
          Math.hypot(mx - x, my - y) < threshold;
      } else {
        const w = el.width ?? 80;
        const h = el.height ?? 24;
        const minX = Math.min(el.x, el.x + w) - threshold;
        const maxX = Math.max(el.x, el.x + w) + threshold;
        const minY = Math.min(el.y, el.y + h) - threshold;
        const maxY = Math.max(el.y, el.y + h) + threshold;
        hit = x >= minX && x <= maxX && y >= minY && y <= maxY;
      }
      if (hit) {
        toDelete.push({ ...el, deleted: true, version: el.version + 1 });
      }
    }
    if (toDelete.length > 0) {
      onUpdateElements(toDelete);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const { x, y } = getCoords(e);

    if (tool === 'text') {
      setTextDraft({ x, y, value: '' });
      return;
    }
    if (tool === 'eraser') {
      eraseNear(x, y);
      return;
    }
    if (tool === 'laser') {
      onPointerMove(x, y, 'laser', true);
      return;
    }

    const id = `${selfId.slice(0, 8)}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const draft: WhiteboardElement = {
      id,
      type: tool,
      x,
      y,
      x2: x,
      y2: y,
      width: 0,
      height: 0,
      points: tool === 'pen' ? [{ x, y }] : undefined,
      color,
      strokeWidth,
      version: 1,
      authorId: selfId,
    };
    drawingRef.current = draft;
    onUpdateElements([draft]);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = getCoords(e);
    const now = Date.now();

    if (now - lastPointerSentRef.current >= 50) {
      lastPointerSentRef.current = now;
      onPointerMove(x, y, tool, Boolean(drawingRef.current || tool === 'laser'));
    }

    if (tool === 'eraser' && e.buttons === 1) {
      eraseNear(x, y);
      return;
    }

    const current = drawingRef.current;
    if (!current) return;

    if (current.type === 'pen' && current.points) {
      current.points = [...current.points, { x, y }];
    } else if (current.type === 'rect' || current.type === 'ellipse') {
      current.width = x - current.x;
      current.height = y - current.y;
    } else if (current.type === 'line' || current.type === 'arrow') {
      current.x2 = x;
      current.y2 = y;
    }
    current.version += 1;

    // Throttle live stroke broadcasts to every 80ms
    if (now - lastElementSentRef.current >= 80) {
      lastElementSentRef.current = now;
      onUpdateElements([{ ...current }]);
    }
  };

  const handlePointerUp = () => {
    const current = drawingRef.current;
    if (current) {
      current.version += 1;
      onUpdateElements([{ ...current }]);
      drawingRef.current = null;
    }
  };

  const commitTextDraft = () => {
    if (!textDraft) return;
    const val = textDraft.value.trim();
    if (val) {
      const el: WhiteboardElement = {
        id: `${selfId.slice(0, 8)}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'text',
        x: textDraft.x,
        y: textDraft.y,
        text: val,
        color,
        strokeWidth,
        version: 1,
        authorId: selfId,
      };
      onUpdateElements([el]);
    }
    setTextDraft(null);
  };

  const handleExportPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = `quadro-sentinela-${Date.now()}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  const tools: { id: WhiteboardTool; label: string; icon: React.ReactNode }[] = [
    { id: 'pen', label: 'Caneta', icon: <Pencil className="w-4 h-4" /> },
    { id: 'rect', label: 'Retângulo', icon: <Square className="w-4 h-4" /> },
    { id: 'ellipse', label: 'Elipse', icon: <Circle className="w-4 h-4" /> },
    { id: 'line', label: 'Linha', icon: <Minus className="w-4 h-4" /> },
    { id: 'arrow', label: 'Seta', icon: <ArrowUpRight className="w-4 h-4" /> },
    { id: 'text', label: 'Texto', icon: <Type className="w-4 h-4" /> },
    { id: 'eraser', label: 'Borracha', icon: <Eraser className="w-4 h-4" /> },
    { id: 'laser', label: 'Laser', icon: <Sparkles className="w-4 h-4" /> },
  ];

  const now = Date.now();
  const visiblePointers = Object.values(remotePointers).filter((p) => now - p.updatedAt < 5000);

  return (
    <div className="w-full h-full flex flex-col bg-[#0F1522] rounded-xl border border-slate-800 overflow-hidden">
      {/* Toolbar */}
      <div className="px-3 py-2 bg-[#121826] border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto">
          {tools.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTool(t.id)}
              title={t.label}
              aria-label={t.label}
              className={`p-2 rounded-lg transition-colors cursor-pointer shrink-0 ${
                tool === t.id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              {t.icon}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 px-2 border-r border-slate-800">
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                aria-label={`Cor ${c}`}
                className={`w-5 h-5 rounded-full cursor-pointer transition-transform ${
                  color === c ? 'ring-2 ring-blue-400 scale-110' : 'opacity-80 hover:opacity-100'
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>

          <select
            value={strokeWidth}
            onChange={(e) => setStrokeWidth(Number(e.target.value))}
            aria-label="Espessura do traço"
            className="px-2 py-1 bg-[#0B0F17] border border-slate-700 rounded text-xs text-slate-200"
          >
            <option value={2}>Fino</option>
            <option value={3}>Médio</option>
            <option value={6}>Grosso</option>
          </select>

          <button
            type="button"
            onClick={handleExportPng}
            title="Salvar como imagem PNG"
            className="p-2 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" />
          </button>

          {confirmClear ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  onClearBoard();
                  setConfirmClear(false);
                }}
                className="px-2.5 py-1 bg-red-600 hover:bg-red-500 text-white text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
              >
                Confirmar
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="px-2 py-1 bg-slate-800 text-slate-300 text-xs rounded-md cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              title="Limpar quadro para todos"
              className="p-2 text-slate-400 hover:text-red-400 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Canvas Viewport */}
      <div ref={containerRef} className="relative flex-1 min-h-0 touch-none overflow-hidden">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className="w-full h-full block cursor-crosshair"
        />

        {/* Remote live cursors */}
        {visiblePointers.map((ptr) => (
          <div
            key={ptr.participantId}
            className="pointer-events-none absolute top-0 left-0 transition-transform duration-75"
            style={{ transform: `translate3d(${ptr.x}px, ${ptr.y}px, 0)` }}
          >
            <div
              className={`w-3 h-3 rounded-full -translate-x-1.5 -translate-y-1.5 ${
                ptr.tool === 'laser' ? 'ring-4 ring-red-500/40 bg-red-500' : ''
              }`}
              style={ptr.tool === 'laser' ? undefined : { backgroundColor: ptr.color }}
            />
            <span className="ml-2 px-1.5 py-0.5 rounded bg-slate-950/90 text-[10px] text-slate-200 whitespace-nowrap border border-slate-700">
              {ptr.name}
            </span>
          </div>
        ))}

        {/* Inline text placement input */}
        {textDraft && (
          <div
            className="absolute"
            style={{ left: Math.max(8, textDraft.x), top: Math.max(8, textDraft.y - 16) }}
          >
            <input
              type="text"
              autoFocus
              value={textDraft.value}
              onChange={(e) => setTextDraft({ ...textDraft, value: e.target.value })}
              onBlur={commitTextDraft}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitTextDraft();
                if (e.key === 'Escape') setTextDraft(null);
              }}
              placeholder="Digite e pressione Enter"
              className="px-2 py-1 bg-slate-950/95 border border-blue-500 rounded text-sm text-white focus:outline-none min-w-[180px]"
            />
          </div>
        )}
      </div>
    </div>
  );
}
