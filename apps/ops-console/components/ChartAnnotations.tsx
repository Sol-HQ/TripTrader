'use client';

/**
 * ChartAnnotations — SVG overlay for drawing on top of the chart iframe.
 *
 * Why SVG and not canvas: SVG resizes cleanly with the container, every stroke
 * is a discrete node (so undo/delete-last is trivial), and we pay zero cost
 * when no strokes exist.
 *
 * Cross-origin note: we can't draw *inside* the Birdeye/GeckoTerminal iframe.
 * This overlay sits above it in the same .chart-wrapper box, gated by
 * pointer-events so the iframe stays interactive when drawing is off.
 *
 * Persistence: strokes are keyed per-mint in localStorage so your marks on
 * SOL follow SOL when you switch charts.
 */

import { useEffect, useRef, useState, useCallback } from 'react';

type Tool = 'pen' | 'line' | 'arrow' | 'rect' | 'text' | 'erase';

interface Stroke {
  id: string;
  tool: Tool;
  color: string;
  points: { x: number; y: number }[]; // normalized 0..1
  text?: string;
}

interface Props {
  mint: string;
}

const STORAGE_KEY = 'chart-annotations-v1';
const COLORS = ['#ff4444', '#ffaa00', '#00ff88', '#44aaff', '#ff44ff', '#ffffff'];

function loadAll(): Record<string, Stroke[]> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveAll(store: Record<string, Stroke[]>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // quota exceeded — silently drop
  }
}

export default function ChartAnnotations({ mint }: Props) {
  const [active, setActive] = useState(false);
  const [visible, setVisible] = useState(true);
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState<string>(COLORS[0]);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [drawing, setDrawing] = useState<Stroke | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  // Load strokes when mint changes
  useEffect(() => {
    const all = loadAll();
    setStrokes(all[mint] ?? []);
  }, [mint]);

  // Persist whenever strokes change
  const persist = useCallback((next: Stroke[]) => {
    const all = loadAll();
    all[mint] = next;
    saveAll(all);
  }, [mint]);

  const getPos = (e: React.PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / rect.width,
      y: (e.clientY - rect.top) / rect.height,
    };
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!active) return;
    e.preventDefault();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const pos = getPos(e);

    if (tool === 'erase') {
      // Hit-test: find closest stroke and remove
      const clicked = findNearestStroke(pos, strokes);
      if (clicked) {
        const next = strokes.filter(s => s.id !== clicked.id);
        setStrokes(next);
        persist(next);
      }
      return;
    }

    if (tool === 'text') {
      const txt = window.prompt('Note text:')?.trim();
      if (!txt) return;
      const next: Stroke[] = [...strokes, {
        id: crypto.randomUUID(),
        tool: 'text',
        color,
        points: [pos],
        text: txt,
      }];
      setStrokes(next);
      persist(next);
      return;
    }

    setDrawing({
      id: crypto.randomUUID(),
      tool,
      color,
      points: [pos],
    });
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!active || !drawing) return;
    const pos = getPos(e);
    if (drawing.tool === 'pen') {
      setDrawing({ ...drawing, points: [...drawing.points, pos] });
    } else {
      setDrawing({ ...drawing, points: [drawing.points[0], pos] });
    }
  };

  const onPointerUp = () => {
    if (!drawing) return;
    if (drawing.points.length < 2 && drawing.tool !== 'text') {
      setDrawing(null);
      return;
    }
    const next = [...strokes, drawing];
    setStrokes(next);
    persist(next);
    setDrawing(null);
  };

  const undo = () => {
    if (strokes.length === 0) return;
    const next = strokes.slice(0, -1);
    setStrokes(next);
    persist(next);
  };

  const clearAll = () => {
    if (!window.confirm('Clear all marks on this chart?')) return;
    setStrokes([]);
    persist([]);
  };

  const renderStroke = (s: Stroke, key: string) => {
    const w = svgRef.current?.clientWidth ?? 1;
    const h = svgRef.current?.clientHeight ?? 1;
    const px = (p: { x: number; y: number }) => ({ x: p.x * w, y: p.y * h });

    if (s.tool === 'pen' && s.points.length > 1) {
      const d = s.points.map((p, i) => {
        const { x, y } = px(p);
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      }).join(' ');
      return <path key={key} d={d} stroke={s.color} strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" />;
    }
    if ((s.tool === 'line' || s.tool === 'arrow') && s.points.length === 2) {
      const a = px(s.points[0]); const b = px(s.points[1]);
      return (
        <g key={key}>
          <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={s.color} strokeWidth={2} />
          {s.tool === 'arrow' && (() => {
            const dx = b.x - a.x, dy = b.y - a.y;
            const len = Math.hypot(dx, dy) || 1;
            const ux = dx / len, uy = dy / len;
            const perpX = -uy, perpY = ux;
            const tip = 10;
            const p1 = { x: b.x - ux * tip + perpX * 5, y: b.y - uy * tip + perpY * 5 };
            const p2 = { x: b.x - ux * tip - perpX * 5, y: b.y - uy * tip - perpY * 5 };
            return <polygon points={`${b.x},${b.y} ${p1.x},${p1.y} ${p2.x},${p2.y}`} fill={s.color} />;
          })()}
        </g>
      );
    }
    if (s.tool === 'rect' && s.points.length === 2) {
      const a = px(s.points[0]); const b = px(s.points[1]);
      const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
      const ww = Math.abs(b.x - a.x), hh = Math.abs(b.y - a.y);
      return <rect key={key} x={x} y={y} width={ww} height={hh} stroke={s.color} strokeWidth={2} fill="none" />;
    }
    if (s.tool === 'text' && s.points.length >= 1 && s.text) {
      const { x, y } = px(s.points[0]);
      return (
        <text key={key} x={x} y={y} fill={s.color} fontSize={13} fontFamily="var(--font-mono, monospace)"
          stroke="#000" strokeWidth={0.5} paintOrder="stroke">
          {s.text}
        </text>
      );
    }
    return null;
  };

  return (
    <>
      <div className="chart-anno-toolbar" role="toolbar" aria-label="Chart drawing tools">
        <button
          className={`cat-btn ${active ? 'active' : ''}`}
          onClick={() => setActive(a => !a)}
          title={active ? 'Exit draw mode' : 'Draw on chart'}
        >
          {active ? '✎ Drawing' : '✎ Draw'}
        </button>
        {active && (
          <>
            {(['pen', 'line', 'arrow', 'rect', 'text', 'erase'] as Tool[]).map(t => (
              <button
                key={t}
                className={`cat-btn ${tool === t ? 'active' : ''}`}
                onClick={() => setTool(t)}
                title={t}
              >
                {t === 'pen' ? '✏' : t === 'line' ? '╱' : t === 'arrow' ? '→' : t === 'rect' ? '▭' : t === 'text' ? 'T' : '⌫'}
              </button>
            ))}
            <div className="cat-color-row">
              {COLORS.map(c => (
                <button
                  key={c}
                  className={`cat-color ${color === c ? 'active' : ''}`}
                  style={{ background: c }}
                  onClick={() => setColor(c)}
                  title={c}
                  aria-label={`Color ${c}`}
                />
              ))}
            </div>
            <button className="cat-btn" onClick={undo} title="Undo last">↶</button>
            <button className="cat-btn" onClick={clearAll} title="Clear all">✕</button>
          </>
        )}
        <button
          className={`cat-btn ${visible ? '' : 'dim'}`}
          onClick={() => setVisible(v => !v)}
          title={visible ? 'Hide marks' : 'Show marks'}
        >
          {visible ? '👁' : '◌'}
        </button>
      </div>

      {visible && (
        <svg
          ref={svgRef}
          className="chart-anno-svg"
          style={{ pointerEvents: active ? 'auto' : 'none', cursor: active ? (tool === 'erase' ? 'not-allowed' : 'crosshair') : 'default' }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {strokes.map((s, i) => renderStroke(s, `s-${i}`))}
          {drawing && renderStroke(drawing, 'drawing')}
        </svg>
      )}
    </>
  );
}

function findNearestStroke(pos: { x: number; y: number }, strokes: Stroke[]): Stroke | null {
  // Cheap hit-test: return the last stroke whose any point is within 0.02 of pos
  const threshold = 0.02;
  for (let i = strokes.length - 1; i >= 0; i--) {
    const s = strokes[i];
    for (const p of s.points) {
      if (Math.hypot(p.x - pos.x, p.y - pos.y) < threshold) return s;
    }
  }
  return null;
}
