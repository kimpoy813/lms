// Reactions on messages — drawn here as a small set of monoline glyphs in the same design
// language as the rest of the app: one stroke weight, round joins, currentColor, and the
// theme's tone tokens (so they follow light and dark like every other icon). Each reaction
// keeps its own tone — gold star, rose heart, green applause, brand laugh, blue surprise,
// slate thought — used for the icon and, when the viewer's own reaction, the whole chip.
import { useEffect, useRef, useState } from 'react';
import { cn } from './ui.jsx';

const DRAW = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' };

/** A star with a small sparkle — "kudos, well done". */
function Kudos() {
  return (
    <svg viewBox="0 0 24 24" className="size-full" aria-hidden="true" {...DRAW}>
      <path d="M11.1 3.7a1 1 0 0 1 1.8 0l2.1 4.3 4.7.7a1 1 0 0 1 .55 1.7l-3.4 3.3.8 4.7a1 1 0 0 1-1.45 1.05L12 17.05l-4.2 2.4a1 1 0 0 1-1.45-1.05l.8-4.7-3.4-3.3a1 1 0 0 1 .55-1.7l4.7-.7z" />
      <path d="M19.2 2.4v2.2M18.1 3.5h2.2" />
    </svg>
  );
}

/** A heart with a small shine — "love this". */
function Love() {
  return (
    <svg viewBox="0 0 24 24" className="size-full" aria-hidden="true" {...DRAW}>
      <path d="M12 20.4S3.4 15.4 3.4 9.6c0-2.9 2.3-5.2 5.1-5.2 1.6 0 2.9.8 3.5 2.1.6-1.3 1.9-2.1 3.5-2.1 2.8 0 5.1 2.3 5.1 5.2 0 5.8-8.6 10.8-8.6 10.8z" />
      <path d="M7.2 7.8c-.55.5-.9 1.2-.95 1.95" />
    </svg>
  );
}

/** Two palms meeting with little motion ticks — "applause!". */
function Clap() {
  return (
    <svg viewBox="0 0 24 24" className="size-full" aria-hidden="true" {...DRAW}>
      <g transform="rotate(-20 8.9 13.6)"><rect x="5.1" y="8.2" width="7.6" height="11" rx="3.6" /></g>
      <g transform="rotate(20 15.1 13.6)"><rect x="11.3" y="8.2" width="7.6" height="11" rx="3.6" /></g>
      <path d="M12 2.6v2M6 4.2l1.3 1.5M18 4.2l-1.3 1.5" />
    </svg>
  );
}

/** A laughing face, eyes squeezed shut — "haha!". */
function Haha() {
  return (
    <svg viewBox="0 0 24 24" className="size-full" aria-hidden="true" {...DRAW}>
      <circle cx="12" cy="12" r="8.6" />
      <path d="M7.7 10.9c.3-.85 1.4-.85 1.7 0M14.6 10.9c.3-.85 1.4-.85 1.7 0" />
      <path d="M7.9 13.5c1.05 2.3 2.4 3.4 4.1 3.4s3.05-1.1 4.1-3.4" />
    </svg>
  );
}

/** A startled face with three rays — "wow!". */
function Wow() {
  return (
    <svg viewBox="0 0 24 24" className="size-full" aria-hidden="true" {...DRAW}>
      <circle cx="12" cy="12.6" r="8.2" />
      <circle cx="9.2" cy="11.3" r="1" />
      <circle cx="14.8" cy="11.3" r="1" />
      <ellipse cx="12" cy="15.7" rx="1.6" ry="2.1" />
      <path d="M12 1.7v1.7M5 3.6l1.2 1.4M19 3.6l-1.2 1.4" />
    </svg>
  );
}

/** A thought bubble with an ellipsis — "hmm…". */
function Think() {
  return (
    <svg viewBox="0 0 24 24" className="size-full" aria-hidden="true" {...DRAW}>
      <rect x="3.4" y="4.4" width="17.2" height="11.4" rx="4.2" />
      <path d="M8.7 10.1h.01M12 10.1h.01M15.3 10.1h.01" strokeWidth="2.2" />
      <circle cx="7.2" cy="18.5" r="1.15" />
      <circle cx="4.8" cy="20.9" r=".75" />
    </svg>
  );
}

/**
 * The set, in picker order. `tone` is one of the app's badge tones; the icon takes its color
 * and the viewer's own chip takes its soft background, exactly like the rest of the UI.
 */
export const REACTIONS = [
  { kind: 'KUDOS', label: 'Kudos', tone: 'warn', Art: Kudos },
  { kind: 'LOVE', label: 'Love', tone: 'bad', Art: Love },
  { kind: 'CLAP', label: 'Applause', tone: 'ok', Art: Clap },
  { kind: 'HAHA', label: 'Haha', tone: 'brand', Art: Haha },
  { kind: 'WOW', label: 'Wow', tone: 'info', Art: Wow },
  { kind: 'THINK', label: 'Hmm', tone: 'neutral', Art: Think },
];

// Static classes per tone (kept out of template strings so the styles are part of the build).
const TONE_STYLE = {
  warn: { icon: 'text-warn', mine: 'border-warn/60 bg-warn-soft text-warn ring-2 ring-warn/30', hover: 'hover:bg-warn-soft hover:text-warn' },
  bad: { icon: 'text-bad', mine: 'border-bad/60 bg-bad-soft text-bad ring-2 ring-bad/30', hover: 'hover:bg-bad-soft hover:text-bad' },
  ok: { icon: 'text-ok', mine: 'border-ok/60 bg-ok-soft text-ok ring-2 ring-ok/30', hover: 'hover:bg-ok-soft hover:text-ok' },
  brand: { icon: 'text-brand', mine: 'border-brand/60 bg-brand-soft text-brand ring-2 ring-brand/30', hover: 'hover:bg-brand-soft hover:text-brand' },
  info: { icon: 'text-info', mine: 'border-info/60 bg-info-soft text-info ring-2 ring-info/30', hover: 'hover:bg-info-soft hover:text-info' },
  neutral: { icon: 'text-soft', mine: 'border-line-strong bg-raised text-ink ring-2 ring-soft/30', hover: 'hover:bg-raised hover:text-ink' },
};

const byKind = Object.fromEntries(REACTIONS.map((r) => [r.kind, r]));

export function ReactionIcon({ kind, size = 18, className }) {
  const art = byKind[kind];
  if (!art) return null;
  const { Art } = art;
  return (
    <span className={cn('inline-block shrink-0', TONE_STYLE[art.tone].icon, className)} style={{ width: size, height: size }} role="img" aria-label={art.label}>
      <Art />
    </span>
  );
}

/** One reaction pill under a message: glyph + count. `mine` highlights the viewer's own. */
export function ReactionChip({ kind, count, mine, onClick, title }) {
  const art = byKind[kind];
  if (!art) return null;
  const tone = TONE_STYLE[art.tone];
  return (
    <button
      type="button"
      onClick={onClick}
      title={title ?? (mine ? `${art.label} — take yours back` : art.label)}
      aria-label={`${art.label}, ${count}${mine ? ' (yours)' : ''}`}
      className={cn(
        'inline-flex items-center gap-1 rounded-full border py-0.5 pl-0.5 pr-2 text-xs font-semibold tabular-nums transition-colors',
        mine ? tone.mine : 'border-line bg-surface text-soft hover:bg-raised hover:text-ink',
      )}
    >
      <ReactionIcon kind={kind} size={18} />
      <span>{count}</span>
    </button>
  );
}

/** The six-reaction picker, shown when the reader taps the add-reaction button. */
export function ReactionPicker({ onPick, onDismiss, align = 'left' }) {
  const ref = useRef(null);
  useEffect(() => {
    const away = (e) => { if (ref.current && !ref.current.contains(e.target)) onDismiss(); };
    const esc = (e) => { if (e.key === 'Escape') onDismiss(); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [onDismiss]);
  return (
    <div ref={ref} role="menu" aria-label="Add a reaction" className={cn('animate-pop absolute bottom-full z-20 mb-1.5 flex gap-0.5 rounded-2xl border border-line bg-surface p-1.5 shadow-card', align === 'right' ? 'right-0' : 'left-0')}>
      {REACTIONS.map(({ kind, label, tone }) => (
        <button
          key={kind}
          type="button"
          role="menuitem"
          title={label}
          aria-label={label}
          onClick={() => onPick(kind)}
          className={cn('grid size-9 place-items-center rounded-xl transition-colors', TONE_STYLE[tone].hover)}
        >
          <ReactionIcon kind={kind} size={21} />
        </button>
      ))}
    </div>
  );
}

/** Small add-reaction trigger that owns its picker (used on message bubbles). */
export function AddReactionButton({ onPick, align = 'left', className }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={cn('relative', className)}>
      {open && <ReactionPicker align={align} onDismiss={() => setOpen(false)} onPick={(kind) => { setOpen(false); onPick(kind); }} />}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Add a reaction"
        aria-expanded={open}
        title="React"
        className="grid size-7 place-items-center rounded-full border border-line bg-surface text-soft transition-colors hover:border-brand hover:text-brand"
      >
        <svg viewBox="0 0 24 24" className="size-4" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="11" cy="11" r="8" />
          <path d="M7.6 13.2c.75 1.3 1.9 2 3.4 2s2.65-.7 3.4-2" />
          <path d="M8.9 8.6h.01M13.1 8.6h.01" strokeWidth="2.1" />
          <path d="M19.2 4.6v3.2M17.6 6.2h3.2" />
        </svg>
      </button>
    </div>
  );
}
