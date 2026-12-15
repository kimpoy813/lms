// Reactions on messages — drawn here as small "soft sticker" illustrations rather than plain
// emoji: rounded shapes, warm outlines, rosy cheeks, one consistent look across the set.
// Every icon is inline SVG so it stays crisp on any screen and follows the app's size and color.
import { useEffect, useRef, useState } from 'react';
import { cn } from './ui.jsx';

/** A smiling star with a sparkle — "kudos, well done". */
function Kudos() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M11.2 3.2a.9.9 0 0 1 1.6 0l2.2 4.5 5 .7a.9.9 0 0 1 .5 1.5l-3.6 3.5.8 5a.9.9 0 0 1-1.3 1L12 16.5l-4.4 2.4a.9.9 0 0 1-1.3-1l.8-5-3.6-3.5a.9.9 0 0 1 .5-1.5l5-.7z" fill="#FBBF24" stroke="#B45309" strokeWidth="1.3" strokeLinejoin="round" />
      <circle cx="9.6" cy="10.6" r="0.95" fill="#713F12" />
      <circle cx="14.4" cy="10.6" r="0.95" fill="#713F12" />
      <path d="M10.1 13.4c1 1.1 2.8 1.1 3.8 0" stroke="#713F12" strokeWidth="1.4" fill="none" strokeLinecap="round" />
      <circle cx="8" cy="12.6" r="1" fill="#FB7185" opacity="0.6" />
      <circle cx="16" cy="12.6" r="1" fill="#FB7185" opacity="0.6" />
      <path d="M20 3.4l.7 1.5 1.5.7-1.5.7-.7 1.5-.7-1.5-1.5-.7 1.5-.7z" fill="#FDE68A" stroke="#B45309" strokeWidth="0.9" strokeLinejoin="round" />
    </svg>
  );
}

/** A plump heart with a shine and a tiny smile — "love this". */
function Love() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 20.6c-.5 0-1-.2-1.4-.5C7 17.4 2.6 13.9 2.6 9.3 2.6 6.2 4.9 4 7.6 4c1.8 0 3.4 1 4.4 2.4C13 5 14.6 4 16.4 4c2.7 0 5 2.2 5 5.3 0 4.6-4.4 8.1-8 10.8-.4.3-.9.5-1.4.5z" fill="#FB7185" stroke="#9F1239" strokeWidth="1.3" strokeLinejoin="round" />
      <path d="M6 7.4c-.8.5-1.2 1.4-1.1 2.3" stroke="#FFF1F2" strokeWidth="1.6" fill="none" strokeLinecap="round" />
      <circle cx="9.6" cy="10.8" r="0.9" fill="#713F12" />
      <circle cx="14.4" cy="10.8" r="0.9" fill="#713F12" />
      <path d="M10.4 13.4c.9.9 2.3.9 3.2 0" stroke="#713F12" strokeWidth="1.3" fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** Two hands meeting with little sparks — "applause!". */
function Clap() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M9.6 20.4c-2 0-3.6-1.6-3.6-3.6v-4.6c0-.7.6-1.3 1.3-1.3s1.3.6 1.3 1.3v-6c0-.7.6-1.3 1.3-1.3s1.3.6 1.3 1.3v4.2c0-.7.6-1.3 1.3-1.3s1.3.6 1.3 1.3v1l.8-1c.5-.6 1.3-.7 1.9-.2.6.5.7 1.3.2 1.9l-2 2.6v2.4c0 1.7-1.4 3.2-3.1 3.4z" fill="#FDBA74" stroke="#9A3412" strokeWidth="1.3" strokeLinejoin="round" />
      <path d="M6.2 6.2L4.7 4.7M9.4 4.2V2.4M3.8 9.4H2.2" stroke="#F59E0B" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M17.8 6.2l1.5-1.5M14.6 4.2V2.4M20.2 9.4h1.4" stroke="#F59E0B" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="8.6" cy="15.6" r="0.8" fill="#713F12" />
      <circle cx="12" cy="14.8" r="0.8" fill="#713F12" />
    </svg>
  );
}

/** A laughing face, eyes squeezed shut, with a happy tear — "haha!". */
function Haha() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9.2" fill="#FDBA3C" stroke="#92400E" strokeWidth="1.3" />
      <path d="M6.8 10.6l1.7-1.7 1.7 1.7M13.8 10.6l1.7-1.7 1.7 1.7" stroke="#713F12" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M7.4 13h9.2c-.5 3.4-8.7 3.4-9.2 0z" fill="#713F12" />
      <path d="M8.2 13c.6 1.3 2.2 2 3.8 2s3.2-.7 3.8-2" stroke="#FDE68A" strokeWidth="1.2" fill="none" />
      <path d="M4.6 11.6c-.9 1.4-1.1 2.4-.6 2.8.5.4 1.4 0 2-1z" fill="#7DD3FC" stroke="#0369A1" strokeWidth="1" strokeLinejoin="round" />
      <circle cx="7.2" cy="13.8" r="1" fill="#FB7185" opacity="0.55" />
      <circle cx="16.8" cy="13.8" r="1" fill="#FB7185" opacity="0.55" />
    </svg>
  );
}

/** A startled face inside a burst of rays — "wow!". */
function Wow() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 1.8l1.1 2.4 2.5-1.2-.6 2.7 2.7.2-2 1.9 2 1.9-2.7.2.6 2.7-2.5-1.2L12 14l-1.1-2.4-2.5 1.2.6-2.7-2.7-.2 2-1.9-2-1.9 2.7-.2-.6-2.7 2.5 1.2z" fill="#C4B5FD" stroke="#5B21B6" strokeWidth="1.1" strokeLinejoin="round" opacity="0.85" transform="translate(0 2.4)" />
      <circle cx="12" cy="12.8" r="7.6" fill="#A78BFA" stroke="#5B21B6" strokeWidth="1.3" />
      <circle cx="9.3" cy="11.6" r="1.7" fill="#FFF" stroke="#4C1D95" strokeWidth="1.1" />
      <circle cx="14.7" cy="11.6" r="1.7" fill="#FFF" stroke="#4C1D95" strokeWidth="1.1" />
      <circle cx="9.3" cy="11.8" r="0.75" fill="#3B0764" />
      <circle cx="14.7" cy="11.8" r="0.75" fill="#3B0764" />
      <ellipse cx="12" cy="16" rx="1.5" ry="1.9" fill="#3B0764" />
      <circle cx="7.2" cy="14.6" r="1" fill="#FB7185" opacity="0.55" />
      <circle cx="16.8" cy="14.6" r="1" fill="#FB7185" opacity="0.55" />
    </svg>
  );
}

/** A thinking face with a question mark and a hand at the chin — "hmm…". */
function Think() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="13" r="8.4" fill="#94A3B8" stroke="#334155" strokeWidth="1.3" />
      <path d="M8.2 10.8c.4-.7 1.6-.9 2.3-.4M13.9 10.2c.5-.6 1.6-.6 2.1.1" stroke="#1F2937" strokeWidth="1.4" fill="none" strokeLinecap="round" />
      <circle cx="9.6" cy="12.8" r="0.9" fill="#1F2937" />
      <circle cx="15" cy="12.6" r="0.9" fill="#1F2937" />
      <path d="M10.2 16.6c1.1-.7 2.6-.6 3.6.2" stroke="#1F2937" strokeWidth="1.4" fill="none" strokeLinecap="round" />
      <path d="M14.6 18.6c1.4-.5 2.4-1.3 2.8-2.4.4-1-.1-1.7-.8-1.7-.4 0-.7.2-.9.5-.2.5-.7.7-1.1.5l-1.6-.7c-.6-.3-1.2 0-1.4.6-.2.5 0 1 .4 1.3z" fill="#CBD5E1" stroke="#334155" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M19.6 4.4c-.9-.4-1.8.1-1.9 1s.6 1.4 1.2 1.5v.8" stroke="#475569" strokeWidth="1.5" fill="none" strokeLinecap="round" />
      <circle cx="19.5" cy="9.8" r="0.9" fill="#475569" />
    </svg>
  );
}

/** The set, in picker order. `soft` is the chip's tinted background, `color` its border. */
export const REACTIONS = [
  { kind: 'KUDOS', label: 'Kudos', soft: '#FEF3C7', color: '#F59E0B', Art: Kudos },
  { kind: 'LOVE', label: 'Love', soft: '#FFE4E6', color: '#FB7185', Art: Love },
  { kind: 'CLAP', label: 'Applause', soft: '#FFEDD5', color: '#F97316', Art: Clap },
  { kind: 'HAHA', label: 'Haha', soft: '#FEF9C3', color: '#EAB308', Art: Haha },
  { kind: 'WOW', label: 'Wow', soft: '#EDE9FE', color: '#8B5CF6', Art: Wow },
  { kind: 'THINK', label: 'Hmm', soft: '#E2E8F0', color: '#64748B', Art: Think },
];

const byKind = Object.fromEntries(REACTIONS.map((r) => [r.kind, r]));

export function ReactionIcon({ kind, size = 18, className }) {
  const art = byKind[kind];
  if (!art) return null;
  const { Art } = art;
  return (
    <span className={cn('inline-block shrink-0', className)} style={{ width: size, height: size }} role="img" aria-label={art.label}>
      <Art />
    </span>
  );
}

/** One reaction pill under a message: art + count. `mine` highlights the viewer's own. */
export function ReactionChip({ kind, count, mine, onClick, title }) {
  const art = byKind[kind];
  if (!art) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      title={title ?? (mine ? `${art.label} — take yours back` : art.label)}
      aria-label={`${art.label}, ${count}${mine ? ' (yours)' : ''}`}
      className={cn(
        'inline-flex items-center gap-1 rounded-full border py-0.5 pl-0.5 pr-2 text-xs font-semibold transition-transform hover:scale-105 active:scale-95',
        mine ? 'ring-2 ring-brand/50' : 'opacity-90 hover:opacity-100',
      )}
      style={{ background: art.soft, borderColor: mine ? art.color : `${art.color}66`, color: '#5C4413' }}
    >
      <ReactionIcon kind={kind} size={18} />
      <span className="tabular-nums">{count}</span>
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
      {REACTIONS.map(({ kind, label, soft, Art }) => (
        <button
          key={kind}
          type="button"
          role="menuitem"
          title={label}
          aria-label={label}
          onClick={() => onPick(kind)}
          className="grid size-9 place-items-center rounded-xl transition-transform hover:scale-125 active:scale-95"
          style={{ background: soft }}
        >
          <span className="block size-6"><Art /></span>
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
        <svg viewBox="0 0 24 24" className="size-4" aria-hidden="true">
          <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <path d="M8.5 14.2c.9 1.6 2.3 2.4 3.5 2.4s2.6-.8 3.5-2.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="9.2" cy="9.8" r="1.1" fill="currentColor" />
          <circle cx="14.8" cy="9.8" r="1.1" fill="currentColor" />
        </svg>
      </button>
    </div>
  );
}
