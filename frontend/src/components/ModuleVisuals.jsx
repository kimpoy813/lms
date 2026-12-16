// Publication-grade, accessible graphic renderers for lesson visual guides.
// Supports 8 distinct structured textbook diagrams/charts, teacher-uploaded images, and strictly
// sanitised static SVG illustrations (rendered inside an isolated <img src="data:image/svg+xml">
// so scripts and external subresources can never execute).
import {
  ArrowRightLeft,
  BarChart3,
  Clock,
  GitBranch,
  Image as ImageIcon,
  Layers,
  Network,
  RefreshCw,
  Shapes,
  Workflow,
} from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { fileUrl } from '../lib/api.js';
import { cn } from './ui.jsx';

export const VISUAL_CATALOG = Object.freeze([
  { type: 'comparison', label: 'Comparison', short: 'Compare 2–3 ideas side by side', icon: ArrowRightLeft },
  { type: 'concept_map', label: 'Concept map', short: 'Central idea with linked concepts', icon: Network },
  { type: 'process', label: 'Process / Flow', short: 'Sequential stages from start to finish', icon: Workflow },
  { type: 'cycle', label: 'Cycle / Loop', short: 'Repeating stages around a hub', icon: RefreshCw },
  { type: 'hierarchy', label: 'Hierarchy / Tree', short: 'Root topic branching into parts', icon: GitBranch },
  { type: 'layers', label: 'Layers / Pyramid', short: 'Stacked tiers, architecture, or pyramid', icon: Layers },
  { type: 'timeline', label: 'Timeline', short: 'Chronological events or milestones', icon: Clock },
  { type: 'chart', label: 'Bar chart', short: 'Visual comparison of real numbers', icon: BarChart3 },
  { type: 'image', label: 'Uploaded image', short: 'Photo, chart, screenshot, or diagram file', icon: ImageIcon },
  { type: 'illustration', label: 'Custom SVG graphic', short: 'Bespoke vector drawing (AI or SVG code)', icon: Shapes },
]);

export const VISUAL_META = Object.freeze(Object.fromEntries(VISUAL_CATALOG.map((item) => [item.type, item])));

const SERIES_TW = [
  { border: 'border-indigo-200 dark:border-indigo-500/35', head: 'bg-indigo-50/90 dark:bg-indigo-500/15', text: 'text-indigo-900 dark:text-indigo-200', badge: 'text-indigo-600 dark:text-indigo-300', bar: 'bg-indigo-600 dark:bg-indigo-400', top: 'border-t-indigo-600 dark:border-t-indigo-400', hex: '#4f46e5', soft: '#eef2ff' },
  { border: 'border-emerald-200 dark:border-emerald-500/35', head: 'bg-emerald-50/90 dark:bg-emerald-500/15', text: 'text-emerald-900 dark:text-emerald-200', badge: 'text-emerald-700 dark:text-emerald-300', bar: 'bg-emerald-600 dark:bg-emerald-400', top: 'border-t-emerald-600 dark:border-t-emerald-400', hex: '#059669', soft: '#ecfdf5' },
  { border: 'border-amber-200 dark:border-amber-500/35', head: 'bg-amber-50/90 dark:bg-amber-500/15', text: 'text-amber-900 dark:text-amber-200', badge: 'text-amber-700 dark:text-amber-300', bar: 'bg-amber-500 dark:bg-amber-400', top: 'border-t-amber-500 dark:border-t-amber-400', hex: '#d97706', soft: '#fffbeb' },
  { border: 'border-sky-200 dark:border-sky-500/35', head: 'bg-sky-50/90 dark:bg-sky-500/15', text: 'text-sky-900 dark:text-sky-200', badge: 'text-sky-700 dark:text-sky-300', bar: 'bg-sky-600 dark:bg-sky-400', top: 'border-t-sky-600 dark:border-t-sky-400', hex: '#0284c7', soft: '#f0f9ff' },
  { border: 'border-violet-200 dark:border-violet-500/35', head: 'bg-violet-50/90 dark:bg-violet-500/15', text: 'text-violet-900 dark:text-violet-200', badge: 'text-violet-700 dark:text-violet-300', bar: 'bg-violet-600 dark:bg-violet-400', top: 'border-t-violet-600 dark:border-t-violet-400', hex: '#7c3aed', soft: '#f5f3ff' },
  { border: 'border-rose-200 dark:border-rose-500/35', head: 'bg-rose-50/90 dark:bg-rose-500/15', text: 'text-rose-900 dark:text-rose-200', badge: 'text-rose-700 dark:text-rose-300', bar: 'bg-rose-600 dark:bg-rose-400', top: 'border-t-rose-600 dark:border-rose-400', hex: '#e11d48', soft: '#fff1f2' },
];

const SAMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 300">
  <rect x="0" y="0" width="640" height="300" fill="#f8fafc"/>
  <rect x="110" y="55" width="420" height="190" rx="16" fill="#eef2ff" stroke="#4f46e5" stroke-width="2" stroke-dasharray="6 4"/>
  <text x="130" y="80" font-family="sans-serif" font-size="13" font-weight="700" fill="#3730a3">Outer layer (e.g. Margin / System)</text>
  <rect x="170" y="102" width="300" height="112" rx="12" fill="#ecfdf5" stroke="#059669" stroke-width="2"/>
  <text x="190" y="126" font-family="sans-serif" font-size="13" font-weight="700" fill="#065f46">Middle layer (e.g. Padding / Interface)</text>
  <rect x="230" y="142" width="180" height="52" rx="10" fill="#ffffff" stroke="#0284c7" stroke-width="2"/>
  <text x="320" y="173" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="700" fill="#0f172a">Core element</text>
</svg>`;

function extractLabelsFromVisual(v) {
  if (!v || typeof v !== 'object') return [];
  const t = v.type || 'process';
  if (t === 'process' && Array.isArray(v.steps)) return v.steps.filter(Boolean);
  if (t === 'cycle' && Array.isArray(v.items)) return v.items.map((i) => i?.label).filter(Boolean);
  if (t === 'comparison' && Array.isArray(v.columns)) return v.columns.map((c) => c?.heading).filter(Boolean);
  if (t === 'hierarchy' && Array.isArray(v.branches)) return v.branches.map((b) => b?.label).filter(Boolean);
  if (t === 'layers' && Array.isArray(v.layers)) return v.layers.map((l) => l?.label).filter(Boolean);
  if (t === 'concept_map' && Array.isArray(v.nodes)) return v.nodes.map((n) => n?.label).filter(Boolean);
  if (t === 'timeline' && Array.isArray(v.events)) return v.events.map((e) => e?.title).filter(Boolean);
  if (t === 'chart' && Array.isArray(v.bars)) return v.bars.map((b) => b?.label).filter(Boolean);
  return [];
}

/** Build a starter visual of the chosen type, reusing the existing title/description/labels where helpful. */
export function createDefaultVisual(type, previous = null) {
  const title = previous?.title?.trim() || '';
  const description = previous?.description?.trim() || '';
  const labels = extractLabelsFromVisual(previous);
  const base = { type, ...(description ? { description } : {}) };

  switch (type) {
    case 'comparison':
      return {
        ...base,
        title: title || 'Comparing two approaches',
        description: description || 'Key differences at a glance.',
        columns: [
          { heading: labels[0] || 'Option A', badge: 'First', points: ['Core strength or rule', 'When to use it'] },
          { heading: labels[1] || 'Option B', badge: 'Second', points: ['Key trade-off or difference', 'When it fits better'] },
        ],
      };
    case 'cycle':
      return {
        ...base,
        title: title || 'Repeating cycle',
        description: description || 'How each stage leads directly into the next.',
        center: previous?.center?.label || previous?.center || 'Core loop',
        items: (labels.length >= 3 ? labels.slice(0, 5) : ['Stage 1', 'Stage 2', 'Stage 3', 'Stage 4']).map((label) => ({ label, note: '' })),
      };
    case 'hierarchy':
      return {
        ...base,
        title: title || 'Topic breakdown',
        description: description || 'Main categories branching from the core concept.',
        root: { label: previous?.center?.label || previous?.root?.label || 'Main topic', note: '' },
        branches: (labels.length >= 2 ? labels.slice(0, 4) : ['Category A', 'Category B', 'Category C']).map((label) => ({ label, note: '', children: [] })),
      };
    case 'layers':
      return {
        ...base,
        title: title || 'Layered structure',
        description: description || 'How each tier builds on the layer beneath it.',
        style: 'stack',
        layers: (labels.length >= 3 ? labels.slice(0, 5) : ['Top layer', 'Middle layer', 'Foundation layer']).map((label) => ({ label, detail: '' })),
      };
    case 'concept_map':
      return {
        ...base,
        title: title || 'Key concept map',
        description: description || 'How the central idea connects to surrounding concepts.',
        center: { label: previous?.root?.label || previous?.center?.label || 'Core concept', note: '' },
        nodes: (labels.length >= 3 ? labels.slice(0, 5) : ['Concept 1', 'Concept 2', 'Concept 3', 'Concept 4']).map((label) => ({ label, relation: '', note: '' })),
      };
    case 'timeline':
      return {
        ...base,
        title: title || 'Key milestones',
        description: description || 'Major developments in chronological order.',
        events: [
          { label: 'Phase 1', title: labels[0] || 'Starting point', detail: '' },
          { label: 'Phase 2', title: labels[1] || 'Key turning point', detail: '' },
          { label: 'Phase 3', title: labels[2] || 'Current state', detail: '' },
        ],
      };
    case 'chart':
      return {
        ...base,
        title: title || 'Quantitative comparison',
        description: description || 'Compare measured values side by side.',
        unit: '%',
        bars: [
          { label: labels[0] || 'Category A', value: 45, note: '' },
          { label: labels[1] || 'Category B', value: 35, note: '' },
          { label: labels[2] || 'Category C', value: 20, note: '' },
        ],
      };
    case 'image':
      return {
        ...base,
        title: title || 'Figure 1',
        fileId: previous?.type === 'image' ? previous.fileId : '',
        alt: previous?.type === 'image' ? (previous.alt ?? '') : '',
        caption: previous?.type === 'image' ? (previous.caption ?? '') : '',
        credit: previous?.type === 'image' ? (previous.credit ?? '') : '',
      };
    case 'illustration':
      return {
        ...base,
        title: title || 'Labeled diagram',
        description: description || 'A custom vector illustration for this lesson.',
        svg: previous?.type === 'illustration' && previous.svg ? previous.svg : SAMPLE_SVG,
        alt: previous?.alt || 'Custom labeled diagram showing nested layers.',
        caption: '',
      };
    case 'process':
    default:
      return {
        type: 'process',
        title: title || 'Step-by-step process',
        description: description || 'Follow the stages in order from start to finish.',
        steps: labels.length >= 2 ? labels.slice(0, 5) : ['Input or start', 'Core transformation', 'Verified result'],
      };
  }
}

export function getVisualValidationError(visual) {
  if (!visual || typeof visual !== 'object') return null;
  const type = visual.type || 'process';
  if (!String(visual.title ?? '').trim()) return 'Add a short title before saving.';
  if (type === 'process') {
    const steps = (visual.steps ?? []).filter((s) => typeof s === 'string' && s.trim());
    if (steps.length < 2) return 'Add at least 2 steps (up to 6).';
  } else if (type === 'cycle') {
    const items = (visual.items ?? []).filter((i) => i?.label?.trim());
    if (items.length < 3) return 'Add at least 3 cycle stages (up to 6).';
  } else if (type === 'comparison') {
    const cols = (visual.columns ?? []).filter((c) => c?.heading?.trim() && (c.points ?? []).some((p) => p?.trim()));
    if (cols.length < 2) return 'Add at least 2 columns, each with a heading and at least one point.';
  } else if (type === 'hierarchy') {
    if (!visual.root?.label?.trim()) return 'Add a root topic label.';
    const branches = (visual.branches ?? []).filter((b) => b?.label?.trim());
    if (branches.length < 2) return 'Add at least 2 branches (up to 5).';
  } else if (type === 'layers') {
    const layers = (visual.layers ?? []).filter((l) => l?.label?.trim());
    if (layers.length < 3) return 'Add at least 3 layers (up to 6).';
  } else if (type === 'concept_map') {
    if (!visual.center?.label?.trim()) return 'Add a central concept label.';
    const nodes = (visual.nodes ?? []).filter((n) => n?.label?.trim());
    if (nodes.length < 3) return 'Add at least 3 connected concepts (up to 6).';
  } else if (type === 'timeline') {
    const events = (visual.events ?? []).filter((e) => e?.label?.trim() && e?.title?.trim());
    if (events.length < 2) return 'Add at least 2 timeline milestones (up to 6).';
  } else if (type === 'chart') {
    const bars = (visual.bars ?? []).filter((b) => b?.label?.trim() && Number.isFinite(Number(b.value)) && Number(b.value) >= 0);
    if (bars.length < 2) return 'Add at least 2 bars with numeric values.';
    if (!bars.some((b) => Number(b.value) > 0)) return 'At least one bar must be greater than 0.';
  } else if (type === 'image') {
    if (!visual.fileId) return 'Upload an image file before saving.';
  } else if (type === 'illustration') {
    if (!svgToDataUri(visual.svg)) return 'Provide a valid, static <svg>…</svg> graphic (no scripts, inline styles, or external links).';
  }
  return null;
}

const UNSAFE_SVG_PREVIEW = /<(?:script|foreignObject|iframe|object|embed|use|image|style|animate|set)\b|\bon[a-z]+\s*=|javascript:|vbscript:|data:text\/html|url\(\s*['"]?\s*(?:https?:|\/\/)/i;

/** Convert a static SVG string into a safe isolated image data URI for <img> rendering. */
export function svgToDataUri(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^<svg\b[\s\S]*<\/svg>$/i.test(trimmed)) return null;
  if (trimmed.length > 26_000 || UNSAFE_SVG_PREVIEW.test(trimmed)) return null;
  const withNs = /\bxmlns\s*=/.test(trimmed.slice(0, 200))
    ? trimmed
    : trimmed.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(withNs)}`;
}

const words = (text) => String(text ?? '').trim().split(/\s+/).filter(Boolean);

function wrapLabel(text, max = 20, maxLines = 3) {
  const lines = [];
  let line = '';
  for (const word of words(text)) {
    if (!line) line = word;
    else if (`${line} ${word}`.length <= max) line += ` ${word}`;
    else {
      lines.push(line);
      line = word;
    }
    if (lines.length === maxLines) break;
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines && words(text).join(' ').length > lines.join(' ').length) {
    lines[maxLines - 1] = `${lines[maxLines - 1].replace(/[.…]+$/, '')}…`;
  }
  return lines.length ? lines : ['Step'];
}

function formatNumber(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '0';
  return Number.isInteger(num) ? num.toLocaleString('en-US') : Number(num.toFixed(2)).toLocaleString('en-US');
}

function VisualFrame({ visual, type, eyebrow, children, srContent }) {
  const meta = VISUAL_META[type] ?? VISUAL_META.process;
  const Icon = meta.icon;
  return (
    <figure className="my-6 overflow-hidden rounded-2xl border border-line bg-raised/35">
      <figcaption className="border-b border-line px-4 py-3">
        <div className="flex items-start gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand">
            <Icon className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-brand">{eyebrow || `Visual guide · ${meta.label}`}</p>
            <h3 className="mt-0.5 font-semibold text-ink">{visual.title || meta.label}</h3>
            {visual.description && <p className="mt-1 text-sm leading-relaxed text-soft">{visual.description}</p>}
          </div>
        </div>
      </figcaption>
      {children}
      {srContent}
    </figure>
  );
}

function ProcessVisual({ visual }) {
  const reactId = useId();
  const markerId = `learning-arrow-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const steps = Array.isArray(visual.steps) ? visual.steps.filter((s) => typeof s === 'string' && s.trim()).slice(0, 6) : [];
  if (steps.length < 2) return null;
  const details = Array.isArray(visual.details) ? visual.details : [];
  const hasDetails = details.some((d) => typeof d === 'string' && d.trim());

  const boxWidth = hasDetails ? 196 : 174;
  const boxHeight = hasDetails ? 124 : 94;
  const gap = 38;
  const margin = 28;
  const width = margin * 2 + steps.length * boxWidth + (steps.length - 1) * gap;
  const height = boxHeight + 82;
  const y = 42;
  const title = visual.title || 'Concept pathway';

  return (
    <VisualFrame
      visual={visual}
      type="process"
      eyebrow="Visual guide"
      srContent={<ol className="sr-only">{steps.map((step, i) => <li key={`${i}-${step}`}>{step}{details[i] ? ` — ${details[i]}` : ''}</li>)}</ol>}
    >
      <div className="overflow-x-auto px-3 py-4" role="region" aria-label={`Scrollable concept diagram: ${title}`} tabIndex={0}>
        <svg
          role="img"
          aria-label={`${title}: ${steps.join(', then ')}`}
          viewBox={`0 0 ${width} ${height}`}
          width={width}
          height={height}
          className="max-w-none"
        >
          <defs>
            <marker id={markerId} markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto" markerUnits="strokeWidth">
              <path d="M0,0 L9,4.5 L0,9 z" fill="var(--brand)" />
            </marker>
          </defs>
          {steps.slice(0, -1).map((_, i) => {
            const x1 = margin + i * (boxWidth + gap) + boxWidth + 5;
            const x2 = margin + (i + 1) * (boxWidth + gap) - 7;
            return <line key={`link-${i}`} x1={x1} y1={y + boxHeight / 2} x2={x2} y2={y + boxHeight / 2} stroke="var(--brand)" strokeWidth="2.5" markerEnd={`url(#${markerId})`} />;
          })}
          {steps.map((step, i) => {
            const x = margin + i * (boxWidth + gap);
            const lines = wrapLabel(step, hasDetails ? 22 : 20, hasDetails ? 2 : 3);
            const detailLines = hasDetails && details[i] ? wrapLabel(details[i], 28, 2) : [];
            const firstY = hasDetails ? y + 48 : y + (boxHeight - lines.length * 19) / 2 + 17;
            return (
              <g key={`${i}-${step}`}>
                <rect x={x} y={y} width={boxWidth} height={boxHeight} rx="14" fill="var(--surface)" stroke="var(--line-strong)" strokeWidth="1.5" />
                <circle cx={x + 19} cy={y + 19} r="11" fill="var(--brand-soft)" />
                <text x={x + 19} y={y + 23} textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--brand)">{i + 1}</text>
                <text x={x + boxWidth / 2} y={firstY} textAnchor="middle" fontSize="13" fontWeight="600" fill="var(--ink)">
                  {lines.map((line, li) => <tspan key={li} x={x + boxWidth / 2} dy={li === 0 ? 0 : 18}>{line}</tspan>)}
                </text>
                {detailLines.length > 0 && (
                  <text x={x + boxWidth / 2} y={firstY + lines.length * 18 + 6} textAnchor="middle" fontSize="11" fill="var(--soft)">
                    {detailLines.map((line, li) => <tspan key={li} x={x + boxWidth / 2} dy={li === 0 ? 0 : 14}>{line}</tspan>)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </VisualFrame>
  );
}

function CycleVisual({ visual }) {
  const items = Array.isArray(visual.items) ? visual.items.filter((i) => i?.label?.trim()).slice(0, 6) : [];
  if (items.length < 3) return null;
  const count = items.length;
  const width = 680;
  const height = count >= 5 ? 390 : 350;
  const cx = width / 2;
  const cy = height / 2;
  const rx = 228;
  const ry = count >= 5 ? 128 : 112;
  const nodeW = 162;
  const nodeH = 74;

  return (
    <VisualFrame
      visual={visual}
      type="cycle"
      srContent={<ol className="sr-only">{items.map((item, i) => <li key={i}>{item.label}{item.note ? `: ${item.note}` : ''}</li>)}</ol>}
    >
      <div className="px-3 py-4">
        <svg
          role="img"
          aria-label={`${visual.title}: repeating cycle of ${items.map((i) => i.label).join(', then ')}`}
          viewBox={`0 0 ${width} ${height}`}
          className="mx-auto h-auto w-full max-w-[680px]"
        >
          <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill="none" stroke="var(--brand)" strokeOpacity="0.35" strokeWidth="2.5" strokeDasharray="6 6" />
          {items.map((_, i) => {
            const midA = -Math.PI / 2 + ((i + 0.5) / count) * Math.PI * 2;
            const ax = cx + Math.cos(midA) * rx;
            const ay = cy + Math.sin(midA) * ry;
            const tx = -Math.sin(midA) * rx;
            const ty = Math.cos(midA) * ry;
            const len = Math.hypot(tx, ty) || 1;
            const ux = tx / len;
            const uy = ty / len;
            const pts = `${ax + ux * 8},${ay + uy * 8} ${ax - ux * 5 - uy * 6},${ay - uy * 5 + ux * 6} ${ax - ux * 5 + uy * 6},${ay - uy * 5 - ux * 6}`;
            return <polygon key={`arrow-${i}`} points={pts} fill="var(--brand)" />;
          })}
          {visual.center && (
            <g>
              <rect x={cx - 86} y={cy - 28} width="172" height="56" rx="28" fill="var(--brand-soft)" stroke="var(--brand)" strokeOpacity="0.35" strokeWidth="1.5" />
              <text x={cx} y={cy + 4} textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--brand)">
                {wrapLabel(visual.center, 20, 2).map((line, li, arr) => (
                  <tspan key={li} x={cx} dy={li === 0 ? (arr.length === 2 ? -6 : 0) : 16}>{line}</tspan>
                ))}
              </text>
            </g>
          )}
          {items.map((item, i) => {
            const s = SERIES_TW[i % SERIES_TW.length];
            const a = -Math.PI / 2 + (i / count) * Math.PI * 2;
            const nx = cx + Math.cos(a) * rx - nodeW / 2;
            const ny = cy + Math.sin(a) * ry - nodeH / 2;
            const labelLines = wrapLabel(item.label, 18, 2);
            const noteLines = item.note ? wrapLabel(item.note, 23, 2) : [];
            return (
              <g key={`${i}-${item.label}`}>
                <rect x={nx} y={ny} width={nodeW} height={nodeH} rx="13" fill="var(--surface)" stroke={s.hex} strokeOpacity="0.45" strokeWidth="1.6" />
                <circle cx={nx + 18} cy={ny + 18} r="10.5" fill={s.hex} />
                <text x={nx + 18} y={ny + 22} textAnchor="middle" fontSize="11" fontWeight="700" fill="#ffffff">{i + 1}</text>
                <text x={nx + 35} y={ny + (noteLines.length ? 22 : labelLines.length === 2 ? 32 : 41)} fontSize="12.5" fontWeight="700" fill="var(--ink)">
                  {labelLines.map((line, li) => <tspan key={li} x={nx + 35} dy={li === 0 ? 0 : 15}>{line}</tspan>)}
                </text>
                {noteLines.length > 0 && (
                  <text x={nx + 12} y={ny + 50} fontSize="10.5" fill="var(--soft)">
                    {noteLines.map((line, li) => <tspan key={li} x={nx + 12} dy={li === 0 ? 0 : 13}>{line}</tspan>)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </VisualFrame>
  );
}

function ComparisonVisual({ visual }) {
  const cols = Array.isArray(visual.columns) ? visual.columns.filter((c) => c?.heading?.trim() && (c.points ?? []).length).slice(0, 3) : [];
  if (cols.length < 2) return null;
  return (
    <VisualFrame visual={visual} type="comparison">
      <div className={cn('grid gap-3 p-4', cols.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
        {cols.map((col, i) => {
          const s = SERIES_TW[i % SERIES_TW.length];
          const points = (col.points ?? []).filter((p) => typeof p === 'string' && p.trim());
          return (
            <div key={`${i}-${col.heading}`} className={cn('overflow-hidden rounded-xl border bg-surface', s.border)}>
              <div className={cn('border-b px-3.5 py-2.5', s.head, s.border)}>
                {col.badge && <p className={cn('text-[10px] font-bold uppercase tracking-wider', s.badge)}>{col.badge}</p>}
                <h4 className={cn('text-sm font-semibold', s.text)}>{col.heading}</h4>
              </div>
              <ul className="space-y-2 px-3.5 py-3 text-sm leading-snug text-ink">
                {points.map((pt, pi) => (
                  <li key={pi} className="flex items-start gap-2">
                    <span className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', s.bar)} aria-hidden="true" />
                    <span>{pt}</span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </VisualFrame>
  );
}

function HierarchyVisual({ visual }) {
  const branches = Array.isArray(visual.branches) ? visual.branches.filter((b) => b?.label?.trim()).slice(0, 5) : [];
  if (!visual.root?.label?.trim() || branches.length < 2) return null;
  const gridCols = branches.length === 2 ? 'sm:grid-cols-2' : branches.length === 4 ? 'sm:grid-cols-2 lg:grid-cols-4' : branches.length === 5 ? 'sm:grid-cols-2 lg:grid-cols-5' : 'sm:grid-cols-3';

  return (
    <VisualFrame visual={visual} type="hierarchy">
      <div className="p-4">
        <div className="mx-auto max-w-md rounded-xl bg-brand px-4 py-3 text-center text-white shadow-sm">
          <p className="text-sm font-semibold">{visual.root.label}</p>
          {visual.root.note && <p className="mt-0.5 text-xs text-white/85">{visual.root.note}</p>}
        </div>
        <div className="mx-auto h-5 w-0.5 bg-brand/40" aria-hidden="true" />
        <div className="hidden h-0.5 bg-brand/30 sm:mx-12 sm:block" aria-hidden="true" />
        <div className={cn('grid gap-3 sm:pt-3', gridCols)}>
          {branches.map((b, i) => {
            const s = SERIES_TW[i % SERIES_TW.length];
            const children = (b.children ?? []).filter((c) => typeof c === 'string' && c.trim());
            return (
              <div key={`${i}-${b.label}`} className={cn('relative rounded-xl border border-t-4 bg-surface p-3', s.border, s.top)}>
                <h4 className={cn('text-sm font-semibold', s.text)}>{b.label}</h4>
                {b.note && <p className="mt-1 text-xs leading-relaxed text-soft">{b.note}</p>}
                {children.length > 0 && (
                  <ul className="mt-2 space-y-1 border-t border-line pt-2 text-xs text-ink">
                    {children.map((ch, ci) => (
                      <li key={ci} className="flex items-start gap-1.5">
                        <span className={cn('mt-1.5 size-1 shrink-0 rounded-full', s.bar)} aria-hidden="true" />
                        <span>{ch}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </VisualFrame>
  );
}

function LayersVisual({ visual }) {
  const layers = Array.isArray(visual.layers) ? visual.layers.filter((l) => l?.label?.trim()).slice(0, 6) : [];
  if (layers.length < 3) return null;
  const pyramid = visual.style === 'pyramid';

  return (
    <VisualFrame visual={visual} type="layers">
      <div className="flex flex-col items-center gap-2 p-4">
        {layers.map((l, i) => {
          const s = SERIES_TW[i % SERIES_TW.length];
          const widthPct = pyramid ? Math.round(54 + (46 * i) / Math.max(1, layers.length - 1)) : 100;
          return (
            <div
              key={`${i}-${l.label}`}
              style={{ width: `${widthPct}%` }}
              className={cn('flex min-w-[230px] max-w-full items-center gap-3 rounded-xl border px-3.5 py-2.5 transition-all', s.head, s.border)}
            >
              <span className={cn('grid size-7 shrink-0 place-items-center rounded-lg text-xs font-bold text-white', s.bar)}>{i + 1}</span>
              <div className="min-w-0 flex-1">
                <p className={cn('text-sm font-semibold leading-snug', s.text)}>{l.label}</p>
                {l.detail && <p className="mt-0.5 text-xs leading-snug text-soft">{l.detail}</p>}
              </div>
            </div>
          );
        })}
      </div>
    </VisualFrame>
  );
}

function ConceptMapVisual({ visual }) {
  const nodes = Array.isArray(visual.nodes) ? visual.nodes.filter((n) => n?.label?.trim()).slice(0, 6) : [];
  if (!visual.center?.label?.trim() || nodes.length < 3) return null;
  const leftNodes = nodes.filter((_, i) => i % 2 === 0);
  const rightNodes = nodes.filter((_, i) => i % 2 === 1);

  const renderNode = (node, idx) => {
    const s = SERIES_TW[idx % SERIES_TW.length];
    return (
      <div key={`${idx}-${node.label}`} className={cn('rounded-xl border bg-surface p-3 shadow-xs', s.border)}>
        {node.relation && <p className={cn('mb-0.5 text-[10px] font-bold uppercase tracking-wider', s.badge)}>{node.relation}</p>}
        <p className={cn('text-sm font-semibold leading-snug', s.text)}>{node.label}</p>
        {node.note && <p className="mt-1 text-xs leading-relaxed text-soft">{node.note}</p>}
      </div>
    );
  };

  return (
    <VisualFrame visual={visual} type="concept_map">
      <div className="grid items-center gap-4 p-4 md:grid-cols-[1fr_minmax(10rem,13rem)_1fr]">
        <div className="order-2 space-y-2.5 md:order-1">
          {leftNodes.map((n, i) => renderNode(n, i * 2))}
        </div>
        <div className="order-1 flex flex-col items-center md:order-2">
          <div className="w-full rounded-2xl bg-brand px-4 py-5 text-center text-white shadow-sm ring-4 ring-brand/15">
            <p className="text-sm font-bold leading-snug">{visual.center.label}</p>
            {visual.center.note && <p className="mt-1 text-xs text-white/85">{visual.center.note}</p>}
          </div>
          <p className="mt-1.5 hidden text-[11px] font-medium text-faint md:block">← connected ideas →</p>
        </div>
        <div className="order-3 space-y-2.5">
          {rightNodes.map((n, i) => renderNode(n, i * 2 + 1))}
        </div>
      </div>
    </VisualFrame>
  );
}

function TimelineVisual({ visual }) {
  const events = Array.isArray(visual.events) ? visual.events.filter((e) => e?.label?.trim() && e?.title?.trim()).slice(0, 6) : [];
  if (events.length < 2) return null;

  return (
    <VisualFrame visual={visual} type="timeline">
      <ol className="space-y-3 p-4">
        {events.map((ev, i) => {
          const s = SERIES_TW[i % SERIES_TW.length];
          const isLast = i === events.length - 1;
          return (
            <li key={`${i}-${ev.label}`} className="grid grid-cols-[5.5rem_1.25rem_1fr] items-start gap-x-2.5 sm:grid-cols-[7.5rem_1.5rem_1fr]">
              <span className={cn('mt-0.5 truncate rounded-md border px-2 py-0.5 text-center text-xs font-semibold', s.head, s.border, s.text)} title={ev.label}>
                {ev.label}
              </span>
              <div className="relative flex flex-col items-center self-stretch">
                <span className={cn('mt-1.5 size-3 shrink-0 rounded-full ring-4 ring-surface', s.bar)} aria-hidden="true" />
                {!isLast && <span className="mt-1 w-0.5 flex-1 bg-line-strong" aria-hidden="true" />}
              </div>
              <div className={cn('rounded-xl border border-line bg-surface px-3.5 py-2', !isLast && 'mb-1')}>
                <p className="text-sm font-semibold text-ink">{ev.title}</p>
                {ev.detail && <p className="mt-0.5 text-xs leading-relaxed text-soft">{ev.detail}</p>}
              </div>
            </li>
          );
        })}
      </ol>
    </VisualFrame>
  );
}

function ChartVisual({ visual }) {
  const bars = Array.isArray(visual.bars) ? visual.bars.filter((b) => b?.label?.trim() && Number.isFinite(Number(b.value)) && Number(b.value) >= 0).slice(0, 6) : [];
  if (bars.length < 2) return null;
  const maxVal = Math.max(...bars.map((b) => Number(b.value)), 1);
  const unit = visual.unit ? (visual.unit === '%' ? '%' : ` ${visual.unit}`) : '';

  return (
    <VisualFrame visual={visual} type="chart">
      <div className="space-y-3 p-4" role="img" aria-label={`${visual.title}: ${bars.map((b) => `${b.label} ${formatNumber(b.value)}${unit}`).join(', ')}`}>
        {bars.map((b, i) => {
          const s = SERIES_TW[i % SERIES_TW.length];
          const pct = Math.max(2, Math.round((Number(b.value) / maxVal) * 100));
          return (
            <div key={`${i}-${b.label}`} className="grid items-center gap-2 sm:grid-cols-[minmax(7rem,12rem)_1fr_5.5rem]">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-ink" title={b.label}>{b.label}</p>
                {b.note && <p className="truncate text-xs text-faint" title={b.note}>{b.note}</p>}
              </div>
              <div className="h-4 w-full overflow-hidden rounded-full border border-line bg-surface">
                <div className={cn('h-full rounded-full transition-all', s.bar)} style={{ width: `${pct}%` }} />
              </div>
              <p className={cn('text-right text-sm font-semibold tabular-nums', s.text)}>{formatNumber(b.value)}{unit}</p>
            </div>
          );
        })}
      </div>
      <ul className="sr-only">
        {bars.map((b, i) => <li key={i}>{b.label}: {formatNumber(b.value)}{unit}{b.note ? ` (${b.note})` : ''}</li>)}
      </ul>
    </VisualFrame>
  );
}

function IllustrationVisual({ visual }) {
  const dataUri = useMemo(() => svgToDataUri(visual.svg), [visual.svg]);
  if (!dataUri) return null;
  const alt = visual.alt || visual.description || visual.title || 'Custom lesson graphic';

  return (
    <VisualFrame visual={visual} type="illustration">
      <div className="p-4">
        <div className="overflow-hidden rounded-xl border border-line bg-white p-2 shadow-xs">
          <img src={dataUri} alt={alt} className="mx-auto block h-auto max-h-[28rem] w-full object-contain" />
        </div>
        {visual.caption && <p className="mt-2.5 text-center text-xs italic text-faint">{visual.caption}</p>}
      </div>
    </VisualFrame>
  );
}

function ImageVisual({ visual }) {
  const [failed, setFailed] = useState(false);
  const src = visual.fileId ? fileUrl(visual.fileId) : null;
  if (!src) return null;
  const alt = visual.alt || visual.title || 'Lesson figure';

  return (
    <VisualFrame visual={visual} type="image" eyebrow="Figure">
      <div className="p-4">
        {failed ? (
          <div className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-line-strong bg-surface px-4 py-8 text-center">
            <ImageIcon className="size-6 text-faint" aria-hidden="true" />
            <p className="text-sm font-medium text-soft">Image unavailable right now</p>
            <p className="text-xs text-faint">{alt}</p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-line bg-white p-2 shadow-xs dark:bg-surface">
            <img src={src} alt={alt} onError={() => setFailed(true)} className="mx-auto block h-auto max-h-[30rem] w-full rounded-lg object-contain" />
          </div>
        )}
        {(visual.caption || visual.credit) && (
          <p className="mt-2.5 text-center text-xs text-faint">
            {visual.caption && <span className="italic">{visual.caption}</span>}
            {visual.caption && visual.credit && ' · '}
            {visual.credit && <span>Source: {visual.credit}</span>}
          </p>
        )}
      </div>
    </VisualFrame>
  );
}

/** Renders any supported visual guide type cleanly (defaults to `process` for legacy payloads). */
export function RenderModuleVisual({ visual }) {
  if (!visual || typeof visual !== 'object') return null;
  const type = visual.type || 'process';
  switch (type) {
    case 'cycle': return <CycleVisual visual={visual} />;
    case 'comparison': return <ComparisonVisual visual={visual} />;
    case 'hierarchy': return <HierarchyVisual visual={visual} />;
    case 'layers': return <LayersVisual visual={visual} />;
    case 'concept_map': return <ConceptMapVisual visual={visual} />;
    case 'timeline': return <TimelineVisual visual={visual} />;
    case 'chart': return <ChartVisual visual={visual} />;
    case 'illustration': return <IllustrationVisual visual={visual} />;
    case 'image': return <ImageVisual key={visual.fileId} visual={visual} />;
    case 'process':
    default:
      return <ProcessVisual visual={visual} />;
  }
}
