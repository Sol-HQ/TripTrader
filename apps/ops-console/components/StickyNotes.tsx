'use client';

/**
 * StickyNotes — floating, draggable, resizable notepads that stay on top.
 *
 * FL Studio vibe: each note is its own little window you can move anywhere
 * on the screen. They persist to localStorage so they survive reloads.
 *
 * A single <StickyNotesHost /> renders all notes via a portal into <body>,
 * so they float above everything (chart, panels, modals unless modal uses a
 * higher z-index). Spawn buttons live wherever you want via <StickyNotesSpawner />.
 */

import { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';

interface Note {
  id: string;
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  z: number;
  minimized?: boolean;
}

const STORAGE_KEY = 'sticky-notes-v1';
const COLORS = ['#fff59d', '#ffab91', '#a5d6a7', '#90caf9', '#ce93d8', '#e0e0e0'];
const SIZES = {
  xs: { w: 220, h: 36 },  // one-line strip: slots between price cells, wallet rows, token pills
  s: { w: 180, h: 120 },
  m: { w: 260, h: 180 },
  l: { w: 360, h: 260 },
} as const;

type Size = keyof typeof SIZES;

// Default background alpha for note bodies. 0.3 = mostly see-through so
// anything falling behind a note stays visible, per operator's Session-9 ask.
const NOTE_BG_ALPHA = 0.3;

/**
 * Convert "#rrggbb" or "#rgb" to an rgba() string with the given alpha.
 * Falls back to the raw hex if the input isn't a recognized hex triplet.
 */
function hexToRgba(hex: string, alpha: number): string {
  let h = hex.trim();
  if (h.startsWith('#')) h = h.slice(1);
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return hex;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// ── Shared state (module-level pub/sub so spawner + host stay in sync) ──

type Listener = (notes: Note[]) => void;
const listeners = new Set<Listener>();
let _notes: Note[] = [];
let _loaded = false;
let _zCounter = 1;

function loadNotes(): Note[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) {
      _zCounter = Math.max(1, ...parsed.map((n: Note) => n.z ?? 1)) + 1;
      return parsed;
    }
    return [];
  } catch {
    return [];
  }
}

function saveNotes(notes: Note[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
  } catch {
    // ignore quota
  }
}

function ensureLoaded() {
  if (_loaded) return;
  _loaded = true;
  _notes = loadNotes();
}

function emit() {
  saveNotes(_notes);
  listeners.forEach(l => l(_notes.slice()));
}

function addNote(size: Size) {
  ensureLoaded();
  const { w, h } = SIZES[size];
  const offset = (_notes.length % 8) * 24;
  const color = COLORS[_notes.length % COLORS.length];
  const newNote: Note = {
    id: crypto.randomUUID(),
    text: '',
    x: 80 + offset,
    y: 80 + offset,
    w,
    h,
    color,
    z: _zCounter++,
  };
  _notes = [..._notes, newNote];
  emit();
}

function updateNote(id: string, patch: Partial<Note>) {
  ensureLoaded();
  _notes = _notes.map(n => (n.id === id ? { ...n, ...patch } : n));
  emit();
}

function removeNote(id: string) {
  ensureLoaded();
  _notes = _notes.filter(n => n.id !== id);
  emit();
}

function bringToFront(id: string) {
  ensureLoaded();
  const n = _notes.find(x => x.id === id);
  if (!n || n.z === _zCounter - 1) return;
  _notes = _notes.map(x => (x.id === id ? { ...x, z: _zCounter++ } : x));
  emit();
}

function useNotes(): Note[] {
  const [state, setState] = useState<Note[]>(() => {
    ensureLoaded();
    return _notes.slice();
  });
  useEffect(() => {
    listeners.add(setState);
    return () => { listeners.delete(setState); };
  }, []);
  return state;
}

// ── Public: spawner button row ──

export function StickyNotesSpawner() {
  return (
    <div className="sticky-spawner" role="toolbar" aria-label="Add sticky note">
      <span className="sticky-spawner-label">📝</span>
      <button className="cat-btn" onClick={() => addNote('xs')} title="Add slim one-line sticky note (fits between rows)">XS</button>
      <button className="cat-btn" onClick={() => addNote('s')} title="Add small sticky note">S</button>
      <button className="cat-btn" onClick={() => addNote('m')} title="Add medium sticky note">M</button>
      <button className="cat-btn" onClick={() => addNote('l')} title="Add large sticky note">L</button>
    </div>
  );
}

// ── Public: host that renders all notes into <body> ──

export function StickyNotesHost() {
  const notes = useNotes();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  return createPortal(
    <>
      {notes.map(n => <StickyNote key={n.id} note={n} />)}
    </>,
    document.body,
  );
}

// ── Single note ──

function StickyNote({ note }: { note: Note }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const dragState = useRef<{ dx: number; dy: number } | null>(null);
  const resizeState = useRef<{ startX: number; startY: number; startW: number; startH: number } | null>(null);

  // Drag
  const onHeaderPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.sticky-note-btn, .sticky-note-color')) return;
    bringToFront(note.id);
    dragState.current = { dx: e.clientX - note.x, dy: e.clientY - note.y };
    (e.target as Element).setPointerCapture?.(e.pointerId);
    e.preventDefault();
  };
  const onHeaderPointerMove = (e: React.PointerEvent) => {
    const st = dragState.current;
    if (!st) return;
    const x = Math.max(0, Math.min(window.innerWidth - 60, e.clientX - st.dx));
    const y = Math.max(0, Math.min(window.innerHeight - 30, e.clientY - st.dy));
    updateNote(note.id, { x, y });
  };
  const onHeaderPointerUp = () => { dragState.current = null; };

  // Resize
  const onResizePointerDown = (e: React.PointerEvent) => {
    bringToFront(note.id);
    resizeState.current = { startX: e.clientX, startY: e.clientY, startW: note.w, startH: note.h };
    (e.target as Element).setPointerCapture?.(e.pointerId);
    e.preventDefault();
    e.stopPropagation();
  };
  const onResizePointerMove = (e: React.PointerEvent) => {
    const st = resizeState.current;
    if (!st) return;
    const w = Math.max(120, st.startW + (e.clientX - st.startX));
    // Allow note to shrink down to one-line strip height (~26px ≈ header only).
    const h = Math.max(26, st.startH + (e.clientY - st.startY));
    updateNote(note.id, { w, h });
  };
  const onResizePointerUp = () => { resizeState.current = null; };

  const cycleColor = useCallback(() => {
    const idx = COLORS.indexOf(note.color);
    const next = COLORS[(idx + 1) % COLORS.length];
    updateNote(note.id, { color: next });
  }, [note.id, note.color]);

  const toggleMin = () => updateNote(note.id, { minimized: !note.minimized });

  return (
    <div
      ref={ref}
      className={`sticky-note ${note.minimized ? 'minimized' : ''} ${note.h <= 40 ? 'slim' : ''}`}
      style={{
        left: note.x,
        top: note.y,
        width: note.w,
        height: note.minimized ? 26 : note.h,
        background: hexToRgba(note.color, NOTE_BG_ALPHA),
        backdropFilter: 'blur(6px)',
        WebkitBackdropFilter: 'blur(6px)',
        borderLeft: `3px solid ${hexToRgba(note.color, 0.85)}`,
        zIndex: 900 + note.z,
      }}
      onPointerDown={() => bringToFront(note.id)}
    >
      <div
        className="sticky-note-header"
        onPointerDown={onHeaderPointerDown}
        onPointerMove={onHeaderPointerMove}
        onPointerUp={onHeaderPointerUp}
        onPointerCancel={onHeaderPointerUp}
      >
        <button
          className="sticky-note-color"
          onClick={cycleColor}
          title="Change color"
          aria-label="Change color"
        />
        <span className="sticky-note-grip" aria-hidden>⋮⋮</span>
        <button className="sticky-note-btn" onClick={toggleMin} title={note.minimized ? 'Expand' : 'Minimize'}>
          {note.minimized ? '▢' : '—'}
        </button>
        <button className="sticky-note-btn" onClick={() => removeNote(note.id)} title="Delete note">✕</button>
      </div>
      {!note.minimized && (
        <>
          <textarea
            className="sticky-note-text"
            value={note.text}
            onChange={(e) => updateNote(note.id, { text: e.target.value })}
            placeholder="Note…"
            spellCheck={false}
          />
          <div
            className="sticky-note-resize"
            onPointerDown={onResizePointerDown}
            onPointerMove={onResizePointerMove}
            onPointerUp={onResizePointerUp}
            onPointerCancel={onResizePointerUp}
            aria-hidden
          />
        </>
      )}
    </div>
  );
}
