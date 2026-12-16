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
import { violationText, secondsLeftWhenEnded } from './rules.js';

/** A student counts as "active on the page" while a sign of life is younger than this (pairs with the 25 s heartbeat). */
export const ONLINE_WINDOW_MS = 60_000;

/** The most recent activity entries carried on a quiz snapshot. */
const FEED_LIMIT = 60;

const FINISHED = ['SUBMITTED', 'AUTO_SUBMITTED', 'GRADED'];

const EVENT_TEXT = {
  STARTED: 'started the quiz',
  RESUMED: 'resumed the quiz',
  CONTINUED: 'continued after the teacher reopened the attempt',
  SUBMITTED: 'handed in the quiz',
  AUTO_SUBMITTED: 'was handed in automatically (time ran out)',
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

/** Seconds left on the student's own running clock; null when untimed, ended, or reopened and waiting to continue. */
export function secondsLeft(attempt, now = new Date()) {
  if (!attempt || !attempt.deadlineAt || attempt.status !== 'IN_PROGRESS' || attempt.resumeSeconds !== null) return null;
  return Math.max(0, Math.round((attempt.deadlineAt.getTime() - now.getTime()) / 1000));
}

/** The most recent sign of life of an attempt: start, save, page open, or active heartbeat. */
export function lastSeenAt(attempt) {
  // Ignore updatedAt while away, waiting after a reopen, or from the reopen write itself.
  const updatedActive = !attempt.awaySince
    && attempt.resumeSeconds === null
    && Boolean(attempt.updatedAt)
    && (!attempt.reopenedAt || new Date(attempt.updatedAt).getTime() > new Date(attempt.reopenedAt).getTime());
  const times = [
    attempt.startedAt,
    attempt.lastSavedAt,
    attempt.pageOpenedAt,
    updatedActive ? attempt.updatedAt : null,
  ].filter(Boolean);
  return new Date(Math.max(...times.map((t) => new Date(t).getTime())));
}

/** Live clock and presence fields shared by the results table and the live snapshot endpoint. */
export function attemptPresence(attempt, now = new Date()) {
  const seen = lastSeenAt(attempt);
  const waiting = attempt.status === 'IN_PROGRESS' && attempt.resumeSeconds !== null;
  const away = Boolean(attempt.awaySince);
  const online = attempt.status === 'IN_PROGRESS' && !waiting && !away && now.getTime() - seen.getTime() < ONLINE_WINDOW_MS;
  return {
    secondsLeft: secondsLeft(attempt, now),
    lastSeenAt: seen,
    lastSeenAgo: Math.max(0, Math.round((now.getTime() - seen.getTime()) / 1000)),
    online,
    away,
  };
}

/** Recent activity across the given quiz attempts, newest first, without duplicating submissions. */
export async function buildActivityFeed(attempts, nameOf, { limit = FEED_LIMIT } = {}) {
  if (attempts.length === 0) return [];
  const attemptById = new Map(attempts.map((a) => [a.id, a]));
  const events = await prisma.quizAttemptEvent.findMany({
    where: { attemptId: { in: attempts.map((a) => a.id) } },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: { attemptId: true, type: true, meta: true, createdAt: true },
  });
  const submittedLogged = new Set();
  const feed = [];
  for (const e of events) {
    const attempt = attemptById.get(e.attemptId);
    if (!attempt) continue;
    if (e.type === 'SUBMITTED' || e.type === 'AUTO_SUBMITTED') submittedLogged.add(e.attemptId);
    feed.push({
      at: e.createdAt,
      type: e.type,
      text: eventText(e),
      attemptId: e.attemptId,
      studentId: attempt.studentId,
      name: nameOf.get(attempt.studentId) ?? 'Unknown student',
    });
  }
  // Fallback only for older attempts submitted without a matching SUBMITTED/AUTO_SUBMITTED event;
  // attempts ended for a rule violation already have a VIOLATION (attempt ended) event.
  const oldest = events.length >= limit ? events.at(-1).createdAt : null;
  for (const a of attempts) {
    if (!a.submittedAt || a.terminatedAt || submittedLogged.has(a.id)) continue;
    if (oldest && a.submittedAt < oldest) continue;
    const type = a.status === 'AUTO_SUBMITTED' ? 'AUTO_SUBMITTED' : 'SUBMITTED';
    feed.push({
      at: a.submittedAt,
      type,
      text: EVENT_TEXT[type],
      attemptId: a.id,
      studentId: a.studentId,
      name: nameOf.get(a.studentId) ?? 'Unknown student',
    });
  }
  feed.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  return feed.slice(0, limit);
}

function attemptView(attempt, now) {
  const answered = attempt.answers.filter((a) => isAnswered(a.response)).length;
  const total = attempt.answers.length;
  return {
    id: attempt.id,
    attemptNumber: attempt.attemptNumber,
    status: attempt.status,
    startedAt: attempt.startedAt,
    submittedAt: attempt.submittedAt,
    deadlineAt: attempt.deadlineAt,
    answered,
    total,
    progress: total > 0 ? answered / total : 0,
    ...attemptPresence(attempt, now),
    violationCount: attempt.violationCount,
    terminated: attempt.terminatedAt
      ? { at: attempt.terminatedAt, kind: attempt.terminationKind, text: violationText(attempt.terminationKind), secondsLeft: secondsLeftWhenEnded(attempt) }
      : null,
    reopened: attempt.reopenedAt
      ? { at: attempt.reopenedAt, waiting: attempt.status === 'IN_PROGRESS' && attempt.resumeSeconds !== null, resumeSeconds: attempt.resumeSeconds }
      : null,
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
      avatarFileId: student.avatarFileId ?? null,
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
            id: true, firstName: true, lastName: true, avatarFileId: true,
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

  const nameOf = new Map(enrollments.map((e) => [e.student.id, fullName(e.student)]));
  const feed = await buildActivityFeed(attempts, nameOf);

  const active = rows.filter((r) => r.status === 'IN_PROGRESS');
  const summary = {
    enrolled: rows.length,
    inProgress: active.length,
    online: active.filter((r) => r.attempt?.online).length,
    submitted: rows.filter((r) => (byStudent.get(r.student.id) ?? []).some((a) => FINISHED.includes(a.status))).length,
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
    feed,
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
