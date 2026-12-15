// Quiz results for the teacher: who took it, what needs grading, how each question performed.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, AlertTriangle, BarChart3, CheckCircle2, ChevronDown, ChevronLeft, ChevronUp, Clock, Download, Eye, EyeOff, FileQuestion, History, MonitorOff, Radio, RotateCcw, Search, ShieldAlert, Trash2, Users } from 'lucide-react';
import { Fragment, useId, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthContext.jsx';
import { toast } from '../../components/toast.jsx';
import { Alert, Avatar, Badge, Button, Card, cn, ConfirmDialog, EmptyState, Field, Input, Menu, MenuItem, Modal, ProgressBar, QueryState, StatCard, Table, Tabs, Td, Textarea, Th, Tr } from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import { dateKeyOf, formatDate, formatDateTime, formatPercent, formatScore, formatSpan, formatTime, formatTimeExact, fromLocalInput, plural, titleCase, toLocalInput } from '../../lib/format.js';
import { useAction } from '../../lib/query.js';
import { AnswerReview, PartHeading, QuestionText, typeLabel } from './quiz/QuestionParts.jsx';
import { rulesSummary, violationText } from './quiz/Rules.jsx';
import { RESULT_VISIBILITY } from './QuizDialog.jsx';
import { useClass } from './useClass.js';

const STATUS = {
  NOT_STARTED: { label: 'Not started', tone: 'neutral' },
  MISSING: { label: 'Missed', tone: 'bad' },
  IN_PROGRESS: { label: 'In progress', tone: 'warn' },
  // An attempt was ended for a rule violation and waits for the teacher's decision.
  TERMINATED: { label: 'Ended: rule violation', tone: 'bad' },
  NEEDS_GRADING: { label: 'Needs grading', tone: 'info' },
  GRADED: { label: 'Done', tone: 'ok' },
  // Excused by the teacher and not taken: not counted as missed.
  EXCUSED: { label: 'Excused', tone: 'info' },
};

export default function QuizResults() {
  const { cls, canManage, base } = useClass();
  const { can } = useAuth();
  const { quizId } = useParams();
  const [params, setParams] = useSearchParams();
  const [confirm, setConfirm] = useState(null);
  const tab = params.get('tab') ?? 'students';
  const attemptId = params.get('attempt');
  const key = ['class', cls.id, 'quiz', quizId, 'results'];
  const query = useQuery({
    queryKey: key,
    queryFn: () => api.get(`/quizzes/${quizId}/results`),
    enabled: canManage,
    refetchInterval: (q) => (q.state.data?.stats?.inProgress > 0 ? 5_000 : 15_000),
  });
  const invalidate = [key, ['class', cls.id, 'quizzes'], ['class', cls.id, 'quiz', quizId], ['class', cls.id, 'gradebook'], ['dashboard']];

  const release = useAction((confirmPending) => api.post(`/quizzes/${quizId}/results/publish`, { confirmPending }), {
    invalidate, success: 'Results released. Students can now see their scores.', onSuccess: () => setConfirm(null),
    onError: (err) => { if (err.code === 'GRADING_PENDING') { setConfirm('pending'); return true; } return false; },
  });
  const withhold = useAction(() => api.post(`/quizzes/${quizId}/results/withhold`), { invalidate, success: 'Results are hidden from students again.' });
  // Check the handed-in answers again: for answers that were handed in before the system could check them.
  const recheck = useAction(() => api.post(`/quizzes/${quizId}/results/recheck`), {
    invalidate: [...invalidate, ['attempt']],
    success: (r) => (r.answers === 0 ? 'Nothing changed: every answer was checked already.'
      : `${plural(r.answers, 'answer')} checked${r.raised > 0 ? `, ${r.raised} of them right` : ''}.${r.complete > 0 ? ` ${plural(r.complete, 'student')} now ${r.complete === 1 ? 'has' : 'have'} a complete score.` : ''}`),
  });
  // Excuse a student from the quiz (or take it back). A reason is asked for when excusing.
  const [excuseFor, setExcuseFor] = useState(null);
  const [reason, setReason] = useState('');
  const excuse = useAction(() => api.post(`/quizzes/${quizId}/excusals`, { studentId: excuseFor.student.id, reason: reason.trim() || null }), {
    invalidate,
    success: () => `${excuseFor.student.firstName} is excused: late work costs nothing, and a missed quiz does not count against them.`,
    onSuccess: () => { setExcuseFor(null); setReason(''); },
  });
  const unexcuse = useAction((studentId) => api.delete(`/quizzes/${quizId}/excusals/${studentId}`), {
    invalidate,
    success: 'The excusal is taken back: the quiz’s rules apply again.',
  });
  const exportAs = async (format) => {
    try {
      await api.download(`/quizzes/${quizId}/export`, { format }, `quiz-results.${format}`);
    } catch (err) {
      toast.error(err.message);
    }
  };

  if (!canManage) return <EmptyState title="Only the teacher can see quiz results" />;
  return (
    <QueryState query={query}>
      {(data) => {
        const { quiz, stats, students } = data;
        const liveStudents = students.filter((student) => student.status === 'IN_PROGRESS');
        const manual = quiz.resultVisibility === 'MANUAL';
        return (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
              <Link to={`${base}/quizzes/${quiz.id}`} className="inline-flex items-center gap-1 text-sm font-medium text-soft hover:text-brand"><ChevronLeft className="size-4" aria-hidden="true" />Quiz</Link>
              <h2 className="min-w-0 flex-1 basis-60 truncate text-lg font-semibold text-ink">{quiz.title} — results</h2>
              <Button variant="secondary" size="sm" icon={Radio} to={`${base}/quizzes/${quiz.id}/live`}>Live monitor</Button>
              {can('grades.export') && (
                <Menu trigger={({ toggle, props }) => <Button variant="secondary" size="sm" icon={Download} onClick={toggle} {...props}>Export</Button>}>
                  <MenuItem onClick={() => exportAs('xlsx')}>Excel (.xlsx)</MenuItem>
                  <MenuItem onClick={() => exportAs('csv')}>CSV</MenuItem>
                  <MenuItem onClick={() => exportAs('pdf')}>PDF</MenuItem>
                </Menu>
              )}
              {manual && (quiz.resultsPublishedAt
                ? <Button variant="secondary" size="sm" icon={EyeOff} loading={withhold.isPending} onClick={() => withhold.mutate()}>Hide results</Button>
                : <Button size="sm" icon={Eye} loading={release.isPending} disabled={stats.submitted === 0} onClick={() => release.mutate(false)}>Release results</Button>)}
            </div>

            <p className="mb-4 text-[13px] text-soft">
              Students see their score: <strong className="font-semibold text-ink">{RESULT_VISIBILITY[quiz.resultVisibility].toLowerCase()}</strong>
              {manual ? (quiz.resultsPublishedAt ? ` — released ${formatDateTime(quiz.resultsPublishedAt)}.` : ' — not released yet.') : '.'}
              {' '}Strict rules: <strong className="font-semibold text-ink">{rulesSummary(quiz).toLowerCase()}</strong>.
            </p>

            {stats.violations > 0 && (
              <Alert tone="bad" className="mb-4" title={`${plural(stats.violations, 'attempt')} ended for a rule violation`}>
                {stats.violations === 1 ? 'It counts' : 'They count'} as failed with 0 points until you decide: reopen the attempt, count its answers, or leave it as it is.
                <span className="mt-2 flex flex-wrap gap-2">
                  {students.filter((r) => r.attempts.some((a) => a.terminated)).map((r) => (
                    <Button key={r.student.id} size="sm" variant="secondary" icon={ShieldAlert} onClick={() => setParams({ attempt: r.attempts.find((a) => a.terminated).id })}>{r.student.name}</Button>
                  ))}
                </span>
              </Alert>
            )}

            {stats.canBeMarked > 0 && (
              <Alert tone="info" className="mb-4" title={`The system can check ${plural(stats.canBeMarked, 'answer')} that ${stats.canBeMarked === 1 ? 'was' : 'were'} handed in earlier`}
                action={cls.status === 'ARCHIVED' ? null : <Button size="sm" loading={recheck.isPending} onClick={() => recheck.mutate()}>{stats.canBeMarked === 1 ? 'Check it now' : 'Check them now'}</Button>}>
                {stats.canBeMarked === 1 ? 'It is a short answer' : 'They are short answers'} from before the system checked them the way it does now: right when it is an accepted answer, and a sentence by its key words. Answers that waited for you are marked, and no score goes down. Scores you gave yourself stay as they are.
              </Alert>
            )}

            <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
              <StatCard label="Submitted" value={`${stats.submitted}/${students.length}`} icon={Users} />
              <StatCard label="Taking now" value={liveStudents.length} icon={Activity} tone={liveStudents.length > 0 ? 'warn' : 'brand'} hint={liveStudents.length > 0 ? 'Live progress available below' : 'No active attempts'} />
              <StatCard label="Needs grading" value={stats.needsGrading} icon={FileQuestion} tone={stats.needsGrading > 0 ? 'info' : 'ok'} hint={stats.needsGrading > 0 ? 'Waiting for your grade' : 'Nothing waiting'} />
              <StatCard label="Class average" value={stats.average === null ? '—' : formatPercent(stats.average)} icon={BarChart3} hint={stats.highest !== null ? `Highest ${formatPercent(stats.highest, 0)} · lowest ${formatPercent(stats.lowest, 0)}` : 'No scores yet'} />
              <StatCard label="Passed" value={quiz.passingPercent == null ? '—' : stats.passed} icon={CheckCircle2} tone="ok" hint={quiz.passingPercent == null ? 'No passing score set' : `Passing score ${quiz.passingPercent}%`} />
            </div>

            {liveStudents.length > 0 && <LiveMonitoring students={liveStudents} onFollow={(id) => setParams({ attempt: id })} />}

            <Tabs className="mb-4" value={tab} onChange={(t) => setParams(t === 'students' ? {} : { tab: t })} tabs={[{ value: 'students', label: 'Students', icon: Users }, { value: 'analysis', label: 'Question analysis', icon: BarChart3 }]} />

            {tab === 'analysis' ? <Analysis quizId={quiz.id} /> : (
              <Table>
                <thead><tr><Th>Student</Th><Th>Status</Th><Th className="text-right">Score</Th><Th className="hidden text-right sm:table-cell">Percent</Th><Th className="hidden md:table-cell">Submitted</Th><Th><span className="sr-only">Attempts</span></Th></tr></thead>
                <tbody>
                  {students.map((s) => {
                    const st = STATUS[s.status] ?? STATUS.NOT_STARTED;
                    const last = s.attempts.at(-1);
                    const running = s.attempts.find((a) => a.status === 'IN_PROGRESS');
                    const note = running?.reopened?.waiting ? 'Reopened: not continued yet' : running?.reopened ? 'Reopened' : running?.violationCount > 0 ? plural(running.violationCount, 'warning') : null;
                    const attemptLabel = (a) => (a.status === 'IN_PROGRESS' ? (a.reopened?.waiting ? 'reopened, waiting' : 'in progress') : a.terminated ? 'ended: rule violation' : `${formatScore(a.totalScore)} / ${formatScore(a.maxScore)}`);
                    return (
                      <Tr key={s.student.id}>
                        <Td>
                          <div className="flex items-center gap-3">
                            <Avatar name={s.student.name} size={32} />
                            <div className="min-w-0">
                              <p className="flex flex-wrap items-center gap-1.5 font-medium">
                                <span className="truncate">{s.student.lastName}, {s.student.firstName}</span>
                                {s.student.enrollmentStatus === 'DROPPED' && <Badge tone="warn">Dropped</Badge>}
                              </p>
                              <p className="text-xs text-faint">{s.student.studentNumber ?? ''}</p>
                            </div>
                          </div>
                        </Td>
                        <Td>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone={st.tone} icon={s.status === 'TERMINATED' ? ShieldAlert : undefined}>{st.label}</Badge>
                            {(s.excused || s.attempts.some((a) => a.late && a.late.mark === 'LATE')) && (
                              <Badge tone={s.excused ? 'info' : 'warn'}>{s.excused ? 'Excused' : 'Late'}</Badge>
                            )}
                          </div>
                          {note && <span className="mt-1 block text-xs text-faint">{note}</span>}
                          {s.excused?.reason && <span className="mt-1 block text-xs text-faint">Excused: {s.excused.reason}</span>}
                          {s.attempts.filter((a) => a.late).map((a) => (
                            <span key={a.id} className="mt-1 block text-xs text-faint">
                              {a.late.mark === 'LATE' ? `${a.late.percent}% off (${a.late.text})` : a.late.mark === 'WAIVED' ? `nothing off (${a.late.text}, waived)` : `nothing off (${a.late.text}, excused)`}
                            </span>
                          ))}
                        </Td>
                        <Td className="text-right font-semibold tabular-nums">{s.score === null ? '—' : <>{formatScore(s.score)}<span className="font-normal text-faint"> / {formatScore(quiz.totalPoints)}</span></>}</Td>
                        <Td className={cn('hidden text-right tabular-nums sm:table-cell', s.passed === false ? 'text-bad' : 'text-soft')}>{s.percent === null ? '—' : formatPercent(s.percent)}</Td>
                        <Td className="hidden text-soft md:table-cell">{s.lastSubmittedAt ? formatDateTime(s.lastSubmittedAt) : '—'}</Td>
                        <Td className="text-right">
                          {cls.status === 'ARCHIVED' ? null : (
                            <Menu trigger={({ toggle, props }) => <Button size="sm" variant="ghost" aria-label={`More for ${s.student.name}`} onClick={toggle} {...props}><History className="size-4" aria-hidden="true" /></Button>}>
                              {s.excused
                                ? <MenuItem onClick={() => unexcuse.mutate(s.student.id)}>Take the excusal back</MenuItem>
                                : <MenuItem onClick={() => { setReason(''); setExcuseFor(s); }}>Excuse from this quiz</MenuItem>}
                            </Menu>
                          )}
                          {s.attempts.length === 0 ? null : s.attempts.length === 1
                            ? <Button size="sm" variant={last.needsManualGrading || last.terminated ? 'primary' : 'secondary'} onClick={() => setParams({ attempt: last.id })}>{last.status === 'IN_PROGRESS' ? 'Follow' : last.terminated ? 'Decide' : last.needsManualGrading ? 'Grade' : 'View'}</Button>
                            : (
                              <Menu trigger={({ toggle, props }) => <Button size="sm" variant={s.attempts.some((a) => a.needsManualGrading || a.terminated) ? 'primary' : 'secondary'} onClick={toggle} {...props}>{plural(s.attempts.length, 'attempt')}</Button>}>
                                {s.attempts.map((a) => (
                                  <MenuItem key={a.id} onClick={() => setParams({ attempt: a.id })}>
                                    Attempt {a.attemptNumber} · {attemptLabel(a)}{a.id === s.countedAttemptId ? ' ✓' : ''}{a.needsManualGrading ? ' · needs grading' : ''}
                                  </MenuItem>
                                ))}
                              </Menu>
                            )}
                        </Td>
                      </Tr>
                    );
                  })}
                </tbody>
              </Table>
            )}

            {attemptId && <AttemptDialog attemptId={attemptId} invalidate={invalidate} onClose={() => setParams(tab === 'students' ? {} : { tab })} />}
            <Modal open={Boolean(excuseFor)} onClose={() => setExcuseFor(null)} title={excuseFor ? `Excuse ${excuseFor.student.name}?` : ''}
              footer={<><Button variant="secondary" onClick={() => setExcuseFor(null)}>Cancel</Button><Button loading={excuse.isPending} onClick={() => excuse.mutate()}>Excuse</Button></>}>
              <div className="space-y-3 text-sm text-soft">
                <p>An excused student <strong className="font-semibold text-ink">pays nothing for lateness</strong>, and one who did not take the quiz is not counted as missing it. The student is told that they are excused, without the reason.</p>
                <Field label="Reason" optional hint="Kept for you and the other teachers of the class, for example “at the regional sports meet”.">
                  <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={300} />
                </Field>
              </div>
            </Modal>
            <ConfirmDialog open={confirm === 'pending'} onClose={() => setConfirm(null)} onConfirm={() => release.mutate(true)} loading={release.isPending} tone="primary" title="Some answers are not graded yet" confirmLabel="Release anyway">
              {plural(stats.needsGrading, 'student')} still {stats.needsGrading === 1 ? 'has' : 'have'} answers waiting for your grade. If you release now, those students see “waiting for grading” until you finish.
            </ConfirmDialog>
          </>
        );
      }}
    </QueryState>
  );
}

function compactTime(value, now) {
  if (!value) return '';
  const key = dateKeyOf(value);
  const today = dateKeyOf(now);
  if (key === today) return formatTime(value);
  if (key.slice(0, 4) === today.slice(0, 4)) return `${formatDate(value).replace(/, \d{4}$/, '')}, ${formatTime(value)}`;
  return formatDateTime(value);
}

const LIVE_SORT = {
  name: 'Name',
  progress: 'Least progress',
  warnings: 'Most warnings',
  saved: 'Oldest save',
};

function compareNames(a, b) {
  return `${a.student.lastName}, ${a.student.firstName}`.localeCompare(`${b.student.lastName}, ${b.student.firstName}`);
}

function LiveMonitoring({ students, onFollow }) {
  const [collapsed, setCollapsed] = useState(false);
  const [filter, setFilter] = useState('');
  const [sortBy, setSortBy] = useState('name');
  const panelId = useId();
  const now = Date.now();

  const rows = useMemo(() => students
    .map((entry) => {
      const attempt = entry.attempts.find((item) => item.status === 'IN_PROGRESS');
      if (!attempt) return null;
      const answered = attempt.progress?.answered ?? 0;
      const total = attempt.progress?.total ?? 0;
      const percent = total > 0 ? Math.round((answered / total) * 100) : 0;
      const savedMs = attempt.lastSavedAt ? new Date(attempt.lastSavedAt).getTime() : null;
      const deadlineMs = attempt.deadlineAt ? new Date(attempt.deadlineAt).getTime() : null;
      return {
        student: entry.student,
        attempt,
        answered,
        total,
        percent,
        savedMs,
        deadlineMs,
        waiting: Boolean(attempt.reopened?.waiting),
        warnings: attempt.violationCount ?? 0,
      };
    })
    .filter(Boolean), [students]);

  const showControls = rows.length >= 6;
  const visibleRows = useMemo(() => {
    const query = filter.trim().toLowerCase();
    const filtered = showControls && query
      ? rows.filter((row) => `${row.student.lastName}, ${row.student.firstName} ${row.student.name} ${row.student.studentNumber ?? ''}`.toLowerCase().includes(query))
      : rows;
    return [...filtered].sort((a, b) => {
      if (sortBy === 'progress') return a.percent - b.percent || a.answered - b.answered || compareNames(a, b);
      if (sortBy === 'warnings') return b.warnings - a.warnings || compareNames(a, b);
      if (sortBy === 'saved') {
        if (a.savedMs === null && b.savedMs !== null) return -1;
        if (a.savedMs !== null && b.savedMs === null) return 1;
        return (a.savedMs ?? 0) - (b.savedMs ?? 0) || compareNames(a, b);
      }
      return compareNames(a, b);
    });
  }, [rows, filter, sortBy, showControls]);

  if (rows.length === 0) return null;
  const averagePercent = Math.round(rows.reduce((sum, row) => sum + row.percent, 0) / rows.length);
  const flaggedCount = rows.filter((row) => row.warnings > 0).length;

  return (
    <Card padded={false} className="mb-4 overflow-hidden border-warn/35">
      <div className={cn('flex flex-wrap items-center justify-between gap-2 bg-warn-soft/40 px-3 py-2 sm:px-3.5', !collapsed && 'border-b border-line')}>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="grid size-6 shrink-0 place-items-center rounded-md bg-warn-soft text-warn"><Activity className="size-3.5" aria-hidden="true" /></span>
          <h2 className="text-sm font-semibold text-ink">Live monitoring</h2>
          <Badge tone="warn" className="gap-1.5 tabular-nums">
            <span className="relative flex size-1.5 shrink-0" aria-hidden="true">
              <span className="absolute inline-flex size-full rounded-full bg-warn opacity-60 motion-safe:animate-ping" />
              <span className="relative inline-flex size-1.5 rounded-full bg-warn" />
            </span>
            {plural(rows.length, 'student')} taking it now
          </Badge>
          <span className="hidden text-xs text-faint md:inline">Auto-refresh 5s</span>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {rows.length > 1 && <span className="text-xs font-medium tabular-nums text-soft">Avg <strong className="font-semibold text-ink">{averagePercent}%</strong></span>}
          {flaggedCount > 0 && <Badge tone="bad" icon={ShieldAlert} className="tabular-nums">{flaggedCount} flagged</Badge>}
          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            aria-expanded={!collapsed}
            aria-controls={panelId}
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-soft transition-colors hover:bg-surface/75 hover:text-ink"
          >
            {collapsed ? 'Show' : 'Hide'}
            {collapsed ? <ChevronDown className="size-3.5" aria-hidden="true" /> : <ChevronUp className="size-3.5" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div id={panelId}>
          {showControls && (
            <div className="flex flex-wrap items-center gap-2 border-b border-line bg-raised/40 px-3 py-1.5 sm:px-3.5">
              <div className="relative min-w-[10rem] flex-1 sm:max-w-xs">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-faint" aria-hidden="true" />
                <input
                  type="search"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Filter live students…"
                  aria-label="Filter live students"
                  className="h-7 w-full rounded-md border border-line-strong bg-surface pl-8 pr-2 text-xs text-ink placeholder:text-faint focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                />
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs text-faint">
                <span className="sr-only">Sort live students</span>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  aria-label="Sort live students"
                  className="h-7 rounded-md border border-line-strong bg-surface px-2 pr-6 text-xs font-medium text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                >
                  {Object.entries(LIVE_SORT).map(([value, label]) => (
                    <option key={value} value={value}>Sort: {label}</option>
                  ))}
                </select>
              </label>
              {filter.trim() && (
                <span className="ml-auto text-[11px] tabular-nums text-faint">{visibleRows.length} of {rows.length}</span>
              )}
            </div>
          )}

          {visibleRows.length === 0 ? (
            <div className="flex items-center justify-between gap-3 px-3.5 py-3 text-xs text-soft">
              <span>No active students match “{filter.trim()}”.</span>
              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setFilter('')}>Clear filter</Button>
            </div>
          ) : (
            <div className="max-h-[24rem] overflow-y-auto">
              <ul className="divide-y divide-line">
                {visibleRows.map(({ student, attempt, answered, total, percent, deadlineMs, waiting, warnings }) => {
                  const fullName = `${student.lastName}, ${student.firstName}`;
                  const identityTitle = student.studentNumber ? `${fullName} (${student.studentNumber})` : fullName;
                  const done = total > 0 && answered >= total;
                  const remainingMs = deadlineMs !== null ? deadlineMs - now : null;
                  const deadlineTone = !waiting && remainingMs !== null
                    ? remainingMs <= 60_000 ? 'font-medium text-bad' : remainingMs <= 300_000 ? 'font-medium text-warn' : ''
                    : '';
                  return (
                    <li
                      key={student.id}
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 px-3 py-2 transition-colors hover:bg-raised/40 sm:px-3.5 lg:grid-cols-[minmax(12rem,1.4fr)_minmax(11rem,1.1fr)_minmax(13.5rem,auto)_auto] lg:gap-x-3"
                    >
                      <div className="col-start-1 row-start-1 flex min-w-0 items-center gap-2">
                        <Avatar name={student.name} size={26} />
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                          <span className="truncate text-[13px] font-semibold text-ink" title={identityTitle}>{fullName}</span>
                          <span className="shrink-0 text-[11px] text-faint">· Att {attempt.attemptNumber}</span>
                          {waiting
                            ? <Badge tone="info" className="px-1.5 py-0 text-[11px]" title="Reopened, waiting to continue">Waiting</Badge>
                            : attempt.reopened
                              ? <Badge tone="info" className="px-1.5 py-0 text-[11px]">Reopened</Badge>
                              : null}
                          {warnings > 0 && (
                            <Badge tone="bad" icon={ShieldAlert} className="px-1.5 py-0 text-[11px] tabular-nums" title={plural(warnings, 'warning')}>
                              {plural(warnings, 'warning')}
                            </Badge>
                          )}
                        </div>
                      </div>

                      <div className="col-span-2 row-start-2 flex min-w-0 items-center gap-2 sm:pl-[2.125rem] lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:pl-0">
                        <ProgressBar
                          value={answered}
                          max={total}
                          tone={done ? 'ok' : 'brand'}
                          label={`${student.name}'s quiz progress`}
                          className="h-1.5 min-w-[4rem] flex-1"
                        />
                        <span className="shrink-0 whitespace-nowrap text-xs font-medium tabular-nums text-ink">
                          {answered} of {total}<span className="sr-only"> questions answered</span>
                        </span>
                        <span className="w-8 shrink-0 text-right text-[11px] tabular-nums text-faint">{percent}%</span>
                      </div>

                      <div className="col-span-2 row-start-3 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] tabular-nums text-faint sm:pl-[2.125rem] lg:col-span-1 lg:col-start-3 lg:row-start-1 lg:justify-end lg:pl-0">
                        <span className="inline-flex items-center gap-1 whitespace-nowrap" title={attempt.lastSavedAt ? `Last saved ${formatDateTime(attempt.lastSavedAt)}` : 'No answers saved yet'}>
                          <Clock className="size-3 shrink-0" aria-hidden="true" />
                          {attempt.lastSavedAt ? `Last saved ${compactTime(attempt.lastSavedAt, now)}` : 'No answers saved'}
                        </span>
                        {attempt.deadlineAt && (
                          <span className={cn('whitespace-nowrap', deadlineTone)} title={`Deadline ${formatDateTime(attempt.deadlineAt)}`}>
                            Due {compactTime(attempt.deadlineAt, now)}
                          </span>
                        )}
                      </div>

                      <Button size="sm" variant="secondary" className="col-start-2 row-start-1 h-7 shrink-0 px-2.5 text-xs lg:col-start-4 lg:row-start-1" onClick={() => onFollow(attempt.id)}>Follow</Button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function Analysis({ quizId }) {
  const { cls } = useClass();
  const query = useQuery({ queryKey: ['class', cls.id, 'quiz', quizId, 'analysis'], queryFn: () => api.get(`/quizzes/${quizId}/analysis`) });
  return (
    <QueryState query={query}>
      {(rows) => rows.length === 0 ? <Card><EmptyState icon={BarChart3} title="No submitted attempts yet" description="The analysis appears after students submit." /></Card> : (
        <ol className="space-y-3">
          {rows.map((r, i) => {
            const pct = r.correctPercent ?? r.averagePercent;
            return (
              <li key={r.questionId}>
                <Card className="p-4">
                  <div className="flex flex-wrap items-start gap-3">
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-raised text-sm font-bold text-soft">{i + 1}</span>
                    <div className="min-w-0 flex-1 basis-64">
                      <p className="text-sm text-ink">{r.text}</p>
                      <p className="mt-0.5 text-xs text-faint">{typeLabel(r.type)} · {r.answered} of {plural(r.responses, 'student')} answered{r.pending > 0 ? ` · ${r.pending} not graded yet` : ''}</p>
                    </div>
                    <div className="w-40 shrink-0">
                      <p className={cn('text-right text-lg font-bold tabular-nums', pct === null ? 'text-faint' : pct < 50 ? 'text-bad' : pct < 75 ? 'text-warn' : 'text-ok')}>{pct === null ? '—' : formatPercent(pct, 0)}</p>
                      <p className="mb-1 text-right text-[11px] text-faint">{r.correctPercent !== null ? 'answered correctly' : 'average score'}</p>
                      {pct !== null && <ProgressBar value={pct} tone={pct < 50 ? 'bad' : pct < 75 ? 'warn' : 'ok'} label="Share of correct answers" className="h-1.5" />}
                    </div>
                  </div>
                  {r.choices.length > 0 && (
                    <ul className="mt-3 space-y-1.5 border-t border-line pt-3">
                      {r.choices.map((c) => (
                        <li key={c.text} className="flex items-center gap-3 text-[13px]">
                          <span className={cn('min-w-0 flex-1 truncate', c.isCorrect ? 'font-semibold text-ok' : 'text-soft')}>{c.isCorrect && '✓ '}{c.text}</span>
                          <span className="h-1.5 w-28 shrink-0 overflow-hidden rounded-full bg-raised"><span className={cn('block h-full rounded-full', c.isCorrect ? 'bg-ok' : 'bg-line-strong')} style={{ width: `${r.responses ? (c.count / r.responses) * 100 : 0}%` }} /></span>
                          <span className="w-6 shrink-0 text-right tabular-nums text-faint">{c.count}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </li>
            );
          })}
        </ol>
      )}
    </QueryState>
  );
}

// What was recorded while the student answered, in the teacher's words.
const span = (ms) => formatSpan(ms / 1000);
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
      return { text: more ? `${text} (${more})` : text, tone: m.outcome === 'WARNING' ? 'warn' : m.outcome === 'TERMINATED' ? 'bad' : 'warn' };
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
            <li key={`${e.at}-${e.type}-${i}`} className="flex gap-3 text-[13px]">
              <time dateTime={e.at} className="w-[5.5rem] shrink-0 tabular-nums text-faint" title={formatDateTime(e.at)}>{formatTimeExact(e.at)}</time>
              <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', DOT[d.tone] ?? 'bg-line-strong')} aria-hidden="true" />
              <span className={cn('min-w-0 flex-1', d.tone === 'bad' ? 'font-semibold text-ink' : 'text-soft')}>{d.text}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function AttemptDialog({ attemptId, invalidate, onClose }) {
  const client = useQueryClient();
  const { cls } = useClass();
  const key = ['attempt', attemptId, 'teacher'];
  // An attempt that is being answered is followed live.
  const query = useQuery({ queryKey: key, queryFn: () => api.get(`/attempts/${attemptId}`), refetchInterval: (q) => (q.state.data?.status === 'IN_PROGRESS' ? 5_000 : false) });
  const [dialog, setDialog] = useState(null); // 'remove' | 'reopen' | 'count'
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(null);
  const remove = useAction(() => api.delete(`/attempts/${attemptId}`, { reason: reason.trim() }), {
    invalidate, success: 'Attempt removed. The student can take the quiz again.', onSuccess: onClose,
    onError: (err) => { setReasonError(err.fields?.reason ?? err.message); return true; },
  });
  // What lateness cost this attempt, and the teacher's decision about it.
  const [lateOpen, setLateOpen] = useState(false);
  const [lateMark, setLateMark] = useState(null);
  const [latePercent, setLatePercent] = useState('');
  const [lateNote, setLateNote] = useState('');
  const decideLate = useAction((mark) => api.patch(`/attempts/${attemptId}/late`, {
    mark,
    percent: mark === 'LATE' && latePercent !== '' ? Number(latePercent) : undefined,
    note: lateNote.trim() || undefined,
  }), {
    invalidate,
    success: (data) => (data.late?.mark === 'LATE' ? `Late: ${data.late.percent}% is taken off.` : 'Nothing is taken off for lateness.'),
    onSuccess: (data) => { client.setQueryData(key, data); setLateOpen(false); },
    onError: (err) => { setReasonError(err.fields?.percent ?? err.message); return true; },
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
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl bg-raised px-4 py-3">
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
                    <div><p className="text-xs font-medium text-faint">Score</p><p className="text-2xl font-bold tabular-nums text-ink">{formatScore(attempt.totalScore)}<span className="text-base font-semibold text-faint"> / {formatScore(attempt.maxScore)}</span></p></div>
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
                  <div className="min-w-0 text-sm">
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
                    <Button size="sm" variant="secondary" onClick={() => { setLateNote(attempt.late.note ?? ''); setLatePercent(attempt.late.mark === 'LATE' ? String(attempt.late.percent) : ''); setLateMark(attempt.late.mark); setLateOpen(true); }}>Change</Button>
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

      <ConfirmDialog open={dialog === 'remove'} onClose={() => setDialog(null)} onConfirm={() => remove.mutate()} loading={remove.isPending} title="Remove this attempt?" confirmLabel="Remove attempt">
        <p>The attempt and its answers are deleted so the student can take the quiz again — for example after a power interruption. This is recorded in the audit log.</p>
        <Field label="Reason" className="mt-3" error={reasonError}><Textarea rows={2} value={reason} onChange={(e) => { setReason(e.target.value); setReasonError(null); }} placeholder="e.g. Brownout during the quiz" maxLength={500} /></Field>
      </ConfirmDialog>
      <Modal open={lateOpen} onClose={() => setLateOpen(false)} title="What does this lateness cost?" description={a ? `${a.student.name} · ${a.quiz.title}` : ''}
        footer={<><Button variant="secondary" onClick={() => setLateOpen(false)}>Cancel</Button><Button loading={decideLate.isPending} onClick={() => decideLate.mutate(lateMark)}>Save</Button></>}>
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
            <Field label="Percentage taken off" optional hint={`Empty = the quiz’s rule (${a?.late?.days ?? 0} day(s) late).`} error={reasonError}>
              <Input type="number" min="0" max="100" step="any" value={latePercent} onChange={(e) => setLatePercent(e.target.value)} />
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

/** Give an ended attempt back to the student: same attempt, same answers, a clock that starts when they continue. */
function ReopenDialog({ attempt, onClose, onDone }) {
  const { quiz, terminated } = attempt;
  const timed = Boolean(quiz.timeLimitMinutes);
  const closed = quiz.availableUntil && new Date(quiz.availableUntil) <= new Date(attempt.serverTime);
  // What the server gives when the field is left empty.
  const left = timed ? Math.max(60, terminated.secondsLeft ?? quiz.timeLimitMinutes * 60) : null;
  const [minutes, setMinutes] = useState('');
  const [continueBy, setContinueBy] = useState(null);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState({});
  const reopen = useAction(() => api.post(`/attempts/${attempt.id}/reopen`, { ...(minutes === '' ? {} : { minutes: Number(minutes) }), ...(continueBy ? { continueBy } : {}), ...(note.trim() ? { note: note.trim() } : {}) }), {
    success: `Attempt reopened. ${attempt.student.name} has been notified.`,
    onSuccess: (data) => { onDone(data); onClose(); },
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
          hint={closed ? 'The quiz has closed, so say until when this student may still come back.' : quiz.availableUntil ? `Empty = when the quiz closes: ${formatDateTime(quiz.availableUntil)}.` : 'Empty = no limit. After this time the attempt is handed in with the answers it has.'}>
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
function CountDialog({ attempt, onClose, onDone }) {
  const [note, setNote] = useState('');
  const count = useAction(() => api.post(`/attempts/${attempt.id}/count-answers`, note.trim() ? { note: note.trim() } : {}), {
    success: 'The answers now count. The attempt is marked like any other.',
    onSuccess: (data) => { onDone(data); onClose(); },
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
  return (
    <section className={cn('rounded-xl border p-4', item.needsManual ? 'border-info/50' : 'border-line')} aria-label={`Question ${number}`}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold text-brand">Question {number}<Badge>{typeLabel(item.question.type)}</Badge></p>
        {unmarked ? <p className="text-sm text-faint">Not marked · {formatScore(item.points)} {item.points === 1 ? 'point' : 'points'}</p> : (
          <p className="flex items-center gap-2 text-sm">
            {item.needsManual ? <Badge tone="info">Needs your grade</Badge> : <span className={cn('font-bold tabular-nums', full ? 'text-ok' : item.score > 0 ? 'text-warn' : 'text-bad')}>{formatScore(item.score)} / {formatScore(item.points)}</span>}
            {!item.needsManual && !readOnly && <button type="button" onClick={() => setOpen((v) => !v)} className="text-[13px] font-medium text-brand hover:underline">{open ? 'Cancel' : 'Change score'}</button>}
          </p>
        )}
      </div>
      <QuestionText question={item.question} className="mb-3 text-sm" />
      <AnswerReview item={item} />
      {item.explanation && <p className="mt-2 text-[13px] text-faint">Explanation: {item.explanation}</p>}
      {item.feedback && !open && <p className="mt-2 rounded-lg bg-raised px-3 py-2 text-sm text-soft"><span className="font-medium text-ink">Your feedback:</span> {item.feedback}</p>}
      {open && !readOnly && !unmarked && (
        <form onSubmit={(e) => { e.preventDefault(); grade.mutate(); }} className="mt-3 grid gap-3 rounded-xl bg-raised p-3 sm:grid-cols-[9rem_1fr_auto] sm:items-end">
          <Field label={`Score (of ${formatScore(item.points)})`} error={error}><Input type="number" min="0" max={item.points} step="any" required value={score} onChange={(e) => setScore(e.target.value)} className="tabular-nums" /></Field>
          <Field label="Feedback" optional><Input value={feedback} onChange={(e) => setFeedback(e.target.value)} maxLength={5000} placeholder="Shown to the student with the result" /></Field>
          <Button type="submit" loading={grade.isPending} disabled={score === ''}>Save</Button>
        </form>
      )}
      {!item.needsManual && item.manualScore !== null && item.autoScore !== null && item.manualScore !== item.autoScore && <p className="mt-2 flex items-center gap-1.5 text-xs text-faint"><AlertTriangle className="size-3.5 text-warn" aria-hidden="true" />You changed the automatic score ({formatScore(item.autoScore)}).</p>}
    </section>
  );
}
