import { CheckCircle2, ClipboardPaste, Copy, ImagePlus, Plus, RotateCcw, Sparkles, Trash2, Upload } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useOptionalAuth } from '../auth/AuthContext.jsx';
import { api, errorMessage } from '../lib/api.js';
import { copyToClipboard, inspectPastedResponse, readFromClipboard } from '../lib/externalAi.js';
import {
  RenderModuleVisual,
  VISUAL_CATALOG,
  createDefaultVisual,
  getVisualValidationError,
} from './ModuleVisuals.jsx';
import { toast } from './toast.jsx';
import { Badge, Button, Card, CardHeader, Field, IconButton, Input, Select, Textarea } from './ui.jsx';

export { VISUAL_CATALOG };

export const DEFAULT_LEARNING_VISUAL = {
  type: 'process',
  title: 'Concept pathway',
  description: 'Follow how the key ideas connect from start to finish.',
  steps: ['Key idea', 'Apply the idea', 'Check your reasoning'],
};

export const DEFAULT_SELF_CHECK = {
  prompt: 'Which statement best describes the key idea in this lesson?',
  options: ['The correct explanation', 'A common misconception', 'An unrelated idea'],
  correctIndex: 0,
  explanation: 'Review the lesson explanation and compare each choice with the key concept.',
};

const cleanLines = (text, limit) => String(text ?? '').split('\n').map((line) => line.trim()).filter(Boolean).slice(0, limit);

/** Textarea wrapper that lets authors press Enter freely without losing trailing blank lines while typing. */
function LinesTextarea({ value, onCommit, ...props }) {
  const [draft, setDraft] = useState(value);
  const lastCommitted = useRef(value);
  useEffect(() => {
    if (value !== lastCommitted.current) {
      setDraft(value);
      lastCommitted.current = value;
    }
  }, [value]);
  return (
    <Textarea
      {...props}
      value={draft}
      onChange={(event) => {
        const next = event.target.value;
        setDraft(next);
        const committed = onCommit(next);
        lastCommitted.current = committed;
      }}
    />
  );
}

/** Accessible, multi-format visual guide renderer (diagrams, charts, SVG illustrations, uploaded images). */
export function LearningVisual({ visual }) {
  return <RenderModuleVisual visual={visual} />;
}

/** One ungraded multiple-choice check; answers are revealed only after the learner checks. */
export function QuickCheck({ check }) {
  const [selected, setSelected] = useState(null);
  const [submitted, setSubmitted] = useState(false);
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const options = Array.isArray(check?.options) ? check.options.filter((option) => typeof option === 'string').slice(0, 5) : [];
  const answer = Number.isInteger(check?.correctIndex) ? check.correctIndex : 0;
  if (options.length < 2 || answer < 0 || answer >= options.length) return null;
  const correct = submitted && selected === answer;

  return (
    <Card className="my-6 border-brand/25 bg-brand-soft/20">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink"><CheckCircle2 className="size-4 text-brand" aria-hidden="true" />Quick check</div>
        <Badge tone="brand">Ungraded practice</Badge>
      </div>
      <form onSubmit={(event) => { event.preventDefault(); if (selected !== null) setSubmitted(true); }}>
        <fieldset>
          <legend className="text-sm font-medium leading-relaxed text-ink">{check.prompt}</legend>
          <div className="mt-3 space-y-2">
            {options.map((option, index) => {
              const isAnswer = submitted && index === answer;
              const isSelected = selected === index;
              return (
                <label key={`${index}-${option}`} className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-sm transition-colors ${isAnswer ? 'border-ok/50 bg-ok/10' : isSelected ? 'border-brand bg-brand-soft/50' : 'border-line bg-surface hover:border-brand/40'}`}>
                  <input
                    className="mt-0.5 accent-[var(--brand)]"
                    type="radio"
                    name={`quick-check-${reactId}`}
                    value={index}
                    checked={isSelected}
                    onChange={() => { setSelected(index); setSubmitted(false); }}
                    aria-describedby={submitted && isAnswer ? `quick-check-answer-${reactId}` : undefined}
                  />
                  <span className="text-soft">{option}</span>
                  {isAnswer && <span className="ml-auto shrink-0 text-xs font-semibold text-ok">Answer</span>}
                </label>
              );
            })}
          </div>
        </fieldset>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {!submitted ? (
            <Button type="submit" size="sm" disabled={selected === null}>Check answer</Button>
          ) : (
            <>
              <p role="status" aria-live="polite" className={`text-sm font-semibold ${correct ? 'text-ok' : 'text-warn'}`}>
                {correct ? 'Correct — nice work.' : `Not quite. The best answer is “${options[answer]}”.`}
              </p>
              <Button type="button" size="sm" variant="ghost" icon={RotateCcw} onClick={() => { setSelected(null); setSubmitted(false); }}>Try again</Button>
            </>
          )}
        </div>
        {submitted && check.explanation && <p id={`quick-check-answer-${reactId}`} className="mt-2 text-sm leading-relaxed text-soft">{check.explanation}</p>}
      </form>
    </Card>
  );
}

function VisualTypeFields({ visual, setVisual, disabled, onPickImage, onDropImage, onPickSvg, uploading }) {
  const type = visual.type || 'process';
  const [dragging, setDragging] = useState(false);

  if (type === 'image') {
    const firstImage = (list) => [...(list ?? [])].find((f) => f && /^image\/(png|jpeg|webp|gif)$/.test(f.type));
    return (
      <div className="space-y-3">
        <div
          onDragOver={(e) => { if (!disabled && onDropImage) { e.preventDefault(); setDragging(true); } }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            setDragging(false);
            if (disabled || !onDropImage) return;
            const file = firstImage(e.dataTransfer?.files);
            if (file) { e.preventDefault(); onDropImage(file); }
          }}
          onPaste={(e) => {
            if (disabled || !onDropImage) return;
            const file = firstImage(e.clipboardData?.files);
            if (file) { e.preventDefault(); onDropImage(file); }
          }}
          className={`flex flex-wrap items-center gap-3 rounded-xl border border-dashed p-3 transition-colors ${dragging ? 'border-brand bg-brand-soft/30' : 'border-line-strong bg-raised/30'}`}
        >
          <Button type="button" size="sm" variant="secondary" icon={Upload} loading={uploading} disabled={disabled} onClick={onPickImage}>
            {visual.fileId ? 'Replace image' : 'Upload image'}
          </Button>
          <p className="text-xs text-soft">
            {visual.fileId ? 'Image attached and embedded in PDF & Word exports (PNG/JPEG). Drag or paste a new image to replace.' : 'Choose, drag and drop, or paste a PNG, JPEG, WebP, or GIF diagram, chart, or photo.'}
          </p>
        </div>
        <Field label="Alt text" hint="Describes the graphic for screen readers and when offline.">
          <Input disabled={disabled} maxLength={300} value={visual.alt ?? ''} onChange={(e) => setVisual({ alt: e.target.value })} placeholder="e.g. Labeled diagram of a plant cell" />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Caption (optional)">
            <Input disabled={disabled} maxLength={240} value={visual.caption ?? ''} onChange={(e) => setVisual({ caption: e.target.value })} placeholder="Figure caption shown underneath" />
          </Field>
          <Field label="Source / credit (optional)">
            <Input disabled={disabled} maxLength={160} value={visual.credit ?? ''} onChange={(e) => setVisual({ credit: e.target.value })} placeholder="e.g. Adapted from OpenStax" />
          </Field>
        </div>
      </div>
    );
  }

  if (type === 'illustration') {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-soft">Paste static SVG markup below or load an <code className="font-mono">.svg</code> file (max 24 KB). Embedded directly in PDF and Word exports.</span>
          {!disabled && onPickSvg && (
            <Button type="button" size="sm" variant="secondary" icon={Upload} onClick={onPickSvg}>
              Upload .svg file
            </Button>
          )}
        </div>
        <Field label="SVG markup" hint="Static shapes only (<rect>, <circle>, <path>, <line>, <polygon>, <text>). Scripts, inline styles, and external URLs are stripped automatically and rendered as an isolated image.">
          <Textarea rows={6} className="font-mono text-xs" disabled={disabled} maxLength={24_000} value={visual.svg ?? ''} onChange={(e) => setVisual({ svg: e.target.value })} placeholder='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">…</svg>' />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Alt text">
            <Input disabled={disabled} maxLength={300} value={visual.alt ?? ''} onChange={(e) => setVisual({ alt: e.target.value })} placeholder="Briefly describe what the illustration shows" />
          </Field>
          <Field label="Caption (optional)">
            <Input disabled={disabled} maxLength={240} value={visual.caption ?? ''} onChange={(e) => setVisual({ caption: e.target.value })} placeholder="Optional caption under the figure" />
          </Field>
        </div>
      </div>
    );
  }

  if (type === 'comparison') {
    const columns = Array.isArray(visual.columns) ? visual.columns : [];
    const updateCol = (idx, patch) => setVisual({ columns: columns.map((c, i) => (i === idx ? { ...c, ...patch } : c)) });
    return (
      <div className="space-y-3">
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {columns.map((col, idx) => {
            const serialized = (col.points ?? []).join('\n');
            return (
              <div key={idx} className="space-y-2 rounded-xl border border-line bg-surface p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-soft">Column {idx + 1}</span>
                  {!disabled && columns.length > 2 && (
                    <Button type="button" size="sm" variant="ghost" onClick={() => setVisual({ columns: columns.filter((_, i) => i !== idx) })}>Remove</Button>
                  )}
                </div>
                <Input disabled={disabled} maxLength={80} value={col.heading ?? ''} onChange={(e) => updateCol(idx, { heading: e.target.value })} placeholder="Heading" aria-label={`Column ${idx + 1} heading`} />
                <Input disabled={disabled} maxLength={40} value={col.badge ?? ''} onChange={(e) => updateCol(idx, { badge: e.target.value })} placeholder="Short tag (optional)" aria-label={`Column ${idx + 1} tag`} />
                <LinesTextarea
                  rows={3}
                  disabled={disabled}
                  maxLength={900}
                  value={serialized}
                  placeholder="One point per line (1–5)"
                  aria-label={`Column ${idx + 1} points`}
                  onCommit={(raw) => {
                    const pts = cleanLines(raw, 5);
                    updateCol(idx, { points: pts });
                    return pts.join('\n');
                  }}
                />
              </div>
            );
          })}
        </div>
        {!disabled && columns.length < 3 && (
          <Button type="button" size="sm" variant="ghost" icon={Plus} onClick={() => setVisual({ columns: [...columns, { heading: `Option ${columns.length + 1}`, badge: '', points: ['Key characteristic'] }] })}>
            Add third column
          </Button>
        )}
      </div>
    );
  }

  if (type === 'hierarchy') {
    const root = visual.root ?? { label: '', note: '' };
    const branches = Array.isArray(visual.branches) ? visual.branches : [];
    const updateBranch = (idx, patch) => setVisual({ branches: branches.map((b, i) => (i === idx ? { ...b, ...patch } : b)) });
    return (
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Root topic"><Input disabled={disabled} maxLength={100} value={root.label ?? ''} onChange={(e) => setVisual({ root: { ...root, label: e.target.value } })} /></Field>
          <Field label="Root subtitle (optional)"><Input disabled={disabled} maxLength={140} value={root.note ?? ''} onChange={(e) => setVisual({ root: { ...root, note: e.target.value } })} /></Field>
        </div>
        <div className="space-y-2">
          {branches.map((b, idx) => (
            <div key={idx} className="grid gap-2 rounded-xl border border-line bg-surface p-2.5 sm:grid-cols-[1fr_1fr_1.2fr_auto] sm:items-start">
              <Input disabled={disabled} maxLength={90} value={b.label ?? ''} onChange={(e) => updateBranch(idx, { label: e.target.value })} placeholder={`Branch ${idx + 1}`} aria-label={`Branch ${idx + 1} label`} />
              <Input disabled={disabled} maxLength={140} value={b.note ?? ''} onChange={(e) => updateBranch(idx, { note: e.target.value })} placeholder="Short note (optional)" aria-label={`Branch ${idx + 1} note`} />
              <Input disabled={disabled} maxLength={320} value={(b.children ?? []).join(', ')} onChange={(e) => updateBranch(idx, { children: e.target.value.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 4) })} placeholder="Sub-items, comma-separated" aria-label={`Branch ${idx + 1} sub-items`} />
              {!disabled && branches.length > 2 && (
                <IconButton size="sm" icon={Trash2} label={`Remove branch ${idx + 1}`} onClick={() => setVisual({ branches: branches.filter((_, i) => i !== idx) })} />
              )}
            </div>
          ))}
        </div>
        {!disabled && branches.length < 5 && (
          <Button type="button" size="sm" variant="ghost" icon={Plus} onClick={() => setVisual({ branches: [...branches, { label: `Branch ${branches.length + 1}`, note: '', children: [] }] })}>
            Add branch
          </Button>
        )}
      </div>
    );
  }

  if (type === 'cycle') {
    const items = Array.isArray(visual.items) ? visual.items : [];
    const serialized = items.map((i) => (i.note ? `${i.label} :: ${i.note}` : i.label)).join('\n');
    return (
      <div className="space-y-3">
        <Field label="Center label (optional)" hint="Shown in the middle of the loop.">
          <Input disabled={disabled} maxLength={80} value={visual.center ?? ''} onChange={(e) => setVisual({ center: e.target.value })} placeholder="e.g. Water cycle" />
        </Field>
        <Field label="Cycle stages" hint="One stage per line (3–6). Add “ :: short note ” after a stage to include a detail.">
          <LinesTextarea
            rows={4}
            disabled={disabled}
            maxLength={1400}
            value={serialized}
            onCommit={(raw) => {
              const next = cleanLines(raw, 6).map((line) => {
                const [label, ...rest] = line.split('::');
                return { label: label.trim(), note: rest.join('::').trim() || undefined };
              }).filter((i) => i.label);
              setVisual({ items: next });
              return next.map((i) => (i.note ? `${i.label} :: ${i.note}` : i.label)).join('\n');
            }}
          />
        </Field>
      </div>
    );
  }

  if (type === 'layers') {
    const layers = Array.isArray(visual.layers) ? visual.layers : [];
    const serialized = layers.map((l) => (l.detail ? `${l.label} :: ${l.detail}` : l.label)).join('\n');
    return (
      <div className="space-y-3">
        <Field label="Layout">
          <Select disabled={disabled} value={visual.style === 'pyramid' ? 'pyramid' : 'stack'} onChange={(e) => setVisual({ style: e.target.value })}>
            <option value="stack">Stacked bands (equal width)</option>
            <option value="pyramid">Pyramid (narrow top to wide base)</option>
          </Select>
        </Field>
        <Field label="Layers (top to bottom)" hint="One layer per line (3–6). Add “ :: detail ” for a short description.">
          <LinesTextarea
            rows={4}
            disabled={disabled}
            maxLength={1400}
            value={serialized}
            onCommit={(raw) => {
              const next = cleanLines(raw, 6).map((line) => {
                const [label, ...rest] = line.split('::');
                return { label: label.trim(), detail: rest.join('::').trim() || undefined };
              }).filter((l) => l.label);
              setVisual({ layers: next });
              return next.map((l) => (l.detail ? `${l.label} :: ${l.detail}` : l.label)).join('\n');
            }}
          />
        </Field>
      </div>
    );
  }

  if (type === 'concept_map') {
    const center = visual.center ?? { label: '', note: '' };
    const nodes = Array.isArray(visual.nodes) ? visual.nodes : [];
    const serialized = nodes.map((n) => [n.label, n.relation || '', n.note || ''].filter((p, idx) => idx === 0 || p || (idx === 1 && n.note)).join(' :: ')).join('\n');
    return (
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Central concept"><Input disabled={disabled} maxLength={90} value={center.label ?? ''} onChange={(e) => setVisual({ center: { ...center, label: e.target.value } })} /></Field>
          <Field label="Central note (optional)"><Input disabled={disabled} maxLength={140} value={center.note ?? ''} onChange={(e) => setVisual({ center: { ...center, note: e.target.value } })} /></Field>
        </div>
        <Field label="Connected concepts" hint="One per line (3–6). Optional format: “Concept :: link label :: short note”.">
          <LinesTextarea
            rows={4}
            disabled={disabled}
            maxLength={1500}
            value={serialized}
            onCommit={(raw) => {
              const next = cleanLines(raw, 6).map((line) => {
                const parts = line.split('::').map((p) => p.trim());
                if (parts.length === 2) return { label: parts[0], note: parts[1] || undefined };
                return { label: parts[0], relation: parts[1] || undefined, note: parts.slice(2).join(' ').trim() || undefined };
              }).filter((n) => n.label);
              setVisual({ nodes: next });
              return next.map((n) => [n.label, n.relation || '', n.note || ''].filter((p, idx) => idx === 0 || p || (idx === 1 && n.note)).join(' :: ')).join('\n');
            }}
          />
        </Field>
      </div>
    );
  }

  if (type === 'timeline') {
    const events = Array.isArray(visual.events) ? visual.events : [];
    const serialized = events.map((ev) => [ev.label, ev.title, ev.detail].filter(Boolean).join(' | ')).join('\n');
    return (
      <Field label="Milestones" hint="One per line (2–6): “Date or phase | Title | optional detail”.">
        <LinesTextarea
          rows={4}
          disabled={disabled}
          maxLength={1500}
          value={serialized}
          onCommit={(raw) => {
            const next = cleanLines(raw, 6).map((line) => {
              const parts = line.split('|').map((p) => p.trim());
              return { label: parts[0] || '', title: parts[1] || parts[0] || '', detail: parts.slice(2).join(' | ').trim() || undefined };
            }).filter((e) => e.label && e.title);
            setVisual({ events: next });
            return next.map((ev) => [ev.label, ev.title, ev.detail].filter(Boolean).join(' | ')).join('\n');
          }}
        />
      </Field>
    );
  }

  if (type === 'chart') {
    const bars = Array.isArray(visual.bars) ? visual.bars : [];
    const serialized = bars.map((b) => [b.label, String(b.value ?? 0), b.note].filter(Boolean).join(' | ')).join('\n');
    return (
      <div className="space-y-3">
        <Field label="Unit (optional)" hint="e.g. %, ATP, ms, GB, kg">
          <Input disabled={disabled} maxLength={24} value={visual.unit ?? ''} onChange={(e) => setVisual({ unit: e.target.value })} placeholder="%" />
        </Field>
        <Field label="Bars" hint="One per line (2–6): “Label | number | optional note”.">
          <LinesTextarea
            rows={4}
            disabled={disabled}
            maxLength={1200}
            value={serialized}
            onCommit={(raw) => {
              const next = cleanLines(raw, 6).map((line) => {
                const parts = line.split('|').map((p) => p.trim());
                const num = Number(parts[1]);
                return { label: parts[0] || '', value: Number.isFinite(num) && num >= 0 ? num : 0, note: parts.slice(2).join(' ').trim() || undefined };
              }).filter((b) => b.label);
              setVisual({ bars: next });
              return next.map((b) => [b.label, String(b.value ?? 0), b.note].filter(Boolean).join(' | ')).join('\n');
            }}
          />
        </Field>
      </div>
    );
  }

  // Default: `process`
  const steps = Array.isArray(visual.steps) ? visual.steps : [];
  const details = Array.isArray(visual.details) ? visual.details : [];
  const serialized = steps.map((s, i) => (details[i] ? `${s} :: ${details[i]}` : s)).join('\n');
  return (
    <Field label="Steps" hint="One step per line (2–6). Add “ :: short note ” after a step to include an annotation.">
      <LinesTextarea
        rows={4}
        disabled={disabled}
        maxLength={1400}
        value={serialized}
        onCommit={(raw) => {
          const parsed = cleanLines(raw, 6).map((line) => {
            const [step, ...rest] = line.split('::');
            return { step: step.trim(), detail: rest.join('::').trim() };
          }).filter((p) => p.step);
          const nextSteps = parsed.map((p) => p.step);
          const nextDetails = parsed.some((p) => p.detail) ? parsed.map((p) => p.detail) : undefined;
          setVisual({ steps: nextSteps, details: nextDetails });
          return parsed.map((p) => (p.detail ? `${p.step} :: ${p.detail}` : p.step)).join('\n');
        }}
      />
    </Field>
  );
}

/** Teacher authoring controls for module graphics (visual guides) and ungraded practice checks. */
export function LearningFeaturesEditor({ visual, selfCheck, onChange, disabled = false, lessonContext = null }) {
  const auth = useOptionalAuth();
  const canUseAi = Boolean(lessonContext) && !disabled && Boolean(auth?.user) && !auth.isStudent && Boolean(auth.can?.('ai.use'));
  const fileInput = useRef(null);
  const svgInput = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiType, setAiType] = useState('auto');
  const [aiInstruction, setAiInstruction] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiNote, setAiNote] = useState(null);
  const [extOpen, setExtOpen] = useState(false);
  const [extType, setExtType] = useState('illustration');
  const [extInstruction, setExtInstruction] = useState('');
  const [extPrompt, setExtPrompt] = useState('');
  const [extPasted, setExtPasted] = useState('');
  const [extBusy, setExtBusy] = useState(null); // 'prompt' | 'import' | null
  const [extError, setExtError] = useState(null);

  const currentVisual = visual && typeof visual === 'object' ? { type: 'process', ...visual } : null;
  const currentCheck = selfCheck && typeof selfCheck === 'object' ? { ...DEFAULT_SELF_CHECK, ...selfCheck } : null;
  const setVisual = (patch) => onChange({ visual: { ...(currentVisual ?? DEFAULT_LEARNING_VISUAL), ...patch } });
  const setCheck = (patch) => onChange({ selfCheck: { ...DEFAULT_SELF_CHECK, ...currentCheck, ...patch } });

  const handleImageFile = async (file) => {
    if (!file) return;
    setUploading(true);
    try {
      const [saved] = await api.upload([file], '/files?kind=image');
      const fallbackTitle = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Figure';
      onChange({
        visual: {
          type: 'image',
          title: currentVisual?.title?.trim() || fallbackTitle.slice(0, 120),
          ...(currentVisual?.description ? { description: currentVisual.description } : {}),
          fileId: saved.id,
          alt: currentVisual?.alt?.trim() || fallbackTitle.slice(0, 300),
          caption: currentVisual?.caption ?? '',
          credit: currentVisual?.credit ?? '',
        },
      });
      setAiNote(null);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setUploading(false);
    }
  };

  const suggestWithAi = async () => {
    if (!lessonContext || aiBusy) return;
    const lessonTitle = String(lessonContext.title ?? '').trim() || 'Untitled lesson';
    setAiBusy(true);
    setAiNote(null);
    try {
      const res = await api.post('/ai/visual', {
        lessonTitle,
        contentHtml: String(lessonContext.contentHtml ?? ''),
        moduleTitle: lessonContext.moduleTitle ? String(lessonContext.moduleTitle).trim() : undefined,
        preferredType: aiType,
        instruction: aiInstruction.trim() || undefined,
        excludeTypes: Array.isArray(lessonContext.otherVisualTypes) ? lessonContext.otherVisualTypes.slice(0, 6) : [],
      });
      if (res?.visual) {
        onChange({ visual: res.visual });
        setAiOpen(false);
        setAiInstruction('');
        if (res.reason) toast.success(res.reason);
      } else {
        setAiNote(res?.reason || 'No graphic was suggested for this lesson yet.');
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setAiBusy(false);
    }
  };

  const handleSvgFile = async (file) => {
    if (!file) return;
    if (file.size > 24_000) {
      toast.error('SVG files must be 24 KB or smaller. Simplify the graphic or export it as a PNG instead.');
      return;
    }
    try {
      const text = (await file.text()).trim();
      if (!/<svg\b/i.test(text)) {
        toast.error('That file does not contain valid SVG markup.');
        return;
      }
      const fallbackTitle = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Illustration';
      onChange({
        visual: {
          type: 'illustration',
          title: currentVisual?.title?.trim() || fallbackTitle.slice(0, 120),
          ...(currentVisual?.description ? { description: currentVisual.description } : {}),
          svg: text,
          alt: currentVisual?.alt?.trim() || fallbackTitle.slice(0, 300),
          caption: currentVisual?.caption ?? '',
        },
      });
      setAiNote(null);
    } catch {
      toast.error('Could not read that SVG file.');
    }
  };

  const buildExternalVisualPrompt = async () => {
    if (!lessonContext || extBusy) return;
    setExtBusy('prompt');
    setExtError(null);
    try {
      const res = await api.post('/ai/visual/prompt', {
        lessonTitle: String(lessonContext.title ?? '').trim() || 'Untitled lesson',
        contentHtml: String(lessonContext.contentHtml ?? ''),
        moduleTitle: lessonContext.moduleTitle ? String(lessonContext.moduleTitle).trim() : undefined,
        preferredType: extType,
        instruction: extInstruction.trim() || undefined,
        excludeTypes: Array.isArray(lessonContext.otherVisualTypes) ? lessonContext.otherVisualTypes.slice(0, 6) : [],
      });
      setExtPrompt(res.prompt ?? '');
      toast.success('Graphic prompt ready. Copy it into ChatGPT, Claude, or Gemini.');
    } catch (err) {
      setExtError(errorMessage(err));
    } finally {
      setExtBusy(null);
    }
  };

  const importExternalVisual = async () => {
    if (!lessonContext || extBusy || extPasted.trim().length < 10) return;
    setExtBusy('import');
    setExtError(null);
    try {
      const res = await api.post('/ai/visual/import', {
        lessonTitle: String(lessonContext.title ?? '').trim() || 'Lesson graphic',
        pastedResponse: extPasted.trim(),
      });
      if (res?.visual) {
        onChange({ visual: res.visual });
        setExtOpen(false);
        setExtPasted('');
        setAiNote(null);
        toast.success(res.reason || 'Graphic added to the lesson.');
      }
    } catch (err) {
      setExtError(err?.fields?.pastedResponse ?? errorMessage(err));
    } finally {
      setExtBusy(null);
    }
  };

  const extCheck = extOpen ? inspectPastedResponse(extPasted, 'visual') : { tone: 'idle', label: '' };
  const validationError = currentVisual ? getVisualValidationError(currentVisual) : null;
  const diagramChoices = VISUAL_CATALOG.filter((item) => item.type !== 'image');

  return (
    <div className="space-y-4">
      <Card className="border-dashed">
        <input
          ref={fileInput}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="hidden"
          onChange={(e) => {
            handleImageFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <input
          ref={svgInput}
          type="file"
          accept=".svg,image/svg+xml"
          className="hidden"
          onChange={(e) => {
            handleSvgFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <CardHeader
          title="Visual guide / graphic"
          description="Optional. Add a graphic when it makes the lesson clearer — upload an image or SVG, choose a textbook layout, suggest with AI, or paste from an external AI. You can also drop or paste images directly inside the lesson editor above."
          action={!disabled && (
            <div className="flex flex-wrap items-center gap-1.5">
              {canUseAi && (
                <>
                  <Button type="button" size="sm" variant="secondary" icon={Sparkles} onClick={() => { setAiOpen((v) => !v); setExtOpen(false); }}>
                    {currentVisual ? 'Suggest another' : 'Suggest with AI'}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" icon={Copy} onClick={() => { setExtOpen((v) => !v); setAiOpen(false); }}>
                    External AI
                  </Button>
                </>
              )}
              {currentVisual && (
                <Button type="button" size="sm" variant="ghost" icon={Trash2} onClick={() => { onChange({ visual: null }); setAiNote(null); }}>
                  Remove
                </Button>
              )}
            </div>
          )}
        />

        {aiOpen && canUseAi && (
          <div className="mb-4 space-y-3 rounded-xl border border-brand/25 bg-brand-soft/20 p-3">
            <div className="grid gap-3 sm:grid-cols-[14rem_1fr]">
              <Field label="Graphic style">
                <Select value={aiType} onChange={(e) => setAiType(e.target.value)} disabled={aiBusy}>
                  <option value="auto">Let AI choose the best fit</option>
                  {diagramChoices.map((item) => <option key={item.type} value={item.type}>{item.label}</option>)}
                </Select>
              </Field>
              <Field label="What should it illustrate? (optional)">
                <Input
                  value={aiInstruction}
                  maxLength={600}
                  disabled={aiBusy}
                  onChange={(e) => setAiInstruction(e.target.value)}
                  placeholder="e.g. Compare TCP vs UDP, or draw a labeled right triangle"
                />
              </Field>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => setAiOpen(false)} disabled={aiBusy}>Cancel</Button>
              <Button type="button" size="sm" icon={Sparkles} loading={aiBusy} onClick={suggestWithAi}>Generate graphic</Button>
            </div>
          </div>
        )}

        {extOpen && canUseAi && (
          <div className="mb-4 space-y-3 rounded-xl border border-line-strong bg-raised/30 p-3">
            <p className="text-xs text-soft">Copy a graphic prompt into ChatGPT, Claude, or Gemini (ideal for custom SVG illustrations), then paste back the JSON reply or raw <code className="font-mono">&lt;svg&gt;</code> markup.</p>
            <div className="grid gap-3 sm:grid-cols-[14rem_1fr_auto] sm:items-end">
              <Field label="Graphic style">
                <Select value={extType} onChange={(e) => setExtType(e.target.value)} disabled={Boolean(extBusy)}>
                  <option value="auto">Let AI choose the best fit</option>
                  {diagramChoices.map((item) => <option key={item.type} value={item.type}>{item.label}</option>)}
                </Select>
              </Field>
              <Field label="What should it illustrate? (optional)">
                <Input
                  value={extInstruction}
                  maxLength={600}
                  disabled={Boolean(extBusy)}
                  onChange={(e) => setExtInstruction(e.target.value)}
                  placeholder="e.g. Draw a labeled CSS box model or water cycle"
                />
              </Field>
              <Button type="button" size="sm" variant="secondary" icon={Copy} loading={extBusy === 'prompt'} disabled={Boolean(extBusy)} onClick={buildExternalVisualPrompt}>
                Get prompt
              </Button>
            </div>
            {extPrompt && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ink">1. Copy this prompt</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    icon={Copy}
                    onClick={async () => {
                      const ok = await copyToClipboard(extPrompt);
                      if (ok) toast.success('Graphic prompt copied.');
                      else toast.error('Could not copy automatically. Select the prompt and copy it manually.');
                    }}
                  >
                    Copy prompt
                  </Button>
                </div>
                <Textarea rows={5} readOnly value={extPrompt} className="font-mono text-xs" />
              </div>
            )}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-ink">{extPrompt ? '2. Paste the AI response (JSON or <svg>)' : 'Paste a graphic JSON or raw <svg>'}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  icon={ClipboardPaste}
                  onClick={async () => {
                    const clip = await readFromClipboard();
                    if (clip) { setExtPasted(clip); setExtError(null); }
                    else toast.error('Could not read clipboard. Press Ctrl+V / Cmd+V in the box.');
                  }}
                >
                  Paste
                </Button>
              </div>
              <Textarea
                rows={4}
                value={extPasted}
                onChange={(e) => { setExtPasted(e.target.value); setExtError(null); }}
                className="font-mono text-xs"
                maxLength={80_000}
                placeholder='Paste {"visual": {...}} or <svg viewBox="0 0 640 360">...</svg>'
              />
              {extCheck.label && (
                <p className={`text-xs ${extCheck.tone === 'ok' ? 'text-ok' : extCheck.tone === 'warn' ? 'text-warn' : 'text-soft'}`}>{extCheck.label}</p>
              )}
            </div>
            {extError && <p className="text-xs text-bad">{extError}</p>}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => setExtOpen(false)} disabled={Boolean(extBusy)}>Close</Button>
              <Button type="button" size="sm" icon={ImagePlus} loading={extBusy === 'import'} disabled={Boolean(extBusy) || extPasted.trim().length < 10} onClick={importExternalVisual}>Apply graphic</Button>
            </div>
          </div>
        )}

        {aiNote && <p className="mb-3 rounded-lg border border-line bg-raised/60 px-3 py-2 text-xs text-soft">{aiNote}</p>}

        {currentVisual ? (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-[14rem_1fr]">
              <Field label="Graphic style">
                <Select
                  disabled={disabled}
                  value={currentVisual.type || 'process'}
                  onChange={(e) => onChange({ visual: createDefaultVisual(e.target.value, currentVisual) })}
                >
                  {VISUAL_CATALOG.map((item) => <option key={item.type} value={item.type}>{item.label}</option>)}
                </Select>
              </Field>
              <Field label="Title">
                <Input disabled={disabled} value={currentVisual.title ?? ''} maxLength={120} onChange={(e) => setVisual({ title: e.target.value })} />
              </Field>
            </div>
            <Field label="Short description (optional)">
              <Input disabled={disabled} value={currentVisual.description ?? ''} maxLength={320} onChange={(e) => setVisual({ description: e.target.value })} placeholder="One sentence explaining what to notice" />
            </Field>
            <VisualTypeFields
              key={currentVisual.type || 'process'}
              visual={currentVisual}
              setVisual={setVisual}
              disabled={disabled}
              uploading={uploading}
              onPickImage={() => fileInput.current?.click()}
              onDropImage={handleImageFile}
              onPickSvg={() => svgInput.current?.click()}
            />
            {validationError && <p className="text-xs text-warn">{validationError}</p>}
            <LearningVisual visual={currentVisual} />
          </div>
        ) : !disabled ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant="secondary" icon={ImagePlus} loading={uploading} onClick={() => fileInput.current?.click()}>
                Upload image or diagram
              </Button>
              <Button type="button" size="sm" variant="ghost" icon={Upload} onClick={() => svgInput.current?.click()}>
                Upload .svg
              </Button>
              <span className="text-xs text-faint">or pick a built-in textbook graphic below:</span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {diagramChoices.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.type}
                    type="button"
                    onClick={() => { onChange({ visual: createDefaultVisual(item.type) }); setAiNote(null); }}
                    className="flex items-start gap-2.5 rounded-xl border border-line bg-surface p-2.5 text-left transition-colors hover:border-brand/50 hover:bg-brand-soft/15"
                  >
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand">
                      <Icon className="size-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-ink">{item.label}</span>
                      <span className="block text-xs leading-snug text-faint">{item.short}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <p className="text-sm text-faint">No visual guide added to this lesson.</p>
        )}
      </Card>

      <Card className="border-dashed">
        <CardHeader title="Interactive quick check" description="Learners choose an answer, check it, and get immediate ungraded feedback." action={currentCheck && !disabled && <Button type="button" size="sm" variant="ghost" icon={Trash2} onClick={() => onChange({ selfCheck: null })}>Remove</Button>} />
        {currentCheck ? (
          <div className="space-y-3">
            <Field label="Question"><Textarea rows={2} disabled={disabled} value={currentCheck.prompt ?? ''} maxLength={500} onChange={(event) => setCheck({ prompt: event.target.value })} /></Field>
            <Field label="Answer choices" hint="One choice per line; include 2–5 options.">
              <LinesTextarea rows={4} disabled={disabled} maxLength={1200} value={(currentCheck.options ?? []).join('\n')} onCommit={(raw) => {
                const options = cleanLines(raw, 5);
                setCheck({ options, correctIndex: Math.min(currentCheck.correctIndex ?? 0, Math.max(options.length - 1, 0)) });
                return options.join('\n');
              }} />
            </Field>
            <Field label="Correct answer">
              <Select disabled={disabled || currentCheck.options?.length < 2} value={String(currentCheck.correctIndex ?? 0)} onChange={(event) => setCheck({ correctIndex: Number(event.target.value) })}>
                {(currentCheck.options ?? []).map((option, index) => <option key={`${index}-${option}`} value={index}>{String.fromCharCode(65 + index)}. {option.slice(0, 90)}</option>)}
              </Select>
            </Field>
            {currentCheck.options?.length < 2 && <p className="text-xs text-warn">Add at least two answer choices before saving.</p>}
            <Field label="Feedback after checking"><Textarea rows={2} disabled={disabled} value={currentCheck.explanation ?? ''} maxLength={700} onChange={(event) => setCheck({ explanation: event.target.value })} /></Field>
            <QuickCheck check={currentCheck} />
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-soft">Add a short self-check with an answer and explanation.</p>
            {!disabled && <Button type="button" size="sm" variant="secondary" icon={Plus} onClick={() => onChange({ selfCheck: DEFAULT_SELF_CHECK })}>Add a quick check</Button>}
          </div>
        )}
      </Card>
    </div>
  );
}
