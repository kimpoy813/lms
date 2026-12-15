// Live monitoring of a quiz or examination: the roster snapshot the teacher's live dashboard
// renders (progress, clock, presence, rule violations and an activity feed), pushed over
// Socket.IO whenever something changes — the same idea as the live exam roster of
// kimpoy813/rvamidexam, fitted to Discenda's attempts model.
//
// Real-time push is an extra: when it is off the dashboard polls the snapshot endpoint.
import { prisma } from '../../db/prisma.js';
import { fullName, round } from '../../lib/http.js';
import { isAnswered } from '../../lib/quizScoring.js';
import { emitToRoom } from '../../services/realtime.js';
import { violationText } from './rules.js';

/** A student counts as "writing now" while a sign of life is younger than this. */
export const ONLINE_WINDOW_MS = 30_000;

/** The window the activity feed covers and the most entries it carries. */
const FEED_WINDOW_MS = 45 * 60_000;
const FEED_LIMIT = 60;

const FINISHED = ['SUBMITTED', 'AUTO_SUBMITTED', 'GRADED'];

const EVENT_TEXT = {
  STARTED: 'started the quiz',
  RESUMED: 'resumed the quiz',
  CONTINUED: 'continued after the teacher reopened the attempt',
  PAGE_REOPENED: 'came back to the quiz page',
  REOPENED: 'the teacher reopened this attempt',
  COUNTED: 'the teacher counted the answers of this ended attempt',
  MARKED_AGAIN: 'the answers were checked again',
  TAB_HIDDEN: 'switched away from the quiz tab',
  TAB_VISIBLE: 'is back on the quiz tab',
  WINDOW_BLUR: 'the quiz window lost focus',
  WINDOW_FOCUS: 'is back on the quiz window',
  OFFLINE: 'went offline',
  ONLINE: 'is back online',
  FILE_DIALOG: 'opened the file picker',
  PICKER: 'opened a drop-down or picker',
  SUSPENDED: 'the device slept with the quiz open',
  FOCUS_UNKNOWN: 'the browser cannot tell where the focus is',
};

/** One line of the activity feed, in the words the dashboard shows. */
function eventText(event) {
  if (event.type === 'VIOLATION') {
    const meta = event.meta ?? {};
    const what = violationText(meta.kind);
    if (meta.outcome === 'TERMINATED') return `${what} — attempt ended`;
    if (meta.outcome === 'WARNING') return `${what} — warning ${meta.number ?? ''}`.trim();
    return what;
  }
  return EVENT_TEXT[event.type] ?? event.type.toLowerCase().replaceAll('_', ' ');
}

/** Seconds left on the student's own clock; null when there is no clock to watch. */
function secondsLeft(attempt, now) {
  if (!attempt || !attempt.deadlineAt || attempt.status !== 'IN_PROGRESS') return null;
  return Math.max(0, Math.round((attempt.deadlineAt.getTime() - now.getTime()) / 1000));
}

/** The most recent sign of life of an attempt: the page opening, the last save, the start. */
function lastSeenAt(attempt) {
  const times = [attempt.startedAt, attempt.lastSavedAt, attempt.pageOpenedAt].filter(Boolean);
  return new Date(Math.max(...times.map((t) => t.getTime())));
}

function attemptView(attempt, now) {
  const answered = attempt.answers.filter((a) => isAnswered(a.response)).length;
  const total = attempt.answers.length;
  const seen = lastSeenAt(attempt);
  return {
    id: attempt.id,
    attemptNumber: attempt.attemptNumber,
    status: attempt.status,
    startedAt: attempt.startedAt,
    submittedAt: attempt.submittedAt,
    deadlineAt: attempt.deadlineAt,
    secondsLeft: secondsLeft(attempt, now),
    answered,
    total,
    progress: total > 0 ? answered / total : 0,
    lastSeenAt: seen,
    lastSeenAgo: Math.max(0, Math.round((now.getTime() - seen.getTime()) / 1000)),
    online: attempt.status === 'IN_PROGRESS' && now.getTime() - seen.getTime() < ONLINE_WINDOW_MS,
    away: Boolean(attempt.awaySince),
    violationCount: attempt.violationCount,
    terminated: attempt.terminatedAt
      ? { at: attempt.terminatedAt, kind: attempt.terminationKind, text: violationText(attempt.terminationKind) }
      : null,
    reopened: attempt.reopenedAt ? { at: attempt.reopenedAt, waiting: attempt.status === 'IN_PROGRESS' && attempt.resumeSeconds !== null } : null,
    needsManualGrading: attempt.needsManualGrading,
    totalScore: attempt.totalScore,
    maxScore: attempt.maxScore,
    late: attempt.lateMark ? { mark: attempt.lateMark, days: attempt.lateDays, percent: attempt.lateDeductionPercent } : null,
  };
}

/** What the roster says about one student, whatever they have done so far. */
function studentRow({ student, enrollmentStatus, excusal, attempts }, now) {
  const running = attempts.find((a) => a.status === 'IN_PROGRESS') ?? null;
  const finished = attempts.filter((a) => FINISHED.includes(a.status));
  const latest = running ?? [...attempts].sort((a, b) => b.attemptNumber - a.attemptNumber)[0] ?? null;
  const excusedMissing = Boolean(excusal) && finished.length === 0 && !running && !attempts.some((a) => a.terminatedAt);
  // The same picture as the results table: an attempt that stands ended for a rule violation
  // outranks everything else the student has on record.
  const status = running
    ? 'IN_PROGRESS'
    : attempts.some((a) => a.terminatedAt)
      ? 'TERMINATED'
      : finished.length > 0
        ? finished.some((a) => a.needsManualGrading) ? 'NEEDS_GRADING' : 'GRADED'
        : excusedMissing
          ? 'EXCUSED'
          : 'NOT_STARTED';
  return {
    student: {
      id: student.id,
      name: fullName(student),
      firstName: student.firstName,
      lastName: student.lastName,
      studentNumber: student.studentProfile?.studentNumber ?? null,
    },
    enrollmentStatus,
    status,
    excused: excusal ? { at: excusal.createdAt, reason: excusal.reason, by: excusal.by ? fullName(excusal.by) : null } : null,
    attempt: latest ? attemptView(latest, now) : null,
  };
}

/**
 * The whole roster of one quiz, as the live dashboard draws it: the quiz's window, a class
 * summary, one row per enrolled student and the recent activity across all attempts.
 */
export async function liveSnapshot(quiz) {
  const now = new Date();
  const [enrollments, attempts, excusals] = await Promise.all([
    prisma.enrollment.findMany({
      where: { classId: quiz.classId, status: { in: ['ENROLLED', 'DROPPED'] } },
      select: {
        status: true,
        student: {
          select: {
            id: true, firstName: true, lastName: true,
            studentProfile: { select: { studentNumber: true } },
          },
        },
      },
      orderBy: [{ student: { lastName: 'asc' } }, { student: { firstName: 'asc' } }],
    }),
    prisma.quizAttempt.findMany({
      where: { quizId: quiz.id },
      include: { answers: { select: { response: true } } },
      orderBy: { attemptNumber: 'asc' },
    }),
    prisma.quizExcusal.findMany({ where: { quizId: quiz.id }, include: { by: { select: { firstName: true, lastName: true } } } }),
  ]);

  const excusedBy = new Map(excusals.map((e) => [e.studentId, e]));
  const byStudent = new Map();
  for (const a of attempts) {
    const list = byStudent.get(a.studentId) ?? [];
    list.push(a);
    byStudent.set(a.studentId, list);
  }
  const rows = enrollments.map((e) => studentRow({ student: e.student, enrollmentStatus: e.status, excusal: excusedBy.get(e.student.id) ?? null, attempts: byStudent.get(e.student.id) ?? [] }, now));

  // Activity feed: the attempts' event trail plus the moments of handing in, newest first.
  const attemptById = new Map(attempts.map((a) => [a.id, a]));
  const nameOf = new Map(enrollments.map((e) => [e.student.id, fullName(e.student)]));
  const events = await prisma.quizAttemptEvent.findMany({
    where: { attemptId: { in: attempts.map((a) => a.id) }, createdAt: { gte: new Date(now.getTime() - FEED_WINDOW_MS) } },
    orderBy: { createdAt: 'desc' },
    take: FEED_LIMIT,
    select: { attemptId: true, type: true, meta: true, createdAt: true },
  });
  const feed = events
    .filter((e) => attemptById.has(e.attemptId))
    .map((e) => ({
      at: e.createdAt,
      type: e.type,
      text: eventText(e),
      attemptId: e.attemptId,
      studentId: attemptById.get(e.attemptId).studentId,
      name: nameOf.get(attemptById.get(e.attemptId).studentId) ?? 'Unknown student',
    }));
  for (const a of attempts) {
    if (!a.submittedAt || a.submittedAt < new Date(now.getTime() - FEED_WINDOW_MS)) continue;
    feed.push({
      at: a.submittedAt,
      type: a.status === 'AUTO_SUBMITTED' ? 'AUTO_SUBMITTED' : 'SUBMITTED',
      text: a.status === 'AUTO_SUBMITTED' ? 'was handed in automatically (time ran out)' : 'handed in the quiz',
      attemptId: a.id,
      studentId: a.studentId,
      name: nameOf.get(a.studentId) ?? 'Unknown student',
    });
  }
  feed.sort((a, b) => b.at - a.at);

  const active = rows.filter((r) => r.status === 'IN_PROGRESS');
  const summary = {
    enrolled: rows.length,
    inProgress: active.length,
    online: active.filter((r) => r.attempt?.online).length,
    submitted: rows.filter((r) => r.attempt && FINISHED.includes(r.attempt.status)).length,
    needsGrading: rows.filter((r) => r.attempt?.needsManualGrading || r.status === 'NEEDS_GRADING').length,
    terminated: rows.filter((r) => r.status === 'TERMINATED').length,
    excused: rows.filter((r) => r.status === 'EXCUSED' || (r.excused && r.status === 'NOT_STARTED')).length,
    notStarted: rows.filter((r) => r.status === 'NOT_STARTED' && !r.excused).length,
    violations: rows.reduce((n, r) => n + (r.attempt?.violationCount ?? 0), 0),
    averageProgress: active.length > 0 ? round(active.reduce((n, r) => n + (r.attempt?.progress ?? 0), 0) / active.length, 3) : 0,
  };

  return {
    at: now,
    quiz: {
      id: quiz.id,
      title: quiz.title,
      kind: quiz.kind,
      status: quiz.status,
      availableFrom: quiz.availableFrom,
      availableUntil: quiz.availableUntil,
      timeLimitMinutes: quiz.timeLimitMinutes,
      strictMode: quiz.strictMode,
    },
    summary,
    students: rows,
    feed: feed.slice(0, FEED_LIMIT),
  };
}

/* -------------------------------------------------------------- broadcast */

const pendingBroadcast = new Map();

/**
 * Tell everyone watching this quiz's live dashboard that something changed. Debounced per quiz:
 * a burst of autosaves becomes one message. The payload is only a nudge — watchers ask for a
 * fresh snapshot over HTTP, so it stays correct even when several tabs watch the same quiz.
 */
export function quizLiveTouched(quizId, type = 'refresh') {
  if (!quizId || pendingBroadcast.has(quizId)) return;
  const timer = setTimeout(() => {
    pendingBroadcast.delete(quizId);
    emitToRoom(`quiz:${quizId}`, 'quiz:live', { quizId, type });
  }, 400);
  timer.unref?.();
  pendingBroadcast.set(quizId, timer);
}
