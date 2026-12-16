// Unified quiz results and live monitoring for the teacher: watch active students (presence,
// progress, live countdowns, flags and activity feed), make on-the-spot decisions (reopen, count,
// remove, excuse), grade answers, review question analysis, and release or export scores.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity, BarChart3, CheckCircle2, ChevronDown, ChevronLeft, ClipboardCheck, Download, Eye, EyeOff,
  FileQuestion, MoreHorizontal, PlayCircle, Radio, RefreshCw, RotateCcw, Search, ShieldAlert, Timer,
  Trash2, Users, X,
} from 'lucide-react';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthContext.jsx';
import { toast } from '../../components/toast.jsx';
import {
  Alert, Avatar, Badge, Button, Card, cn, ConfirmDialog, EmptyState, Field, IconButton, Input,
  Menu, MenuItem, Modal, ProgressBar, QueryState, Select, Tabs, Td, Textarea,
} from '../../components/ui.jsx';
import { api } from '../../lib/api.js';
import {
  dateKeyOf, formatDate, formatDateTime, formatDuration, formatPercent, formatScore, formatTime,
  plural, relativeTime, titleCase,
} from '../../lib/format.js';
import { useLiveInterval, useOnReturn } from '../../lib/live.js';
import { useAction } from '../../lib/query.js';
import { useSocket } from '../../lib/socket.js';
import AttemptDialog, { CountDialog, RemoveAttemptDialog, ReopenDialog } from './quiz/AttemptDialog.jsx';
import { typeLabel } from './quiz/QuestionParts.jsx';
import { rulesSummary } from './quiz/Rules.jsx';
import { QUIZ_KINDS, RESULT_VISIBILITY } from './QuizDialog.jsx';
import { useClass } from './useClass.js';

const STATUS = {
  NOT_STARTED: { label: 'Not started', tone: 'neutral' },
  MISSING: { label: 'Missed', tone: 'bad' },
  IN_PROGRESS: { label: 'Writing', tone: 'warn' },
  TERMINATED: { label: 'Ended: rule violation', tone: 'bad' },
  NEEDS_GRADING: { label: 'Needs grading', tone: 'info' },
  GRADED: { label: 'Done', tone: 'ok' },
  EXCUSED: { label: 'Excused', tone: 'info' },
};

const METRIC_TONES = {
  neutral: 'bg-raised text-soft',
  brand: 'bg-brand-soft text-brand',
  ok: 'bg-ok-soft text-ok',
  warn: 'bg-warn-soft text-warn',
  bad: 'bg-bad-soft text-bad',
  info: 'bg-info-soft text-info',
};

const SORTS = [
  { value: 'attention', label: 'Needs attention first' },
  { value: 'name', label: 'Name (A–Z)' },
  { value: 'score_desc', label: 'Highest score' },
  { value: 'score_asc', label: 'Lowest score' },
  { value: 'time', label: 'Least time left' },
  { value: 'progress', label: 'Least progress' },
];

const TH = 'border-b border-line bg-raised/60 px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-faint whitespace-nowrap';

const FEED_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'violations', label: 'Violations' },
  { value: 'submissions', label: 'Submissions' },
];

/** Opening/closing window summary without importing the Quizzes page chunk. */
function formatWindow(quiz, nowMs) {
  if (quiz.availableFrom && new Date(quiz.availableFrom).getTime() > nowMs) return `Opens ${formatDateTime(quiz.availableFrom)}`;
  if (quiz.availableUntil) return `${new Date(quiz.availableUntil).getTime() <= nowMs ? 'Closed' : 'Closes'} ${formatDateTime(quiz.availableUntil)}`;
  return null;
}

/** The running attempt, else the terminated attempt waiting for a decision, else the latest attempt. */
function primaryAttempt(row) {
  return row.attempts.find((a) => a.status === 'IN_PROGRESS')
    ?? row.attempts.find((a) => a.terminated)
    ?? row.attempts.at(-1)
    ?? null;
}

/** Seconds left on a live attempt's running clock (server-clock aligned); null when untimed or waiting. */
function remainingSeconds(attempt, serverNow, fetchedAt, tick) {
  if (!attempt || attempt.status !== 'IN_PROGRESS' || attempt.reopened?.waiting) return null;
  if (attempt.deadlineAt) return Math.max(0, Math.round((new Date(attempt.deadlineAt).getTime() - serverNow) / 1000));
  if (attempt.secondsLeft != null) {
    const drift = fetchedAt ? Math.max(0, Math.floor((tick - fetchedAt) / 1000)) : 0;
    return Math.max(0, attempt.secondsLeft - drift);
  }
  return null;
}

/** True when a running attempt should show a countdown rather than elapsed time (matches QuizAttempt). */
function hasShortCountdown(quiz, seconds) {
  return seconds !== null && (quiz.timeLimitMinutes != null || seconds < 24 * 3600);
}

function progressRatio(attempt) {
  const total = attempt?.progress?.total ?? 0;
  if (total <= 0) return null;
  return (attempt.progress.answered ?? 0) / total;
}

function isSameInstitutionDay(iso, nowMs) {
  try {
    return dateKeyOf(iso) === dateKeyOf(new Date(nowMs));
  } catch {
    return false;
  }
}

function presenceSubtitle(attempt, nowMs) {
  if (!attempt || attempt.status !== 'IN_PROGRESS') return null;
  if (attempt.reopened?.waiting) return 'Has not continued yet';
  if (attempt.online) return 'Active on page';
  if (attempt.away) return 'Left the quiz page';
  if (attempt.lastSeenAt) return `Last seen ${relativeTime(attempt.lastSeenAt, nowMs)}`;
  if (attempt.lastSavedAt) return `Last saved ${relativeTime(attempt.lastSavedAt, nowMs)}`;
  if (attempt.reopened) return 'Reopened';
  return null;
}

function eventStyle(type) {
  if (type === 'VIOLATION') return { Icon: ShieldAlert, cls: 'bg-bad-soft text-bad' };
  if (type === 'AUTO_SUBMITTED') return { Icon: Timer, cls: 'bg-warn-soft text-warn' };
  if (type === 'SUBMITTED') return { Icon: CheckCircle2, cls: 'bg-ok-soft text-ok' };
  if (type === 'STARTED' || type === 'CONTINUED') return { Icon: PlayCircle, cls: 'bg-brand-soft text-brand' };
  if (type === 'REOPENED' || type === 'COUNTED') return { Icon: ClipboardCheck, cls: 'bg-info-soft text-info' };
  return { Icon: Activity, cls: 'bg-raised text-soft' };
}

function attemptSummaryLabel(a) {
  if (a.status === 'IN_PROGRESS') return a.reopened?.waiting ? 'reopened, waiting' : 'in progress';
  if (a.terminated) return 'ended: rule violation';
  if (a.needsManualGrading) return 'needs grading';
  return `${formatScore(a.totalScore)} / ${formatScore(a.maxScore)}`;
}

export default function QuizResults() {
  const { cls, canManage, base } = useClass();
  const { can, runtime } = useAuth();
  const { quizId } = useParams();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [confirm, setConfirm] = useState(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('attention');
  const [openRow, setOpenRow] = useState(null);
  const [feedClearedAt, setFeedClearedAt] = useState(0);
  const [rowDialog, setRowDialog] = useState(null); // { kind: 'reopen' | 'count' | 'remove', row, attempt }
  const [tick, setTick] = useState(() => Date.now());
  const expiryRefetched = useRef(new Set());

  const rawTab = params.get('tab') ?? 'students';
  const tab = ['students', 'activity', 'analysis'].includes(rawTab) ? rawTab : 'students';
  const attemptId = params.get('attempt');
  const readOnly = cls.status === 'ARCHIVED';
  const realtime = Boolean(runtime?.realtime);

  const key = useMemo(() => ['class', cls.id, 'quiz', quizId, 'results'], [cls.id, quizId]);
  const activeInterval = useLiveInterval(5_000, 15_000, { evenWhenIdle: true });
  const quietInterval = useLiveInterval(15_000, false);

  const query = useQuery({
    queryKey: key,
    queryFn: () => api.get(`/quizzes/${quizId}/results`),
    enabled: canManage,
    refetchInterval: (q) => (q.state.data?.stats?.inProgress > 0 ? activeInterval : quietInterval),
  });

  const refresh = useCallback(() => {
    client.invalidateQueries({ queryKey: key });
  }, [client, key]);

  const socket = useSocket();

  // Watch this quiz's live room; re-subscribe after a reconnect and ignore other quizzes.
  useEffect(() => {
    if (!canManage || !socket) return undefined;
    const watch = () => socket.emit('quiz:watch', quizId);
    const onLive = (payload) => {
      if (!payload?.quizId || payload.quizId === quizId) refresh();
    };
    watch();
    socket.on('connect', watch);
    socket.on('quiz:live', onLive);
    return () => {
      socket.off('connect', watch);
      socket.off('quiz:live', onLive);
      socket.emit('quiz:unwatch', quizId);
    };
  }, [canManage, socket, quizId, refresh]);

  useOnReturn(refresh);

  const hasActive = (query.data?.stats?.inProgress ?? 0) > 0;
  const hasFeed = (query.data?.feed?.length ?? 0) > 0;

  // Tick every second only while someone is actively writing; otherwise tick gently for relative timestamps.
  useEffect(() => {
    if (!hasActive && !hasFeed) return undefined;
    const timer = setInterval(() => setTick(Date.now()), hasActive ? 1_000 : 30_000);
    return () => clearInterval(timer);
  }, [hasActive, hasFeed]);

  // Keep countdowns honest regardless of the teacher's device clock or time between refreshes.
  const serverOffset = useMemo(
    () => (query.data?.at && query.dataUpdatedAt ? new Date(query.data.at).getTime() - query.dataUpdatedAt : 0),
    [query.data?.at, query.dataUpdatedAt],
  );
  const serverNow = tick + serverOffset;

  // When a running timed attempt hits 0:00, schedule one refetch after the 5 s server grace window.
  useEffect(() => {
    const rows = query.data?.students;
    const quiz = query.data?.quiz;
    if (!rows || !quiz) return undefined;
    const newlyExpired = [];
    for (const r of rows) {
      const a = r.attempts.find((x) => x.status === 'IN_PROGRESS');
      if (!a || !a.deadlineAt || a.reopened?.waiting) continue;
      const left = remainingSeconds(a, serverNow, query.dataUpdatedAt, tick);
      if (hasShortCountdown(quiz, left) && left === 0) {
        const token = `${a.id}:${a.deadlineAt}`;
        if (!expiryRefetched.current.has(token)) {
          expiryRefetched.current.add(token);
          newlyExpired.push(token);
        }
      }
    }
    if (newlyExpired.length === 0) return undefined;
    const timer = setTimeout(refresh, 6_000);
    return () => clearTimeout(timer);
  }, [query.data, query.dataUpdatedAt, serverNow, tick, refresh]);

  const setTab = useCallback((nextTab) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (nextTab === 'students') next.delete('tab');
      else next.set('tab', nextTab);
      return next;
    });
  }, [setParams]);

  const openAttempt = useCallback((id) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('attempt', id);
      return next;
    });
  }, [setParams]);

  const closeAttempt = useCallback(() => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('attempt');
      return next;
    });
  }, [setParams]);

  const toggleFilter = (nextFilter) => {
    setFilter((current) => (current === nextFilter ? 'all' : nextFilter));
    if (tab !== 'students') setTab('students');
  };

  const invalidate = useMemo(
    () => [key, ['class', cls.id, 'quizzes'], ['class', cls.id, 'quiz', quizId], ['class', cls.id, 'gradebook'], ['dashboard']],
    [key, cls.id, quizId],
  );

  const release = useAction((confirmPending) => api.post(`/quizzes/${quizId}/results/publish`, { confirmPending }), {
    invalidate,
    success: 'Results released. Students can now see their scores.',
    onSuccess: () => setConfirm(null),
    onError: (err) => { if (err.code === 'GRADING_PENDING') { setConfirm('pending'); return true; } return false; },
  });
  const withhold = useAction(() => api.post(`/quizzes/${quizId}/results/withhold`), {
    invalidate,
    success: 'Results are hidden from students again.',
  });
  const recheck = useAction(() => api.post(`/quizzes/${quizId}/results/recheck`), {
    invalidate: [...invalidate, ['attempt']],
    success: (r) => (r.answers === 0 ? 'Nothing changed: every answer was checked already.'
      : `${plural(r.answers, 'answer')} checked${r.raised > 0 ? `, ${r.raised} of them right` : ''}.${r.complete > 0 ? ` ${plural(r.complete, 'student')} now ${r.complete === 1 ? 'has' : 'have'} a complete score.` : ''}`),
  });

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
        const allFeed = data.feed ?? [];
        const feed = allFeed.filter((item) => new Date(item.at).getTime() > feedClearedAt);
        const manual = quiz.resultVisibility === 'MANUAL';
        const kindLabel = QUIZ_KINDS[quiz.kind]?.split(' ')[0] ?? 'Quiz';
        const winText = formatWindow(quiz, serverNow);
        const scoredCount = students.filter((s) => s.percent !== null).length;

        const counts = {
          all: students.length,
          writing: students.filter((s) => s.status === 'IN_PROGRESS').length,
          grading: students.filter((s) => s.status === 'NEEDS_GRADING').length,
          flagged: students.filter((s) => s.status === 'TERMINATED' || s.attempts.some((a) => a.violationCount > 0)).length,
          attention: students.filter((s) => s.status === 'TERMINATED' || s.status === 'NEEDS_GRADING').length,
          done: students.filter((s) => s.status === 'GRADED').length,
          notStarted: students.filter((s) => s.status === 'NOT_STARTED').length,
          missing: students.filter((s) => s.status === 'MISSING').length,
          excused: students.filter((s) => s.excused || s.status === 'EXCUSED').length,
        };

        const activeFilter = (filter === 'missing' && counts.missing === 0)
          || (filter === 'excused' && counts.excused === 0)
          || (filter === 'attention' && !(stats.violations > 0 && stats.needsGrading > 0))
          ? 'all'
          : filter;

        const needle = search.trim().toLowerCase();
        const filtered = students.filter((s) => {
          if (needle && !`${s.student.name} ${s.student.lastName}, ${s.student.firstName} ${s.student.studentNumber ?? ''}`.toLowerCase().includes(needle)) return false;
          if (activeFilter === 'writing') return s.status === 'IN_PROGRESS';
          if (activeFilter === 'grading') return s.status === 'NEEDS_GRADING';
          if (activeFilter === 'flagged') return s.status === 'TERMINATED' || s.attempts.some((a) => a.violationCount > 0);
          if (activeFilter === 'attention') return s.status === 'TERMINATED' || s.status === 'NEEDS_GRADING';
          if (activeFilter === 'done') return s.status === 'GRADED';
          if (activeFilter === 'not_started') return s.status === 'NOT_STARTED';
          if (activeFilter === 'missing') return s.status === 'MISSING';
          if (activeFilter === 'excused') return Boolean(s.excused || s.status === 'EXCUSED');
          return true;
        });

        const byName = (a, b) => `${a.student.lastName} ${a.student.firstName}`.localeCompare(`${b.student.lastName} ${b.student.firstName}`);
        const rank = (s) => {
          const running = s.attempts.find((a) => a.status === 'IN_PROGRESS');
          if (s.status === 'TERMINATED') return 0;
          if (running && (running.violationCount ?? 0) > 0) return 1;
          if (running && !running.online && !running.reopened?.waiting) return 2;
          if (running) return 3;
          if (s.status === 'NEEDS_GRADING') return 4;
          if (s.status === 'GRADED') return 5;
          if (s.status === 'MISSING') return 6;
          if (s.status === 'NOT_STARTED') return 7;
          return 8; // EXCUSED
        };
        const leftOf = (s) => {
          const running = s.attempts.find((a) => a.status === 'IN_PROGRESS');
          return remainingSeconds(running, serverNow, query.dataUpdatedAt, tick) ?? Infinity;
        };
        const ratioOf = (s) => progressRatio(primaryAttempt(s)) ?? -1;

        const shown = [...filtered].sort((a, b) => {
          if (sort === 'name') return byName(a, b);
          if (sort === 'score_desc') return (b.percent ?? -1) - (a.percent ?? -1) || byName(a, b);
          if (sort === 'score_asc') return (a.percent ?? Infinity) - (b.percent ?? Infinity) || byName(a, b);
          if (sort === 'time') return leftOf(a) - leftOf(b) || byName(a, b);
          if (sort === 'progress') return ratioOf(a) - ratioOf(b) || byName(a, b);
          return rank(a) - rank(b) || leftOf(a) - leftOf(b) || byName(a, b);
        });

        const filterOptions = [
          { value: 'all', label: 'All', count: counts.all },
          { value: 'writing', label: 'Writing', count: counts.writing, tone: counts.writing > 0 ? 'warn' : undefined },
          ...(stats.violations > 0 && stats.needsGrading > 0 ? [{ value: 'attention', label: 'Needs attention', count: counts.attention, tone: 'bad' }] : []),
          { value: 'grading', label: 'To grade', count: counts.grading, tone: counts.grading > 0 ? 'info' : undefined },
          { value: 'flagged', label: 'Flagged', count: counts.flagged, tone: counts.flagged > 0 ? 'bad' : undefined },
          { value: 'done', label: 'Done', count: counts.done },
          { value: 'not_started', label: 'Not started', count: counts.notStarted },
          ...(counts.missing > 0 ? [{ value: 'missing', label: 'Missed', count: counts.missing, tone: 'bad' }] : []),
          ...(counts.excused > 0 ? [{ value: 'excused', label: 'Excused', count: counts.excused, tone: 'info' }] : []),
        ];

        const onlineCount = stats.online ?? students.filter((s) => s.attempts.some((a) => a.status === 'IN_PROGRESS' && a.online)).length;
        const avgProgress = stats.averageProgress ?? 0;
        const takingHint = stats.inProgress > 0
          ? `${onlineCount} active on page${avgProgress > 0 ? ` · ${Math.round(avgProgress * 100)}% avg` : ''}`
          : 'No active attempts';

        const remainingParts = [
          counts.notStarted > 0 ? `${counts.notStarted} not started` : null,
          counts.missing > 0 ? `${counts.missing} missed` : null,
          counts.excused > 0 && students.some((s) => s.status === 'EXCUSED') ? `${students.filter((s) => s.status === 'EXCUSED').length} excused` : null,
        ].filter(Boolean);
        const submittedHint = students.length === 0
          ? 'No enrolled students'
          : remainingParts.length > 0
            ? remainingParts.join(' · ')
            : stats.inProgress > 0
              ? `${stats.inProgress} still writing`
              : 'All enrolled submitted';

        const attentionTarget = stats.violations > 0 && stats.needsGrading > 0 ? 'attention' : stats.violations > 0 ? 'flagged' : 'grading';
        const attentionValue = stats.violations > 0 ? stats.violations + stats.needsGrading : stats.needsGrading;
        const attentionHint = stats.violations > 0
          ? `${plural(stats.violations, 'violation')}${stats.needsGrading > 0 ? ` · ${stats.needsGrading} to grade` : ' awaiting review'}`
          : stats.needsGrading > 0 ? 'Waiting for your grade' : 'All caught up';

        const averageTone = stats.average === null || quiz.passingPercent == null
          ? 'brand'
          : stats.average >= quiz.passingPercent ? 'ok' : 'bad';
        const averageHint = quiz.passingPercent != null && scoredCount > 0
          ? `${stats.passed}/${scoredCount} passed · pass ${quiz.passingPercent}%`
          : stats.highest !== null
            ? `High ${formatPercent(stats.highest, 0)} · low ${formatPercent(stats.lowest, 0)}`
            : quiz.passingPercent != null
              ? `Passing score ${quiz.passingPercent}%`
              : 'No scores yet';

        const metaParts = [
          quiz.questionCount != null ? plural(quiz.questionCount, 'question') : null,
          quiz.totalPoints != null ? `${formatScore(quiz.totalPoints)} ${quiz.totalPoints === 1 ? 'pt' : 'pts'}` : null,
          quiz.timeLimitMinutes ? `${quiz.timeLimitMinutes} min` : 'Untimed',
          winText,
        ].filter(Boolean);

        const visibilityText = RESULT_VISIBILITY[quiz.resultVisibility]?.toLowerCase() ?? '';
        const isFiltered = activeFilter !== 'all' || needle !== '';
        const liveLabel = realtime
          ? 'Live updates on'
          : stats.inProgress > 0
            ? 'Refreshing every 5s'
            : 'Refreshing every 15s';

        const openRowDialog = (kind, row, attempt) => {
          setRowDialog({
            kind,
            row,
            attempt: {
              id: attempt.id,
              quiz,
              terminated: attempt.terminated,
              student: row.student,
              serverTime: data.at ?? new Date().toISOString(),
            },
          });
        };

        return (
          <>
            <header className="mb-5">
              <Link to={`${base}/quizzes/${quiz.id}`} className="mb-1.5 inline-flex items-center gap-1 text-[13px] font-medium text-soft transition-colors hover:text-brand">
                <ChevronLeft className="size-4" aria-hidden="true" />Quiz
              </Link>
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="min-w-0 break-words text-xl font-bold tracking-tight text-ink sm:text-2xl">{quiz.title}</h2>
                    <Badge tone={quiz.kind === 'EXAM' ? 'brand' : 'neutral'}>{kindLabel}</Badge>
                    {stats.inProgress > 0 && <Badge tone="warn" dot>{stats.inProgress} writing</Badge>}
                    {quiz.strictMode && <Badge tone="neutral">Strict rules</Badge>}
                  </div>
                  {metaParts.length > 0 && (
                    <p className="mt-1 text-[13px] text-soft">{metaParts.join(' · ')}</p>
                  )}
                  <p className="mt-0.5 text-xs text-faint">
                    Scores shown: <span className="font-medium text-soft">{visibilityText}</span>
                    {manual ? (quiz.resultsPublishedAt ? ` (released ${formatDateTime(quiz.resultsPublishedAt)})` : ' (not released yet)') : ''}
                    {' · '}Rules: <span className="font-medium text-soft">{rulesSummary(quiz).toLowerCase()}</span>
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={refresh}
                    aria-label="Refresh results"
                  >
                    <RefreshCw className={cn('size-3.5 shrink-0', query.isFetching && !query.isPending && 'animate-spin')} aria-hidden="true" />
                    Refresh
                  </Button>
                  {can('grades.export') && (
                    <Menu className="inline-flex" trigger={({ toggle, props }) => <Button variant="secondary" size="sm" icon={Download} onClick={toggle} {...props}>Export</Button>}>
                      <MenuItem onClick={() => exportAs('xlsx')}>Excel (.xlsx)</MenuItem>
                      <MenuItem onClick={() => exportAs('csv')}>CSV</MenuItem>
                      <MenuItem onClick={() => exportAs('pdf')}>PDF</MenuItem>
                    </Menu>
                  )}
                  {manual && (quiz.resultsPublishedAt
                    ? <Button variant="secondary" size="sm" icon={EyeOff} loading={withhold.isPending} onClick={() => withhold.mutate()}>Hide results</Button>
                    : <Button size="sm" icon={Eye} loading={release.isPending} disabled={stats.submitted === 0} onClick={() => release.mutate(false)}>Release results</Button>)}
                </div>
              </div>
            </header>

            {stats.violations > 0 && (
              <Alert tone="bad" className="mb-4" title={`${plural(stats.violations, 'attempt')} ended for a rule violation`}>
                <p>{stats.violations === 1 ? 'It counts' : 'They count'} as failed with 0 points until you decide: reopen the attempt, count its answers, or leave it as it is.</p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {students.filter((r) => r.attempts.some((a) => a.terminated)).map((r) => (
                    <Button key={r.student.id} size="sm" variant="secondary" icon={ShieldAlert} onClick={() => openAttempt(r.attempts.find((a) => a.terminated).id)}>{r.student.name}</Button>
                  ))}
                </div>
              </Alert>
            )}

            {stats.canBeMarked > 0 && (
              <Alert
                tone="info"
                className="mb-4 flex-wrap items-center"
                title={`The system can check ${plural(stats.canBeMarked, 'answer')} that ${stats.canBeMarked === 1 ? 'was' : 'were'} handed in earlier`}
                action={readOnly ? null : <Button size="sm" loading={recheck.isPending} onClick={() => recheck.mutate()}>{stats.canBeMarked === 1 ? 'Check it now' : 'Check them now'}</Button>}
              >
                {stats.canBeMarked === 1 ? 'It is a short answer' : 'They are short answers'} from before the system checked them the way it does now: right when it is an accepted answer, and a sentence by its key words. Answers that waited for you are marked, and no score goes down. Scores you gave yourself stay as they are.
              </Alert>
            )}

            <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <MetricCard
                label="Taking now"
                value={stats.inProgress}
                hint={takingHint}
                icon={Activity}
                tone={stats.inProgress > 0 ? 'warn' : 'neutral'}
                pulse={stats.inProgress > 0}
                active={tab === 'students' && activeFilter === 'writing'}
                onClick={() => toggleFilter('writing')}
              />
              <MetricCard
                label="Submitted"
                value={`${stats.submitted}/${students.length}`}
                hint={submittedHint}
                icon={Users}
                tone={students.length > 0 && stats.submitted === students.length && stats.violations === 0 ? 'ok' : 'brand'}
                active={tab === 'students' && activeFilter === 'done'}
                onClick={() => toggleFilter('done')}
              />
              <MetricCard
                label={stats.violations > 0 ? 'Needs attention' : 'Needs grading'}
                value={attentionValue}
                hint={attentionHint}
                icon={stats.violations > 0 ? ShieldAlert : FileQuestion}
                tone={stats.violations > 0 ? 'bad' : stats.needsGrading > 0 ? 'info' : 'ok'}
                active={tab === 'students' && activeFilter === attentionTarget}
                onClick={() => toggleFilter(attentionTarget)}
              />
              <MetricCard
                label="Class average"
                value={stats.average === null ? '—' : formatPercent(stats.average)}
                hint={averageHint}
                icon={stats.average !== null && quiz.passingPercent != null && stats.average >= quiz.passingPercent ? CheckCircle2 : BarChart3}
                tone={averageTone}
              />
            </div>

            <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line">
              <Tabs
                className="-mb-px min-w-0 border-b-0"
                value={tab}
                onChange={setTab}
                tabs={[
                  { value: 'students', label: 'Students', icon: Users, count: students.length },
                  { value: 'activity', label: 'Activity', icon: Activity, count: feed.length },
                  { value: 'analysis', label: 'Question analysis', icon: BarChart3 },
                ]}
              />
              <span className="inline-flex shrink-0 items-center gap-1.5 pb-2 text-xs font-medium text-faint sm:pb-0">
                {realtime ? (
                  <span className="relative flex size-2" aria-hidden="true">
                    <span className="absolute inline-flex size-full rounded-full bg-ok opacity-60 motion-safe:animate-ping" />
                    <span className="relative inline-flex size-2 rounded-full bg-ok" />
                  </span>
                ) : (
                  <Radio className="size-3.5" aria-hidden="true" />
                )}
                {liveLabel}
              </span>
            </div>

            {tab === 'analysis' ? (
              <Analysis quizId={quiz.id} />
            ) : tab === 'activity' ? (
              <ActivityFeed
                feed={feed}
                hasEarlier={allFeed.length > feed.length}
                nowMs={serverNow}
                onClear={() => setFeedClearedAt(Date.now())}
                onRestore={() => setFeedClearedAt(0)}
                onInspect={openAttempt}
              />
            ) : (
              <Card padded={false} className="overflow-hidden">
                {students.length === 0 ? (
                  <EmptyState
                    icon={Users}
                    title="No students enrolled yet"
                    description="Students enrolled in this class appear here with their live quiz progress and results."
                  />
                ) : (
                  <>
                    <div className="border-b border-line p-3.5 sm:px-4">
                      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                        <div className="relative min-w-0 flex-1">
                          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden="true" />
                          <Input
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="Search by name or student number…"
                            aria-label="Find a student"
                            className="pl-9 pr-8"
                          />
                          {search && (
                            <button
                              type="button"
                              onClick={() => setSearch('')}
                              aria-label="Clear search"
                              className="absolute right-2 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-md text-faint hover:bg-raised hover:text-ink"
                            >
                              <X className="size-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                        <Select
                          value={sort}
                          onChange={(e) => setSort(e.target.value)}
                          aria-label="Sort students"
                          searchable={false}
                          className="shrink-0 text-[13px] font-medium sm:w-52"
                        >
                          {SORTS.map((option) => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                          ))}
                        </Select>
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div role="group" aria-label="Filter students" className="flex flex-wrap items-center gap-1.5">
                          {filterOptions.map((option) => {
                            const active = activeFilter === option.value;
                            return (
                              <button
                                key={option.value}
                                type="button"
                                aria-pressed={active}
                                onClick={() => setFilter(option.value)}
                                className={cn(
                                  'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-colors',
                                  active
                                    ? 'border-brand bg-brand-soft text-brand'
                                    : 'border-line bg-surface text-soft hover:border-line-strong hover:text-ink',
                                )}
                              >
                                <span>{option.label}</span>
                                <span
                                  className={cn(
                                    'rounded-full px-1.5 text-[11px] font-semibold tabular-nums leading-4',
                                    active
                                      ? 'bg-brand/15 text-brand'
                                      : option.tone === 'bad'
                                        ? 'bg-bad-soft text-bad'
                                        : option.tone === 'warn'
                                          ? 'bg-warn-soft text-warn'
                                          : option.tone === 'info'
                                            ? 'bg-info-soft text-info'
                                            : 'bg-raised text-faint',
                                  )}
                                >
                                  {option.count}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        {isFiltered && (
                          <div className="flex items-center gap-2 text-xs text-faint">
                            <span className="tabular-nums">Showing {shown.length} of {students.length}</span>
                            <button
                              type="button"
                              onClick={() => { setFilter('all'); setSearch(''); }}
                              className="font-medium text-brand hover:underline"
                            >
                              Reset
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {shown.length === 0 ? (
                      <EmptyState
                        compact
                        icon={Users}
                        title="No matching students"
                        description="Try a different search term or switch back to showing everyone."
                        action={<Button size="sm" variant="secondary" onClick={() => { setFilter('all'); setSearch(''); }}>Show all students</Button>}
                      />
                    ) : (
                      <div role="region" aria-label="Student quiz results" className="overflow-x-auto">
                        <table className="w-full border-collapse text-left text-sm max-md:block">
                          <thead className="hidden md:table-header-group">
                            <tr>
                              <th scope="col" className={TH}>Student</th>
                              <th scope="col" className={cn(TH, 'w-[13.5rem]')}>Status</th>
                              <th scope="col" className={cn(TH, 'hidden w-[8.5rem] xl:table-cell')}>Progress</th>
                              <th scope="col" className={cn(TH, 'hidden w-[7.75rem] text-right xl:table-cell')}>Time</th>
                              <th scope="col" className={cn(TH, 'w-[7rem] text-right')}>Score</th>
                              <th scope="col" className={cn(TH, 'w-[1%] text-right')}><span className="sr-only">Actions</span></th>
                            </tr>
                          </thead>
                          <tbody className="max-md:block">
                            {shown.map((s) => {
                              const st = STATUS[s.status] ?? STATUS.NOT_STARTED;
                              const running = s.attempts.find((a) => a.status === 'IN_PROGRESS') ?? null;
                              const terminated = s.attempts.find((a) => a.terminated) ?? null;
                              const focus = primaryAttempt(s);
                              const last = s.attempts.at(-1) ?? null;
                              const expanded = openRow === s.student.id;
                              const left = remainingSeconds(running, serverNow, query.dataUpdatedAt, tick);
                              const hasTimedClock = hasShortCountdown(quiz, left);
                              const prog = focus?.progress ?? null;
                              const showProg = Boolean(prog && prog.total > 0);
                              const progPct = showProg ? Math.round((prog.answered / prog.total) * 100) : 0;
                              const flagCount = focus?.violationCount ?? 0;
                              const showExcusedTag = Boolean(s.excused) && s.status !== 'EXCUSED';
                              const showLateTag = !s.excused && s.attempts.some((a) => a.late?.mark === 'LATE');
                              const latestLate = [...s.attempts].reverse().find((a) => a.late)?.late ?? null;
                              const subtitle = running
                                ? presenceSubtitle(running, serverNow)
                                : terminated?.terminated?.text
                                  ? titleCase(terminated.terminated.text)
                                  : s.excused?.reason
                                    ? `Excused: ${s.excused.reason}`
                                    : latestLate
                                      ? (latestLate.mark === 'LATE'
                                        ? `${latestLate.percent}% off (${latestLate.text})`
                                        : latestLate.mark === 'WAIVED'
                                          ? `Waived (${latestLate.text})`
                                          : `Excused (${latestLate.text})`)
                                      : last?.status === 'AUTO_SUBMITTED'
                                        ? 'Auto-submitted (time up)'
                                        : null;
                              const compactLiveNote = running
                                ? [
                                    showProg ? `${prog.answered}/${prog.total} answered` : null,
                                    running.reopened?.waiting
                                      ? (running.reopened.resumeSeconds != null ? `${formatDuration(running.reopened.resumeSeconds)} ready` : 'waiting')
                                      : hasTimedClock
                                        ? `${formatDuration(left)} left`
                                        : `${formatDuration(Math.max(0, Math.floor((serverNow - new Date(running.startedAt).getTime()) / 1000)))} elapsed`,
                                  ].filter(Boolean).join(' · ')
                                : null;
                              const rowNeedsAttention = s.attempts.some((a) => a.needsManualGrading || a.terminated);
                              const rowEvents = allFeed.filter((f) => f.studentId === s.student.id);
                              const canExpand = s.attempts.length > 0 || rowEvents.length > 0 || Boolean(s.excused);
                              const primaryLabel = last?.terminated ? 'Decide' : last?.needsManualGrading ? 'Grade' : last?.status === 'IN_PROGRESS' ? 'Follow' : 'View';
                              const primaryPillLabel = running?.reopened?.waiting
                                ? 'Reopened · waiting'
                                : running && !running.online
                                  ? 'Writing · away'
                                  : st.label;
                              const primaryPillTone = running?.reopened?.waiting ? 'info' : st.tone;
                              const rowTint = s.status === 'TERMINATED'
                                ? 'bg-bad-soft/25 hover:bg-bad-soft/35'
                                : running && flagCount > 0
                                  ? 'bg-warn-soft/25 hover:bg-warn-soft/35'
                                  : 'hover:bg-raised/40';
                              const elapsed = running && !running.reopened?.waiting
                                ? Math.max(0, Math.floor((serverNow - new Date(running.startedAt).getTime()) / 1000))
                                : 0;

                              return (
                                <Fragment key={s.student.id}>
                                  <tr
                                    className={cn(
                                      'transition-colors max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-center max-md:gap-x-3 max-md:gap-y-1.5 max-md:border-b max-md:border-line max-md:px-3.5 max-md:py-3 max-md:last:border-b-0 md:[&:last-child>td]:border-b-0',
                                      expanded && 'bg-raised/30',
                                      rowTint,
                                    )}
                                  >
                                    <Td className="min-w-0 max-md:col-start-1 max-md:row-start-1 max-md:border-0 max-md:p-0">
                                      <div className="flex min-w-0 items-center gap-3">
                                        <span className="relative inline-flex shrink-0">
                                          <Avatar name={s.student.name} fileId={s.student.avatarFileId} size={36} />
                                          {running && (
                                            <span
                                              className={cn(
                                                'absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-surface',
                                                running.reopened?.waiting ? 'bg-info' : running.online ? 'bg-ok' : 'bg-warn',
                                              )}
                                              aria-hidden="true"
                                            />
                                          )}
                                        </span>
                                        <div className="min-w-0 flex-1">
                                          <p className="flex min-w-0 items-center gap-1.5">
                                            <span className="truncate font-semibold text-ink">{s.student.lastName}, {s.student.firstName}</span>
                                            {s.student.enrollmentStatus === 'DROPPED' && <Badge tone="warn">Dropped</Badge>}
                                          </p>
                                          {s.student.studentNumber && (
                                            <p className="truncate text-xs tabular-nums text-faint">{s.student.studentNumber}</p>
                                          )}
                                        </div>
                                      </div>
                                    </Td>

                                    <Td className="max-md:col-start-1 max-md:row-start-2 max-md:border-0 max-md:p-0 max-md:pl-12">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <Badge
                                          tone={primaryPillTone}
                                          dot={s.status === 'IN_PROGRESS'}
                                          icon={s.status === 'TERMINATED' ? ShieldAlert : undefined}
                                        >
                                          {primaryPillLabel}
                                        </Badge>
                                        {showExcusedTag && <Badge tone="info">Excused</Badge>}
                                        {showLateTag && <Badge tone="warn">Late</Badge>}
                                        {s.status !== 'TERMINATED' && flagCount > 0 && (
                                          <Badge tone="bad" icon={ShieldAlert}>{plural(flagCount, 'flag')}</Badge>
                                        )}
                                      </div>
                                      {subtitle && (
                                        <p className="mt-1 truncate text-xs text-faint" title={subtitle}>{subtitle}</p>
                                      )}
                                      {compactLiveNote && (
                                        <p className="mt-0.5 truncate text-xs tabular-nums text-soft xl:hidden">{compactLiveNote}</p>
                                      )}
                                    </Td>

                                    <Td className="hidden xl:table-cell">
                                      {showProg ? (
                                        <div className="w-full">
                                          <div className="mb-1 flex items-baseline justify-between gap-2 text-xs tabular-nums">
                                            <span className="font-medium text-soft">{prog.answered} / {prog.total}</span>
                                            <span className="text-[11px] text-faint">{progPct}%</span>
                                          </div>
                                          <ProgressBar
                                            value={prog.answered}
                                            max={prog.total}
                                            tone={s.status === 'TERMINATED' ? 'bad' : running ? 'warn' : 'ok'}
                                            label={`${s.student.name}: ${progPct}% answered`}
                                          />
                                        </div>
                                      ) : (
                                        <span className="text-sm text-faint">—</span>
                                      )}
                                    </Td>

                                    <Td className="hidden text-right xl:table-cell">
                                      <ClockCell
                                        row={s}
                                        running={running}
                                        terminated={terminated}
                                        secondsLeft={left}
                                        timed={hasTimedClock}
                                        elapsed={elapsed}
                                        nowMs={serverNow}
                                      />
                                    </Td>

                                    <Td className={cn('text-right max-md:col-start-2 max-md:row-start-2 max-md:border-0 max-md:p-0', s.score === null && 'max-md:hidden')}>
                                      {s.score === null ? (
                                        <span className="text-sm text-faint">—</span>
                                      ) : (
                                        <div className="leading-tight">
                                          <span className="block font-semibold tabular-nums whitespace-nowrap text-ink">
                                            {formatScore(s.score)}
                                            <span className="font-normal text-faint"> / {formatScore(quiz.totalPoints)}</span>
                                          </span>
                                          <span className={cn('mt-0.5 block text-xs font-medium tabular-nums', s.passed === false ? 'text-bad' : s.passed === true ? 'text-ok' : 'text-faint')}>
                                            {formatPercent(s.percent)}
                                          </span>
                                        </div>
                                      )}
                                    </Td>

                                    <Td className="text-right max-md:col-start-2 max-md:row-start-1 max-md:border-0 max-md:p-0">
                                      <div className="flex items-center justify-end gap-1">
                                        {s.attempts.length === 0 ? (
                                          <span className="hidden w-[4.75rem] shrink-0 md:inline-block" aria-hidden="true" />
                                        ) : s.attempts.length === 1 ? (
                                          <Button
                                            size="sm"
                                            variant={last.needsManualGrading || last.terminated ? 'primary' : 'secondary'}
                                            className="md:min-w-[4.75rem]"
                                            onClick={() => openAttempt(last.id)}
                                          >
                                            {primaryLabel}
                                          </Button>
                                        ) : (
                                          <Menu
                                            className="inline-flex shrink-0"
                                            trigger={({ toggle, props }) => (
                                              <Button size="sm" variant={rowNeedsAttention ? 'primary' : 'secondary'} onClick={toggle} {...props}>
                                                {plural(s.attempts.length, 'attempt')}
                                              </Button>
                                            )}
                                          >
                                            {s.attempts.map((a) => (
                                              <MenuItem key={a.id} onClick={() => openAttempt(a.id)}>
                                                Attempt {a.attemptNumber} · {attemptSummaryLabel(a)}{a.id === s.countedAttemptId ? ' ✓' : ''}
                                              </MenuItem>
                                            ))}
                                          </Menu>
                                        )}

                                        {!readOnly && (
                                          <Menu
                                            className="inline-flex shrink-0"
                                            trigger={({ toggle, props }) => (
                                              <IconButton
                                                icon={MoreHorizontal}
                                                size="sm"
                                                variant="ghost"
                                                label={`More for ${s.student.name}`}
                                                onClick={toggle}
                                                {...props}
                                              />
                                            )}
                                          >
                                            {terminated && (
                                              <>
                                                <MenuItem icon={RotateCcw} onClick={() => openRowDialog('reopen', s, terminated)}>Reopen the attempt</MenuItem>
                                                <MenuItem icon={ClipboardCheck} onClick={() => openRowDialog('count', s, terminated)}>Count the answers</MenuItem>
                                              </>
                                            )}
                                            {focus && (
                                              <MenuItem icon={Trash2} tone="danger" onClick={() => openRowDialog('remove', s, focus)}>Remove attempt</MenuItem>
                                            )}
                                            {s.excused
                                              ? <MenuItem onClick={() => unexcuse.mutate(s.student.id)}>Take the excusal back</MenuItem>
                                              : <MenuItem onClick={() => { setReason(''); setExcuseFor(s); }}>Excuse from this quiz</MenuItem>}
                                          </Menu>
                                        )}

                                        <span className="inline-flex size-8 shrink-0 items-center justify-center">
                                          {canExpand && (
                                            <IconButton
                                              icon={ChevronDown}
                                              size="sm"
                                              variant="ghost"
                                              label={expanded ? `Hide details for ${s.student.name}` : `Show details for ${s.student.name}`}
                                              aria-expanded={expanded}
                                              onClick={() => setOpenRow(expanded ? null : s.student.id)}
                                              className={cn('[&_svg]:transition-transform', expanded && '[&_svg]:rotate-180')}
                                            />
                                          )}
                                        </span>
                                      </div>
                                    </Td>
                                  </tr>

                                  {expanded && (
                                    <tr className="animate-in bg-raised/35 max-md:block max-md:border-b max-md:border-line max-md:last:border-b-0 md:[&:last-child>td]:border-b-0">
                                      <td colSpan={6} className="border-b border-line px-4 py-3.5 max-md:block sm:px-6">
                                        <RowDetails
                                          row={s}
                                          focus={focus}
                                          terminated={terminated}
                                          events={rowEvents}
                                          readOnly={readOnly}
                                          showProgressBar={showProg}
                                          progress={prog}
                                          progressPct={progPct}
                                          onAction={(kind, attempt) => openRowDialog(kind, s, attempt)}
                                          onInspect={openAttempt}
                                        />
                                      </td>
                                    </tr>
                                  )}
                                </Fragment>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {students.some((s) => s.attempts.length > 0) && (
                      <p className="border-t border-line bg-raised/25 px-4 py-2.5 text-xs leading-relaxed text-faint">
                        Presence is a signal, not proof of attention: a notification, a phone call or a weak connection also shows as “away”.
                      </p>
                    )}
                  </>
                )}
              </Card>
            )}

            {attemptId && <AttemptDialog attemptId={attemptId} invalidate={invalidate} onClose={closeAttempt} />}

            {rowDialog?.kind === 'reopen' && (
              <ReopenDialog attempt={rowDialog.attempt} invalidate={invalidate} onClose={() => setRowDialog(null)} />
            )}
            {rowDialog?.kind === 'count' && (
              <CountDialog attempt={rowDialog.attempt} invalidate={invalidate} onClose={() => setRowDialog(null)} />
            )}
            {rowDialog?.kind === 'remove' && (
              <RemoveAttemptDialog attempt={rowDialog.attempt} invalidate={invalidate} onClose={() => setRowDialog(null)} />
            )}

            <Modal
              open={Boolean(excuseFor)}
              onClose={() => setExcuseFor(null)}
              title={excuseFor ? `Excuse ${excuseFor.student.name}?` : ''}
              footer={<><Button variant="secondary" onClick={() => setExcuseFor(null)}>Cancel</Button><Button loading={excuse.isPending} onClick={() => excuse.mutate()}>Excuse</Button></>}
            >
              <div className="space-y-3 text-sm text-soft">
                <p>An excused student <strong className="font-semibold text-ink">pays nothing for lateness</strong>, and one who did not take the quiz is not counted as missing it.</p>
                <Field label="Reason" optional hint="Kept for you and the other teachers of the class, for example “at the regional sports meet”.">
                  <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={300} />
                </Field>
              </div>
            </Modal>

            <ConfirmDialog
              open={confirm === 'pending'}
              onClose={() => setConfirm(null)}
              onConfirm={() => release.mutate(true)}
              loading={release.isPending}
              tone="primary"
              title="Some answers are not graded yet"
              confirmLabel="Release anyway"
            >
              {plural(stats.needsGrading, 'student')} still {stats.needsGrading === 1 ? 'has' : 'have'} answers waiting for your grade. If you release now, those students see “waiting for grading” until you finish.
            </ConfirmDialog>
          </>
        );
      }}
    </QueryState>
  );
}

/** Equal-height summary card matching StatCard's visual language, optionally acting as a filter toggle. */
function MetricCard({ label, value, hint, icon: Icon, tone = 'brand', pulse = false, active = false, onClick }) {
  const body = (
    <Card
      padded={false}
      className={cn(
        'flex h-full flex-col justify-between p-4 transition-[border-color,box-shadow]',
        onClick && 'hover:border-line-strong hover:shadow-pop',
        active && 'border-brand ring-2 ring-brand/20',
      )}
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0">
          <p className="truncate text-xs font-medium text-soft sm:text-[13px]">{label}</p>
          <p className="mt-1.5 flex items-center gap-2 text-2xl font-bold leading-none tracking-tight tabular-nums text-ink sm:text-[26px]">
            <span>{value}</span>
            {pulse && (
              <span className="relative flex size-2 shrink-0" aria-hidden="true">
                <span className="absolute inline-flex size-full rounded-full bg-warn opacity-60 motion-safe:animate-ping" />
                <span className="relative inline-flex size-2 rounded-full bg-warn" />
              </span>
            )}
          </p>
        </div>
        {Icon && (
          <span className={cn('grid size-9 shrink-0 place-items-center rounded-xl', METRIC_TONES[tone])}>
            <Icon className="size-[18px]" aria-hidden="true" />
          </span>
        )}
      </div>
      {hint && <p className="mt-2.5 truncate text-xs text-faint" title={hint}>{hint}</p>}
    </Card>
  );

  if (!onClick) return body;
  return (
    <button type="button" onClick={onClick} aria-pressed={active} className="block h-full w-full rounded-2xl text-left">
      {body}
    </button>
  );
}

/** Live ticking countdown, elapsed time (untimed), reopened waiting indicator, or submission time. */
function ClockCell({ row, running, terminated, secondsLeft, timed, elapsed, nowMs }) {
  if (running && !running.reopened?.waiting) {
    if (timed && secondsLeft !== null) {
      const urgent = secondsLeft <= 60;
      const soon = secondsLeft <= 300;
      return (
        <div className="leading-tight" title={running.deadlineAt ? `Ends ${formatDateTime(running.deadlineAt)}` : undefined}>
          <span className={cn('block text-[15px] font-bold tabular-nums', urgent ? 'text-bad motion-safe:animate-pulse' : soon ? 'text-warn' : 'text-ink')}>
            {formatDuration(secondsLeft)}
          </span>
          <span className="mt-0.5 block text-[11px] text-faint">{secondsLeft === 0 ? 'time up' : 'left'}</span>
        </div>
      );
    }
    return (
      <div className="leading-tight" title={`Started ${formatDateTime(running.startedAt)}`}>
        <span className="block text-[15px] font-bold tabular-nums text-ink">{formatDuration(elapsed)}</span>
        <span className="mt-0.5 block text-[11px] text-faint">elapsed</span>
      </div>
    );
  }
  if (running?.reopened?.waiting) {
    return (
      <div className="leading-tight" title={running.deadlineAt ? `Continue by ${formatDateTime(running.deadlineAt)}` : undefined}>
        <span className="block text-xs font-semibold tabular-nums text-info">
          {running.reopened.resumeSeconds != null ? formatDuration(running.reopened.resumeSeconds) : 'Paused'}
        </span>
        <span className="mt-0.5 block text-[11px] text-faint">waiting</span>
      </div>
    );
  }
  if (row.status === 'TERMINATED' && terminated?.terminated?.at) {
    const at = terminated.terminated.at;
    return (
      <div className="leading-tight" title={formatDateTime(at)}>
        <span className="block text-xs font-medium tabular-nums text-soft">{formatTime(at)}</span>
        <span className="mt-0.5 block text-[11px] text-faint">{isSameInstitutionDay(at, nowMs) ? 'ended' : formatDate(at)}</span>
      </div>
    );
  }
  if (row.lastSubmittedAt) {
    return (
      <div className="leading-tight" title={formatDateTime(row.lastSubmittedAt)}>
        <span className="block text-xs font-medium tabular-nums text-soft">{formatTime(row.lastSubmittedAt)}</span>
        <span className="mt-0.5 block text-[11px] text-faint">{isSameInstitutionDay(row.lastSubmittedAt, nowMs) ? 'submitted' : formatDate(row.lastSubmittedAt)}</span>
      </div>
    );
  }
  return <span className="text-sm text-faint">—</span>;
}

/** Expanded row preview: recent activity for one student, attempt history, and one-click decisions. */
function RowDetails({ row, focus, terminated, events, readOnly, showProgressBar, progress, progressPct, onAction, onInspect }) {
  const recent = events.slice(0, 8);
  const details = focus
    ? [
        `Attempt ${focus.attemptNumber}`,
        `Started ${formatDateTime(focus.startedAt)}`,
        focus.lastSavedAt ? `Last saved ${formatTime(focus.lastSavedAt)}` : null,
        focus.status === 'IN_PROGRESS' && focus.deadlineAt ? `${focus.reopened?.waiting ? 'Continue by' : 'Ends'} ${formatDateTime(focus.deadlineAt)}` : null,
        focus.submittedAt && !focus.terminated ? `Submitted ${formatDateTime(focus.submittedAt)}` : null,
        focus.reopened ? 'Reopened by teacher' : null,
        focus.terminated ? `Ended: ${focus.terminated.text}` : null,
      ].filter(Boolean)
    : [];

  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-start">
      <div className="min-w-0 space-y-3">
        {showProgressBar && (
          <div className="max-w-xs xl:hidden">
            <div className="mb-1 flex items-baseline justify-between text-xs tabular-nums">
              <span className="font-medium text-soft">Progress</span>
              <span className="text-faint">{progress.answered} / {progress.total} ({progressPct}%)</span>
            </div>
            <ProgressBar
              value={progress.answered}
              max={progress.total}
              tone={row.status === 'TERMINATED' ? 'bad' : focus?.status === 'IN_PROGRESS' ? 'warn' : 'ok'}
              label={`${row.student.name}: ${progressPct}% answered`}
            />
          </div>
        )}

        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">Recent activity</p>
          {recent.length === 0 ? (
            <p className="mt-1 text-sm text-faint">No activity recorded for this student yet.</p>
          ) : (
            <ul className="mt-1.5 space-y-1">
              {recent.map((f, i) => (
                <li key={`${f.at}-${f.type}-${i}`} className="flex flex-wrap items-baseline gap-x-2 text-sm text-ink">
                  <time dateTime={f.at} className="w-[4.75rem] shrink-0 text-xs tabular-nums text-faint" title={formatDateTime(f.at)}>{formatTime(f.at)}</time>
                  <span className="min-w-0 flex-1 text-[13px] text-soft">{f.text}</span>
                  {(f.type === 'VIOLATION' || f.type === 'AUTO_SUBMITTED') && <Badge tone="bad">{titleCase(f.type)}</Badge>}
                </li>
              ))}
            </ul>
          )}
        </div>

        {details.length > 0 && <p className="text-xs text-faint">{details.join(' · ')}</p>}

        {row.excused && (
          <p className="text-xs text-faint">
            Excused{row.excused.by ? ` by ${row.excused.by}` : ''}{row.excused.at ? ` on ${formatDateTime(row.excused.at)}` : ''}{row.excused.reason ? ` — ${row.excused.reason}` : ''}.
          </p>
        )}

        {row.attempts.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="text-xs font-medium text-faint">Attempts:</span>
            {row.attempts.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => onInspect(a.id)}
                className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-0.5 text-xs font-medium text-soft transition-colors hover:border-brand hover:text-brand"
              >
                #{a.attemptNumber} · {attemptSummaryLabel(a)}{a.id === row.countedAttemptId ? ' ✓' : ''}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 md:justify-end">
        {!readOnly && terminated && (
          <>
            <Button size="sm" icon={RotateCcw} onClick={() => onAction('reopen', terminated)}>Reopen the attempt</Button>
            <Button size="sm" variant="secondary" icon={ClipboardCheck} onClick={() => onAction('count', terminated)}>Count the answers</Button>
          </>
        )}
        {focus && (
          <Button size="sm" variant="secondary" onClick={() => onInspect(focus.id)}>
            {focus.status === 'IN_PROGRESS' ? 'Follow attempt' : 'Open attempt'}
          </Button>
        )}
        {!readOnly && focus && (
          <Button size="sm" variant="dangerGhost" icon={Trash2} onClick={() => onAction('remove', focus)}>Remove attempt</Button>
        )}
      </div>
    </div>
  );
}

/** Class-wide chronological activity stream. */
function ActivityFeed({ feed, hasEarlier, nowMs, onClear, onRestore, onInspect }) {
  const [kind, setKind] = useState('all');
  const shown = feed.filter((item) => {
    if (kind === 'violations') return item.type === 'VIOLATION' || item.type === 'TAB_HIDDEN' || item.type === 'WINDOW_BLUR' || item.type === 'SUSPENDED';
    if (kind === 'submissions') return item.type === 'SUBMITTED' || item.type === 'AUTO_SUBMITTED';
    return true;
  });

  return (
    <Card padded={false} className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand">
            <Activity className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold text-ink">Live activity</h3>
            <p className="text-xs text-faint">Newest first · {plural(shown.length, 'event')}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Filter activity" className="inline-flex rounded-lg border border-line bg-raised p-0.5">
            {FEED_FILTERS.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={kind === option.value}
                onClick={() => setKind(option.value)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors',
                  kind === option.value ? 'bg-surface text-ink shadow-sm' : 'text-soft hover:text-ink',
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
          {feed.length > 0 && (
            <Button size="sm" variant="ghost" icon={X} onClick={onClear}>Clear</Button>
          )}
        </div>
      </div>

      {shown.length === 0 ? (
        <EmptyState
          compact
          icon={Activity}
          title={feed.length === 0 && hasEarlier ? 'Nothing new since you cleared the feed.' : kind === 'all' ? 'No activity recorded yet' : 'No matching events'}
          description={feed.length === 0 && hasEarlier ? 'New starts, submissions and integrity events will appear here automatically.' : kind === 'all' ? 'Starts, submissions and integrity events appear here as students take this quiz.' : 'Switch back to “All” to see every recorded event.'}
          action={feed.length === 0 && hasEarlier
            ? <Button size="sm" variant="secondary" onClick={onRestore}>Show earlier activity</Button>
            : kind !== 'all'
              ? <Button size="sm" variant="secondary" onClick={() => setKind('all')}>Show all events</Button>
              : null}
        />
      ) : (
        <ul className="divide-y divide-line">
          {shown.map((f, i) => {
            const { Icon, cls: iconCls } = eventStyle(f.type);
            const sameDay = isSameInstitutionDay(f.at, nowMs);
            return (
              <li key={`${f.at}-${f.type}-${f.attemptId ?? i}-${i}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-raised/35">
                <span className={cn('grid size-8 shrink-0 place-items-center rounded-full', iconCls)}>
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-ink">
                    <span className="font-semibold">{f.name}</span>{' '}
                    <span className="text-soft">{f.text}</span>
                  </p>
                  <p className="mt-0.5 text-xs tabular-nums text-faint sm:hidden">
                    {relativeTime(f.at, nowMs)} · {sameDay ? formatTime(f.at) : formatDateTime(f.at)}
                  </p>
                </div>
                <div className="hidden shrink-0 text-right leading-tight tabular-nums sm:block" title={formatDateTime(f.at)}>
                  <span className="block text-xs font-medium text-soft">{relativeTime(f.at, nowMs)}</span>
                  <span className="mt-0.5 block text-[11px] text-faint">{sameDay ? formatTime(f.at) : formatDate(f.at)}</span>
                </div>
                {f.attemptId && (
                  <Button size="sm" variant="ghost" className="shrink-0" onClick={() => onInspect(f.attemptId)}>View</Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** Per-question accuracy and choice distribution across submitted attempts. */
function Analysis({ quizId }) {
  const { cls } = useClass();
  const query = useQuery({ queryKey: ['class', cls.id, 'quiz', quizId, 'analysis'], queryFn: () => api.get(`/quizzes/${quizId}/analysis`) });
  return (
    <QueryState query={query}>
      {(rows) => rows.length === 0 ? (
        <Card><EmptyState icon={BarChart3} title="No submitted attempts yet" description="The analysis appears after students submit." /></Card>
      ) : (
        <ol className="space-y-3">
          {rows.map((r, i) => {
            const pct = r.correctPercent ?? r.averagePercent;
            const tone = pct === null ? 'brand' : pct < 50 ? 'bad' : pct < 75 ? 'warn' : 'ok';
            return (
              <li key={r.questionId ?? i}>
                <Card padded={false} className="p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-raised text-sm font-bold tabular-nums text-soft">{i + 1}</span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm leading-relaxed text-ink">{r.text}</p>
                        <p className="mt-1 text-xs text-faint">
                          {typeLabel(r.type)} · {r.answered} of {plural(r.responses, 'student')} answered{r.pending > 0 ? ` · ${r.pending} not graded yet` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="w-full shrink-0 pl-11 sm:w-44 sm:pl-0">
                      <div className="flex items-baseline justify-between gap-2 sm:block sm:text-right">
                        <p className={cn('text-lg font-bold leading-tight tabular-nums', pct === null ? 'text-faint' : pct < 50 ? 'text-bad' : pct < 75 ? 'text-warn' : 'text-ok')}>
                          {pct === null ? '—' : formatPercent(pct, 0)}
                        </p>
                        <p className="text-[11px] text-faint">{r.correctPercent !== null ? 'answered correctly' : 'average score'}</p>
                      </div>
                      {pct !== null && <ProgressBar value={pct} tone={tone} label="Share of correct answers" className="mt-1.5" />}
                    </div>
                  </div>
                  {r.choices.length > 0 && (
                    <ul className="mt-3 space-y-2 border-t border-line pt-3">
                      {r.choices.map((c) => (
                        <li key={c.text} className="grid grid-cols-[minmax(0,1fr)_5.5rem_2.25rem] items-center gap-3 text-[13px] sm:grid-cols-[minmax(0,1fr)_8rem_2.5rem]">
                          <span className={cn('min-w-0 truncate', c.isCorrect ? 'font-semibold text-ok' : 'text-soft')}>
                            {c.isCorrect ? '✓ ' : ''}{c.text}
                          </span>
                          <span className="h-1.5 w-full overflow-hidden rounded-full bg-raised">
                            <span className={cn('block h-full rounded-full', c.isCorrect ? 'bg-ok' : 'bg-line-strong')} style={{ width: `${r.responses ? (c.count / r.responses) * 100 : 0}%` }} />
                          </span>
                          <span className="text-right tabular-nums text-faint">{c.count}</span>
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
