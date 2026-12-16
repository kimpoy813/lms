// The live monitor of a quiz: the roster snapshot the teacher's dashboard draws (progress, own
// clock, presence, rule violations, activity feed), modelled on the live exam roster of
// kimpoy813/rvamidexam.
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../src/db/prisma.js';
import { classroom, prepare } from '../helpers/index.js';

beforeAll(async () => {
  await prepare();
});

const MC = { type: 'MULTIPLE_CHOICE', text: '<p>2 + 2 = ?</p>', points: 2, choices: [{ text: 'three' }, { text: 'four', isCorrect: true }, { text: 'five' }] };
const TF = { type: 'TRUE_FALSE', text: '<p>The sun is a star.</p>', points: 2, answer: true };

async function quizWith(room, questions, settings = {}) {
  const { teacher, cls } = room;
  const created = await teacher.post(`/api/classes/${cls.id}/quizzes`, { title: 'Live quiz', resultVisibility: 'IMMEDIATE', answerVisibility: 'RESPONSES', ...settings });
  expect(created.status).toBe(201);
  const id = created.body.data.id;
  for (const question of questions) expect((await teacher.post(`/api/quizzes/${id}/questions`, { question })).status).toBe(201);
  const published = await teacher.patch(`/api/quizzes/${id}`, { status: 'PUBLISHED' });
  expect(published.status).toBe(200);
  return published.body.data;
}

const start = async (student, quizId) => {
  const res = await student.post(`/api/quizzes/${quizId}/attempts`, { acceptRules: true });
  expect([200, 201]).toContain(res.status);
  return (await student.get(`/api/attempts/${res.body.data.attemptId}`)).body.data;
};

describe('the live monitor of a quiz', () => {
  it('shows who is writing, how far along they are and who has not started', async () => {
    const room = await classroom(2);
    const { teacher, students } = room;
    const quiz = await quizWith(room, [MC, TF]);

    const attempt = await start(students[0], quiz.id);
    const choice = attempt.questions[0].question.choices.find((c) => c.text === 'four').id;
    expect((await students[0].put(`/api/attempts/${attempt.id}/answers/0`, { response: { choiceId: choice } })).status).toBe(200);

    const live = await teacher.get(`/api/quizzes/${quiz.id}/live`);
    expect(live.status).toBe(200);
    const { summary, students: rows, feed, quiz: info } = live.body.data;
    expect(info).toMatchObject({ id: quiz.id, title: 'Live quiz' });
    expect(summary).toMatchObject({ enrolled: 2, inProgress: 1, notStarted: 1, submitted: 0, terminated: 0, violations: 0 });

    const writer = rows.find((r) => r.student.id === students[0].user.id);
    const idle = rows.find((r) => r.student.id === students[1].user.id);
    expect(writer.status).toBe('IN_PROGRESS');
    expect(writer.attempt).toMatchObject({ answered: 1, total: 2, online: true, violationCount: 0 });
    expect(writer.attempt.progress).toBeCloseTo(0.5, 2);
    expect(writer.attempt.secondsLeft).toBeNull(); // no time limit on this quiz
    expect(idle.status).toBe('NOT_STARTED');
    expect(idle.attempt).toBeNull();

    // The feed tells the story in words.
    expect(feed.some((f) => f.type === 'STARTED' && f.studentId === students[0].user.id)).toBe(true);
  });

  it('marks a student handed in, and counts rule violations against the attempt', async () => {
    const room = await classroom(1);
    const { teacher, students } = room;
    const quiz = await quizWith(room, [MC], { violationWarnings: 2 });
    const attempt = await start(students[0], quiz.id);

    // A warned violation leaves the attempt writing; the monitor shows it at once.
    await expect(students[0].post(`/api/attempts/${attempt.id}/violations`, { kind: 'LEFT_PAGE' })).resolves.toMatchObject({ status: 200 });
    const afterViolation = await teacher.get(`/api/quizzes/${quiz.id}/live`);
    const flagged = afterViolation.body.data.students.find((r) => r.student.id === students[0].user.id);
    expect(flagged.attempt.violationCount).toBe(1);
    expect(afterViolation.body.data.summary.violations).toBe(1);
    expect(afterViolation.body.data.feed.some((f) => f.type === 'VIOLATION')).toBe(true);

    expect((await students[0].post(`/api/attempts/${attempt.id}/submit`)).status).toBe(200);
    const afterSubmit = await teacher.get(`/api/quizzes/${quiz.id}/live`);
    const row = afterSubmit.body.data.students.find((r) => r.student.id === students[0].user.id);
    expect(row.attempt.status).toBe('SUBMITTED');
    expect(row.attempt.secondsLeft).toBeNull();
    expect(afterSubmit.body.data.summary).toMatchObject({ inProgress: 0, submitted: 1 });
    expect(afterSubmit.body.data.feed.some((f) => f.type === 'SUBMITTED' && f.text.includes('handed in'))).toBe(true);
  });

  it('shows an attempt ended for a rule violation, with the event that ended it', async () => {
    const room = await classroom(1);
    const { teacher, students } = room;
    const quiz = await quizWith(room, [MC]); // strict rules, no warnings: the first violation ends it
    const attempt = await start(students[0], quiz.id);

    const outcome = (await students[0].post(`/api/attempts/${attempt.id}/violations`, { kind: 'COPY' })).body.data;
    expect(outcome.outcome).toBe('TERMINATED');
    const live = await teacher.get(`/api/quizzes/${quiz.id}/live`);
    const row = live.body.data.students.find((r) => r.student.id === students[0].user.id);
    expect(row.status).toBe('TERMINATED');
    expect(row.attempt.terminated).toMatchObject({ kind: 'COPY' });
    expect(live.body.data.summary.terminated).toBe(1);
    expect(live.body.data.feed.some((f) => f.type === 'VIOLATION' && f.text.includes('attempt ended'))).toBe(true);
  });

  it('counts the clock of a timed attempt and keeps students out', async () => {
    const room = await classroom(1);
    const { teacher, students } = room;
    const quiz = await quizWith(room, [MC], { timeLimitMinutes: 10 });
    await start(students[0], quiz.id);

    const live = await teacher.get(`/api/quizzes/${quiz.id}/live`);
    const seconds = live.body.data.students[0].attempt.secondsLeft;
    expect(seconds).toBeGreaterThan(9 * 60 - 5);
    expect(seconds).toBeLessThanOrEqual(10 * 60);

    // Only the class teacher (or an administrator) may watch.
    expect((await students[0].get(`/api/quizzes/${quiz.id}/live`)).status).toBe(403);
    expect((await teacher.get(`/api/quizzes/does-not-exist/live`)).status).toBe(404);
  });

  it('serves live presence, progress, feed, and terminated remaining time on the unified /results endpoint', async () => {
    const room = await classroom(3);
    const { teacher, students } = room;
    const quiz = await quizWith(room, [MC, TF], { timeLimitMinutes: 20 });

    const a0 = await start(students[0], quiz.id);
    const choice = a0.questions[0].question.choices.find((c) => c.text === 'four').id;
    expect((await students[0].put(`/api/attempts/${a0.id}/answers/0`, { response: { choiceId: choice } })).status).toBe(200);

    const a1 = await start(students[1], quiz.id);
    expect((await students[1].post(`/api/attempts/${a1.id}/violations`, { kind: 'COPY' })).status).toBe(200);

    const res = await teacher.get(`/api/quizzes/${quiz.id}/results`);
    expect(res.status).toBe(200);
    const { at, stats, students: rows, feed } = res.body.data;
    expect(new Date(at).toString()).not.toBe('Invalid Date');
    expect(stats).toMatchObject({ enrolled: 3, inProgress: 1, online: 1, notStarted: 1, missing: 0, violations: 1, submitted: 1 });
    expect(stats.averageProgress).toBeCloseTo(0.5, 2);

    const writer = rows.find((r) => r.student.id === students[0].user.id);
    expect(writer.student).toHaveProperty('avatarFileId');
    expect(writer.attempts[0]).toMatchObject({ online: true, away: false, progress: { answered: 1, total: 2 } });
    expect(writer.attempts[0].secondsLeft).toBeGreaterThan(19 * 60);

    const ended = rows.find((r) => r.student.id === students[1].user.id);
    expect(ended.attempts[0].terminated.secondsLeft).toBeGreaterThan(19 * 60);

    // Terminated attempts are not duplicated as SUBMITTED in the activity feed.
    expect(feed.filter((f) => f.attemptId === a1.id && f.type === 'SUBMITTED')).toHaveLength(0);
    expect(feed.some((f) => f.attemptId === a1.id && f.type === 'VIOLATION' && f.text.includes('attempt ended'))).toBe(true);
  });

  it('updates presence via heartbeat without altering lastSavedAt, lets away override online, and protects strict awaySince', async () => {
    const room = await classroom(2);
    const { teacher, students } = room;
    const relaxedQuiz = await quizWith(room, [MC], { strictMode: false });
    const attempt = await start(students[0], relaxedQuiz.id);

    // Another student cannot heartbeat this attempt.
    expect((await students[1].post(`/api/attempts/${attempt.id}/heartbeat`)).status).toBe(404);

    // Age timestamps past the 60 s online window.
    const rowOf = (res, user = students[0].user) => res.body.data.students.find((r) => r.student.id === user.id);
    const stale = new Date(Date.now() - 3 * 60_000);
    await prisma.quizAttempt.update({ where: { id: attempt.id }, data: { startedAt: stale, pageOpenedAt: stale, updatedAt: stale } });
    let results = await teacher.get(`/api/quizzes/${relaxedQuiz.id}/results`);
    expect(rowOf(results).attempts[0]).toMatchObject({ online: false, lastSavedAt: null });

    // Heartbeat restores online without faking an answer save.
    expect((await students[0].post(`/api/attempts/${attempt.id}/heartbeat`)).body.data.status).toBe('IN_PROGRESS');
    results = await teacher.get(`/api/quizzes/${relaxedQuiz.id}/results`);
    expect(rowOf(results).attempts[0]).toMatchObject({ online: true, away: false, lastSavedAt: null });

    // Relaxed TAB_HIDDEN marks away=true and online=false even with a fresh updatedAt.
    expect((await students[0].post(`/api/attempts/${attempt.id}/events`, { type: 'TAB_HIDDEN' })).status).toBe(204);
    results = await teacher.get(`/api/quizzes/${relaxedQuiz.id}/results`);
    expect(rowOf(results).attempts[0]).toMatchObject({ online: false, away: true });

    // Heartbeat on a relaxed attempt restores active presence; after submit it reports SUBMITTED.
    expect((await students[0].post(`/api/attempts/${attempt.id}/heartbeat`)).status).toBe(200);
    results = await teacher.get(`/api/quizzes/${relaxedQuiz.id}/results`);
    expect(rowOf(results).attempts[0]).toMatchObject({ online: true, away: false });
    expect((await students[0].post(`/api/attempts/${attempt.id}/submit`)).status).toBe(200);
    expect((await students[0].post(`/api/attempts/${attempt.id}/heartbeat`)).body.data.status).toBe('SUBMITTED');

    // Submitting produces only a single SUBMITTED feed entry.
    results = await teacher.get(`/api/quizzes/${relaxedQuiz.id}/results`);
    expect(results.body.data.feed.filter((f) => f.attemptId === attempt.id && f.type === 'SUBMITTED')).toHaveLength(1);

    // Under strict rules, heartbeat must NOT clear awaySince.
    const strictQuiz = await quizWith(room, [MC], { strictMode: true, violationWarnings: 2 });
    const strictAttempt = await start(students[0], strictQuiz.id);
    await prisma.quizAttempt.update({ where: { id: strictAttempt.id }, data: { awaySince: new Date() } });
    expect((await students[0].post(`/api/attempts/${strictAttempt.id}/heartbeat`)).status).toBe(200);
    const strictResults = await teacher.get(`/api/quizzes/${strictQuiz.id}/results`);
    expect(rowOf(strictResults).attempts[0]).toMatchObject({ away: true, online: false });
  });

  it('reports null secondsLeft while a reopened attempt waits to continue, and labels EXCUSED in CSV export', async () => {
    const room = await classroom(2);
    const { teacher, students } = room;
    const quiz = await quizWith(room, [MC], { timeLimitMinutes: 15 });
    const attempt = await start(students[0], quiz.id);

    expect((await students[0].post(`/api/attempts/${attempt.id}/violations`, { kind: 'COPY' })).status).toBe(200);
    expect((await teacher.post(`/api/attempts/${attempt.id}/reopen`, { minutes: 10 })).status).toBe(200);
    expect((await teacher.post(`/api/quizzes/${quiz.id}/excusals`, { studentId: students[1].user.id, reason: 'Medical' })).status).toBe(201);

    const results = await teacher.get(`/api/quizzes/${quiz.id}/results`);
    const reopenedRow = results.body.data.students.find((r) => r.student.id === students[0].user.id);
    expect(reopenedRow.attempts[0]).toMatchObject({
      secondsLeft: null,
      online: false,
      reopened: { waiting: true, resumeSeconds: 600 },
    });

    const csv = await teacher.get(`/api/quizzes/${quiz.id}/export?format=csv`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('Excused');
  });
});
