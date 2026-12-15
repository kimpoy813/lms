// The live monitor of a quiz or examination — modelled on the live exam roster of
// kimpoy813/rvamidexam. One row per enrolled student with their progress, own clock, presence
// and rule violations, a class summary on top and the recent activity beside it. The server
// nudges it over a socket when anything changes (see backend quizzes/live.js); without push it
// simply polls, so it also works on a projector at the back of the room.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, FileQuestion, Hourglass, Radio, RefreshCw, Search, ShieldAlert, Users } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router';
import { useAuth } from '../../../auth/AuthContext.jsx';
import { Alert, Avatar, Badge, Button, Card, CardHeader, cn, EmptyState, Input, PageHeader, ProgressBar, Segmented, Spinner, StatCard } from '../../../components/ui.jsx';
import { api } from '../../../lib/api.js';
import { formatDateTime, formatDuration, formatTime, plural, relativeTime, titleCase } from '../../../lib/format.js';
import { useLiveInterval } from '../../../lib/live.js';
import { getSocket, useSocketEvent } from '../../../lib/socket.js';
import { useClass } from '../useClass.js';

const STATUS = {
  NOT_STARTED: { label: 'Not started', tone: 'neutral' },
  IN_PROGRESS: { label: 'Writing now', tone: 'warn' },
  SUBMITTED: { label: 'Submitted', tone: 'ok' },
  NEEDS_GRADING: { label: 'Needs grading', tone: 'info' },
  GRADED: { label: 'Done', tone: 'ok' },
  TERMINATED: { label: 'Ended: rule violation', tone: 'bad' },
  EXCUSED: { label: 'Excused', tone: 'info' },
};

const FILTERS = [
  { value: 'all', label: 'Everyone' },
  { value: 'writing', label: 'Writing' },
  { value: 'done', label: 'Handed in' },
  { value: 'waiting', label: 'Not started' },
  { value: 'flagged', label: 'Ended / violations' },
];

function statusBadge(row) {
  const s = STATUS[row.status] ?? STATUS.NOT_STARTED;
  // A student who is writing right now says so; one whose page is silent is "away".
  const label = row.status === 'IN_PROGRESS' && row.attempt && !row.attempt.online ? 'Writing (away)' : s.label;
  return <Badge tone={s.tone} dot={row.status === 'IN_PROGRESS'}>{label}</Badge>;
}

function seenText(attempt) {
  if (!attempt || attempt.status !== 'IN_PROGRESS') return null;
  if (attempt.online) return 'on the page now';
  if (attempt.away) return 'the page reported they left';
  return `last seen ${relativeTime(attempt.lastSeenAt)}`;
}

export default function LiveMonitor() {
  const { cls, canManage, base } = useClass();
  const { quizId } = useParams();
  const { runtime } = useAuth();
  const client = useQueryClient();
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [openRow, setOpenRow] = useState(null);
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
    return rows.filter((r) => {
      if (term && !`${r.student.name} ${r.student.studentNumber ?? ''}`.toLowerCase().includes(term)) return false;
      if (filter === 'writing') return r.status === 'IN_PROGRESS';
      if (filter === 'done') return r.attempt && ['SUBMITTED', 'AUTO_SUBMITTED', 'GRADED'].includes(r.attempt.status);
      if (filter === 'waiting') return r.status === 'NOT_STARTED';
      if (filter === 'flagged') return r.status === 'TERMINATED' || (r.attempt?.violationCount ?? 0) > 0;
      return true;
    });
  }, [data, filter, search]);

  if (!canManage) return <Alert tone="info">Only the class teacher can watch a quiz live.</Alert>;

  return (
    <>
      <PageHeader
        back={{ to: `${base}/quizzes/${quizId}/results`, label: 'Results' }}
        title="Live monitor"
        description={data ? `${data.quiz.title} — who is writing, how far along they are and what happened.` : 'Watching the class as they take this quiz.'}
        actions={<Button variant="secondary" icon={RefreshCw} onClick={refresh}>Refresh</Button>}
      />
      {runtime.realtime ? (
        <p className="mb-4 flex items-center gap-2 text-xs text-faint"><Radio className="size-3.5 text-ok" aria-hidden="true" />Live updates are on — this page changes as things happen.</p>
      ) : (
        <Alert tone="info" className="mb-4">The server cannot push right now, so this page asks for news every few seconds.</Alert>
      )}
      <QueryBody query={query} tick={tick}>
        {(d) => (
          <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard icon={Users} label="Enrolled" value={d.summary.enrolled} hint={plural(d.summary.excused, 'student') + ' excused'} />
              <StatCard icon={Hourglass} label="Writing now" value={d.summary.inProgress} tone={d.summary.inProgress > 0 ? 'warn' : 'brand'} hint={`${d.summary.online} on the page right now`} />
              <StatCard icon={FileQuestion} label="Handed in" value={d.summary.submitted} tone="ok" hint={`${d.summary.needsGrading} waiting for grading`} />
              <StatCard icon={ShieldAlert} label="Ended for violations" value={d.summary.terminated} tone={d.summary.terminated > 0 ? 'bad' : 'brand'} hint={plural(d.summary.violations, 'violation')} />
            </div>

            <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
              <Card padded={false}>
                <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
                  <div className="min-w-0 flex-1 basis-44">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
                      <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a student" aria-label="Find a student" className="pl-9" />
                    </div>
                  </div>
                  <Segmented value={filter} onChange={setFilter} options={FILTERS} size="sm" />
                </div>
                {students.length === 0 ? (
                  <EmptyState compact icon={Users} title={d.students.length === 0 ? 'Nobody has joined yet' : 'No student matches'} description={d.students.length === 0 ? 'Share this quiz with your class — students appear here the moment they open it.' : null} />
                ) : (
                  <ul className="divide-y divide-line">
                    {students.map((row) => {
                      const a = row.attempt;
                      const left = a?.secondsLeft ?? null;
                      const events = d.feed.filter((f) => f.studentId === row.student.id).slice(0, 8);
                      return (
                        <li key={row.student.id}>
                          <button
                            type="button"
                            onClick={() => setOpenRow(openRow === row.student.id ? null : row.student.id)}
                            aria-expanded={openRow === row.student.id}
                            className={cn('flex w-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-left hover:bg-raised/50', (a?.violationCount ?? 0) > 0 && 'bg-bad-soft/30')}
                          >
                            <Avatar name={row.student.name} size={38} />
                            <span className="min-w-0 flex-1 basis-44">
                              <span className="flex flex-wrap items-center gap-2">
                                <span className="truncate font-semibold text-ink">{row.student.name}</span>
                                {row.student.studentNumber && <span className="text-xs text-faint">{row.student.studentNumber}</span>}
                                {row.excused && !a && <Badge tone="info">Excused</Badge>}
                              </span>
                              <span className="mt-0.5 block text-xs text-faint">
                                {a ? `${a.answered} of ${a.total} answered${a.status === 'IN_PROGRESS' ? ` · ${seenText(a)}` : a.submittedAt ? ` · handed in ${formatTime(a.submittedAt)}` : ''}` : 'has not opened this quiz'}
                              </span>
                            </span>
                            <span className="w-32 shrink-0">
                              <ProgressBar value={Math.round((a?.progress ?? 0) * 100)} tone={row.status === 'TERMINATED' ? 'bad' : row.status === 'IN_PROGRESS' ? 'warn' : 'brand'} label={`${Math.round((a?.progress ?? 0) * 100)}% answered`} />
                            </span>
                            <span className="w-16 shrink-0 text-right">
                              {left !== null && a.status === 'IN_PROGRESS'
                                ? <span className={cn('text-sm font-bold tabular-nums', left < 60 ? 'text-bad' : 'text-ink')}>{formatDuration(left)}</span>
                                : <span className="text-xs text-faint">{a?.submittedAt ? 'finished' : '—'}</span>}
                              <span className="block text-[11px] text-faint">{left !== null && a.status === 'IN_PROGRESS' ? 'left' : ''}</span>
                            </span>
                            <span className="flex shrink-0 items-center gap-1.5">
                              {(a?.violationCount ?? 0) > 0 && <Badge tone="bad" icon={ShieldAlert}>{plural(a.violationCount, 'violation')}</Badge>}
                              {statusBadge(row)}
                            </span>
                          </button>
                          {openRow === row.student.id && (
                            <div className="animate-in border-t border-line bg-raised/40 px-4 py-3">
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
                              {a && (
                                <p className="mt-2 text-xs text-faint">
                                  Attempt {a.attemptNumber} · started {formatDateTime(a.startedAt)}
                                  {a.deadlineAt ? ` · must finish by ${formatTime(a.deadlineAt)}` : ''}
                                  {a.reopened ? ' · reopened by the teacher' : ''}
                                  {a.terminated ? ` · ended: ${a.terminated.text}` : ''}
                                </p>
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Card>

              <Card padded={false} className="flex max-h-[32rem] flex-col">
                <CardHeader icon={Activity} title="Activity" description="Newest first" className="border-b border-line px-4" />
                <div className="min-h-0 flex-1 overflow-y-auto p-4">
                  {d.feed.length === 0 ? (
                    <p className="text-sm text-faint">Integrity events and submissions appear here as they happen.</p>
                  ) : (
                    <ul className="space-y-2.5">
                      {d.feed.map((f, i) => (
                        <li key={`${f.at}-${i}`} className="flex gap-2.5">
                          <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', f.type === 'VIOLATION' || f.type === 'AUTO_SUBMITTED' ? 'bg-bad' : f.type === 'SUBMITTED' ? 'bg-ok' : 'bg-brand')} />
                          <span className="min-w-0">
                            <span className="block text-sm text-ink"><span className="font-semibold">{f.name}</span> {f.text}</span>
                            <span className="block text-[11px] text-faint">{relativeTime(f.at, tick)}</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </Card>
            </div>
          </>
        )}
      </QueryBody>
    </>
  );
}

/** QueryState's shape, but with a second tick so countdowns stay honest between fetches. */
function QueryBody({ query, tick, children }) {
  if (query.isPending) return <div className="grid place-items-center py-16"><Spinner /></div>;
  if (query.isError) return <Alert tone="bad" title="The live roster could not be loaded">{query.error.message}</Alert>;
  return children(query.data, tick);
}
