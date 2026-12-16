// Review of an AI-generated module draft. The teacher reads and edits every lesson, then
// approves it into a class as an ordinary unpublished module — or discards it.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronLeft, ClipboardList, Image as ImageIcon, Plus, Save, Sparkles, Trash2, Wand2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { AlsoPostToClasses } from '../../components/ClassTargets.jsx';
import LazyEditor from '../../components/LazyEditor.jsx';
import { LearningFeaturesEditor, LearningVisual, QuickCheck } from '../../components/LearningFeatures.jsx';
import ModuleExportMenu, { downloadModuleDocument } from '../../components/ModuleExportMenu.jsx';
import { getVisualValidationError } from '../../components/ModuleVisuals.jsx';
import RichText from '../../components/RichText.jsx';
import { toast } from '../../components/toast.jsx';
import { Alert, Badge, Button, Card, CardHeader, Checkbox, cn, ConfirmDialog, Field, IconButton, Input, Modal, PageHeader, PageLoader, Select, Textarea } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { plural, relativeTime } from '../../lib/format.js';
import { useAction } from '../../lib/query.js';
import QuestionDrafts from './QuestionDrafts.jsx';
import AssignmentDraftDialog from '../classes/AssignmentDraftDialog.jsx';
import { LESSON_KINDS } from '../classes/Modules.jsx';
import { classLabel } from '../classes/useClass.js';

export default function AiDraftReview({ generatedId, onBack, configured }) {
  const query = useQuery({ queryKey: ['ai', 'generated', generatedId], queryFn: () => api.get(`/ai/generated/${generatedId}`), retry: false });
  if (query.isPending) return <PageLoader />;
  if (query.isError) return <><Button variant="ghost" icon={ChevronLeft} onClick={onBack}>AI studio</Button><Alert tone="bad" className="mt-4">{query.error.message}</Alert></>;
  return <Review key={`${generatedId}-${query.data.version}`} draft={query.data} onBack={onBack} configured={configured} />;
}

const wordCount = (html) => String(html ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean).length;

const visualBadgeLabel = (visual) => {
  if (!visual || typeof visual !== 'object') return null;
  const type = String(visual.type || 'process').replace('_', ' ');
  return type.charAt(0).toUpperCase() + type.slice(1);
};

function Review({ draft, onBack, configured }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const keySeq = useRef(0);
  const nextKey = (prefix) => {
    keySeq.current += 1;
    return `${prefix}-${keySeq.current}`;
  };
  const classes = useQuery({ queryKey: ['classes', { status: 'ACTIVE', term: '' }], queryFn: () => api.get('/classes', { status: 'ACTIVE' }) });
  const [c, setC] = useState(() => ({
    ...draft.content,
    objectives: draft.content.objectives ?? [],
    lessons: (draft.content.lessons ?? []).map((l, idx) => ({ ...l, objectives: Array.isArray(l.objectives) ? l.objectives : [], _key: `l-init-${idx}` })),
    activities: (draft.content.activities ?? []).map((a, idx) => ({ ...a, _key: `a-init-${idx}` })),
    references: draft.content.references ?? [],
  }));
  const [dirty, setDirty] = useState(false);
  const [open, setOpen] = useState(0);
  const [dialog, setDialog] = useState(null);
  const [assignmentActivityIndex, setAssignmentActivityIndex] = useState(null);
  const [assignmentNotice, setAssignmentNotice] = useState(null);
  const [questions, setQuestions] = useState(() => (draft.content.assessment ?? []).map((q, i) => ({ ...q, key: `q${i}`, include: true })));
  const locked = draft.reviewStatus === 'APPROVED';
  const assignmentClassId = [draft.moduleClassId, draft.request.classId].find((id) => classes.data?.some((cls) => cls.id === id)) ?? '';
  const change = (patch) => { setC((s) => ({ ...s, ...patch })); setDirty(true); };
  const setLesson = (i, patch) => change({ lessons: c.lessons.map((l, n) => (n === i ? { ...l, ...patch } : l)) });
  const move = (i, by) => {
    const next = [...c.lessons];
    const [l] = next.splice(i, 1);
    next.splice(i + by, 0, l);
    change({ lessons: next });
    setOpen((cur) => (cur === i ? i + by : cur === i + by ? i : cur));
  };

  // Warn before leaving with unsaved edits.
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const content = () => ({
    ...c,
    lessons: c.lessons.map(({ _key, rewriteKey, ...l }) => ({
      ...l,
      objectives: (Array.isArray(l.objectives) ? l.objectives : []).map((o) => String(o ?? '').trim()).filter(Boolean),
    })),
    activities: c.activities.map(({ _key, ...a }) => a),
    assessment: questions.map(({ key, include, ...q }) => q),
  });
  const persistDraft = async () => {
    const saved = await api.put(`/ai/generated/${draft.id}`, { content: content() });
    setDirty(false);
    return saved;
  };
  const save = useAction(persistDraft, {
    success: 'Draft saved.',
    onSuccess: (saved) => { client.setQueryData(['ai', 'generated', draft.id], (old) => ({ ...old, ...saved })); client.invalidateQueries({ queryKey: ['ai', 'requests'] }); },
  });
  const handleSave = () => {
    const badVisualIdx = c.lessons.findIndex((l) => l.visual && getVisualValidationError(l.visual));
    if (badVisualIdx !== -1) {
      setOpen(badVisualIdx);
      toast.error(`Chapter ${badVisualIdx + 1}: ${getVisualValidationError(c.lessons[badVisualIdx].visual)}`);
      return;
    }
    save.mutate();
  };
  const discard = useAction(() => api.post(`/ai/generated/${draft.id}/reject`), { invalidate: [['ai']], success: 'Draft discarded.', onSuccess: onBack });
  const requestBack = () => { if (dirty) setDialog('leave'); else onBack(); };
  const exportDraft = (format, opts) => downloadModuleDocument({
    path: `/ai/generated/${draft.id}/export`,
    format,
    includeAnswers: opts?.includeAnswers,
    title: c.title || draft.request.topic || 'module',
    body: dirty && !locked ? { content: content() } : undefined,
  });

  const graphicCount = c.lessons.filter((l) => Boolean(l.visual)).length;
  const invalidVisualCount = c.lessons.filter((l) => l.visual && getVisualValidationError(l.visual)).length;

  return (
    <>
      <PageHeader eyebrow="AI draft — review before use" title={c.title || 'Untitled module'} description={`${draft.request.topic}${draft.request.classLabel ? ` · ${draft.request.classLabel}` : ''} · updated ${relativeTime(draft.updatedAt)}${draft.model ? ` · ${draft.model}` : ''}`}
        actions={<>
          <Button variant="ghost" icon={ChevronLeft} onClick={requestBack}>AI studio</Button>
          <ModuleExportMenu
            label="Export Word / PDF"
            allowStudentCopy
            onExport={exportDraft}
            title="Download a clean, print-ready Word or PDF module with no AI labels or metadata"
          />
          {!locked && <Button variant="secondary" icon={Save} loading={save.isPending} disabled={!dirty} onClick={handleSave}>{dirty ? 'Save changes' : 'Saved'}</Button>}
          {!locked && <Button icon={Check} onClick={() => setDialog('approve')}>Approve…</Button>}
        </>} />

      {locked ? (
        <Alert tone="ok" className="mb-5" title="This draft was approved" action={draft.moduleId && draft.request.classId ? <Button size="sm" variant="secondary" to={`/classes/${draft.request.classId}/modules/${draft.moduleId}`}>Open the module</Button> : null}>It is now an ordinary module. Edit and publish it from the class.</Alert>
      ) : (
        <Alert tone="warn" className="mb-5" title="Written by AI — you are the author of record">Read every lesson. Check facts, examples, computations and references, and adapt the wording to your class. Students see nothing until you approve this draft <em>and</em> publish the module. Exported Word and PDF copies contain only your module content, with no AI labels, badges, or notes.</Alert>
      )}
      {(draft.content.notes ?? []).map((n) => <Alert key={n} tone="info" className="mb-5">{n}</Alert>)}
      {assignmentNotice && (
        <Alert
          tone="ok"
          className="mb-5"
          title="Draft assignment created"
          action={<Button size="sm" variant="secondary" to={`/classes/${assignmentNotice.classId}/assignments/${assignmentNotice.id}`}>Review draft</Button>}
        >
          “{assignmentNotice.title}” was saved as a draft{assignmentNotice.withRubric ? ' with an editable rubric' : ''}. {assignmentNotice.countedInGradebook
            ? 'It will count toward its selected gradebook category when graded.'
            : 'It is not counted in the gradebook, but the teacher can still score it.'} Students will not see it until you publish it.
        </Alert>
      )}

      <div className="space-y-5">
        <Card>
          <CardHeader title="Overview" />
          <div className="space-y-4">
            <Field label="Module title"><Input value={c.title} disabled={locked} onChange={(e) => change({ title: e.target.value })} maxLength={200} /></Field>
            <Field label="Overview"><Textarea rows={3} value={c.overview ?? ''} disabled={locked} onChange={(e) => change({ overview: e.target.value })} maxLength={2000} /></Field>
            <Field label="Learning objectives" hint="One per line."><Textarea rows={Math.max(3, c.objectives.length)} value={c.objectives.join('\n')} disabled={locked} onChange={(e) => change({ objectives: e.target.value.split('\n') })} /></Field>
          </div>
        </Card>

        <section aria-label="Lessons">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-ink">{plural(c.lessons.length, 'chapter')}</h2>
              <span className="text-xs text-faint">
                {c.lessons.reduce((sum, l) => sum + wordCount(l.contentHtml), 0).toLocaleString()} words total · {graphicCount} of {c.lessons.length} with graphics
              </span>
              {invalidVisualCount > 0 && (
                <Badge tone="warn">{plural(invalidVisualCount, 'graphic')} needs attention</Badge>
              )}
            </div>
            {!locked && <Button size="sm" variant="secondary" icon={Plus} disabled={c.lessons.length >= 20} onClick={() => { change({ lessons: [...c.lessons, { _key: nextKey('l'), title: 'New lesson', kind: 'LESSON', estimatedMinutes: null, objectives: [], contentHtml: '' }] }); setOpen(c.lessons.length); }}>Add a lesson</Button>}
          </div>
          <ol className="space-y-3">
            {c.lessons.map((l, i) => {
              const vLabel = visualBadgeLabel(l.visual);
              const vInvalid = Boolean(l.visual && getVisualValidationError(l.visual));
              return (
              <li key={l._key} className="rounded-2xl border border-line bg-surface shadow-card">
                <div className="flex items-center gap-2 p-3">
                  <button type="button" onClick={() => setOpen(open === i ? -1 : i)} aria-expanded={open === i} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                    <ChevronDown className={cn('size-4 shrink-0 text-faint transition-transform', open !== i && '-rotate-90')} aria-hidden="true" />
                    <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-brand-soft text-xs font-bold text-brand">{i + 1}</span>
                    <span className="min-w-0"><span className="block truncate font-medium text-ink">{l.title || 'Untitled lesson'}</span><span className="block text-xs text-faint">{LESSON_KINDS[l.kind] ?? 'Lesson'}{l.estimatedMinutes ? ` · ${l.estimatedMinutes} min` : ''} · {wordCount(l.contentHtml)} words</span></span>
                    {vLabel && (
                      <Badge tone={vInvalid ? 'warn' : 'neutral'} className="ml-auto hidden shrink-0 items-center gap-1 sm:inline-flex">
                        <ImageIcon className="size-3" aria-hidden="true" />
                        {vInvalid ? 'Fix graphic' : vLabel}
                      </Badge>
                    )}
                  </button>
                  {!locked && <>
                    <IconButton size="sm" icon={ArrowUp} label="Move up" disabled={i === 0} onClick={() => move(i, -1)} />
                    <IconButton size="sm" icon={ArrowDown} label="Move down" disabled={i === c.lessons.length - 1} onClick={() => move(i, 1)} />
                    <IconButton size="sm" icon={Trash2} variant="dangerGhost" label="Remove lesson" disabled={c.lessons.length <= 1} onClick={() => { change({ lessons: c.lessons.filter((_, n) => n !== i) }); setOpen((cur) => (cur === i ? -1 : cur > i ? cur - 1 : cur)); }} />
                  </>}
                </div>
                {open === i && (
                  <div className="space-y-4 border-t border-line p-4">
                    {locked ? (
                      <>
                        {Array.isArray(l.objectives) && l.objectives.length > 0 && (
                          <div className="rounded-xl border border-line bg-raised/40 p-3 text-sm">
                            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-faint">Lesson objectives</p>
                            <ul className="list-disc space-y-0.5 pl-5 text-soft">{l.objectives.map((o, oi) => <li key={oi}>{o}</li>)}</ul>
                          </div>
                        )}
                        <RichText html={l.contentHtml} />
                        {l.visual && <LearningVisual visual={l.visual} />}
                        {l.selfCheck && <QuickCheck check={l.selfCheck} />}
                      </>
                    ) : (
                      <>
                        <div className="grid gap-4 sm:grid-cols-[1fr_11rem_8rem]">
                          <Field label="Title"><Input value={l.title} onChange={(e) => setLesson(i, { title: e.target.value })} maxLength={200} /></Field>
                          <Field label="Kind"><Select value={l.kind} onChange={(e) => setLesson(i, { kind: e.target.value })}>{Object.entries(LESSON_KINDS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select></Field>
                          <Field label="Minutes"><Input type="number" min="1" max="600" value={l.estimatedMinutes ?? ''} onChange={(e) => setLesson(i, { estimatedMinutes: e.target.value ? Number(e.target.value) : null })} /></Field>
                        </div>
                        <Field label="Lesson objectives" optional hint="One per line. Included at the top of the chapter when exported.">
                          <Textarea rows={Math.max(2, (l.objectives ?? []).length)} value={(l.objectives ?? []).join('\n')} onChange={(e) => setLesson(i, { objectives: e.target.value.split('\n') })} placeholder="e.g. Distinguish between stack and queue operations" />
                        </Field>
                        <LazyEditor key={`${l._key}-${l.rewriteKey ?? 0}`} value={l.contentHtml} onChange={(html) => setLesson(i, { contentHtml: html })} minHeight={260} ariaLabel={`Content of lesson ${i + 1}`} />
                        <p className="-mt-2 text-xs text-faint">Tip: Drag and drop or paste screenshots and diagrams directly into the text editor above, or attach a dedicated textbook visual guide below.</p>
                        <LearningFeaturesEditor
                          key={`lf-${l._key}`}
                          visual={l.visual}
                          selfCheck={l.selfCheck}
                          onChange={(patch) => setLesson(i, patch)}
                          lessonContext={{
                            title: l.title,
                            contentHtml: l.contentHtml,
                            moduleTitle: c.title || draft.request.topic,
                            otherVisualTypes: c.lessons.filter((_, n) => n !== i).map((other) => (other.visual ? (other.visual.type || 'process') : null)).filter(Boolean),
                          }}
                        />
                        <div className="flex justify-end"><Button size="sm" variant="secondary" icon={Wand2} disabled={!configured} title={configured ? undefined : 'AI is not set up on this server'} onClick={() => setDialog({ rewrite: i })}>Rewrite with AI…</Button></div>
                      </>
                    )}
                  </div>
                )}
              </li>
              );
            })}
          </ol>
        </section>

        {(c.activities.length > 0 || !locked) && (
          <Card>
            <CardHeader
              title="Practice activities"
              description="These appear together as a “Practice activities” lesson. Create a separate unpublished assignment draft from any activity when students should submit it, then choose whether it counts toward the gradebook. Teachers can still score it when it is not counted."
              action={!locked && <Button size="sm" variant="secondary" icon={Plus} disabled={c.activities.length >= 10} onClick={() => change({ activities: [...c.activities, { _key: nextKey('a'), title: '', instructions: '' }] })}>Add</Button>}
            />
            <ul className="space-y-3">
              {c.activities.map((a, i) => (
                <li key={a._key} className="rounded-xl border border-line p-3">
                  <div className="flex gap-2"><Input value={a.title} disabled={locked} onChange={(e) => change({ activities: c.activities.map((x, n) => (n === i ? { ...x, title: e.target.value } : x)) })} placeholder="Activity title" aria-label={`Activity ${i + 1} title`} maxLength={200} />{!locked && <IconButton icon={X} label="Remove activity" onClick={() => change({ activities: c.activities.filter((_, n) => n !== i) })} />}</div>
                  <Textarea rows={3} className="mt-2" value={a.instructions} disabled={locked} onChange={(e) => change({ activities: c.activities.map((x, n) => (n === i ? { ...x, instructions: e.target.value } : x)) })} placeholder="Instructions" aria-label={`Activity ${i + 1} instructions`} maxLength={3000} />
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                    {dirty && <p className="text-xs text-faint">Save your module changes before creating an assignment.</p>}
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={ClipboardList}
                      disabled={dirty || classes.isPending || !classes.data?.length}
                      title={dirty ? 'Save module changes first' : undefined}
                      onClick={() => { setAssignmentNotice(null); setAssignmentActivityIndex(i); }}
                      className="ml-auto"
                    >
                      Create assignment draft
                    </Button>
                  </div>
                </li>
              ))}
              {c.activities.length === 0 && <li className="text-sm text-faint">No activities.</li>}
            </ul>
          </Card>
        )}

        {questions.length > 0 && (
          <Card>
            <CardHeader title="Assessment questions" description="Select the questions you want, then create a draft quiz or examination right away or save them to a question bank." />
            <QuestionDrafts
              drafts={questions}
              setDrafts={(next) => { setQuestions((current) => typeof next === 'function' ? next(current) : next); setDirty(true); }}
              defaultBankTitle={c.title?.slice(0, 120)}
              quiz={{
                kind: 'QUIZ',
                noun: 'quiz',
                allowTypeChoice: true,
                module: draft.request.classId
                  ? { id: draft.moduleId ?? null, title: c.title || draft.request.topic, classId: draft.request.classId, classLabel: draft.request.classLabel }
                  : null,
              }}
            />
          </Card>
        )}

        <Card>
          <CardHeader title="References" description="AI can invent sources that do not exist. Keep only those you have checked." />
          <Textarea rows={Math.max(2, c.references.length)} value={c.references.join('\n')} disabled={locked} onChange={(e) => change({ references: e.target.value.split('\n') })} aria-label="References, one per line" />
        </Card>

        {!locked && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button variant="dangerGhost" icon={Trash2} onClick={() => setDialog('discard')}>Discard this draft</Button>
            <div className="flex gap-2"><Button variant="secondary" icon={Save} loading={save.isPending} disabled={!dirty} onClick={handleSave}>Save changes</Button><Button icon={Check} onClick={() => setDialog('approve')}>Approve…</Button></div>
          </div>
        )}
      </div>

      {dialog === 'approve' && <ApproveDialog draft={draft} classes={classes.data ?? []} dirty={dirty} saveDraft={persistDraft} lessons={c.lessons.length} onClose={() => setDialog(null)} onDone={(r) => { setDirty(false); client.invalidateQueries({ queryKey: ['ai'] }); client.invalidateQueries({ queryKey: ['class', r.classId] }); for (const copy of r.createdCopies ?? []) client.invalidateQueries({ queryKey: ['class', copy.classId] }); navigate(`/classes/${r.classId}/modules/${r.moduleId}`); }} />}
      {dialog?.rewrite !== undefined && <RewriteDialog draftId={draft.id} index={dialog.rewrite} lesson={c.lessons[dialog.rewrite]} dirty={dirty} saveDraft={persistDraft} onClose={() => setDialog(null)} onAccept={(lesson) => { setLesson(dialog.rewrite, { ...lesson, rewriteKey: Date.now() }); setDialog(null); }} />}
      {assignmentActivityIndex !== null && c.activities[assignmentActivityIndex] && (
        <AssignmentDraftDialog
          source={c.activities[assignmentActivityIndex]}
          sourceNumber={assignmentActivityIndex + 1}
          moduleTitle={c.title}
          classes={classes.data ?? []}
          defaultClassId={assignmentClassId}
          moduleId={draft.moduleId}
          moduleClassId={draft.moduleClassId}
          onClose={() => setAssignmentActivityIndex(null)}
          onCreated={(assignment, classId, withRubric) => {
            setAssignmentActivityIndex(null);
            setAssignmentNotice({ id: assignment.id, classId, title: assignment.title, withRubric, countedInGradebook: Boolean(assignment.gradeCategory) });
          }}
        />
      )}
      <ConfirmDialog open={dialog === 'discard'} onClose={() => setDialog(null)} onConfirm={() => discard.mutate()} loading={discard.isPending} title="Discard this draft?" confirmLabel="Discard">The draft is marked as discarded and nothing is added to any class.</ConfirmDialog>
      <ConfirmDialog open={dialog === 'leave'} onClose={() => setDialog(null)} onConfirm={() => { setDirty(false); onBack(); }} title="Leave without saving?" confirmLabel="Leave without saving">You have edits that are not saved to this AI draft. Save your changes first, or leave and discard them.</ConfirmDialog>
    </>
  );
}

function ApproveDialog({ draft, classes, dirty, saveDraft, lessons, onClose, onDone }) {
  const [classId, setClassId] = useState(draft.request.classId ?? '');
  const [targetClassIds, setTargetClassIds] = useState([]);
  const [confirmed, setConfirmed] = useState(false);
  const extraClassIds = targetClassIds.filter((id) => id && id !== classId);
  const approve = useAction(async () => {
    if (dirty) await saveDraft();
    return api.post(`/ai/generated/${draft.id}/approve`, { classId, targetClassIds: extraClassIds, confirmReviewed: true });
  }, {
    success: extraClassIds.length > 0
      ? `Draft module created in ${extraClassIds.length + 1} classes. Publish each when you are ready.`
      : 'Module created as a draft. Publish it when you are ready.',
    onSuccess: onDone,
  });
  return (
    <Modal open onClose={onClose} title="Approve this draft" size="md" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button icon={Check} loading={approve.isPending} disabled={!classId || !confirmed} onClick={() => approve.mutate()}>Create the module</Button></>}>
      <div className="space-y-4">
        <p className="text-sm text-soft">The {plural(lessons, 'lesson')} become a new module in the class you choose. The module is <strong className="text-ink">not published</strong>: students see it only after you publish it from the class.</p>
        <Field label="Add to class"><Select value={classId} onChange={(e) => setClassId(e.target.value)}><option value="">Choose a class…</option>{classes.map((c) => <option key={c.id} value={c.id}>{classLabel(c)}</option>)}</Select></Field>
        {classId && (
          <AlsoPostToClasses
            excludeClassId={classId}
            value={extraClassIds}
            onChange={setTargetClassIds}
            hint="Also adds this draft module to the selected classes."
          />
        )}
        <Checkbox checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} label="I have read and checked this content" description="I take responsibility for its accuracy and suitability for my students." />
      </div>
    </Modal>
  );
}

function RewriteDialog({ draftId, index, lesson, dirty, saveDraft, onClose, onAccept }) {
  const [instruction, setInstruction] = useState('');
  const [suggestion, setSuggestion] = useState(null);
  const [error, setError] = useState(null);
  const quickPresets = [
    'Expand into a deep, textbook-style chapter with detailed explanation, worked example, pitfalls, and self-check questions.',
    'Add a concrete worked example and step-by-step walkthrough.',
    'Add a clear comparison table highlighting key concepts and contrasts.',
    'Add 3 self-check reflection questions at the end.',
    'Make bilingual (English with key terms and study guide in Filipino).',
  ];
  const rewrite = useAction(async () => {
    // The server rewrites the lesson as it was last saved, so save pending edits first.
    if (dirty) await saveDraft();
    return api.post(`/ai/generated/${draftId}/lessons/${index}/rewrite`, { instruction: instruction.trim() });
  }, { onSuccess: (r) => setSuggestion(r.lesson), onError: (err) => { setError(err.code === 'AI_UNAVAILABLE' ? 'AI assistance is not set up on this server.' : err.message); return true; } });
  return (
    <Modal open onClose={onClose} size="lg" title={`Rewrite “${lesson.title}”`} description="You see the suggestion first. The lesson changes only if you accept it."
      footer={suggestion ? <><Button variant="secondary" onClick={() => setSuggestion(null)}>Try again</Button><Button icon={Check} onClick={() => onAccept(suggestion)}>Use this version</Button></> : <><Button variant="secondary" onClick={onClose}>Cancel</Button><Button icon={Sparkles} loading={rewrite.isPending} disabled={instruction.trim().length < 3} onClick={() => { setError(null); rewrite.mutate(); }}>Rewrite</Button></>}>
      {error && <Alert tone="bad" className="mb-4">{error}</Alert>}
      {suggestion ? (
        <div className="space-y-3">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
            {suggestion.title}
            <Badge tone="warn">Suggestion</Badge>
            <span className="text-xs font-normal text-faint">{wordCount(suggestion.contentHtml)} words{suggestion.estimatedMinutes ? ` · ${suggestion.estimatedMinutes} min` : ''}</span>
            {suggestion.visual && <Badge tone="neutral">Includes {visualBadgeLabel(suggestion.visual)}</Badge>}
            {!suggestion.visual && lesson.visual && <Badge tone="warn">Graphic removed</Badge>}
            {suggestion.selfCheck && <Badge tone="neutral">Includes quick check</Badge>}
          </p>
          <div className="max-h-[55vh] space-y-4 overflow-y-auto rounded-xl border border-line p-4">
            {Array.isArray(suggestion.objectives) && suggestion.objectives.length > 0 && (
              <div className="rounded-lg border border-line bg-raised/40 p-3 text-sm">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-faint">Lesson objectives</p>
                <ul className="list-disc space-y-0.5 pl-5 text-soft">{suggestion.objectives.map((o, oi) => <li key={oi}>{o}</li>)}</ul>
              </div>
            )}
            <RichText html={suggestion.contentHtml} className="rich-book" />
            {suggestion.visual && <LearningVisual visual={suggestion.visual} />}
            {suggestion.selfCheck && <QuickCheck check={suggestion.selfCheck} />}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {quickPresets.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setInstruction(preset)}
                className="rounded-lg border border-line bg-raised/60 px-2.5 py-1 text-left text-xs font-medium text-soft hover:border-brand hover:text-ink"
              >
                {preset.split('.')[0]}
              </button>
            ))}
          </div>
          <Field label="How should it change?"><Textarea rows={3} value={instruction} onChange={(e) => setInstruction(e.target.value)} maxLength={1000} placeholder="e.g. Expand into a full textbook chapter with Philippine examples and a worked trace." data-autofocus /></Field>
        </div>
      )}
    </Modal>
  );
}
