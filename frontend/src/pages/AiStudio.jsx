// AI studio: drafts of modules, and of quizzes, examinations and assignments based on a module
// the teacher chose (or on a topic), plus rubrics and writing help.
// Everything the AI writes is a draft. Nothing reaches students until the teacher has
// reviewed it and published it like any other content.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpenCheck, Bot, ChevronDown, ClipboardList, Code2, Copy, FileQuestion, Layers, RotateCcw, Send, Settings2, Sparkles, Table2, Trash2, Wand2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthContext.jsx';
import { AlsoPostToClasses } from '../components/ClassTargets.jsx';
import { FileUpload } from '../components/Files.jsx';
import ModuleExportMenu, { downloadModuleDocument } from '../components/ModuleExportMenu.jsx';
import RichText from '../components/RichText.jsx';
import { toast } from '../components/toast.jsx';
import { Alert, Badge, Button, Card, CardHeader, Checkbox, ConfirmDialog, EmptyState, Field, IconButton, Input, PageHeader, QueryState, SearchInput, Segmented, Select, Switch, Tabs, Textarea } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { extractErrorIssues } from '../lib/externalAi.js';
import { formatScore, plural, relativeTime } from '../lib/format.js';
import { newRequestId } from '../lib/requestId.js';
import { useAction } from '../lib/query.js';
import AiDraftReview from './ai/DraftReview.jsx';
import ExternalAiBox from './ai/ExternalAiBox.jsx';
import QuestionDrafts from './ai/QuestionDrafts.jsx';
import { QUESTION_TYPES } from './classes/quiz/QuestionParts.jsx';
import { classLabel } from './classes/useClass.js';
import { RubricDialog } from './Rubrics.jsx';

const TOOLS = [
  { value: 'module', label: 'Module', icon: Layers },
  { value: 'questions', label: 'Quiz or exam', icon: FileQuestion },
  { value: 'assignment', label: 'Assignment', icon: ClipboardList },
  { value: 'rubric', label: 'Rubric', icon: Table2 },
  { value: 'programming', label: 'Coding problem', icon: Code2 },
  { value: 'assistant', label: 'Writing help', icon: Wand2 },
];

/** Messages for the ways an AI request can fail. Returns true so the default toast is not shown. */
function aiError(err, setError) {
  const text = {
    AI_UNAVAILABLE: err.message || 'AI assistance is not set up on this server. Ask your administrator to connect an AI service.',
    AI_QUOTA_EXCEEDED: 'You have used all of today’s AI requests. The limit resets tomorrow.',
    AI_IN_PROGRESS: 'Another draft is still being generated. Wait for it to finish, then try again.',
    RATE_LIMITED: 'Too many requests in a short time. Wait a minute and try again.',
    // The server's sentence says what to do about it; the note for the field alone does not.
    MODULE_HAS_NO_TEXT: err.message,
  }[err.code] ?? err.fields?.moduleId ?? err.fields?.topic ?? err.fields?.task ?? err.fields?.prompt ?? err.message;
  setError(text);
  return true;
}

const lines = (text) => text.split('\n').map((l) => l.replace(/^[-•*\d.)\s]+/, '').trim()).filter(Boolean);

function OptionsDisclosure({ title = 'More options', hint, children, className = '' }) {
  return (
    <details className={`group rounded-xl border border-line ${className}`}>
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-xl px-3.5 py-3 text-sm font-medium text-ink hover:bg-raised/60">
        <Settings2 className="size-4 shrink-0 text-faint" aria-hidden="true" />
        <span>{title}</span>
        {hint && <span className="ml-auto min-w-0 max-w-[55%] truncate text-right text-xs font-normal text-faint">{hint}</span>}
        <ChevronDown className="size-4 shrink-0 text-faint transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="space-y-4 border-t border-line px-3.5 py-4 sm:px-4">{children}</div>
    </details>
  );
}

export default function AiStudio() {
  const { isAdmin } = useAuth();
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const tool = TOOLS.some((t) => t.value === params.get('tool')) ? params.get('tool') : 'module';
  const draftId = params.get('draft');
  const status = useQuery({ queryKey: ['ai', 'status'], queryFn: () => api.get('/ai/status') });
  const refreshQuota = () => client.invalidateQueries({ queryKey: ['ai', 'status'] });

  if (draftId) return <AiDraftReview generatedId={draftId} onBack={() => setParams({ tool: 'module' })} configured={Boolean(status.data?.configured)} />;

  const ready = Boolean(status.data?.configured);
  const isBuiltin = status.data?.provider === 'builtin';
  const quota = status.data?.quota;
  return (
    <>
      <PageHeader
        title="AI studio"
        description="Create teaching materials, then make them your own."
        actions={(
          <div className="flex flex-wrap items-center gap-2">
            {status.data && <Badge tone={ready ? 'ok' : 'warn'} dot>{ready ? (isBuiltin ? 'Built-in AI' : 'AI ready') : 'External AI only'}</Badge>}
            {quota && ready && <span className="text-xs text-faint">{quota.remaining}/{quota.limit} today</span>}
          </div>
        )}
      />
      {status.data && !ready && (
        <div role="status" className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-soft">
          <span className="font-medium text-warn">AI assistance is not set up on this server.</span>
          <span>External AI still works.</span>
          {isAdmin && <Link className="font-medium text-brand hover:underline" to="/admin/settings">Configure built-in AI</Link>}
        </div>
      )}
      <Tabs className="mb-6" value={tool} onChange={(next) => setParams({ tool: next })} tabs={TOOLS} />
      {tool === 'module' && <ModuleTool ready={ready} onDone={refreshQuota} onOpen={(id) => setParams({ draft: id })} />}
      {tool === 'questions' && <QuestionsTool ready={ready} onDone={refreshQuota} />}
      {tool === 'assignment' && <AssignmentTool ready={ready} onDone={refreshQuota} />}
      {tool === 'rubric' && <RubricTool ready={ready} onDone={refreshQuota} />}
      {tool === 'programming' && <ProgrammingTool ready={ready} onDone={refreshQuota} />}
      {tool === 'assistant' && <AssistantTool ready={ready} onDone={refreshQuota} />}
      <details className="group mt-7 border-t border-line pt-3 text-xs text-faint">
        <summary className="flex cursor-pointer list-none items-center gap-2 font-medium text-soft">
          <Bot className="size-4" aria-hidden="true" />
          AI and privacy
          <ChevronDown className="ml-auto size-4 transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <p className="mt-2 max-w-3xl leading-relaxed">Review AI output for accuracy before use. Direct generation sends the material you provide to your configured AI service; external AI prompts are shared only when you paste them into another platform. Never include student names, scores or submissions.</p>
      </details>
    </>
  );
}

// ── Module ───────────────────────────────────────────────────────────────────
function useTeachingClasses() {
  return useQuery({ queryKey: ['classes', { status: 'ACTIVE', term: '' }], queryFn: () => api.get('/classes', { status: 'ACTIVE' }) });
}

function ModuleTool({ ready, onDone, onOpen }) {
  const classes = useTeachingClasses();
  const requests = useQuery({ queryKey: ['ai', 'requests'], queryFn: () => api.get('/ai/requests') });
  const [v, setV] = useState({ topic: '', title: '', classId: '', subtopics: '', objectives: '', outcomes: '', yearLevel: '', difficulty: 'INTERMEDIATE', durationMinutes: '', language: 'ENGLISH', contentLength: 'STANDARD', teachingApproach: '', instructions: '', includeAssessment: true, files: [] });
  const [error, setError] = useState(null);
  const [externalPrompt, setExternalPrompt] = useState('');
  const [externalMeta, setExternalMeta] = useState(null);
  const [externalPayload, setExternalPayload] = useState(null);
  const [externalSig, setExternalSig] = useState('');
  const [showExternal, setShowExternal] = useState(false);
  const [showPaste, setShowPaste] = useState(false);
  const [pastedResponse, setPastedResponse] = useState('');
  const [externalError, setExternalError] = useState(null);
  const [externalIssues, setExternalIssues] = useState([]);
  const [deleteTarget, setDeleteTarget] = useState(null);
  // Separate idempotency keys so generating and importing never collide or reuse a stale attempt.
  const [generateRequestId, setGenerateRequestId] = useState(() => newRequestId());
  const [importRequestId, setImportRequestId] = useState(() => newRequestId());
  const set = (name) => (e) => setV((s) => ({ ...s, [name]: e.target.value }));
  const modulePayload = () => ({
    topic: v.topic.trim(), title: v.title.trim() || null, classId: v.classId || null,
    subtopics: lines(v.subtopics).slice(0, 15), objectives: lines(v.objectives).slice(0, 12), outcomes: lines(v.outcomes).slice(0, 12),
    yearLevel: v.yearLevel.trim() || null, difficulty: v.difficulty,
    durationMinutes: v.durationMinutes ? Number(v.durationMinutes) : null, language: v.language, contentLength: v.contentLength,
    teachingApproach: v.teachingApproach.trim() || null, instructions: v.instructions.trim() || null, includeAssessment: v.includeAssessment, referenceFileIds: v.files.map((f) => f.id),
  });
  const currentPayload = modulePayload();
  const isPromptStale = Boolean(externalPrompt && externalSig && externalSig !== JSON.stringify(currentPayload));

  const generate = useAction(() => api.post('/ai/modules/generate', { clientRequestId: generateRequestId, ...currentPayload }), {
    invalidate: [['ai', 'requests']],
    onSuccess: (request) => { onDone(); setGenerateRequestId(newRequestId()); if (request.generated) { toast.success('Draft ready. Review it before using it.'); onOpen(request.generated.id); } },
    onError: (err) => { if (err.code !== 'AI_IN_PROGRESS') setGenerateRequestId(newRequestId()); return aiError(err, setError); },
  });
  const buildPrompt = useAction((payload) => api.post('/ai/modules/prompt', payload), {
    onSuccess: (res, payload) => {
      setExternalPrompt(res.prompt);
      setShowExternal(true);
      setExternalMeta({ references: res.references ?? [], referenceShortened: Boolean(res.referenceShortened), estimatedTokens: res.estimatedTokens });
      setExternalPayload(payload);
      setExternalSig(JSON.stringify(payload));
      setExternalError(null);
      setExternalIssues([]);
      toast.success('Prompt ready. Copy it into any AI platform.');
    },
    onError: (err) => { setExternalError(err.message || 'Could not generate the prompt.'); setExternalIssues([]); return true; },
  });
  const importDraft = useAction(() => {
    const base = externalPayload ?? modulePayload();
    return api.post('/ai/modules/import', { ...base, clientRequestId: importRequestId, pastedResponse: pastedResponse.trim() });
  }, {
    invalidate: [['ai', 'requests']],
    onSuccess: (request) => {
      onDone();
      setImportRequestId(newRequestId());
      setPastedResponse('');
      setExternalError(null);
      setExternalIssues([]);
      setShowPaste(false);
      setShowExternal(false);
      if (request.generated) { toast.success('Draft created from the AI response. Review it before using it.'); onOpen(request.generated.id); }
    },
    onError: (err) => {
      if (err.code !== 'AI_IN_PROGRESS') setImportRequestId(newRequestId());
      setExternalError(err.fields?.pastedResponse ?? err.message ?? 'Could not read the pasted response.');
      setExternalIssues(extractErrorIssues(err));
      return true;
    },
  });
  const deleteDraft = useAction((id) => api.delete(`/ai/requests/${id}`), {
    invalidate: [['ai', 'requests']],
    success: 'Draft removed.',
    onSuccess: () => setDeleteTarget(null),
  });
  const loadFailedSettings = (r) => {
    const inp = r.input ?? {};
    setV((s) => ({
      ...s,
      topic: inp.topic ?? r.topic ?? '',
      title: inp.title ?? r.title ?? '',
      classId: inp.classId ?? r.classId ?? '',
      subtopics: Array.isArray(inp.subtopics) ? inp.subtopics.join('\n') : '',
      objectives: Array.isArray(inp.objectives) ? inp.objectives.join('\n') : '',
      outcomes: Array.isArray(inp.outcomes) ? inp.outcomes.join('\n') : '',
      yearLevel: inp.yearLevel ?? '',
      difficulty: inp.difficulty ?? 'INTERMEDIATE',
      durationMinutes: inp.durationMinutes ? String(inp.durationMinutes) : '',
      language: inp.language ?? 'ENGLISH',
      contentLength: inp.contentLength ?? 'STANDARD',
      teachingApproach: inp.teachingApproach ?? '',
      instructions: inp.instructions ?? '',
      includeAssessment: inp.includeAssessment !== false,
    }));
    setError(null);
    setGenerateRequestId(newRequestId());
    toast.info('Loaded settings from that draft. Re-attach any reference files if needed, then try again.');
    window.scrollTo?.({ top: 0, behavior: 'smooth' });
  };
  const requestPrompt = () => { setExternalError(null); setExternalIssues([]); buildPrompt.mutate(modulePayload()); };

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <Card className="min-w-0">
        <CardHeader icon={Sparkles} title="Draft a module" description="Start with a topic. Refine the draft before you share it." />
        <form onSubmit={(e) => { e.preventDefault(); setError(null); generate.mutate(); }} className="space-y-4">
          {error && <Alert tone="bad">{error}</Alert>}
          <Field label="Topic"><Input value={v.topic} onChange={set('topic')} required minLength={3} maxLength={300} placeholder="e.g. Binary and hexadecimal number systems" /></Field>
          <div className="flex justify-end">
            <Button type="submit" icon={Sparkles} loading={generate.isPending} disabled={!ready || v.topic.trim().length < 3}>Generate draft</Button>
          </div>
          <OptionsDisclosure title="More options" hint="Audience, scope and references">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Working title" optional><Input value={v.title} onChange={set('title')} maxLength={200} /></Field>
              <Field label="For class" optional>
                <Select value={v.classId} onChange={set('classId')}><option value="">No class yet</option>{(classes.data ?? []).map((c) => <option key={c.id} value={c.id}>{classLabel(c)}</option>)}</Select>
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Subtopics" optional><Textarea rows={2} value={v.subtopics} onChange={set('subtopics')} placeholder="One per line" /></Field>
              <Field label="Learning objectives" optional><Textarea rows={2} value={v.objectives} onChange={set('objectives')} placeholder="One per line" /></Field>
            </div>
            <Field label="Course outcomes" optional><Textarea rows={2} value={v.outcomes} onChange={set('outcomes')} placeholder="e.g. CO1: Apply number system conversions" /></Field>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Learners" optional><Input value={v.yearLevel} onChange={set('yearLevel')} placeholder="e.g. First-year BSIT" maxLength={60} /></Field>
              <Field label="Level"><Select value={v.difficulty} onChange={set('difficulty')}><option value="BEGINNER">Beginner</option><option value="INTERMEDIATE">Intermediate</option><option value="ADVANCED">Advanced</option></Select></Field>
              <Field label="Language"><Select value={v.language} onChange={set('language')}><option value="ENGLISH">English</option><option value="FILIPINO">Filipino</option><option value="BILINGUAL">English + Filipino</option></Select></Field>
              <Field label="Length"><Select value={v.contentLength} onChange={set('contentLength')}><option value="SHORT">Short</option><option value="STANDARD">Standard</option><option value="COMPREHENSIVE">Comprehensive</option></Select></Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Study time (minutes)" optional><Input type="number" min="10" max="1200" value={v.durationMinutes} onChange={set('durationMinutes')} placeholder="120" /></Field>
              <Field label="Teaching approach" optional><Input value={v.teachingApproach} onChange={set('teachingApproach')} maxLength={200} placeholder="e.g. Problem-based" /></Field>
            </div>
            <Field label="Other instructions" optional><Textarea rows={2} value={v.instructions} onChange={set('instructions')} maxLength={2000} placeholder="Anything to include or avoid" /></Field>
            <div>
              <p className="mb-1.5 text-sm font-medium text-ink">Reference material <span className="text-xs font-normal text-faint">optional</span></p>
              <FileUpload value={v.files} onChange={(files) => setV((s) => ({ ...s, files }))} max={5} accept=".pdf,.docx,.txt,.md" label="Attach files" hint="PDF, Word or text · up to 5 files" compact />
            </div>
            <Switch checked={v.includeAssessment} onChange={(on) => setV((s) => ({ ...s, includeAssessment: on }))} label="Include assessment questions" />
          </OptionsDisclosure>
        </form>

        <ExternalAiBox
          kind="module"
          prompt={externalPrompt}
          promptMeta={externalMeta}
          stale={isPromptStale}
          open={showExternal}
          onOpenChange={setShowExternal}
          onGeneratePrompt={requestPrompt}
          onRefreshPrompt={requestPrompt}
          refreshing={buildPrompt.isPending}
          canRefresh={v.topic.trim().length >= 3}
          pasted={pastedResponse}
          onPastedChange={(next) => { setPastedResponse(next); setExternalError(null); setExternalIssues([]); }}
          showPaste={showPaste}
          onTogglePaste={setShowPaste}
          error={externalError}
          issues={externalIssues}
          maxLength={400_000}
          pasteRows={8}
          downloadFilename={`${(v.topic.trim() || 'module').replace(/[^\w-]+/g, '-').slice(0, 50)}-prompt.txt`}
          submitLabel="Create draft from response"
          submitIcon={Sparkles}
          submitDisabled={pastedResponse.trim().length < 20}
          submitting={importDraft.isPending}
          onSubmit={() => { setExternalError(null); setExternalIssues([]); importDraft.mutate(); }}
        />
      </Card>

      <Card className="min-w-0 xl:self-start">
        <CardHeader title="Recent drafts" />
        <QueryState query={requests} loader={<p className="text-sm text-faint">Loading…</p>}>
          {(rows) => rows.length === 0 ? <EmptyState compact icon={Layers} title="No drafts yet" /> : (
            <ul className="divide-y divide-line">
              {rows.map((r) => {
                const review = r.generated?.reviewStatus;
                const canDelete = review !== 'APPROVED' && (r.status === 'FAILED' || r.status === 'COMPLETED');
                return (
                  <li key={r.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink">{r.generated?.title ?? r.title ?? r.topic}</p>
                        <p className="truncate text-xs text-faint">{r.classLabel ? `${r.classLabel} · ` : ''}{relativeTime(r.createdAt)}{r.source === 'external-paste' ? ' · imported' : ''}</p>
                      </div>
                      {canDelete && (
                        <IconButton size="sm" variant="dangerGhost" icon={Trash2} label="Remove draft" onClick={() => setDeleteTarget(r)} />
                      )}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      {r.status === 'FAILED' ? <Badge tone="bad">Failed</Badge> : r.status !== 'COMPLETED' ? <Badge tone="info">Generating…</Badge> : review === 'APPROVED' ? <Badge tone="ok">Approved</Badge> : review === 'REJECTED' ? <Badge>Discarded</Badge> : <Badge tone="warn">Needs review</Badge>}
                      {r.status === 'FAILED' && <Button size="sm" variant="secondary" icon={RotateCcw} onClick={() => loadFailedSettings(r)}>Retry</Button>}
                      {r.generated && review !== 'APPROVED' && <Button size="sm" variant="secondary" onClick={() => onOpen(r.generated.id)}>{review === 'REJECTED' ? 'Open' : 'Review'}</Button>}
                      {review === 'APPROVED' && r.generated.moduleId && r.classId && <Button size="sm" variant="ghost" to={`/classes/${r.classId}/modules/${r.generated.moduleId}`}>Open module</Button>}
                      {r.status === 'COMPLETED' && r.generated && (
                        <ModuleExportMenu
                          variant="ghost"
                          size="sm"
                          allowStudentCopy
                          onExport={(format, opts) => downloadModuleDocument({ path: `/ai/generated/${r.generated.id}/export`, format, includeAnswers: opts?.includeAnswers, title: r.generated.title ?? r.title ?? r.topic })}
                          title="Download this draft as clean PDF or Word (no AI labels)"
                        />
                      )}
                    </div>
                    {r.status === 'FAILED' && r.error && (
                      <details className="mt-1 text-xs text-bad">
                        <summary className="cursor-pointer">View error details</summary>
                        <p className="mt-1 break-words text-soft">{r.error}</p>
                      </details>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </QueryState>
      </Card>
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && deleteDraft.mutate(deleteTarget.id)}
        loading={deleteDraft.isPending}
        title="Remove this draft?"
        confirmLabel="Remove"
      >
        “{deleteTarget?.generated?.title ?? deleteTarget?.title ?? deleteTarget?.topic}” will be removed from your drafts list. This cannot be undone.
      </ConfirmDialog>
    </div>
  );
}

// ── Questions ────────────────────────────────────────────────────────────────
// ── A module of the teacher's own as the material ───────────────────────────
function useMaterial() {
  return useQuery({ queryKey: ['ai', 'material'], queryFn: () => api.get('/ai/material'), staleTime: 60_000 });
}

/** Finds a module in what GET /ai/material answered. */
const findModule = (material, moduleId) => {
  for (const c of material ?? []) {
    const found = c.modules.find((m) => m.id === moduleId);
    if (found) return { ...found, classId: c.id, classLabel: c.label };
  }
  return null;
};

/**
 * What the draft is made from: whole modules (several of them if the topic spans a unit), or some
 * of the lessons of one module rather than all of it. Modules and lessons cannot be mixed — picking
 * lessons needs one module to pick them from.
 *
 * @param {{ modules: string[], lessons: string[] }} value
 */
function MaterialPicker({ material, value, onChange }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const classes = (material.data ?? []).filter((c) => c.modules.length > 0);
  const everyModule = (material.data ?? []).flatMap((c) => c.modules);
  const chosenModules = value.modules.map((id) => everyModule.find((m) => m.id === id)).filter(Boolean);
  const single = chosenModules.length === 1 ? chosenModules[0] : null;
  const lessonMode = value.lessons.length > 0 || value.lessonMode === true;
  const query = search.trim().toLocaleLowerCase();
  const filteredClasses = classes.map((c) => ({
    ...c,
    modules: c.modules.filter((m) => !query || `${m.title} ${c.label}`.toLocaleLowerCase().includes(query)),
  })).filter((c) => c.modules.length > 0);

  const toggleModule = (id) => {
    const has = value.modules.includes(id);
    const modules = has ? value.modules.filter((m) => m !== id) : [...value.modules, id];
    // Lessons belong to one module, so picking a different set of modules starts them afresh.
    onChange({ ...value, modules, lessons: modules.length === 1 && has ? value.lessons : [] });
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-ink">Course material <span className="text-xs font-normal text-faint">optional</span></p>
          <p className="truncate text-xs text-faint">
            {chosenModules.length > 0
              ? `${chosenModules.map((m) => m.title).join(', ')}${value.lessons.length ? ` · ${plural(value.lessons.length, 'lesson')}` : ''}`
              : material.isError ? 'Could not load modules' : classes.length ? 'Use a module or start with a topic' : material.isPending ? 'Loading modules…' : 'No modules available'}
          </p>
        </div>
        <Button type="button" size="sm" variant="secondary" icon={open ? ChevronDown : Settings2} aria-expanded={open} onClick={() => setOpen((shown) => !shown)}>
          {open ? 'Done' : chosenModules.length ? 'Change' : 'Choose modules'}
        </Button>
      </div>
      {open && (
        <div className="space-y-2 rounded-xl border border-line bg-raised/40 p-3">
          {classes.length > 0 && <SearchInput value={search} onChange={setSearch} placeholder="Search modules" />}
          <div className="max-h-56 space-y-3 overflow-y-auto pr-1">
            {material.isError ? <p className="py-2 text-sm text-faint">Modules could not be loaded. You can still use a topic.</p>
              : material.isPending ? <p className="py-2 text-sm text-faint">Loading modules…</p>
                : classes.length === 0 ? <p className="py-2 text-sm text-faint">No modules yet. Start with a topic instead.</p>
                  : filteredClasses.length === 0 ? <p className="py-2 text-sm text-faint">No matching modules.</p>
                    : filteredClasses.map((c) => (
                      <div key={c.id}>
                        <p className="mb-1.5 text-xs font-semibold text-faint">{c.label}</p>
                        <ul className="space-y-1.5">
                          {c.modules.map((m) => (
                            <li key={m.id}>
                              <Checkbox
                                checked={value.modules.includes(m.id)}
                                disabled={m.lessonCount === 0}
                                onChange={() => toggleModule(m.id)}
                                label={<span className={m.lessonCount === 0 ? 'text-faint' : undefined}>{m.title}<span className="ml-1.5 text-xs text-faint">{m.lessonCount === 0 ? 'No lessons' : plural(m.lessonCount, 'lesson')}</span></span>}
                              />
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
          </div>
          {value.modules.length > 1 && <p className="text-xs text-faint">Using {plural(value.modules.length, 'module')}.</p>}
        </div>
      )}
      {single && single.lessons.length > 1 && (
        <div className="rounded-xl border border-line p-3">
          <Segmented
            size="sm"
            label="Lessons to use"
            value={lessonMode ? 'LESSONS' : 'ALL'}
            onChange={(next) => onChange({ ...value, lessonMode: next === 'LESSONS', lessons: next === 'LESSONS' ? value.lessons : [] })}
            options={[{ value: 'ALL', label: 'All lessons' }, { value: 'LESSONS', label: 'Choose lessons' }]}
            className="w-full [&>button]:flex-1"
          />
          {lessonMode && (
            <ul className="mt-3 space-y-2">
              {single.lessons.map((l) => (
                <li key={l.id}>
                  <Checkbox
                    checked={value.lessons.includes(l.id)}
                    disabled={!l.hasText}
                    onChange={() => onChange({ ...value, lessonMode: true, lessons: value.lessons.includes(l.id) ? value.lessons.filter((id) => id !== l.id) : [...value.lessons, l.id] })}
                    label={<span className={l.hasText ? undefined : 'text-faint'}>{l.title}{!l.hasText && <span className="ml-1 text-xs">· no text</span>}</span>}
                  />
                </li>
              ))}
            </ul>
          )}
          {lessonMode && value.lessons.length === 0 && <p className="mt-2 text-xs text-warn">Choose at least one lesson.</p>}
        </div>
      )}
    </div>
  );
}

/** What the draft was made from, and what was left out of it. */
function sourceNote(source) {
  if (!source) return null;
  const without = source.lessonCount - source.usedLessons;
  const what = source.modules?.length > 1
    ? `${plural(source.modules.length, 'module')} — ${source.modules.map((m) => m.title).join(', ')}`
    : `“${source.moduleTitle}”`;
  return [
    `Drafted from ${what} (${plural(source.usedLessons, 'lesson')}).`,
    source.lessonTitles?.length > 0 && source.lessonTitles.length <= 6 ? `Lessons: ${source.lessonTitles.join(', ')}.` : null,
    without > 0 && `${plural(without, 'lesson')} without text could not be used.`,
    source.shortened && 'The material is long, so its lessons were shortened to fit; to draft one part at a time, choose fewer lessons.',
  ].filter(Boolean).join(' ');
}

const PURPOSES = { QUIZ: { label: 'A quiz', noun: 'quiz' }, EXAM: { label: 'An examination', noun: 'examination' }, PRACTICE: { label: 'Practice (not graded)', noun: 'practice quiz' } };

const AI_TYPES = ['MULTIPLE_CHOICE', 'MULTIPLE_RESPONSE', 'TRUE_FALSE', 'IDENTIFICATION', 'SHORT_ANSWER', 'FILL_BLANKS', 'MATCHING', 'ORDERING', 'ESSAY'];

function QuestionsTool({ ready, onDone }) {
  const material = useMaterial();
  const [v, setV] = useState({ modules: [], lessons: [], lessonMode: false, purpose: 'QUIZ', topic: '', sourceText: '', count: 10, types: ['MULTIPLE_CHOICE', 'TRUE_FALSE'], difficulty: 'MIXED' });
  const [drafts, setDrafts] = useState([]);
  const [note, setNote] = useState(null);
  const [error, setError] = useState(null);
  const [externalPrompt, setExternalPrompt] = useState('');
  const [externalPayload, setExternalPayload] = useState(null);
  const [externalSig, setExternalSig] = useState('');
  const [showExternal, setShowExternal] = useState(false);
  const [showPaste, setShowPaste] = useState(false);
  const [pastedResponse, setPastedResponse] = useState('');
  const [externalError, setExternalError] = useState(null);
  const [externalIssues, setExternalIssues] = useState([]);
  // One module with lessons ticked is "some lessons of it"; anything else is whole modules.
  const chosen = v.modules.length === 1 ? findModule(material.data, v.modules[0]) : null;
  const picking = v.modules.length > 0 || v.lessons.length > 0;
  const questionPayload = () => ({
    ...(v.modules.length > 0 ? { moduleIds: v.modules } : {}),
    ...(v.lessons.length > 0 ? { lessonIds: v.lessons } : {}),
    purpose: v.purpose, topic: v.topic.trim() || undefined, sourceText: picking ? undefined : v.sourceText.trim() || undefined,
    count: Number(v.count) || 5, types: v.types, difficulty: v.difficulty,
    // What is on the list already, so that another round brings new questions.
    avoid: drafts.slice(-60).map((d) => String(d.text ?? '').slice(0, 1500)).filter(Boolean),
  });
  const isPromptStale = Boolean(externalPrompt && externalSig && externalSig !== JSON.stringify({ ...questionPayload(), avoid: undefined }));
  const addQuestions = (r, sourceLabel) => {
    setDrafts((list) => [...list, ...r.questions.map((q, i) => ({ ...q, key: `${sourceLabel}-${Date.now()}-${i}`, include: true }))]);
    const left = [
      r.rejected > 0 && `${r.rejected} incomplete`,
      r.skipped > 0 && `${r.skipped} of a type you did not ask for`,
      r.truncated > 0 && `${r.truncated} over the requested count`,
    ].filter(Boolean).join(' and ');
    setNote([
      sourceNote(r.source),
      r.questions.length === 0 ? 'No usable questions came back. Try again, or give a more specific topic.' : left ? `Some questions were left out: ${left}.` : null,
    ].filter(Boolean).join(' ') || null);
  };
  const generate = useAction(() => api.post('/ai/questions', questionPayload()), {
    onSuccess: (r) => { onDone(); addQuestions(r, 'builtin'); },
    onError: (err) => aiError(err, setError),
  });
  const buildPrompt = useAction((payload) => api.post('/ai/questions/prompt', payload), {
    onSuccess: (r, payload) => {
      setExternalPrompt(r.prompt);
      setShowExternal(true);
      setExternalPayload(payload);
      setExternalSig(JSON.stringify({ ...payload, avoid: undefined }));
      setExternalError(null);
      setExternalIssues([]);
      toast.success('Prompt ready. Copy it into any AI platform.');
    },
    onError: (err) => { setExternalError(err.message || 'Could not generate the prompt.'); setExternalIssues([]); return true; },
  });
  const importDraft = useAction(() => api.post('/ai/questions/import', { ...(externalPayload ?? questionPayload()), pastedResponse: pastedResponse.trim() }), {
    onSuccess: (r) => {
      if (externalPayload) setV((current) => ({ ...current, modules: externalPayload.moduleIds ?? (externalPayload.moduleId ? [externalPayload.moduleId] : []), lessons: externalPayload.lessonIds ?? [], purpose: externalPayload.purpose, topic: externalPayload.topic ?? '', sourceText: externalPayload.sourceText ?? '', count: externalPayload.count, types: externalPayload.types, difficulty: externalPayload.difficulty }));
      addQuestions(r, 'external'); setPastedResponse(''); setExternalError(null); setExternalIssues([]); setShowPaste(false); setShowExternal(false);
    },
    onError: (err) => { setExternalError(err.fields?.pastedResponse ?? err.message ?? 'Could not read the pasted questions.'); setExternalIssues(extractErrorIssues(err)); return true; },
  });
  const requestPrompt = () => { setExternalError(null); setExternalIssues([]); buildPrompt.mutate(questionPayload()); };
  const questionCount = Number(v.count);
  // "Only some lessons" with none ticked would quietly mean the whole module, so it waits for a tick.
  const needsLesson = v.lessonMode && v.modules.length === 1 && v.lessons.length === 0;
  // Picking material is enough on its own; a topic or pasted text is needed when nothing is picked.
  const canBuild = v.types.length > 0 && !needsLesson && Number.isInteger(questionCount) && questionCount >= 1 && questionCount <= 20 && Boolean(picking || v.topic.trim() || v.sourceText.trim());
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader icon={FileQuestion} title="Quiz or exam" description="Start from your course material or a topic." />
        <form onSubmit={(e) => { e.preventDefault(); setError(null); generate.mutate(); }} className="space-y-4">
          {error && <Alert tone="bad">{error}</Alert>}
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_14rem]">
            <MaterialPicker material={material} value={v} onChange={(next) => setV({ ...v, ...next })} />
            <Field label="For"><Select value={v.purpose} onChange={(e) => setV({ ...v, purpose: e.target.value })}>{Object.entries(PURPOSES).map(([id, p]) => <option key={id} value={id}>{p.label}</option>)}</Select></Field>
          </div>
          {picking
            ? <Field label="Focus" optional><Input value={v.topic} onChange={(e) => setV({ ...v, topic: e.target.value })} maxLength={300} placeholder="e.g. The fetch–execute cycle" /></Field>
            : (
              <>
                <Field label="Topic"><Input value={v.topic} onChange={(e) => setV({ ...v, topic: e.target.value })} maxLength={300} placeholder="e.g. Parts of the CPU" /></Field>
                <OptionsDisclosure title="Add source text" hint="Optional">
                  <Field label="Source text"><Textarea rows={4} value={v.sourceText} onChange={(e) => setV({ ...v, sourceText: e.target.value })} maxLength={40000} /></Field>
                </OptionsDisclosure>
              </>
            )}
          <OptionsDisclosure title="Question settings" hint={`${v.types.length} formats · ${v.count} questions`}>
            <fieldset>
              <legend className="mb-2 text-sm font-medium text-ink">Question formats</legend>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{AI_TYPES.map((t) => <Checkbox key={t} label={QUESTION_TYPES[t].label} checked={v.types.includes(t)} onChange={(e) => setV({ ...v, types: e.target.checked ? [...v.types, t] : v.types.filter((x) => x !== t) })} />)}</div>
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Number of questions"><Input type="number" min="1" max="20" value={v.count} onChange={(e) => setV({ ...v, count: e.target.value })} /></Field>
              <Field label="Difficulty"><Select value={v.difficulty} onChange={(e) => setV({ ...v, difficulty: e.target.value })}><option value="MIXED">Mixed</option><option value="EASY">Easy</option><option value="MEDIUM">Medium</option><option value="HARD">Hard</option></Select></Field>
            </div>
          </OptionsDisclosure>
          <div className="flex justify-end">
            <Button type="submit" icon={Sparkles} loading={generate.isPending} disabled={!ready || !canBuild}>{drafts.length > 0 ? 'Draft more questions' : 'Draft questions'}</Button>
          </div>
        </form>
        <ExternalAiBox
          kind="questions"
          prompt={externalPrompt}
          stale={isPromptStale}
          open={showExternal}
          onOpenChange={setShowExternal}
          onGeneratePrompt={requestPrompt}
          onRefreshPrompt={requestPrompt}
          refreshing={buildPrompt.isPending}
          canRefresh={canBuild}
          pasted={pastedResponse}
          onPastedChange={(next) => { setPastedResponse(next); setExternalError(null); setExternalIssues([]); }}
          showPaste={showPaste}
          onTogglePaste={setShowPaste}
          error={externalError}
          issues={externalIssues}
          maxLength={300_000}
          pasteRows={7}
          downloadFilename="questions-prompt.txt"
          submitLabel="Review questions from response"
          submitIcon={FileQuestion}
          submitDisabled={pastedResponse.trim().length < 10 || v.types.length === 0}
          submitting={importDraft.isPending}
          onSubmit={() => { setExternalError(null); setExternalIssues([]); importDraft.mutate(); }}
        />
      </Card>
      {note && <Alert tone="info">{note}</Alert>}
      {drafts.length > 0 && (
        <Card>
          <CardHeader title={`${plural(drafts.length, 'draft question')} to review`} description="Edit or remove questions, then save or create a quiz." />
          <QuestionDrafts drafts={drafts} setDrafts={setDrafts} defaultBankTitle={(chosen?.title ?? v.topic.trim()).slice(0, 120)} quiz={{ kind: v.purpose, noun: PURPOSES[v.purpose].noun, module: chosen }} />
        </Card>
      )}
    </div>
  );
}

// ── Assignment ───────────────────────────────────────────────────────────────
function AssignmentTool({ ready, onDone }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const classes = useTeachingClasses();
  const material = useMaterial();
  const [v, setV] = useState({ modules: [], lessons: [], lessonMode: false, topic: '', details: '', points: 100, withRubric: true });
  const [draft, setDraft] = useState(null);
  const [classId, setClassId] = useState('');
  const [targetClassIds, setTargetClassIds] = useState([]);
  const [error, setError] = useState(null);
  const [externalPrompt, setExternalPrompt] = useState('');
  const [externalPayload, setExternalPayload] = useState(null);
  const [externalSig, setExternalSig] = useState('');
  const [showExternal, setShowExternal] = useState(false);
  const [showPaste, setShowPaste] = useState(false);
  const [pastedResponse, setPastedResponse] = useState('');
  const [externalError, setExternalError] = useState(null);
  const [externalIssues, setExternalIssues] = useState([]);
  const extraClassIds = targetClassIds.filter((id) => id && id !== classId);
  const assignmentPayload = () => ({
    ...(v.modules.length > 0 ? { moduleIds: v.modules } : {}),
    ...(v.lessons.length > 0 ? { lessonIds: v.lessons } : {}),
    topic: v.topic.trim() || undefined,
    details: v.details.trim() || undefined,
    points: Number(v.points) || 100,
    withRubric: v.withRubric,
  });
  const isPromptStale = Boolean(externalPrompt && externalSig && externalSig !== JSON.stringify(assignmentPayload()));
  const receiveDraft = (r) => { setDraft(r); if (r.source?.classId) setClassId(r.source.classId); };
  const generate = useAction(() => api.post('/ai/assignment', assignmentPayload()), {
    // A draft made from a module belongs to that module's class unless the teacher says otherwise.
    onSuccess: (r) => { onDone(); receiveDraft(r); },
    onError: (err) => aiError(err, setError),
  });
  const buildPrompt = useAction((payload) => api.post('/ai/assignment/prompt', payload), {
    onSuccess: (r, payload) => {
      setExternalPrompt(r.prompt);
      setShowExternal(true);
      setExternalPayload(payload);
      setExternalSig(JSON.stringify(payload));
      setExternalError(null);
      setExternalIssues([]);
      toast.success('Prompt ready. Copy it into any AI platform.');
    },
    onError: (err) => { setExternalError(err.message || 'Could not generate the prompt.'); setExternalIssues([]); return true; },
  });
  const importDraft = useAction(() => api.post('/ai/assignment/import', { ...(externalPayload ?? assignmentPayload()), pastedResponse: pastedResponse.trim() }), {
    onSuccess: (r) => {
      if (externalPayload) setV((current) => ({ ...current, modules: externalPayload.moduleIds ?? (externalPayload.moduleId ? [externalPayload.moduleId] : []), lessons: externalPayload.lessonIds ?? [], topic: externalPayload.topic ?? '', details: externalPayload.details ?? '', points: externalPayload.points, withRubric: externalPayload.withRubric }));
      receiveDraft(r); setPastedResponse(''); setExternalError(null); setExternalIssues([]); setShowPaste(false); setShowExternal(false);
    },
    onError: (err) => { setExternalError(err.fields?.pastedResponse ?? err.message ?? 'Could not read the pasted response.'); setExternalIssues(extractErrorIssues(err)); return true; },
  });
  const requestPrompt = () => { setExternalError(null); setExternalIssues([]); buildPrompt.mutate(assignmentPayload()); };
  const pointValue = Number(v.points);
  const validPoints = Number.isInteger(pointValue) && pointValue >= 1 && pointValue <= 1000;
  // With material chosen the topic is optional; without it, the topic is what the draft is about.
  const hasMaterial = v.modules.length > 0 || v.lessons.length > 0;
  // "Only some lessons" with none ticked would quietly mean the whole module, so it waits for a tick.
  const needsLesson = v.lessonMode && v.modules.length === 1 && v.lessons.length === 0;
  const canBuild = validPoints && !needsLesson && (!v.topic.trim() ? hasMaterial : v.topic.trim().length >= 3);
  const create = useAction(async () => {
    const rubric = draft.rubric ? await api.post('/rubrics', draft.rubric) : null;
    return api.post(`/classes/${classId}/assignments`, {
      title: draft.title, instructionsHtml: draft.instructionsHtml, points: rubric?.totalPoints ?? draft.points, rubricId: rubric?.id ?? null, status: 'DRAFT',
      // Listed with the module it was made from, when it stays in that module's class.
      ...(draft.source?.classId === classId ? { moduleId: draft.source.moduleId } : {}),
      targetClassIds: extraClassIds,
    });
  }, {
    invalidate: [['rubrics'], ['class', classId]],
    success: extraClassIds.length > 0
      ? `Saved as a draft assignment in ${extraClassIds.length + 1} classes.`
      : 'Saved as a draft assignment. Set the dates and publish it when you are ready.',
    onSuccess: (a) => {
      for (const id of extraClassIds) client.invalidateQueries({ queryKey: ['class', id] });
      navigate(`/classes/${classId}/assignments/${a.id}`);
    },
  });
  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
      <Card className="min-w-0 xl:self-start">
        <CardHeader icon={ClipboardList} title="Assignment" description="Draft student instructions from a topic or your course material." />
        <form onSubmit={(e) => { e.preventDefault(); setError(null); generate.mutate(); }} className="space-y-4">
          {error && <Alert tone="bad">{error}</Alert>}
          <MaterialPicker material={material} value={v} onChange={(next) => setV({ ...v, ...next })} />
          <Field label="Topic" optional={hasMaterial}>
            <Input value={v.topic} onChange={(e) => setV({ ...v, topic: e.target.value })} required={!hasMaterial} minLength={3} maxLength={300} placeholder="e.g. Technology in daily life" />
          </Field>
          <OptionsDisclosure title="More options" hint="Details, points and rubric">
            <Field label="Details" optional><Textarea rows={3} value={v.details} onChange={(e) => setV({ ...v, details: e.target.value })} maxLength={2000} placeholder="Length, format or what to submit" /></Field>
            <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
              <Field label="Points"><Input type="number" min="1" max="1000" value={v.points} onChange={(e) => setV({ ...v, points: e.target.value })} /></Field>
              <Checkbox className="mb-2" label="Also draft a rubric" checked={v.withRubric} onChange={(e) => setV({ ...v, withRubric: e.target.checked })} />
            </div>
          </OptionsDisclosure>
          <div className="flex justify-end">
            <Button type="submit" icon={Sparkles} loading={generate.isPending} disabled={!ready || !canBuild}>Draft assignment</Button>
          </div>
        </form>
        <ExternalAiBox
          kind="assignment"
          prompt={externalPrompt}
          stale={isPromptStale}
          open={showExternal}
          onOpenChange={setShowExternal}
          onGeneratePrompt={requestPrompt}
          onRefreshPrompt={requestPrompt}
          refreshing={buildPrompt.isPending}
          canRefresh={canBuild}
          pasted={pastedResponse}
          onPastedChange={(next) => { setPastedResponse(next); setExternalError(null); setExternalIssues([]); }}
          showPaste={showPaste}
          onTogglePaste={setShowPaste}
          error={externalError}
          issues={externalIssues}
          maxLength={300_000}
          pasteRows={8}
          downloadFilename="assignment-prompt.txt"
          submitLabel="Review assignment draft"
          submitIcon={ClipboardList}
          submitDisabled={pastedResponse.trim().length < 10 || !validPoints}
          submitting={importDraft.isPending}
          onSubmit={() => { setExternalError(null); setExternalIssues([]); importDraft.mutate(); }}
        />
      </Card>
      <Card className="min-w-0">
        <CardHeader title="Draft" />
        {!draft ? <EmptyState compact icon={BookOpenCheck} title="The draft appears here" /> : (
          <div className="space-y-4">
            <div><p className="text-lg font-semibold text-ink">{draft.title}</p><p className="text-[13px] text-faint">{formatScore(draft.points)} points</p></div>
            {draft.source && <Alert tone="info">{sourceNote(draft.source)}</Alert>}
            <RichText html={draft.instructionsHtml} />
            {draft.rubric && (
              <div>
                <p className="mb-1.5 text-sm font-semibold text-ink">Rubric: {draft.rubric.title}</p>
                <ul className="divide-y divide-line rounded-xl border border-line text-[13px]">
                  {draft.rubric.criteria.map((c) => <li key={c.title} className="p-2.5"><span className="font-medium text-ink">{c.title}</span> <span className="text-faint">· {formatScore(c.maxPoints)} pts</span>{c.description && <span className="block text-soft">{c.description}</span>}<span className="mt-0.5 block text-faint">{c.levels.map((l) => `${l.title} ${formatScore(l.points)}`).join(' · ')}</span></li>)}
                </ul>
              </div>
            )}
            <div className="flex flex-wrap items-end gap-3 border-t border-line pt-4">
              <Field label="Save as a draft assignment in" className="min-w-0 flex-1 basis-56"><Select value={classId} onChange={(e) => setClassId(e.target.value)}><option value="">Choose a class…</option>{(classes.data ?? []).map((c) => <option key={c.id} value={c.id}>{classLabel(c)}</option>)}</Select></Field>
              <Button loading={create.isPending} disabled={!classId} onClick={() => create.mutate()}>Save draft</Button>
            </div>
            {classId && (
              <AlsoPostToClasses
                excludeClassId={classId}
                value={extraClassIds}
                onChange={setTargetClassIds}
                hint="Saves this draft assignment and rubric to the checked classes too."
              />
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

// ── Rubric ───────────────────────────────────────────────────────────────────
function RubricTool({ ready, onDone }) {
  const [v, setV] = useState({ task: '', points: 100, criteriaCount: 4 });
  const [draft, setDraft] = useState(null);
  const [saved, setSaved] = useState(null);
  const [error, setError] = useState(null);
  const generate = useAction(() => api.post('/ai/rubric', { task: v.task.trim(), points: Number(v.points) || 100, criteriaCount: Number(v.criteriaCount) || 4 }), {
    onSuccess: (r) => { onDone(); setDraft(r.rubric); setSaved(null); },
    onError: (err) => aiError(err, setError),
  });
  return (
    <Card className="max-w-3xl">
      <CardHeader icon={Table2} title="Rubric" description="Create an editable scoring guide for an activity." />
      <form onSubmit={(e) => { e.preventDefault(); setError(null); generate.mutate(); }} className="space-y-4">
        {error && <Alert tone="bad">{error}</Alert>}
        <Field label="What are you assessing?"><Textarea rows={3} value={v.task} onChange={(e) => setV({ ...v, task: e.target.value })} required minLength={3} maxLength={2000} placeholder="e.g. A group presentation about network routers" /></Field>
        <OptionsDisclosure title="More options" hint="Points and criteria">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Total points"><Input type="number" min="1" max="1000" value={v.points} onChange={(e) => setV({ ...v, points: e.target.value })} /></Field>
            <Field label="Number of criteria"><Input type="number" min="2" max="8" value={v.criteriaCount} onChange={(e) => setV({ ...v, criteriaCount: e.target.value })} /></Field>
          </div>
        </OptionsDisclosure>
        <div className="flex justify-end"><Button type="submit" icon={Sparkles} loading={generate.isPending} disabled={!ready || v.task.trim().length < 3}>Draft rubric</Button></div>
      </form>
      {saved && <Alert tone="ok" className="mt-4" action={<Button size="sm" variant="secondary" to="/rubrics">Open rubrics</Button>}>“{saved.title}” was saved to your rubrics.</Alert>}
      {draft && <RubricDialog draft={draft} onClose={() => setDraft(null)} onSaved={setSaved} />}
    </Card>
  );
}

// ── Writing help ─────────────────────────────────────────────────────────────
const PROMPTS = [
  { label: 'Simplify', prompt: 'Simplify this for first-year students' },
  { label: 'Activities', prompt: 'Suggest three in-class activities for this topic' },
  { label: 'Rewrite', prompt: 'Rewrite this announcement to be clear and friendly' },
  { label: 'Local examples', prompt: 'Give two real-life examples from the Philippines' },
];

function AssistantTool({ ready, onDone }) {
  const [prompt, setPrompt] = useState('');
  const [context, setContext] = useState('');
  const [answer, setAnswer] = useState(null);
  const [error, setError] = useState(null);
  const ask = useAction(() => api.post('/ai/assistant', { prompt: prompt.trim(), context: context.trim() || undefined }), {
    onSuccess: (r) => { onDone(); setAnswer(r.text); },
    onError: (err) => aiError(err, setError),
  });
  const paragraphs = useMemo(() => (answer ?? '').split(/\n{2,}/), [answer]);
  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
      <Card className="min-w-0 xl:self-start">
        <CardHeader icon={Wand2} title="Writing assistant" description="Get ideas, or improve text you provide." />
        <form onSubmit={(e) => { e.preventDefault(); setError(null); ask.mutate(); }} className="space-y-4">
          {error && <Alert tone="bad">{error}</Alert>}
          <Field label="Your request"><Textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} required minLength={3} maxLength={4000} placeholder="What would you like help with?" /></Field>
          <OptionsDisclosure title="Try an example" hint="Optional">
            <div className="flex flex-wrap gap-2">{PROMPTS.map((item) => <button key={item.label} type="button" onClick={() => setPrompt(item.prompt)} className="rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-medium text-soft hover:border-brand hover:text-brand">{item.label}</button>)}</div>
          </OptionsDisclosure>
          <OptionsDisclosure title="Text to work on" hint="Optional">
            <Field label="Text"><Textarea rows={5} value={context} onChange={(e) => setContext(e.target.value)} maxLength={20000} /></Field>
          </OptionsDisclosure>
          <div className="flex justify-end"><Button type="submit" icon={Send} loading={ask.isPending} disabled={!ready || prompt.trim().length < 3}>Ask</Button></div>
        </form>
      </Card>
      <Card className="min-w-0">
        <CardHeader title="Answer" action={answer ? <Button size="sm" variant="secondary" icon={Copy} onClick={() => navigator.clipboard?.writeText(answer).then(() => toast.success('Copied.'), () => toast.error('Could not copy. Select the text and copy it manually.'))}>Copy</Button> : null} />
        {answer === null ? <EmptyState compact icon={Bot} title="The answer appears here" /> : (
          // Shown as plain text: the answer is never interpreted as HTML.
          <div className="space-y-3 text-[15px] leading-relaxed text-ink">{paragraphs.map((p, i) => <p key={`${i}-${p.slice(0, 12)}`} className="whitespace-pre-wrap">{p}</p>)}</div>
        )}
      </Card>
    </div>
  );
}

const CODING_LANGUAGES = [
  { id: 'PYTHON', label: 'Python 3' },
  { id: 'JAVASCRIPT', label: 'JavaScript (Node)' },
  { id: 'C', label: 'C' },
  { id: 'CPP', label: 'C++' },
  { id: 'JAVA', label: 'Java' },
];

function ProgrammingTool({ ready, onDone }) {
  const navigate = useNavigate();
  const classes = useTeachingClasses();
  const [v, setV] = useState({
    topic: '',
    difficulty: 'MEDIUM',
    allowedLanguages: ['PYTHON'],
    testCount: 5,
    details: '',
  });
  const [draft, setDraft] = useState(null);
  const [classId, setClassId] = useState('');
  const [starterLang, setStarterLang] = useState('PYTHON');
  const [error, setError] = useState(null);

  const toggleLang = (langId, checked) => {
    setV((s) => ({
      ...s,
      allowedLanguages: checked ? [...s.allowedLanguages, langId] : s.allowedLanguages.filter((x) => x !== langId),
    }));
  };

  const generate = useAction(
    () =>
      api.post('/ai/programming', {
        topic: v.topic.trim(),
        difficulty: v.difficulty,
        allowedLanguages: v.allowedLanguages,
        testCount: Number(v.testCount) || 5,
        details: v.details.trim() || undefined,
      }),
    {
      onSuccess: (r) => {
        onDone();
        setDraft(r.problem);
        setStarterLang(r.problem?.allowedLanguages?.[0] ?? 'PYTHON');
      },
      onError: (err) => aiError(err, setError),
    },
  );

  const createProblem = useAction(
    () =>
      api.post('/programming/problems', {
        title: draft.title,
        statementHtml: draft.statementHtml,
        classId: classId || null,
        allowedLanguages: draft.allowedLanguages,
        starterCode: draft.starterCode,
        timeLimitMs: draft.timeLimitMs,
        memoryLimitKb: draft.memoryLimitKb,
        partialCredit: draft.partialCredit,
        testCases: draft.testCases,
      }),
    {
      invalidate: [['programming']],
      success: 'Coding problem created. You can refine tests or run a solution check there.',
      onSuccess: (created) => navigate(`/programming/${created.id}`),
    },
  );

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
      <Card className="min-w-0 xl:self-start">
        <CardHeader icon={Code2} title="Coding problem" description="Create a problem statement with starter code and tests." />
        <form onSubmit={(e) => { e.preventDefault(); setError(null); generate.mutate(); }} className="space-y-4">
          {error && <Alert tone="bad">{error}</Alert>}
          <Field label="Topic or task">
            <Input value={v.topic} onChange={(e) => setV((s) => ({ ...s, topic: e.target.value }))} required minLength={2} maxLength={300} placeholder="e.g. Binary search in a sorted array" />
          </Field>
          <OptionsDisclosure title="More options" hint={`${v.allowedLanguages.length} language${v.allowedLanguages.length === 1 ? '' : 's'}`}>
            <fieldset>
              <legend className="mb-2 text-sm font-medium text-ink">Allowed languages</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {CODING_LANGUAGES.map((l) => (
                  <Checkbox key={l.id} label={l.label} checked={v.allowedLanguages.includes(l.id)} onChange={(e) => toggleLang(l.id, e.target.checked)} />
                ))}
              </div>
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Difficulty">
                <Select value={v.difficulty} onChange={(e) => setV((s) => ({ ...s, difficulty: e.target.value }))}>
                  <option value="EASY">Easy</option><option value="MEDIUM">Medium</option><option value="HARD">Hard</option>
                </Select>
              </Field>
              <Field label="Test cases"><Input type="number" min="2" max="12" value={v.testCount} onChange={(e) => setV((s) => ({ ...s, testCount: e.target.value }))} /></Field>
            </div>
            <Field label="Additional notes" optional><Textarea rows={3} value={v.details} onChange={(e) => setV((s) => ({ ...s, details: e.target.value }))} maxLength={2000} placeholder="Constraints, edge cases or hints" /></Field>
          </OptionsDisclosure>
          <div className="flex justify-end">
            <Button type="submit" icon={Sparkles} loading={generate.isPending} disabled={!ready || v.topic.trim().length < 2 || v.allowedLanguages.length === 0}>Draft problem</Button>
          </div>
        </form>
      </Card>

      <Card className="min-w-0">
        <CardHeader title="Draft problem" description={draft ? 'Review the statement, starter code, and every test case before saving.' : null} />
        {!draft ? (
          <EmptyState compact icon={Code2} title="The drafted problem appears here" />
        ) : (
          <div className="space-y-4">
            <div>
              <p className="text-lg font-semibold text-ink">{draft.title}</p>
              <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-faint">
                {draft.allowedLanguages.map((lang) => <Badge key={lang}>{lang}</Badge>)}
                <span>· {plural(draft.testCases.length, 'test case')}</span>
              </p>
            </div>
            <RichText html={draft.statementHtml} />
            {Object.keys(draft.starterCode ?? {}).length > 0 && (
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-faint">Starter code</span>
                  {draft.allowedLanguages.length > 1 && (
                    <Select value={starterLang} onChange={(e) => setStarterLang(e.target.value)} className="h-8 w-40 text-xs">
                      {draft.allowedLanguages.map((l) => <option key={l} value={l}>{l}</option>)}
                    </Select>
                  )}
                </div>
                <pre className="max-h-48 overflow-auto rounded-xl bg-[#151826] p-3 font-mono text-xs text-[#e6e8f2]"><code>{draft.starterCode?.[starterLang] ?? ''}</code></pre>
              </div>
            )}
            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-faint">Test cases</p>
              <ul className="space-y-2">
                {draft.testCases.map((tc, idx) => (
                  <li key={idx} className="rounded-xl border border-line p-2.5 text-xs">
                    <p className="mb-1.5 flex items-center gap-2 font-semibold text-ink">
                      Test {idx + 1}
                      {tc.isHidden ? <Badge tone="warn">Hidden</Badge> : <Badge tone="ok">Sample</Badge>}
                      <span className="ml-auto font-normal text-faint">{tc.comparison} · weight {tc.weight}</span>
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div><span className="text-[11px] text-faint">Input</span><pre className="mt-0.5 max-h-20 overflow-auto rounded bg-raised p-1.5 font-mono text-ink">{tc.input || '(none)'}</pre></div>
                      <div><span className="text-[11px] text-faint">Expected</span><pre className="mt-0.5 max-h-20 overflow-auto rounded bg-raised p-1.5 font-mono text-ink">{tc.expectedOutput}</pre></div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex flex-wrap items-end gap-3 border-t border-line pt-4">
              <Field label="Share as practice with (optional)" className="min-w-0 flex-1 basis-56">
                <Select value={classId} onChange={(e) => setClassId(e.target.value)}>
                  <option value="">Not shared yet (save to library)</option>
                  {(classes.data ?? []).map((c) => <option key={c.id} value={c.id}>{classLabel(c)}</option>)}
                </Select>
              </Field>
              <Button loading={createProblem.isPending} onClick={() => createProblem.mutate()}>Create problem</Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

