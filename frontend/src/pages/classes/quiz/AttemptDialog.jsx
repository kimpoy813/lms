// Inspecting and grading one quiz attempt, plus the teacher decision dialogs (reopen, count,
// remove) shared between the results roster and the attempt dialog itself.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, History, MonitorOff, RotateCcw, ShieldAlert, Trash2 } from 'lucide-react';
import { Fragment, useState } from 'react';
import { Alert, Badge, Button, cn, ConfirmDialog, Field, Input, Modal, ProgressBar, QueryState, Textarea } from '../../../components/ui.jsx';
import { api } from '../../../lib/api.js';
import { formatDateTime, formatScore, formatSpan, formatTime, formatTimeExact, fromLocalInput, plural, titleCase, toLocalInput } from '../../../lib/format.js';
import { useLiveInterval } from '../../../lib/live.js';
import { useAction } from '../../../lib/query.js';
import { useClass } from '../useClass.js';
import { AnswerReview, PartHeading, QuestionText, typeLabel } from './QuestionParts.jsx';
import { violationText } from './Rules.jsx';

const span = (ms) => formatSpan(ms / 1000);

/** What was recorded while the student answered, in the teacher's words. */
function describeEvent(e) {
  const m = e.meta ?? {};
  switch (e.type) {
    case 'STARTED': return { text: m.rules ? `Started under the strict rules (${m.rules.warnings === 0 ? 'no warnings' : plural(m.rules.warnings, 'warning')})` : 'Started' };
    case 'RESUMED': return { text: 'Opened the attempt again from the quiz page' };
    case 'VIOLATION': {
      const what = violationText(m.kind);
      const more = [m.detail, m.reportedAt && `reported ${formatTime(m.reportedAt)}, when the connection was back`].filter(Boolean).join('; ');
      const text = m.outcome === 'TERMINATED' ? `Violation ${m.number}: ${what}. The attempt was ended.`
        : m.outcome === 'WARNING' ? `Violation ${m.number}: ${what}. Warning ${m.number} of ${m.allowed}.`
          // The page it happened on was opened anew before this report arrived, and that opening settled it.
          : m.outcome === 'SUPERSEDED' ? `${titleCase(what)}. Not counted a second time: the quiz page had been opened anew before this report arrived.`
            : `${titleCase(what)}. Reported after the attempt had been handed in: it changed nothing.`;
      return { text: more ? `${text} (${more})` : text, tone: m.outcome === 'TERMINATED' ? 'bad' : 'warn' };
    }
    case 'TAB_VISIBLE': return { text: m.awayMs !== undefined ? `Came back to the quiz after ${span(m.awayMs)}` : 'Came back to the quiz tab' };
    case 'WINDOW_FOCUS': return { text: m.awayMs !== undefined ? `Clicked back into the quiz after ${span(m.awayMs)}` : 'The quiz window was active again' };
    case 'TAB_HIDDEN': return { text: 'Left the quiz tab', tone: 'warn' };
    case 'WINDOW_BLUR': return { text: 'Clicked outside the quiz window', tone: 'warn' };
    case 'FILE_DIALOG': return { text: `Had the file chooser open${m.awayMs !== undefined ? ` for ${span(m.awayMs)}` : ''} (a file-upload question)` };
    case 'PICKER': return { text: `Had the list of a drop-down open${m.awayMs !== undefined ? ` for ${span(m.awayMs)}` : ''}. On this device the list takes the focus from the page; that is not counted` };
    case 'SUSPENDED': return { text: `The page stood still for ${span(m.awayMs ?? 0)}: the device slept, or the browser was frozen`, tone: 'warn' };
    case 'FOCUS_UNKNOWN': return { text: 'This browser turned out not to say whether the quiz window is the active one. From here on, clicking outside the window could not be noticed; leaving the page still was', tone: 'warn' };
    case 'PAGE_REOPENED': return { text: `Opened the quiz page anew${m.awayMs !== undefined ? `, ${span(m.awayMs)} after leaving it` : ''}` };
    case 'OFFLINE': return { text: 'Connection lost' };
    case 'ONLINE': return { text: m.awayMs !== undefined ? `Connection back after ${span(m.awayMs)}` : 'Connection back' };
    case 'REOPENED': return { text: `Reopened by ${m.by ?? 'the teacher'}${m.seconds != null ? ` with ${formatSpan(m.seconds)}` : ''}${m.until ? `, to be continued by ${formatDateTime(m.until)}` : ''}${m.note ? `. Note: ${m.note}` : ''}`, tone: 'info' };
    case 'CONTINUED': return { text: `Continued${m.seconds != null ? ` with ${formatSpan(m.seconds)} on the clock` : ''}`, tone: 'info' };
    case 'COUNTED': return { text: `Answers counted by ${m.by ?? 'the teacher'}${m.note ? `. Note: ${m.note}` : ''}`, tone: 'info' };
    case 'MARKED_AGAIN': return { text: `Checked again by the system, asked by ${m.by ?? 'the teacher'}: ${plural(m.answers?.length ?? 0, 'answer')} changed${m.totalFrom != null && m.totalTo != null ? `, total ${formatScore(m.totalFrom)} → ${formatScore(m.totalTo)}` : ''}`, tone: 'info' };
    default: return { text: titleCase(e.type) };
  }
}

const DOT = { bad: 'bg-bad', warn: 'bg-warn', info: 'bg-info' };

function Timeline({ events }) {
  // In the order things happened: a violation that was reported late is filed at its own time.
  const rows = [...events].sort((a, b) => new Date(a.at) - new Date(b.at));
  return (
    <section className="rounded-xl border border-line p-4" aria-label="What was recorded">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink"><History className="size-4 text-faint" aria-hidden="true" />What was recorded</h3>
      <ol className="space-y-2">
        {rows.map((e, i) => {
          const d = describeEvent(e);
          return (
            <li key={`${e.at}-${e.type}-${i}`} className="flex items-start gap-3 text-[13px]">
              <time dateTime={e.at} className="w-[5.75rem] shrink-0 tabular-nums text-faint" title={formatDateTime(e.at)}>{formatTimeExact(e.at)}</time>
              <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', DOT[d.tone] ?? 'bg-line-strong')} aria-hidden="true" />
              <span className={cn('min-w-0 flex-1', d.tone === 'bad' ? 'font-semibold text-ink' : 'text-soft')}>{d.text}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export default function AttemptDialog({ attemptId, invalidate, onClose }) {
  const client = useQueryClient();
  const { cls } = useClass();
  const key = ['attempt', attemptId, 'teacher'];
  const liveInterval = useLiveInterval(5_000, 15_000, { evenWhenIdle: true });
  // An attempt that is being answered is followed live.
  const query = useQuery({
    queryKey: key,
    queryFn: () => api.get(`/attempts/${attemptId}`),
    refetchInterval: (q) => (q.state.data?.status === 'IN_PROGRESS' ? liveInterval : false),
  });
  const [dialog, setDialog] = useState(null); // 'remove' | 'reopen' | 'count'
  // What lateness cost this attempt, and the teacher's decision about it.
  const [lateOpen, setLateOpen] = useState(false);
  const [lateMark, setLateMark] = useState(null);
  const [latePercent, setLatePercent] = useState('');
  const [lateNote, setLateNote] = useState('');
  const [lateError, setLateError] = useState(null);
  const decideLate = useAction((mark) => api.patch(`/attempts/${attemptId}/late`, {
    mark,
    percent: mark === 'LATE' && latePercent !== '' ? Number(latePercent) : undefined,
    note: lateNote.trim() || undefined,
  }), {
    invalidate,
    success: (data) => (data.late?.mark === 'LATE' ? `Late: ${data.late.percent}% is taken off.` : 'Nothing is taken off for lateness.'),
    onSuccess: (data) => { client.setQueryData(key, data); setLateError(null); setLateOpen(false); },
    onError: (err) => { setLateError(err.fields?.percent ?? err.message); return true; },
  });
  const onGraded = (data) => {
    client.setQueryData(key, data);
    for (const queryKey of invalidate) client.invalidateQueries({ queryKey });
  };
  const a = query.data;
  const readOnly = cls.status === 'ARCHIVED';
  const running = a?.status === 'IN_PROGRESS';
  const ended = a?.terminated ?? null;
  const waiting = running && a.reopened?.resumeSeconds != null;
  const away = a?.events?.filter((e) => e.type === 'TAB_HIDDEN' || e.type === 'WINDOW_BLUR').length ?? 0;
  const description = !a ? null
    : ended ? `Ended ${formatDateTime(ended.at)} · started ${formatDateTime(a.startedAt)}`
      : running ? `${waiting ? 'Reopened, not continued yet' : 'Answering now'} · started ${formatDateTime(a.startedAt)}`
        : `Submitted ${formatDateTime(a.submittedAt)} · started ${formatDateTime(a.startedAt)}`;

  return (
    <Modal open onClose={onClose} size="xl" title={a ? `${a.student.name} — attempt ${a.attemptNumber}` : 'Attempt'} description={description}
      footer={a && !readOnly ? <><Button variant="dangerGhost" icon={Trash2} className="mr-auto" onClick={() => setDialog('remove')}>Remove attempt</Button><Button onClick={onClose}>Done</Button></> : <Button onClick={onClose}>Done</Button>}>
      <QueryState query={query}>
        {(attempt) => (
          <div className="space-y-4">
            {ended && (
              <div className="rounded-xl border border-bad/40 bg-bad-soft p-4" role="status">
                <p className="flex items-start gap-2.5 text-sm font-semibold text-ink"><ShieldAlert className="mt-0.5 size-5 shrink-0 text-bad" aria-hidden="true" />Ended for a rule violation: {attempt.student.name} {ended.text}.</p>
                <p className="mt-1.5 pl-[1.875rem] text-sm text-soft">
                  The attempt counts as failed, with 0 points. The answers given until then are kept below and are not marked.
                  {ended.secondsLeft != null ? ` ${titleCase(formatSpan(ended.secondsLeft))} were left on the clock.` : ''}
                </p>
                {!readOnly && (
                  <div className="mt-3 flex flex-wrap gap-2 pl-[1.875rem]">
                    <Button size="sm" icon={RotateCcw} onClick={() => setDialog('reopen')}>Reopen the attempt</Button>
                    <Button size="sm" variant="secondary" icon={CheckCircle2} onClick={() => setDialog('count')}>Count the answers</Button>
                  </div>
                )}
              </div>
            )}
            {!ended && (
              <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl bg-raised px-4 py-3.5">
                {running ? (
                  <>
                    <div className="min-w-[12rem] flex-1">
                      <div className="flex items-center justify-between gap-3 text-sm">
                        <span className="font-medium text-soft">Progress</span>
                        <span className="font-semibold tabular-nums text-ink">{attempt.progress?.answered ?? 0} of {attempt.progress?.total ?? 0} answered</span>
                      </div>
                      <ProgressBar value={attempt.progress?.answered ?? 0} max={attempt.progress?.total ?? 0} label={`${attempt.student.name}'s quiz progress`} className="mt-2" />
                      <p className="mt-1 text-xs text-faint">{attempt.lastSavedAt ? `Last saved ${formatDateTime(attempt.lastSavedAt)}` : 'No answers saved yet'}</p>
                    </div>
                    <p className="min-w-[12rem] flex-1 text-sm text-soft">
                      {waiting ? <>Reopened {formatDateTime(attempt.reopened.at)}. The student has <strong className="text-ink">{formatSpan(attempt.reopened.resumeSeconds)}</strong> from the moment they continue{attempt.deadlineAt ? <>, and must continue by <strong className="text-ink">{formatDateTime(attempt.deadlineAt)}</strong></> : null}.</>
                        : <>The student is answering now{attempt.deadlineAt ? <>, until <strong className="text-ink">{formatDateTime(attempt.deadlineAt)}</strong> at the latest</> : null}. The answers appear here once the attempt is handed in.</>}
                      {attempt.underRules && attempt.quiz.strictMode && !waiting ? <> Violations so far: <strong className="text-ink">{attempt.violationCount}</strong> of {attempt.quiz.violationWarnings} that only draw a warning.</> : null}
                    </p>
                  </>
                ) : (
                  <>
                    <div><p className="text-xs font-medium text-faint">Score</p><p className="text-2xl font-bold leading-tight tabular-nums text-ink">{formatScore(attempt.totalScore)}<span className="text-base font-semibold text-faint"> / {formatScore(attempt.maxScore)}</span></p></div>
                    <div className="text-sm text-soft">Checked by the system: <strong className="text-ink">{formatScore(attempt.autoScore)}</strong> · by you: <strong className="text-ink">{formatScore(attempt.manualScore)}</strong></div>
                    {attempt.needsManualGrading && <Badge tone="info" className="ml-auto">Answers waiting for your grade</Badge>}
                  </>
                )}
              </div>
            )}
            {!attempt.underRules && away > 0 && (
              <Alert tone="warn" title={`Left the quiz tab ${away} time${away === 1 ? '' : 's'}`}>
                <MonitorOff className="mr-1 inline size-3.5" aria-hidden="true" />This is only a signal: a notification, a phone call or a weak connection also causes it. Talk to the student before drawing conclusions.
              </Alert>
            )}
            {attempt.late?.mark && (
              <div className="rounded-xl border border-warn/40 bg-warn-soft/40 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="font-semibold text-ink">
                      {attempt.late.mark === 'LATE' ? `Late: ${attempt.late.days === 1 ? '1 day' : `${attempt.late.days} days`} — ${attempt.late.percent}% taken off` : attempt.late.mark === 'EXCUSED' ? `Excused: ${attempt.late.days === 1 ? '1 day' : `${attempt.late.days} days`} late, nothing taken off` : `Waived: ${attempt.late.days === 1 ? '1 day' : `${attempt.late.days} days`} late, nothing taken off`}
                    </p>
                    <p className="mt-1 text-soft">
                      {attempt.needsManualGrading
                        ? 'The deduction is applied when your grading finishes.'
                        : <>Before the deduction: <strong className="text-ink">{formatScore(attempt.late.rawScore)}</strong> of {formatScore(attempt.maxScore)}. After it: <strong className="text-ink">{formatScore(attempt.late.adjustedScore)}</strong>, which is what counts in the gradebook.</>}
                    </p>
                    {attempt.late.note && <p className="mt-1 text-xs text-faint">Your note: {attempt.late.note}</p>}
                  </div>
                  {!readOnly && !running && (
                    <Button size="sm" variant="secondary" onClick={() => { setLateError(null); setLateNote(attempt.late.note ?? ''); setLatePercent(attempt.late.mark === 'LATE' ? String(attempt.late.percent) : ''); setLateMark(attempt.late.mark); setLateOpen(true); }}>Change</Button>
                  )}
                </div>
              </div>
            )}
            {attempt.events.length > 0 && <Timeline events={attempt.events} />}
            {attempt.questions?.map((item, i) => (
              <Fragment key={item.position}>
                {attempt.parts?.[item.part]?.first === i && <PartHeading part={attempt.parts[item.part]} index={item.part} total={attempt.parts.length} className="pt-1" />}
                <GradeAnswer attemptId={attempt.id} item={item} number={i + 1} onGraded={onGraded} readOnly={readOnly} unmarked={Boolean(ended)} />
              </Fragment>
            ))}
          </div>
        )}
      </QueryState>

      {dialog === 'remove' && a && (
        <RemoveAttemptDialog attempt={a} invalidate={invalidate} onClose={() => setDialog(null)} onDone={onClose} />
      )}
      <Modal open={lateOpen} onClose={() => { setLateError(null); setLateOpen(false); }} title="What does this lateness cost?" description={a ? `${a.student.name} · ${a.quiz.title}` : ''}
        footer={<><Button variant="secondary" onClick={() => { setLateError(null); setLateOpen(false); }}>Cancel</Button><Button loading={decideLate.isPending} onClick={() => decideLate.mutate(lateMark)}>Save</Button></>}>
        <div className="space-y-4">
          <p className="text-sm text-soft">This decides about this attempt only. To let the student off every quiz, excuse them from the results list.</p>
          <div className="space-y-2">
            {[
              ['LATE', 'Late: the deduction applies', 'The quiz’s rule, or a percentage of your own.'],
              ['WAIVED', 'Nothing taken off', 'The student was late for a reason you accept — the bus broke down, the connection failed.'],
              ['EXCUSED', 'Nothing taken off, excused', 'The student’s absence was excused. It is marked as excused everywhere.'],
              [null, 'No decision', 'The quiz’s rule decides again.'],
            ].map(([value, title, hint]) => (
              <label key={String(value)} className={cn('flex cursor-pointer items-start gap-3 rounded-xl border p-3', lateMark === value ? 'border-brand bg-brand-soft/40' : 'border-line hover:bg-raised')}>
                <input type="radio" name="late-mark" className="mt-1" checked={lateMark === value} onChange={() => setLateMark(value)} />
                <span className="min-w-0 text-sm"><span className="block font-medium text-ink">{title}</span><span className="block text-faint">{hint}</span></span>
              </label>
            ))}
          </div>
          {lateMark === 'LATE' && (
            <Field label="Percentage taken off" optional hint={`Empty = the quiz’s rule (${a?.late?.days ?? 0} day(s) late).`} error={lateError}>
              <Input type="number" min="0" max="100" step="any" value={latePercent} onChange={(e) => { setLatePercent(e.target.value); setLateError(null); }} />
            </Field>
          )}
          <Field label="Note" optional hint="Kept with the attempt and shown to you; the student is told what was decided.">
            <Textarea rows={2} value={lateNote} onChange={(e) => setLateNote(e.target.value)} maxLength={500} />
          </Field>
        </div>
      </Modal>
      {dialog === 'reopen' && a && <ReopenDialog attempt={a} onClose={() => setDialog(null)} onDone={onGraded} />}
      {dialog === 'count' && a && <CountDialog attempt={a} onClose={() => setDialog(null)} onDone={onGraded} />}
    </Modal>
  );
}

/** Delete an attempt so the student can start again — always with a reason for the audit log. */
export function RemoveAttemptDialog({ attempt, invalidate, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(null);
  const remove = useAction(() => api.delete(`/attempts/${attempt.id}`, { reason: reason.trim() }), {
    invalidate,
    success: 'Attempt removed. The student can take the quiz again.',
    onSuccess: () => { onClose(); onDone?.(); },
    onError: (err) => { setReasonError(err.fields?.reason ?? err.message); return true; },
  });
  return (
    <ConfirmDialog open onClose={remove.isPending ? undefined : onClose} onConfirm={() => remove.mutate()} loading={remove.isPending} title="Remove this attempt?" confirmLabel="Remove attempt">
      <p>{attempt.student?.name ? `${attempt.student.name}’s attempt` : 'The attempt'} and its answers are deleted so the student can take the quiz again — for example after a power interruption. This is recorded in the audit log.</p>
      <Field label="Reason" className="mt-3" error={reasonError}>
        <Textarea rows={2} value={reason} onChange={(e) => { setReason(e.target.value); setReasonError(null); }} placeholder="e.g. Brownout during the quiz" maxLength={500} />
      </Field>
    </ConfirmDialog>
  );
}

/** Give an ended attempt back to the student: same attempt, same answers, a clock that starts when they continue. */
export function ReopenDialog({ attempt, invalidate, onClose, onDone }) {
  const { quiz, terminated } = attempt;
  const timed = Boolean(quiz?.timeLimitMinutes);
  const referenceNow = attempt.serverTime ? new Date(attempt.serverTime) : new Date();
  const closed = quiz?.availableUntil && new Date(quiz.availableUntil) <= referenceNow;
  // What the server gives when the field is left empty.
  const left = timed ? Math.max(60, terminated?.secondsLeft ?? quiz.timeLimitMinutes * 60) : null;
  const [minutes, setMinutes] = useState('');
  const [continueBy, setContinueBy] = useState(null);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState({});
  const reopen = useAction(() => api.post(`/attempts/${attempt.id}/reopen`, { ...(minutes === '' ? {} : { minutes: Number(minutes) }), ...(continueBy ? { continueBy } : {}), ...(note.trim() ? { note: note.trim() } : {}) }), {
    invalidate,
    success: `Attempt reopened. ${attempt.student.name} has been notified.`,
    onSuccess: (data) => { onDone?.(data); onClose(); },
    onError: (err) => { if (err.fields) { setErrors(err.fields); return true; } return false; },
  });
  return (
    <Modal open onClose={reopen.isPending ? undefined : onClose} title="Reopen this attempt" size="md"
      footer={<><Button variant="secondary" onClick={onClose} disabled={reopen.isPending}>Cancel</Button><Button icon={RotateCcw} loading={reopen.isPending} onClick={() => { setErrors({}); reopen.mutate(); }}>Reopen</Button></>}>
      <div className="space-y-4">
        <p className="text-sm text-soft">{attempt.student.name} continues the same attempt with the answers already given. The violations are counted from zero again, and the same rules apply.</p>
        <Field label="Time for the student (minutes)" optional error={errors.minutes}
          hint={timed ? `Empty = the time that was left: ${formatSpan(left)}. The clock starts when the student continues, not now.` : 'Empty = no timer, like the quiz itself. With a number, the clock starts when the student continues.'}>
          <Input type="number" min="1" max="600" value={minutes} onChange={(e) => setMinutes(e.target.value)} placeholder={timed ? String(Math.max(1, Math.round(left / 60))) : 'No timer'} />
        </Field>
        <Field label={minutes !== '' || timed ? 'Must continue by' : 'Must finish by'} optional={!closed} required={Boolean(closed)} error={errors.continueBy}
          hint={closed ? 'The quiz has closed, so say until when this student may still come back.' : quiz?.availableUntil ? `Empty = when the quiz closes: ${formatDateTime(quiz.availableUntil)}.` : 'Empty = no limit. After this time the attempt is handed in with the answers it has.'}>
          <Input type="datetime-local" value={toLocalInput(continueBy)} onChange={(e) => setContinueBy(fromLocalInput(e.target.value))} />
        </Field>
        <Field label="Note" optional hint="Kept with the attempt and in the audit log, for example why you reopened it.">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="e.g. Power interruption, confirmed by the adviser" />
        </Field>
      </div>
    </Modal>
  );
}

/** Let the answers of an ended attempt count after all: it becomes an ordinary handed-in attempt. */
export function CountDialog({ attempt, invalidate, onClose, onDone }) {
  const [note, setNote] = useState('');
  const count = useAction(() => api.post(`/attempts/${attempt.id}/count-answers`, note.trim() ? { note: note.trim() } : {}), {
    invalidate,
    success: 'The answers now count. The attempt is marked like any other.',
    onSuccess: (data) => { onDone?.(data); onClose(); },
  });
  return (
    <Modal open onClose={count.isPending ? undefined : onClose} title="Count the answers of this attempt?" size="md"
      footer={<><Button variant="secondary" onClick={onClose} disabled={count.isPending}>Cancel</Button><Button icon={CheckCircle2} loading={count.isPending} onClick={() => count.mutate()}>Count the answers</Button></>}>
      <div className="space-y-4">
        <p className="text-sm text-soft">The attempt stops counting as failed. The answers {attempt.student.name} had given when it was ended are marked now by the system, and essay or file answers wait for your grade. The student gets no more time: to let them go on answering, reopen the attempt instead.</p>
        <Field label="Note" optional hint="Kept with the attempt and in the audit log.">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="e.g. The pop-up came from the school's own software" />
        </Field>
      </div>
    </Modal>
  );
}

/** `unmarked`: the attempt stands as failed for a rule violation — its answers are shown as they were left, without marks. */
function GradeAnswer({ attemptId, item, number, onGraded, readOnly, unmarked = false }) {
  const [score, setScore] = useState(item.manualScore ?? item.score ?? '');
  const [feedback, setFeedback] = useState(item.feedback ?? '');
  const [open, setOpen] = useState(item.needsManual);
  const [error, setError] = useState(null);
  const grade = useAction(() => api.put(`/attempts/${attemptId}/answers/${item.position}/grade`, { score: Number(score), feedback: feedback.trim() || null }), {
    success: `Question ${number} graded.`,
    onSuccess: (data) => { setError(null); setOpen(false); onGraded(data); },
    onError: (err) => { setError(err.fields?.score ?? err.message); return true; },
  });
  const full = item.score !== null && item.score >= item.points;
  const toggleEdit = () => {
    setScore(item.manualScore ?? item.score ?? '');
    setFeedback(item.feedback ?? '');
    setError(null);
    setOpen((v) => !v);
  };
  return (
    <section className={cn('rounded-xl border p-4', item.needsManual ? 'border-info/50' : 'border-line')} aria-label={`Question ${number}`}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold text-brand">Question {number}<Badge>{typeLabel(item.question.type)}</Badge></p>
        {unmarked ? <p className="text-sm text-faint">Not marked · {formatScore(item.points)} {item.points === 1 ? 'point' : 'points'}</p> : (
          <p className="flex items-center gap-2 text-sm">
            {item.needsManual ? <Badge tone="info">Needs your grade</Badge> : <span className={cn('font-bold tabular-nums', full ? 'text-ok' : item.score > 0 ? 'text-warn' : 'text-bad')}>{formatScore(item.score)} / {formatScore(item.points)}</span>}
            {!item.needsManual && !readOnly && <button type="button" onClick={toggleEdit} className="text-[13px] font-medium text-brand hover:underline">{open ? 'Cancel' : 'Change score'}</button>}
          </p>
        )}
      </div>
      <QuestionText question={item.question} className="mb-3 text-sm" />
      <AnswerReview item={item} />
      {item.explanation && <p className="mt-2 text-[13px] text-faint">Explanation: {item.explanation}</p>}
      {item.feedback && !open && <p className="mt-2 rounded-lg bg-raised px-3 py-2 text-sm text-soft"><span className="font-medium text-ink">Your feedback:</span> {item.feedback}</p>}
      {open && !readOnly && !unmarked && (
        <form onSubmit={(e) => { e.preventDefault(); grade.mutate(); }} className="mt-3 grid gap-3 rounded-xl bg-raised p-3 sm:grid-cols-[9rem_1fr_auto] sm:items-start">
          <Field label={`Score (of ${formatScore(item.points)})`} error={error}><Input type="number" min="0" max={item.points} step="any" required value={score} onChange={(e) => { setScore(e.target.value); setError(null); }} className="tabular-nums" /></Field>
          <Field label="Feedback" optional><Input value={feedback} onChange={(e) => setFeedback(e.target.value)} maxLength={5000} placeholder="Shown to the student with the result" /></Field>
          <Button type="submit" loading={grade.isPending} disabled={score === ''} className="sm:mt-[1.625rem]">Save</Button>
        </form>
      )}
      {!item.needsManual && item.manualScore !== null && item.autoScore !== null && item.manualScore !== item.autoScore && <p className="mt-2 flex items-center gap-1.5 text-xs text-faint"><AlertTriangle className="size-3.5 text-warn" aria-hidden="true" />You changed the automatic score ({formatScore(item.autoScore)}).</p>}
    </section>
  );
}
