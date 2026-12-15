// The live monitor of a quiz or examination — modelled on the live exam roster of
// kimpoy813/rvamidexam, and built to be read at a glance from the front of a room: aligned
// rows (everyone's clock in one column), a presence dot on every avatar, the class summary on
// top, and the decisions a teacher makes during an exam — reopen, count, remove — one click
// away on the row itself. The server nudges it over a socket when anything changes (see backend
// quizzes/live.js); without push it polls, so it works on a projector either way.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, CheckCircle2, ChevronDown, ClipboardCheck, FileQuestion, Hourglass, PlayCircle, Radio, RefreshCw, RotateCcw, Search, ShieldAlert, Timer, Trash2, Users, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router';
import { useAuth } from '../../../auth/AuthContext.jsx';
import { Alert, Avatar, Badge, Button, Card, CardHeader, cn, EmptyState, Field, Input, Modal, PageHeader, ProgressBar, Segmented, Spinner, StatCard, Textarea } from '../../../components/ui.jsx';
import { api } from '../../../lib/api.js';
import { formatDateTime, formatDuration, formatTime, plural, relativeTime, titleCase } from '../../../lib/format.js';
import { useLiveInterval } from '../../../lib/live.js';
import { useAction } from '../../../lib/query.js';
import { getSocket, useSocketEvent } from '../../../lib/socket.js';
import { useClass } from '../useClass.js';

// Short labels: at a glance a teacher reads "Writing · away", not a sentence. This screen is
// about what is happening now — grading and scores live on the Results page.
const STATUS = {
  NOT_STARTED: { label: 'Not started', tone: 'neutral' },
  IN_PROGRESS: { label: 'Writing', tone: 'warn' },
  SUBMITTED: { label: 'Finished', tone: 'ok' },
  AUTO_SUBMITTED: { label: 'Finished · auto', tone: 'ok' },
  NEEDS_GRADING: { label: 'Finished', tone: 'ok' },
  GRADED: { label: 'Finished', tone: 'ok' },
  TERMINATED: { label: 'Ended (violation)', tone: 'bad' },
  EXCUSED: { label: 'Excused', tone: 'info' },
};

const FILTERS = [
  { value: 'active', label: 'Still in the exam' },
  { value: 'writing', label: 'Writing' },
  { value: 'waiting', label: 'Not started' },
  { value: 'done', label: 'Finished' },
  { value: 'flagged', label: 'Ended / violations' },
  { value: 'all', label: 'Everyone' },
];

const SORTS = [
  { value: 'attention', label: 'Needs attention first' },
  { value: 'name', label: 'Name' },
  { value: 'time', label: 'Least time left' },
  { value: 'progress', label: 'Least progress' },
];

// The one grid both the column headings and every row share, so the clocks line up.
const GRID = 'grid grid-cols-[minmax(0,1fr)_2.25rem] items-center gap-x-3 md:grid-cols-[minmax(0,1fr)_9.5rem_10.5rem_7rem_5.5rem_2.25rem]';

/** What the row's status says, in one short pill — the presence detail sits beside it. */
function statusPill(row) {
  const a = row.attempt;
  const waiting = a?.status === 'IN_PROGRESS' && a.reopened?.waiting;
  const away = a?.status === 'IN_PROGRESS' && !a.online;
  const s = waiting ? { label: 'Reopened · waiting', tone: 'info' }
    : a?.status === 'AUTO_SUBMITTED' ? STATUS.AUTO_SUBMITTED
      : STATUS[row.status] ?? STATUS.NOT_STARTED;
  const label = row.status === 'IN_PROGRESS' && away && !waiting ? 'Writing · away' : s.label;
  return <Badge tone={s.tone} dot={row.status === 'IN_PROGRESS'}>{label}</Badge>;
}

function presenceText(row) {
  const a = row.attempt;
  if (!a || a.status !== 'IN_PROGRESS') return null;
  if (a.reopened?.waiting) return 'has not continued yet';
  if (a.online) return 'on the page now';
  if (a.away) return 'the page reported they left';
  return `last seen ${relativeTime(a.lastSeenAt)}`;
}

/** Green dot while the student's page is speaking to the server; amber when it went quiet. */
function presenceDot(row) {
  const a = row.attempt;
  if (!a || a.status !== 'IN_PROGRESS') return null;
  return <span className={cn('absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-surface', a.online ? 'bg-ok' : 'bg-warn')} aria-hidden="true" />;
}

function subLine(row) {
  const a = row.attempt;
  if (!a) return row.excused ? 'excused from this quiz' : 'has not opened this quiz';
  if (a.status === 'IN_PROGRESS') {
    const progress = `${a.answered} of ${a.total} answered`;
    const seen = presenceText(row);
    return seen ? `${progress} · ${seen}` : progress;
  }
  if (a.terminated) return `${a.answered} of ${a.total} answered · ${a.terminated.text}`;
  const parts = [];
  if (a.submittedAt) parts.push(a.status === 'AUTO_SUBMITTED' ? `handed in automatically ${formatTime(a.submittedAt)}` : `handed in ${formatTime(a.submittedAt)}`);
  return parts.join(' · ') || 'finished';
}

function eventIcon(type) {
  if (type === 'VIOLATION') return { Icon: ShieldAlert, cls: 'bg-bad' };
  if (type === 'AUTO_SUBMITTED') return { Icon: Timer, cls: 'bg-warn' };
  if (type === 'SUBMITTED') return { Icon: CheckCircle2, cls: 'bg-ok' };
  if (type === 'STARTED') return { Icon: PlayCircle, cls: 'bg-brand' };
  return { Icon: Activity, cls: 'bg-faint' };
}

export default function LiveMonitor() {
  const { cls, canManage, base } = useClass();
  const { quizId } = useParams();
  const { runtime } = useAuth();
  const client = useQueryClient();
  const [filter, setFilter] = useState('active');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('attention');
  const [openRow, setOpenRow] = useState(null);
  // Everything the teacher has read in the activity feed: later "Clear" hides up to this time.
  const [feedClearedAt, setFeedClearedAt] = useState(0);
  const [dialog, setDialog] = useState(null); // { kind: 'reopen' | 'count' | 'remove', row }
  // Ticks once a second so the clocks and "ago" labels keep moving without refetching.
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const key = useMemo(() => ['class', cls.id, 'quiz', quizId, 'live'], [cls.id, quizId]);
  const query = useQuery({
    queryKey: key,
    queryFn: () => api.get(`/quizzes/${quizId}/live`),
    enabled: canManage,
    refetchInterval: useLiveInterval(5_000, false, { evenWhenIdle: true }),
  });

  // Watch this quiz's room; the server nudges 'quiz:live' when anything happens on an attempt.
  const refresh = useCallback(() => client.invalidateQueries({ queryKey: key }), [client, key]);
  useEffect(() => {
    const s = getSocket();
    if (!s) return undefined;
    s.emit('quiz:watch', quizId);
    return () => s.emit('quiz:unwatch', quizId);
  }, [quizId]);
  useSocketEvent('quiz:live', refresh);

  const data = query.data;
  const students = useMemo(() => {
    const rows = data?.students ?? [];
    const term = search.trim().toLowerCase();
    const matches = (r) => {
      if (term && !`${r.student.name} ${r.student.studentNumber ?? ''}`.toLowerCase().includes(term)) return false;
      // "Still in the exam" is the point of this screen: everyone the teacher must watch or
      // wait for. Finished students are one filter away (their record is on the Results page).
      if (filter === 'active') return r.status === 'IN_PROGRESS' || r.status === 'NOT_STARTED' || r.status === 'TERMINATED' || (r.attempt?.violationCount ?? 0) > 0;
      if (filter === 'writing') return r.status === 'IN_PROGRESS';
      if (filter === 'waiting') return r.status === 'NOT_STARTED';
      if (filter === 'done') return r.attempt && ['SUBMITTED', 'AUTO_SUBMITTED', 'GRADED'].includes(r.attempt.status);
      if (filter === 'flagged') return r.status === 'TERMINATED' || (r.attempt?.violationCount ?? 0) > 0;
      return true;
    };
    const rank = (r) => {
      if (r.status === 'TERMINATED') return 0;
      if ((r.attempt?.violationCount ?? 0) > 0) return 1;
      if (r.status === 'IN_PROGRESS') return 2;
      if (r.status === 'NOT_STARTED') return 3;
      if (r.status === 'NEEDS_GRADING') return 4;
      if (r.status === 'EXCUSED') return 6;
      return 5;
    };
    const byName = (a, b) => a.student.name.localeCompare(b.student.name);
    const sorted = [...rows.filter(matches)];
    sorted.sort((a, b) => {
      if (sort === 'name') return byName(a, b);
      if (sort === 'time') return (a.attempt?.secondsLeft ?? Infinity) - (b.attempt?.secondsLeft ?? Infinity) || byName(a, b);
      if (sort === 'progress') return (a.attempt?.progress ?? 0) - (b.attempt?.progress ?? 0) || byName(a, b);
      return rank(a) - rank(b) || (a.attempt?.secondsLeft ?? Infinity) - (b.attempt?.secondsLeft ?? Infinity) || byName(a, b);
    });
    return sorted;
  }, [data, filter, search, sort]);

  const feed = useMemo(() => (data?.feed ?? []).filter((f) => new Date(f.at).getTime() > feedClearedAt), [data, feedClearedAt]);
  const resultsTo = `${base}/quizzes/${quizId}/results`;

  if (!canManage) return <Alert tone="info">Only the class teacher can watch a quiz live.</Alert>;

  return (
    <>
      <PageHeader
        back={{ to: `${base}/quizzes/${quizId}/results`, label: 'Results' }}
        title="Live monitor"
        description={data ? `${data.quiz.title} — who is writing, how far along they are and what happened.` : 'Watching the class as they take this quiz.'}
        actions={<Button variant="secondary" icon={RefreshCw} onClick={refresh}>Refresh</Button>}
      />
      {data && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Badge tone={data.quiz.kind === 'EXAM' ? 'bad' : 'brand'}>{data.quiz.kind === 'EXAM' ? 'Examination' : 'Quiz'}</Badge>
          {data.quiz.timeLimitMinutes && <Badge>{data.quiz.timeLimitMinutes} min</Badge>}
          {data.quiz.availableUntil && <Badge>Closes {formatDateTime(data.quiz.availableUntil)}</Badge>}
          {data.quiz.strictMode && <Badge tone="warn">Strict rules</Badge>}
          <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-faint">
            {runtime.realtime ? <><span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-ok opacity-60" /><span className="relative inline-flex size-2 rounded-full bg-ok" /></span>Live updates are on</>
              : <><Radio className="size-3.5" aria-hidden="true" />Asking for news every few seconds</>}
          </span>
        </div>
      )}
      <QueryBody query={query} tick={tick}>
        {(d) => (
          <>
            <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
              <StatCard icon={Users} label="Enrolled" value={d.summary.enrolled} hint={plural(d.summary.excused, 'student') + ' excused'} />
              <StatCard icon={Hourglass} label="Writing now" value={d.summary.inProgress} tone={d.summary.inProgress > 0 ? 'warn' : 'brand'} hint={`${d.summary.online} on the page right now`} />
              <StatCard icon={Activity} label="Average progress" value={d.summary.inProgress > 0 ? `${Math.round(d.summary.averageProgress * 100)}%` : '—'} hint="of those still writing" />
              <StatCard icon={FileQuestion} label="Not started" value={d.summary.notStarted} hint="have not opened it" />
              <StatCard icon={CheckCircle2} label="Handed in" value={d.summary.submitted} tone="ok" hint={`of ${d.summary.enrolled} enrolled`} />
              <StatCard icon={ShieldAlert} label="Ended for violations" value={d.summary.terminated} tone={d.summary.terminated > 0 ? 'bad' : 'brand'} hint={plural(d.summary.violations, 'violation')} />
            </div>

            <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
              <Card padded={false} className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
                  <div className="min-w-0 flex-1 basis-44">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
                      <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a student" aria-label="Find a student" className="pl-9" />
                    </div>
                  </div>
                  <Segmented value={filter} onChange={setFilter} options={FILTERS} size="sm" />
                  <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort students" className="h-8 rounded-lg border border-line bg-surface px-2 text-xs font-medium text-soft">
                    {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                  </select>
                </div>
                <div className={cn(GRID, 'hidden border-b border-line px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-faint md:grid')}>
                  <span>Student</span>
                  <span>Status</span>
                  <span>Progress</span>
                  <span className="text-right">Time</span>
                  <span>Flags</span>
                  <span />
                </div>
                {students.length === 0 ? (
                  <EmptyState compact icon={Users}
                    title={d.students.length === 0 ? 'Nobody has opened this quiz yet' : filter === 'active' ? 'Everyone is finished' : 'No student matches'}
                    description={d.students.length === 0 ? 'Share this quiz with your class — students appear here the moment they open it.' : filter === 'active' ? 'Nothing needs watching. The record of what they produced — scores, grades, question analysis — is on the Results page.' : 'Try a different name, or another filter.'}
                    action={d.students.length > 0 && filter === 'active' ? <Button variant="secondary" to={resultsTo}>Open Results</Button> : undefined} />
                ) : (
                  <ul className="divide-y divide-line">
                    {students.map((row) => {
                      const a = row.attempt;
                      const open = openRow === row.student.id;
                      return (
                        <li key={row.student.id} className={cn(a?.terminated && 'bg-bad-soft/30', (a?.violationCount ?? 0) > 0 && !a.terminated && 'bg-warn-soft/20')}>
                          <button type="button" onClick={() => setOpenRow(open ? null : row.student.id)} aria-expanded={open} className={cn(GRID, 'w-full px-4 py-3 text-left transition-colors hover:bg-raised/50')}>
                            <span className="flex min-w-0 items-center gap-3">
                              <span className="relative inline-flex shrink-0">
                                <Avatar name={row.student.name} size={38} />
                                {presenceDot(row)}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex min-w-0 items-center gap-2">
                                  <span className="truncate font-semibold text-ink">{row.student.name}</span>
                                  {row.student.studentNumber && <span className="shrink-0 text-xs text-faint">{row.student.studentNumber}</span>}
                                </span>
                                <span className="mt-0.5 block truncate text-xs text-faint">{subLine(row)}</span>
                                <span className="mt-1 flex items-center gap-2 md:hidden">{statusPill(row)}{row.excused && !a && <Badge tone="info">Excused</Badge>}</span>
                              </span>
                            </span>
                            <span className="hidden min-w-0 md:block">
                              {statusPill(row)}
                              {row.excused && !a && <Badge tone="info">Excused</Badge>}
                              {presenceText(row) && <span className="mt-1 block truncate text-[11px] text-faint">{presenceText(row)}</span>}
                            </span>
                            <span className="hidden md:block">
                              <span className="mb-1 block text-xs tabular-nums text-soft">{a ? `${a.answered} / ${a.total}` : '—'}</span>
                              <ProgressBar value={Math.round((a?.progress ?? 0) * 100)} tone={row.status === 'TERMINATED' ? 'bad' : row.status === 'IN_PROGRESS' ? 'warn' : 'brand'} label={`${row.student.name}: ${Math.round((a?.progress ?? 0) * 100)}% answered`} />
                            </span>
                            <span className="text-right">
                              <ClockCell row={row} tick={tick} />
                            </span>
                            <span className="hidden md:block">
                              {(a?.violationCount ?? 0) > 0
                                ? <Badge tone="bad" icon={ShieldAlert}>{plural(a.violationCount, 'flag')}</Badge>
                                : <span className="text-xs text-faint">—</span>}
                            </span>
                            <span className="grid size-7 place-items-center rounded-full text-faint">
                              <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} aria-hidden="true" />
                            </span>
                          </button>
                          {open && (
                            <div className="animate-in border-t border-line bg-raised/40 px-4 py-3">
                              <RowDetails row={row} feed={d.feed} onAction={(kind) => setDialog({ kind, row })} resultsTo={resultsTo} />
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                <p className="border-t border-line px-4 py-2.5 text-xs leading-relaxed text-faint">Presence is a signal, not proof of attention: a notification, a phone call or a weak connection also shows as “away”.</p>
              </Card>

              <Card padded={false} className="flex max-h-[36rem] min-w-0 flex-col">
                <CardHeader icon={Activity} title="Live activity" description="Newest first" action={feed.length > 0 && <Button size="sm" variant="ghost" icon={X} onClick={() => setFeedClearedAt(Date.now())}>Clear</Button>} className="border-b border-line px-4" />
                <div className="min-h-0 flex-1 overflow-y-auto p-4">
                  {feed.length === 0 ? (
                    <p className="text-sm text-faint">{(data?.feed ?? []).length > 0 ? 'Nothing new since you cleared the feed.' : 'Integrity events and submissions appear here as they happen.'}</p>
                  ) : (
                    <ul className="space-y-2.5">
                      {feed.map((f, i) => {
                        const { Icon, cls: dotCls } = eventIcon(f.type);
                        return (
                          <li key={`${f.at}-${i}`} className="flex gap-2.5">
                            <span className={cn('mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-white', dotCls)}>
                              <Icon className="size-3.5" aria-hidden="true" />
                            </span>
                            <span className="min-w-0">
                              <span className="block text-sm text-ink"><span className="font-semibold">{f.name}</span> {f.text}</span>
                              <span className="block text-[11px] text-faint">{relativeTime(f.at, tick)} · {formatTime(f.at)}</span>
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </Card>
            </div>
          </>
        )}
      </QueryBody>
      {dialog?.kind === 'reopen' && <ReopenDialog attempt={dialog.row.attempt} studentName={dialog.row.student.name} invalidate={key} onClose={() => setDialog(null)} onDone={refresh} />}
      {dialog?.kind === 'count' && <CountDialog attempt={dialog.row.attempt} studentName={dialog.row.student.name} invalidate={key} onClose={() => setDialog(null)} onDone={refresh} />}
      {dialog?.kind === 'remove' && <RemoveDialog attempt={dialog.row.attempt} studentName={dialog.row.student.name} invalidate={key} onClose={() => setDialog(null)} onDone={refresh} />}
    </>
  );
}

/** The time column: a countdown while it runs, elapsed when there is no timer, the end time after. */
function ClockCell({ row, tick }) {
  const a = row.attempt;
  if (!a) return <span className="text-xs text-faint">—</span>;
  if (a.status === 'IN_PROGRESS' && !a.reopened?.waiting) {
    if (a.secondsLeft != null) {
      const urgent = a.secondsLeft <= 60;
      return (
        <>
          <span className={cn('block text-lg font-bold leading-tight tabular-nums', urgent ? 'animate-pulse text-bad' : a.secondsLeft <= 300 ? 'text-warn' : 'text-ink')}>{formatDuration(a.secondsLeft)}</span>
          <span className="block text-[11px] text-faint">left</span>
        </>
      );
    }
    const elapsed = Math.max(0, Math.round((tick - new Date(a.startedAt).getTime()) / 1000));
    return (
      <>
        <span className="block text-lg font-bold leading-tight tabular-nums text-ink">{formatDuration(elapsed)}</span>
        <span className="block text-[11px] text-faint">elapsed</span>
      </>
    );
  }
  if (a.status === 'IN_PROGRESS') return <span className="text-xs text-faint">waiting</span>;
  return (
    <>
      <span className="block text-sm font-semibold tabular-nums text-soft">{a.submittedAt ? formatTime(a.submittedAt) : '—'}</span>
      <span className="block text-[11px] text-faint">{a.terminated ? 'ended' : 'submitted'}</span>
    </>
  );
}

/** Under the row: what happened for this student, and the decisions the teacher can make now. */
function RowDetails({ row, feed, onAction, resultsTo }) {
  const a = row.attempt;
  const events = feed.filter((f) => f.studentId === row.student.id).slice(0, 8);
  return (
    <div className="space-y-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-faint">Recent activity</p>
        {events.length === 0 ? (
          <p className="mt-1 text-sm text-faint">Nothing has been recorded for this student yet.</p>
        ) : (
          <ul className="mt-1.5 space-y-1">
            {events.map((f, i) => (
              <li key={`${f.at}-${i}`} className="flex flex-wrap items-baseline gap-x-2 text-sm text-ink">
                <span className="text-xs tabular-nums text-faint">{formatTime(f.at)}</span>
                <span>{f.text}</span>
                {(f.type === 'VIOLATION' || f.type === 'AUTO_SUBMITTED') && <Badge tone="bad">{titleCase(f.type)}</Badge>}
              </li>
            ))}
          </ul>
        )}
      </div>
      {a && (
        <p className="text-xs text-faint">
          Attempt {a.attemptNumber} · started {formatDateTime(a.startedAt)}
          {a.deadlineAt ? ` · must finish by ${formatTime(a.deadlineAt)}` : ''}
          {a.reopened ? ' · reopened by the teacher' : ''}
          {a.terminated ? ` · ended: ${a.terminated.text}` : ''}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {a?.terminated && (
          <>
            <Button size="sm" icon={RotateCcw} onClick={() => onAction('reopen')}>Reopen the attempt</Button>
            <Button size="sm" variant="secondary" icon={ClipboardCheck} onClick={() => onAction('count')}>Count the answers</Button>
          </>
        )}
        {a && !a.terminated && (
          <Button size="sm" variant="secondary" icon={Trash2} onClick={() => onAction('remove')}>Remove attempt</Button>
        )}
        <Button size="sm" variant="ghost" to={resultsTo}>Open in Results</Button>
      </div>
    </div>
  );
}

/** Give an ended attempt back: the same answers, a fresh clock that starts when they continue. */
function ReopenDialog({ attempt, studentName, invalidate, onClose, onDone }) {
  const [minutes, setMinutes] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState({});
  const reopen = useAction(() => api.post(`/attempts/${attempt.id}/reopen`, {
    ...(minutes === '' ? {} : { minutes: Number(minutes) }),
    ...(note.trim() ? { note: note.trim() } : {}),
  }), {
    invalidate,
    success: `${studentName}'s attempt is open again.`,
    onSuccess: () => { onDone(); onClose(); },
    onError: (err) => { if (err.fields) { setErrors(err.fields); return true; } return false; },
  });
  return (
    <Modal open onClose={reopen.isPending ? undefined : onClose} title="Reopen this attempt" size="sm"
      footer={<><Button variant="secondary" onClick={onClose} disabled={reopen.isPending}>Cancel</Button><Button icon={RotateCcw} loading={reopen.isPending} onClick={() => { setErrors({}); reopen.mutate(); }}>Reopen</Button></>}>
      <div className="space-y-4">
        <p className="text-sm text-soft">{studentName} continues the same attempt with the answers already given. The violations are counted from zero again, and the same rules apply.</p>
        <Field label="Minutes on the clock" optional error={errors.minutes} hint="Empty = the time that was left when it ended. The clock starts when the student continues, not now.">
          <Input type="number" min="1" max="600" value={minutes} onChange={(e) => setMinutes(e.target.value)} placeholder="The time that was left" />
        </Field>
        <Field label="Note" optional hint="Kept with the attempt and in the audit log — for example why you reopened it.">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="e.g. Power interruption, confirmed by the adviser" />
        </Field>
      </div>
    </Modal>
  );
}

/** An ended attempt whose answers should count after all. */
function CountDialog({ attempt, studentName, invalidate, onClose, onDone }) {
  const [note, setNote] = useState('');
  const count = useAction(() => api.post(`/attempts/${attempt.id}/count-answers`, note.trim() ? { note: note.trim() } : {}), {
    invalidate,
    success: `${studentName}'s answers will count.`,
    onSuccess: () => { onDone(); onClose(); },
    onError: (err) => Boolean(err.fields),
  });
  return (
    <Modal open onClose={count.isPending ? undefined : onClose} title="Count these answers?" size="sm"
      footer={<><Button variant="secondary" onClick={onClose} disabled={count.isPending}>Cancel</Button><Button icon={CheckCircle2} loading={count.isPending} onClick={() => count.mutate()}>Count the answers</Button></>}>
      <div className="space-y-4">
        <p className="text-sm text-soft">The answers {studentName} gave before the attempt was ended are marked and counted, like any handed-in attempt. The attempt stops counting as failed.</p>
        <Field label="Note" optional hint="Kept with the attempt and in the audit log — for example what you decided and why.">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="e.g. Glitch on the school network, answers count" />
        </Field>
      </div>
    </Modal>
  );
}

/** Delete an attempt so the student can start again — always with a reason for the audit log. */
function RemoveDialog({ attempt, studentName, invalidate, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(null);
  const remove = useAction(() => api.delete(`/attempts/${attempt.id}`, { reason: reason.trim() }), {
    invalidate,
    success: 'Attempt removed. The student can take the quiz again.',
    onSuccess: () => { onDone(); onClose(); },
    onError: (err) => { setReasonError(err.fields?.reason ?? err.message); return true; },
  });
  return (
    <Modal open onClose={remove.isPending ? undefined : onClose} title="Remove this attempt?" size="sm"
      footer={<><Button variant="secondary" onClick={onClose} disabled={remove.isPending}>Cancel</Button><Button variant="danger" icon={Trash2} loading={remove.isPending} onClick={() => remove.mutate()}>Remove attempt</Button></>}>
      <div className="space-y-3">
        <p className="text-sm text-soft">{studentName}'s attempt and its answers are deleted so the student can take the quiz again — for example after a power interruption. This is recorded in the audit log.</p>
        <Field label="Reason" error={reasonError}>
          <Textarea rows={2} value={reason} onChange={(e) => { setReason(e.target.value); setReasonError(null); }} placeholder="e.g. Brownout during the quiz" maxLength={500} />
        </Field>
      </div>
    </Modal>
  );
}

/** QueryState's shape, but with a second tick so countdowns stay honest between fetches. */
function QueryBody({ query, tick, children }) {
  if (query.isPending) return <div className="grid place-items-center py-16"><Spinner /></div>;
  if (query.isError) return <Alert tone="bad" title="The live roster could not be loaded">{query.error.message}</Alert>;
  return children(query.data, tick);
}
