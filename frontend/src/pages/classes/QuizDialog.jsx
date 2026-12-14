// Quiz settings: when it is open, how long it takes, how it is scored and what students see afterwards.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { AlsoPostToClasses } from '../../components/ClassTargets.jsx';
import LazyEditor from '../../components/LazyEditor.jsx';
import { PublishFields } from '../../components/Publish.jsx';
import { Copy } from 'lucide-react';
import { Alert, Button, Field, Input, Modal, ModalActions, Segmented, Select, Switch } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { fromLocalInput, toLocalInput } from '../../lib/format.js';
import { useAction } from '../../lib/query.js';
import { useClass } from './useClass.js';

// 64-bit random code, readable and safe to share with the class.
export function generateQuizPassword() {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export const QUIZ_KINDS = { QUIZ: 'Quiz', EXAM: 'Examination', PRACTICE: 'Practice (not graded)' };
export const RESULT_VISIBILITY = {
  IMMEDIATE: 'Right after submitting',
  AFTER_CLOSE: 'After the quiz closes',
  MANUAL: 'When I release the results',
  NEVER: 'Only through the gradebook',
};
export const ANSWER_VISIBILITY = { SCORE_ONLY: 'Score only', RESPONSES: 'Their own answers', CORRECT_ANSWERS: 'Answers with the correct ones' };

const blank = {
  title: '', instructionsHtml: '', kind: 'QUIZ', status: 'DRAFT', publishAt: null, availableFrom: null, availableUntil: null, timeLimitMinutes: '', maxAttempts: 1,
  attemptScoring: 'HIGHEST', passingPercent: '', shuffleQuestions: false, shuffleChoices: false, resultVisibility: 'MANUAL', answerVisibility: 'SCORE_ONLY', moduleId: '', lessonId: '', categoryId: '',
  // Strict rules while answering. `null` = not chosen yet: on for quizzes and examinations, off for practice.
  strictMode: null, violationWarnings: 0,
  // A password a student types to open the quiz, shown to the teacher on their own screen.
  accessCode: '', passwordSet: false, clearPassword: false,
  // Late work: a percentage off per whole day after the closing time, and after how many days it stops growing.
  lateWorkEnabled: false, latePenaltyPercent: '', lateMaxDays: '',
};

export default function QuizDialog({ quiz, initialModuleId = '', initialLessonId = '', onClose, onSaved }) {
  const { cls, base } = useClass();
  const client = useQueryClient();
  const modules = useQuery({ queryKey: ['class', cls.id, 'modules'], queryFn: () => api.get(`${base}/modules`) });
  const categories = useQuery({ queryKey: ['class', cls.id, 'gradebook', 'categories'], queryFn: () => api.get(`${base}/gradebook/categories`) });
  const [v, setV] = useState(() => quiz
    ? {
      ...blank,
      ...quiz,
      timeLimitMinutes: quiz.timeLimitMinutes ?? '',
      passingPercent: quiz.passingPercent ?? '',
      moduleId: quiz.module?.id ?? '',
      lessonId: quiz.lesson?.id ?? '',
      categoryId: quiz.gradeCategory?.id ?? '',
      // Late work comes back as a nested object { enabled, penaltyPercent, maxDays }.
      lateWorkEnabled: quiz.lateWork?.enabled ?? false,
      latePenaltyPercent: quiz.lateWork?.penaltyPercent ?? '',
      lateMaxDays: quiz.lateWork?.maxDays ?? '',
    }
    : { ...blank, moduleId: initialModuleId, lessonId: initialLessonId });
  const [targetClassIds, setTargetClassIds] = useState([]);
  const [errors, setErrors] = useState({});
  const set = (name, value) => setV((s) => ({ ...s, [name]: value }));
  const lessons = (modules.data ?? []).find((m) => m.id === v.moduleId)?.lessons ?? [];
  const strict = v.strictMode ?? v.kind !== 'PRACTICE';

  const save = useAction(() => {
    const body = {
      title: v.title.trim(), instructionsHtml: v.instructionsHtml, kind: v.kind, availableFrom: v.availableFrom, availableUntil: v.availableUntil,
      timeLimitMinutes: v.timeLimitMinutes === '' ? null : Number(v.timeLimitMinutes), maxAttempts: Number(v.maxAttempts) || 1, attemptScoring: v.attemptScoring,
      passingPercent: v.passingPercent === '' ? null : Number(v.passingPercent), shuffleQuestions: v.shuffleQuestions, shuffleChoices: v.shuffleChoices,
      resultVisibility: v.resultVisibility, answerVisibility: v.answerVisibility, moduleId: v.moduleId || null, lessonId: v.lessonId || null, categoryId: v.kind === 'PRACTICE' ? null : v.categoryId || null,
      // Left out until the teacher chooses, so that a new quiz follows its kind.
      ...(v.strictMode === null ? {} : { strictMode: v.strictMode }), violationWarnings: Number(v.violationWarnings) || 0,
      // Only send a newly generated password or an explicit removal; otherwise keep the old one.
      ...(v.accessCode.trim() ? { accessCode: v.accessCode.trim() } : v.clearPassword ? { accessCode: null } : {}),
      lateWorkEnabled: Boolean(v.lateWorkEnabled),
      latePenaltyPercent: Number(v.latePenaltyPercent) || 0,
      lateMaxDays: v.lateMaxDays === '' ? null : Number(v.lateMaxDays),
      // A new quiz starts as a draft: it can only be published once it has questions.
      ...(quiz ? { status: v.status, publishAt: v.publishAt } : { targetClassIds }),
    };
    return quiz ? api.patch(`/quizzes/${quiz.id}`, body) : api.post(`${base}/quizzes`, body);
  }, {
    invalidate: [['class', cls.id], ['dashboard'], ['calendar']],
    success: quiz
      ? 'Quiz settings saved.'
      : targetClassIds.length > 0
        ? `Draft quiz created in ${targetClassIds.length + 1} classes. Now add the questions.`
        : 'Quiz created. Now add the questions.',
    onSuccess: (saved) => {
      // The password is shown once, on the screen that saved it; it is not read back from the server.
      if (v.accessCode.trim()) setV((state) => ({ ...state, accessCode: '', passwordSet: true }));
      for (const id of targetClassIds) client.invalidateQueries({ queryKey: ['class', id] });
      if (!quiz && saved?.createdCopies?.length > 0 && typeof window !== 'undefined' && window.sessionStorage) {
        try {
          window.sessionStorage.setItem(`discenda.quizSync.${saved.id}`, JSON.stringify(saved.createdCopies));
        } catch {
          /* ignore storage quota failures */
        }
      }
      onClose();
      onSaved?.(saved);
    },
    onError: (err) => { if (err.fields) { setErrors(err.fields); return true; } return false; },
  });

  return (
    <Modal open onClose={onClose} title={quiz ? 'Quiz settings' : 'New quiz'} size="xl">
      <form onSubmit={(e) => { e.preventDefault(); setErrors({}); save.mutate(); }} className="space-y-5">
        {Object.keys(errors).length > 0 && <Alert tone="bad">Please check the highlighted fields.</Alert>}
        <div className="grid gap-4 sm:grid-cols-[1fr_14rem]">
          <Field label="Title" required error={errors.title}><Input value={v.title} onChange={(e) => set('title', e.target.value)} required maxLength={200} placeholder="e.g. Quiz 3: Algorithms" /></Field>
          <Field label="Kind" error={errors.kind}><Select value={v.kind} onChange={(e) => set('kind', e.target.value)}>{Object.entries(QUIZ_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        </div>
        <Field label="Instructions" optional error={errors.instructionsHtml}>
          <LazyEditor value={v.instructionsHtml} onChange={(html) => set('instructionsHtml', html)} minHeight={90} placeholder="Coverage, allowed materials, reminders…" ariaLabel="Instructions" />
        </Field>

        <fieldset className="grid gap-4 rounded-xl border border-line p-4 sm:grid-cols-2 lg:grid-cols-4">
          <legend className="px-1 text-sm font-medium text-ink">Schedule and attempts</legend>
          <Field label="Opens" optional error={errors.availableFrom}><Input type="datetime-local" value={toLocalInput(v.availableFrom)} onChange={(e) => set('availableFrom', fromLocalInput(e.target.value))} /></Field>
          <Field label="Closes" optional error={errors.availableUntil}><Input type="datetime-local" value={toLocalInput(v.availableUntil)} onChange={(e) => set('availableUntil', fromLocalInput(e.target.value))} /></Field>
          <Field label="Time limit (minutes)" optional error={errors.timeLimitMinutes} hint="Empty = no timer."><Input type="number" min="1" max="600" value={v.timeLimitMinutes} onChange={(e) => set('timeLimitMinutes', e.target.value)} /></Field>
          <Field label="Attempts allowed" error={errors.maxAttempts}><Input type="number" min="1" max="20" value={v.maxAttempts} onChange={(e) => set('maxAttempts', e.target.value)} /></Field>
          {Number(v.maxAttempts) > 1 && (
            <Field label="Score that counts" error={errors.attemptScoring} className="sm:col-span-2">
              <Segmented label="Score that counts" value={v.attemptScoring} onChange={(s) => set('attemptScoring', s)} options={[{ value: 'HIGHEST', label: 'Highest' }, { value: 'LATEST', label: 'Latest' }, { value: 'AVERAGE', label: 'Average' }]} />
            </Field>
          )}
          <Field label="Passing score (%)" optional error={errors.passingPercent}><Input type="number" min="0" max="100" step="any" value={v.passingPercent} onChange={(e) => set('passingPercent', e.target.value)} /></Field>
        </fieldset>

        <fieldset className="space-y-4 rounded-xl border border-line p-4">
          <legend className="px-1 text-sm font-medium text-ink">Fairness</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Switch checked={v.shuffleQuestions} onChange={(on) => set('shuffleQuestions', on)} label="Shuffle the questions" description="Each student gets a different order inside every part. The parts themselves stay in order." />
            <Switch checked={v.shuffleChoices} onChange={(on) => set('shuffleChoices', on)} label="Shuffle the choices" description="For multiple-choice questions." />
          </div>
          <div className="grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
            <Switch checked={strict} onChange={(on) => set('strictMode', on)} label="Strict rules while answering" error={errors.strictMode}
              description="A student who leaves the quiz page, copies from it, pastes into it, presses a screenshot key or prints it fails the attempt. Only you can reopen it." />
            {strict && (
              <Field label="Warnings before an attempt is ended" error={errors.violationWarnings} hint={Number(v.violationWarnings) > 0 ? 'Each violation is recorded. The one after the last warning ends the attempt.' : 'The first violation ends the attempt — also when a pop-up from another program takes over the screen. One or two warnings spare you from reopening attempts for that.'}>
                <Select value={String(v.violationWarnings)} onChange={(e) => set('violationWarnings', Number(e.target.value))}>
                  {[0, 1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n === 0 ? 'None' : n === 1 ? '1 warning' : `${n} warnings`}</option>)}
                </Select>
              </Field>
            )}
          </div>
          {strict ? (
            <div className="space-y-1.5 text-[13px] text-faint">
              <p>Students read the rules and agree to them before they start. An attempt that is ended scores 0 and keeps its answers; you are notified, and in the results you can reopen it, count its answers or remove it.</p>
              <p>A web page can notice that it was left, closed or reloaded, copying and pasting, printing, and the Print Screen key. It cannot notice a screenshot taken another way (a phone’s buttons, a Mac’s shortcuts), a second device or a photo of the screen. For those, the student’s name is printed faintly across the questions, so that a picture shows whose screen it was.</p>
              {quiz?.locked && <p>Attempts that are open now stay as they were started: switching the rules on does not bind them, and switching them off releases them.</p>}
            </div>
          ) : (
            <p className="text-[13px] text-faint">The timer runs on the server. Leaving the tab is recorded and shown to you in the results, but students are not blocked or accused automatically.</p>
          )}
        </fieldset>

        <fieldset className="space-y-4 rounded-xl border border-line p-4">
          <legend className="px-1 text-sm font-medium text-ink">Access and late work</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium text-ink">Password to open the quiz <span className="text-xs font-normal text-faint">optional</span></legend>
              <div className="flex gap-2">
                <Button type="button" variant="secondary" onClick={() => setV((state) => ({ ...state, accessCode: generateQuizPassword(), clearPassword: false }))}>{v.accessCode || v.passwordSet ? 'Generate new password' : 'Generate password'}</Button>
                {(v.passwordSet || v.accessCode) && (
                  <Button type="button" variant="secondary" onClick={() => setV((state) => ({ ...state, accessCode: '', passwordSet: false, clearPassword: Boolean(quiz?.passwordSet) }))}>Remove</Button>
                )}
              </div>
              <p className="mt-1.5 text-[13px] text-faint">{errors.accessCode || (v.passwordSet ? 'A password is set. Generate a new one to replace it; the old one cannot be shown.' : 'Optional. Generate a password for students to enter before they start.')}</p>
            </fieldset>
            <div className="space-y-1.5 text-[13px] text-faint">
              {v.accessCode.trim() && (
                <div className="flex items-center gap-2 rounded-xl bg-brand-soft px-3 py-2 text-ink">
                  <span className="min-w-0 flex-1"><span className="block text-xs font-semibold uppercase tracking-wide text-brand">Show this to your students</span><span className="block truncate font-mono text-base font-semibold">{v.accessCode.trim()}</span></span>
                  <Button type="button" variant="secondary" size="sm" icon={Copy} onClick={() => navigator.clipboard?.writeText(v.accessCode.trim())}>Copy</Button>
                </div>
              )}
              <p>Copy the generated password before saving; it cannot be shown again. It is kept scrambled on the server, so nobody — not even an administrator — can read it back. Write it on the board, or give it in class. You can replace it at any time; students who already started keep their attempt.</p>
            </div>
          </div>
          <div className="grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
            <Switch checked={v.lateWorkEnabled} onChange={(on) => set('lateWorkEnabled', on)} label="Accept late work, with a deduction" error={errors.lateWorkEnabled}
              description="A student who starts after the closing time may still take the quiz. The later they start, the more is taken off. A student you excused pays nothing." />
            {v.lateWorkEnabled && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Taken off per day (%)" required error={errors.latePenaltyPercent} hint="Whole days: one hour late counts as a day.">
                  <Input type="number" min="0" max="100" step="any" value={v.latePenaltyPercent} onChange={(e) => set('latePenaltyPercent', e.target.value)} />
                </Field>
                <Field label="Stops growing after (days)" optional error={errors.lateMaxDays} hint="Empty = however late it is.">
                  <Input type="number" min="1" max="60" value={v.lateMaxDays} onChange={(e) => set('lateMaxDays', e.target.value)} />
                </Field>
              </div>
            )}
          </div>
          <p className="text-[13px] text-faint">To excuse one student — an illness, a competition, a family matter — open the results of the quiz and mark them excused. Their late work then costs nothing, and a student who missed it is not counted as missing.</p>
        </fieldset>

        <fieldset className="grid gap-4 rounded-xl border border-line p-4 sm:grid-cols-2">
          <legend className="px-1 text-sm font-medium text-ink">After submitting</legend>
          <Field label="Students see their score" error={errors.resultVisibility}>
            <Select value={v.resultVisibility} onChange={(e) => set('resultVisibility', e.target.value)}>{Object.entries(RESULT_VISIBILITY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
          </Field>
          <Field label="And can review" error={errors.answerVisibility} hint="Correct answers are never shown while the quiz is still open.">
            <Select value={v.answerVisibility} onChange={(e) => set('answerVisibility', e.target.value)}>{Object.entries(ANSWER_VISIBILITY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
          </Field>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Counts toward" optional error={errors.categoryId} hint={v.kind === 'PRACTICE' ? 'Practice quizzes are never graded.' : 'Adds a column to the gradebook.'}>
            <Select value={v.kind === 'PRACTICE' ? '' : v.categoryId} disabled={v.kind === 'PRACTICE'} onChange={(e) => set('categoryId', e.target.value)}>
              <option value="">Not graded in the gradebook</option>
              {(categories.data ?? []).map((p) => (
                <optgroup key={p.id} label={`${p.name}${p.locked ? ' (locked)' : ''}`}>
                  {p.categories.map((c) => <option key={c.id} value={c.id} disabled={p.locked}>{c.name} ({c.weight}%)</option>)}
                </optgroup>
              ))}
            </Select>
          </Field>
          <Field label="Module" optional error={errors.moduleId}>
            <Select value={v.moduleId} onChange={(e) => setV((s) => ({ ...s, moduleId: e.target.value, lessonId: '' }))}>
              <option value="">None</option>
              {(modules.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
            </Select>
          </Field>
          <Field label="Lesson" optional error={errors.lessonId} hint={v.moduleId ? 'Optional; links the quiz to one lesson.' : 'Choose a module first.'}>
            <Select value={v.lessonId} disabled={!v.moduleId} onChange={(e) => set('lessonId', e.target.value)}>
              <option value="">None</option>
              {lessons.map((lesson) => <option key={lesson.id} value={lesson.id}>{lesson.title}</option>)}
            </Select>
          </Field>
        </div>

        {quiz && <PublishFields status={v.status} publishAt={v.publishAt} onChange={(p) => setV((s) => ({ ...s, ...p }))} error={errors.publishAt ?? errors.status} noun="quiz" />}

        {!quiz && (
          <>
            <AlsoPostToClasses
              excludeClassId={cls.id}
              teacherId={cls.teacher?.id}
              value={targetClassIds}
              onChange={setTargetClassIds}
              hint="Creates matching draft quizzes in the selected classes too, so you can sync questions and publish them together."
            />
            <p className="text-[13px] text-faint">Next, you add the questions: write them, take them from your question bank, or import the ones you already have — pasted as JSON, or as a Word, PDF or text file.</p>
          </>
        )}

        <ModalActions>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={save.isPending}>{quiz ? 'Save settings' : 'Create and add questions'}</Button>
        </ModalActions>
      </form>
    </Modal>
  );
}
