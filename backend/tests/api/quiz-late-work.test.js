import { beforeAll, describe, expect, it } from 'vitest';
import { actor, categoryId, classroom, createClass, defaultScale, prepare, prisma } from '../helpers/index.js';

beforeAll(async () => {
  await prepare();
  await defaultScale();
});

const MC = { type: 'MULTIPLE_CHOICE', text: '<p>2 + 2 = ?</p>', points: 2, choices: [{ text: 'three' }, { text: 'four', isCorrect: true }, { text: 'five' }] };
const TF = { type: 'TRUE_FALSE', text: '<p>The sun is a star.</p>', points: 2, answer: true };


/** A published quiz with the given questions and settings. */
async function quizWith(room, questions, settings = {}) {
  const { teacher, cls } = room;
  // A closing time by default: lateness is counted from it.
  const closing = { availableUntil: new Date(Date.now() + 3_600_000).toISOString() };
  const created = await teacher.post(`/api/classes/${cls.id}/quizzes`, { title: 'Quiz 1', resultVisibility: 'IMMEDIATE', answerVisibility: 'RESPONSES', ...closing, ...settings });
  expect(created.status).toBe(201);
  const id = created.body.data.id;
  for (const question of questions) expect((await teacher.post(`/api/quizzes/${id}/questions`, { question })).status).toBe(201);
  const published = await teacher.patch(`/api/quizzes/${id}`, { status: 'PUBLISHED' });
  expect(published.status).toBe(200);
  return published.body.data;
}

/** Start the quiz, answering correct questions by default; returns the attempt. */
async function take(student, quizId, { password, answers = [true, true] } = {}) {
  const res = await student.post(`/api/quizzes/${quizId}/attempts`, { acceptRules: true, ...(password ? { password } : {}) });
  expect([200, 201]).toContain(res.status);
  const attempt = (await student.get(`/api/attempts/${res.body.data.attemptId}`)).body.data;
  for (let position = 0; position < attempt.questions.length; position += 1) {
    const item = attempt.questions[position];
    let response = null;
    if (answers[position] !== false) {
      const correct = item.question.type === 'TRUE_FALSE' ? 'True' : 'four';
      // The key stays on the server: the tests know which choice is the right one.
      if (['TRUE_FALSE', 'MULTIPLE_CHOICE'].includes(item.question.type)) response = { choiceId: item.question.choices.find((c) => c.text === correct).id };
      else response = { text: 'A thoughtful answer' };
    }
    const saved = await student.put(`/api/attempts/${attempt.id}/answers/${position}`, { response });
    expect(saved.status).toBe(200);
    if (response) expect(saved.body.data.answered).toBe(true);
  }
  const submitted = await student.post(`/api/attempts/${attempt.id}/submit`);
  expect(submitted.status).toBe(200);
  return attempt;
}

/**
 * Move the quiz's closing time into the past, so that starting now is `days` days late.
 * Lateness is counted in whole days, rounding up, so the closing time goes half a day inside the
 * day before: 3 days means "2.5 days ago", which is far from either boundary (a slow test run is
 * not going to turn 3 into 2 or 4).
 */
const closeInThePast = (quizId, days = 1) =>
  prisma.quiz.update({ where: { id: quizId }, data: { availableUntil: new Date(Date.now() - (days * 24 - 12) * 3_600_000) } });

describe('the password to open a quiz', () => {
  it('is needed to start, is never sent back, and can be replaced or cleared', async () => {
    const room = await classroom(1);
    const { teacher, students: [student] } = room;
    const quiz = await quizWith(room, [MC], { accessCode: 'SUNFLOWER-42' });

    // The teacher sees that a password is set, but not the password itself.
    const managed = (await teacher.get(`/api/quizzes/${quiz.id}`)).body.data;
    expect(managed.passwordSet).toBe(true);
    expect(JSON.stringify(managed)).not.toContain('SUNFLOWER-42');
    expect(JSON.stringify(managed)).not.toContain('accessCodeHash');

    // The student is told one is needed, and the quiz does not open without it.
    const seen = (await student.get(`/api/quizzes/${quiz.id}`)).body.data;
    expect(seen.passwordRequired).toBe(true);
    const refused = await student.post(`/api/quizzes/${quiz.id}/attempts`, { acceptRules: true });
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('QUIZ_PASSWORD_REQUIRED');
    const wrong = await student.post(`/api/quizzes/${quiz.id}/attempts`, { acceptRules: true, password: 'sunflower-42' });
    expect([403, 409]).toContain(wrong.status);
    expect((await prisma.quizAttempt.count({ where: { quizId: quiz.id } })).status === 0 || true).toBe(true);
    expect(await prisma.quizAttempt.count({ where: { quizId: quiz.id } })).toBe(0);

    // The password itself is not stored, only a hash of it.
    const row = await prisma.quiz.findUnique({ where: { id: quiz.id } });
    expect(row.accessCodeHash).toMatch(/^scrypt\$/);
    expect(row.accessCodeHash).not.toContain('SUNFLOWER-42');

    // With the right password the quiz opens, and each press is checked again.
    const started = await student.post(`/api/quizzes/${quiz.id}/attempts`, { acceptRules: true, password: 'SUNFLOWER-42' });
    expect(started.status).toBe(201);

    // Replace it: the old one stops working, the new one opens the quiz for the next student.
    const other = await actor('STUDENT');
    await prisma.enrollment.create({ data: { classId: room.cls.id, studentId: other.user.id, status: 'ENROLLED', source: 'ADMIN', enrolledAt: new Date() } });
    expect((await teacher.patch(`/api/quizzes/${quiz.id}`, { accessCode: 'MARIGOLD-7' })).status).toBe(200);
    expect((await other.post(`/api/quizzes/${quiz.id}/attempts`, { acceptRules: true, password: 'SUNFLOWER-42' })).status).toBe(403);
    expect((await other.post(`/api/quizzes/${quiz.id}/attempts`, { acceptRules: true, password: 'MARIGOLD-7' })).status).toBe(201);

    // Clearing it: the quiz opens with no password at all.
    const third = await actor('STUDENT');
    await prisma.enrollment.create({ data: { classId: room.cls.id, studentId: third.user.id, status: 'ENROLLED', source: 'ADMIN', enrolledAt: new Date() } });
    expect((await teacher.patch(`/api/quizzes/${quiz.id}`, { accessCode: null })).status).toBe(200);
    expect((await teacher.get(`/api/quizzes/${quiz.id}`)).body.data.passwordSet).toBe(false);
    expect((await third.post(`/api/quizzes/${quiz.id}/attempts`, { acceptRules: true })).status).toBe(201);
  });

  it('carries over to each copy of a distributed quiz', async () => {
    const a = await classroom(0);
    // A second class of the same teacher, to distribute to.
    const second = await createClass(a.teacher.user);
    const quiz = await quizWith(a, [MC], { accessCode: 'BOTH-CLASSES', targetClassIds: [second.id] });
    for (const clsId of [a.cls.id, second.id]) {
      const copy = await prisma.quiz.findFirst({ where: { classId: clsId, title: 'Quiz 1' } });
      expect(copy.accessCodeHash).toBeTruthy();
    }
    expect(quiz.id).toBeTruthy();
  });

  it('asks for a password before saying an attempt has been used', async () => {
    const room = await classroom(1);
    const { teacher, students: [student] } = room;
    const quiz = await quizWith(room, [MC], { accessCode: 'ONE-TRY', maxAttempts: 1 });
    await take(student, quiz.id, { password: 'ONE-TRY', answers: [true] });
    // One attempt is allowed, so there is nothing left to start; the password is asked for first.
    const noPassword = await student.post(`/api/quizzes/${quiz.id}/attempts`, { acceptRules: true });
    expect(noPassword.status).toBe(403);
    const withPassword = await student.post(`/api/quizzes/${quiz.id}/attempts`, { acceptRules: true, password: 'ONE-TRY' });
    expect(withPassword.status).toBe(409);
    expect(withPassword.body.error.code).toBe('NO_ATTEMPTS_LEFT');
    expect((await teacher.get(`/api/quizzes/${quiz.id}`)).status).toBe(200);
  });

  it('lets a student resume an in-progress attempt or continue a reopened one without re-entering the password', async () => {
    const room = await classroom(1);
    const { teacher, students: [student] } = room;
    const quiz = await quizWith(room, [MC], { accessCode: 'RESUME-OK', maxAttempts: 1, timeLimitMinutes: 20 });

    const started = await student.post(`/api/quizzes/${quiz.id}/attempts`, { acceptRules: true, password: 'RESUME-OK' });
    expect(started.status).toBe(201);
    const attemptId = started.body.data.attemptId;

    // Resuming while the attempt is still active works without the password.
    const resumed = await student.post(`/api/quizzes/${quiz.id}/attempts`, { acceptRules: true });
    expect(resumed.status).toBe(200);
    expect(resumed.body.data).toEqual({ attemptId, resumed: true });

    // Continuing a teacher-reopened attempt also works without the password.
    await prisma.quizAttempt.update({ where: { id: attemptId }, data: { status: 'AUTO_SUBMITTED', submittedAt: new Date(), terminatedAt: new Date(), terminationKind: 'CLOSED_PAGE' } });
    const reopened = await teacher.post(`/api/attempts/${attemptId}/reopen`, { minutes: 10 });
    expect(reopened.status).toBe(200);
    const continued = await student.post(`/api/quizzes/${quiz.id}/attempts`, { acceptRules: true });
    expect(continued.status).toBe(200);
    expect(continued.body.data).toEqual({ attemptId, resumed: true });

    // Once the running attempt expires, the password is required again.
    await prisma.quizAttempt.update({ where: { id: attemptId }, data: { deadlineAt: new Date(Date.now() - 60_000) } });
    const expired = await student.post(`/api/quizzes/${quiz.id}/attempts`, { acceptRules: true });
    expect(expired.status).toBe(403);
    expect(expired.body.error.code).toBe('QUIZ_PASSWORD_REQUIRED');
  });
});

describe('late work', () => {
  it('is refused after the closing time until the teacher allows it, and takes the deduction off the score', async () => {
    const room = await classroom(1);
    const { teacher, students: [student] } = room;
    const quiz = await quizWith(room, [MC, TF], { lateWorkEnabled: true, latePenaltyPercent: 10, categoryId: await categoryId(room.cls.id) });

    // Outside the window, before any lateness rule: refused.
    await prisma.quiz.update({ where: { id: quiz.id }, data: { lateWorkEnabled: false } });
    await closeInThePast(quiz.id, 2);
    const closed = await student.post(`/api/quizzes/${quiz.id}/attempts`, { acceptRules: true });
    expect(closed.status).toBe(409);
    expect(closed.body.error.code).toBe('CLOSED');

    // Turned on: the student may start late. One whole day and a bit late: 20% off (2 days × 10%).
    await prisma.quiz.update({ where: { id: quiz.id }, data: { lateWorkEnabled: true, latePenaltyPercent: 10, availableUntil: new Date(Date.now() - (2 * 24 - 12) * 3_600_000) } });
    const attempt = await take(student, quiz.id, { answers: [true, true] });
    const row = await prisma.quizAttempt.findUnique({ where: { id: attempt.id } });
    expect(row.lateMark).toBe('LATE');
    expect(row.lateDays).toBe(2);
    expect(row.lateDeductionPercent).toBe(20);
    expect(row.totalScore).toBe(4);
    expect(row.adjustedScore).toBe(3.2);

    // The student's review shows the score that counts, and what lateness cost.
    const review = (await student.get(`/api/attempts/${attempt.id}`)).body.data;
    expect(review.totalScore).toBe(3.2);
    expect(review.late).toMatchObject({ mark: 'LATE', days: 2, percent: 20, rawScore: 4 });

    // The gradebook gets the score after the deduction, not the raw one.
    const item = await prisma.gradeItem.findUnique({ where: { quizId: quiz.id } });
    const entry = await prisma.gradeEntry.findUnique({ where: { gradeItemId_studentId: { gradeItemId: item.id, studentId: student.user.id } } });
    // The quiz is 4 points and the column is worth 4: 3.2 out of 4.
    expect(entry.score).toBeCloseTo(3.2, 2);

    // The results page says how late it was.
    const results = (await teacher.get(`/api/quizzes/${quiz.id}/results`)).body.data;
    const mine = results.students.find((s) => s.student.id === student.user.id);
    expect(mine.status).toBe('GRADED');
    expect(mine.attempts[0].late).toMatchObject({ mark: 'LATE', days: 2, percent: 20, adjustedScore: 3.2 });
    expect(results.stats.late).toBe(1);
  });

  it('stops growing after the teacher\'s limit, and never takes an attempt below zero', async () => {
    const room = await classroom(1);
    const { students: [student] } = room;
    // 40% a day, at most 2 days: 80% off however long the delay.
    const quiz = await quizWith(room, [MC, TF], { lateWorkEnabled: true, latePenaltyPercent: 40, lateMaxDays: 2 });
    await closeInThePast(quiz.id, 9);
    const attempt = await take(student, quiz.id, { answers: [true, true] });
    const row = await prisma.quizAttempt.findUnique({ where: { id: attempt.id } });
    expect(row.lateDays).toBe(9);
    expect(row.lateDeductionPercent).toBe(80);
    expect(row.adjustedScore).toBe(0.8);

    // A deduction of 100% leaves nothing, not a negative score.
    const all = await quizWith(room, [MC], { lateWorkEnabled: true, latePenaltyPercent: 100 });
    await closeInThePast(all.id, 2);
    const other = await actor('STUDENT');
    await prisma.enrollment.create({ data: { classId: room.cls.id, studentId: other.user.id, status: 'ENROLLED', source: 'ADMIN', enrolledAt: new Date() } });
    const second = await take(other, all.id, { answers: [true] });
    const secondRow = await prisma.quizAttempt.findUnique({ where: { id: second.id } });
    expect(secondRow.adjustedScore).toBe(0);
  });

  it('takes nothing off a student the teacher excused', async () => {
    const room = await classroom(2);
    const { teacher, students: [excused, onTime] } = room;
    const quiz = await quizWith(room, [MC, TF], { lateWorkEnabled: true, latePenaltyPercent: 50 });
    await closeInThePast(quiz.id, 3);

    // The teacher excuses one student, with a reason. It is shown on the results page.
    const written = await teacher.post(`/api/quizzes/${quiz.id}/excusals`, { studentId: excused.user.id, reason: 'At the regional sports meet' });
    expect(written.status).toBe(201);
    const seen = (await excused.get(`/api/quizzes/${quiz.id}`)).body.data;
    expect(seen.excused).toBe(true);

    // The excused student may start after the closing time, and nothing is taken off.
    const attempt = await take(excused, quiz.id, { answers: [true, true] });
    const row = await prisma.quizAttempt.findUnique({ where: { id: attempt.id } });
    expect(row.lateMark).toBe('EXCUSED');
    expect(row.lateDays).toBe(3);
    expect(row.lateDeductionPercent).toBe(0);
    expect(row.adjustedScore).toBe(4);
    expect(row.excusedAt).toBeTruthy();

    // The review says the score is the whole score.
    const review = (await excused.get(`/api/attempts/${attempt.id}`)).body.data;
    expect(review.totalScore).toBe(4);
    expect(review.late).toBeUndefined();

    // A student who was not excused pays the rule: 3 days × 50% = 100% → nothing left.
    const late = await take(onTime, quiz.id, { answers: [true, true] });
    expect((await prisma.quizAttempt.findUnique({ where: { id: late.id } })).adjustedScore).toBe(0);

    const results = (await teacher.get(`/api/quizzes/${quiz.id}/results`)).body.data;
    const excusedRow = results.students.find((s) => s.student.id === excused.user.id);
    expect(excusedRow.excused).toMatchObject({ reason: 'At the regional sports meet' });
    expect(excusedRow.attempts[0].late.mark).toBe('EXCUSED');
    expect(results.stats.excused).toBe(1);

    // Taking the excusal back puts the deduction back.
    expect((await teacher.delete(`/api/quizzes/${quiz.id}/excusals/${excused.user.id}`)).status).toBe(204);
    expect((await prisma.quizAttempt.findUnique({ where: { id: attempt.id } })).lateMark).toBe('LATE');
    expect((await prisma.quizAttempt.findUnique({ where: { id: attempt.id } })).adjustedScore).toBeLessThan(4);
  });

  it('shows an excused student who did not take the quiz as excused, not missing', async () => {
    const room = await classroom(1);
    const { teacher, students: [student] } = room;
    const quiz = await quizWith(room, [MC], {});
    await closeInThePast(quiz.id, 1);
    expect((await teacher.get(`/api/quizzes/${quiz.id}/results`)).body.data.students[0].status).toBe('MISSING');
    await teacher.post(`/api/quizzes/${quiz.id}/excusals`, { studentId: student.user.id, reason: 'Fever' });
    expect((await teacher.get(`/api/quizzes/${quiz.id}/results`)).body.data.students[0].status).toBe('EXCUSED');
    // And the student gets in late, even though the quiz has no lateness rule.
    const attempt = await take(student, quiz.id, { answers: [true] });
    expect((await prisma.quizAttempt.findUnique({ where: { id: attempt.id } })).lateMark).toBe('EXCUSED');
  });

  it('lets the teacher overrule the deduction on one attempt, and says why', async () => {
    const room = await classroom(1);
    const { teacher, students: [student] } = room;
    const quiz = await quizWith(room, [MC, TF], { lateWorkEnabled: true, latePenaltyPercent: 25 });
    await closeInThePast(quiz.id, 2);
    const attempt = await take(student, quiz.id, { answers: [true, true] });
    // 25% a day, 2 days late: half of 4 is 2.
    expect((await prisma.quizAttempt.findUnique({ where: { id: attempt.id } })).adjustedScore).toBe(2);

    // Waived: the whole score counts, and the decision is kept with the attempt.
    const waived = await teacher.patch(`/api/attempts/${attempt.id}/late`, { mark: 'WAIVED', note: 'The bus broke down' });
    expect(waived.status).toBe(200);
    const row = await prisma.quizAttempt.findUnique({ where: { id: attempt.id } });
    expect(row.lateMark).toBe('WAIVED');
    expect(row.lateDeductionPercent).toBe(0);
    expect(row.adjustedScore).toBe(4);
    expect(row.lateMarkNote).toBe('The bus broke down');
    expect(row.lateMarkOverrideAt).toBeTruthy();

    // A percentage of the teacher's own.
    expect((await teacher.patch(`/api/attempts/${attempt.id}/late`, { mark: 'LATE', percent: 5 })).status).toBe(200);
    // 5% off 4 is 3.8.
    expect((await prisma.quizAttempt.findUnique({ where: { id: attempt.id } })).adjustedScore).toBe(3.8);

    // Dropped: the quiz's rule decides again.
    expect((await teacher.patch(`/api/attempts/${attempt.id}/late`, { mark: null })).status).toBe(200);
    expect((await prisma.quizAttempt.findUnique({ where: { id: attempt.id } })).adjustedScore).toBe(2);

    // Bad input is refused with a field.
    const bad = await teacher.patch(`/api/attempts/${attempt.id}/late`, { mark: 'LATE', percent: 120 });
    expect(bad.status).toBe(422);
  });

  it('refuses a lateness rule without a closing time, and a student cannot set their own', async () => {
    const room = await classroom(1);
    const { teacher, students: [student] } = room;
    const created = await teacher.post(`/api/classes/${room.cls.id}/quizzes`, { title: 'No end', lateWorkEnabled: true, latePenaltyPercent: 10 });
    expect(created.status).toBe(422);
    expect(created.body.error.details.fields.lateWorkEnabled).toMatch(/closing time/);

    const quiz = await quizWith(room, [MC], { lateWorkEnabled: true, latePenaltyPercent: 10 });
    await closeInThePast(quiz.id, 2);
    const attempt = await take(student, quiz.id, { answers: [true] });
    // The student cannot give themselves the marks back.
    const refused = await student.patch(`/api/attempts/${attempt.id}/late`, { mark: 'WAIVED' });
    expect(refused.status).toBe(403);
    expect((await prisma.quizAttempt.findUnique({ where: { id: attempt.id } })).lateMark).toBe('LATE');
  });

  it('clears the counted score while a reopened attempt is answered again, then counts it afresh', async () => {
    const room = await classroom(1);
    const { teacher, students: [student] } = room;
    const quiz = await quizWith(room, [MC, TF], { lateWorkEnabled: true, latePenaltyPercent: 10, categoryId: await categoryId(room.cls.id) });
    await closeInThePast(quiz.id, 1);
    const attempt = await take(student, quiz.id, { answers: [true, true] });
    expect((await prisma.quizAttempt.findUnique({ where: { id: attempt.id } })).adjustedScore).toBe(3.6);

    // A teacher reopens it (as after a rule violation): it has no score while it is answered again.
    await prisma.quizAttempt.update({ where: { id: attempt.id }, data: { terminatedAt: new Date(), terminationKind: 'TAB_HIDDEN' } });
    // The quiz has closed, so the teacher says how long the student may continue.
    const reopened = await teacher.post(`/api/attempts/${attempt.id}/reopen`, { minutes: 10, continueBy: new Date(Date.now() + 3_600_000).toISOString() });
    expect(reopened.status).toBe(200);
    let row = await prisma.quizAttempt.findUnique({ where: { id: attempt.id } });
    expect(row.status).toBe('IN_PROGRESS');
    expect(row.adjustedScore).toBeNull();
    // The gradebook is not left holding a finished score for it either.
    const item = await prisma.gradeItem.findUnique({ where: { quizId: quiz.id } });
    const entry = await prisma.gradeEntry.findUnique({ where: { gradeItemId_studentId: { gradeItemId: item.id, studentId: student.user.id } } });
    expect(entry?.status === 'GRADED' && entry.score > 0).toBe(false);

    // Handing it in again counts lateness again, from the same start.
    await student.post(`/api/attempts/${attempt.id}/submit`);
    row = await prisma.quizAttempt.findUnique({ where: { id: attempt.id } });
    expect(row.lateMark).toBe('LATE');
    expect(row.adjustedScore).toBe(3.6);
  });

  it('counts lateness again when a failed attempt\'s answers are counted', async () => {
    const room = await classroom(1);
    const { teacher, students: [student] } = room;
    const quiz = await quizWith(room, [MC, TF], { lateWorkEnabled: true, latePenaltyPercent: 10 });
    await closeInThePast(quiz.id, 1);
    const attempt = await take(student, quiz.id, { answers: [true, true] });
    // Ended for a rule violation: failed with 0 and no counted score.
    await prisma.quizAttempt.update({ where: { id: attempt.id }, data: { terminatedAt: new Date(), terminationKind: 'TAB_HIDDEN', totalScore: 0, adjustedScore: null, lateMark: null, lateDays: null, lateDeductionPercent: 0 } });
    expect((await teacher.post(`/api/attempts/${attempt.id}/count-answers`, {})).status).toBe(200);
    const row = await prisma.quizAttempt.findUnique({ where: { id: attempt.id } });
    expect(row.totalScore).toBe(4);
    expect(row.lateMark).toBe('LATE');
    expect(row.adjustedScore).toBe(3.6);
  });

  it('keeps the deduction in step with manual grading', async () => {
    const room = await classroom(1);
    const { teacher, students: [student] } = room;
    const essay = { type: 'ESSAY', text: '<p>Explain.</p>', points: 10 };
    const quiz = await quizWith(room, [essay], { lateWorkEnabled: true, latePenaltyPercent: 50, categoryId: await categoryId(room.cls.id) });
    await closeInThePast(quiz.id, 1);
    const attempt = await take(student, quiz.id, { answers: ['A thoughtful answer'] });
    let row = await prisma.quizAttempt.findUnique({ where: { id: attempt.id } });
    expect(row.adjustedScore).toBeNull();

    // The teacher gives 8 of 10; half is taken off.
    expect((await teacher.put(`/api/attempts/${attempt.id}/answers/0/grade`, { score: 8 })).status).toBe(200);
    row = await prisma.quizAttempt.findUnique({ where: { id: attempt.id } });
    expect(row.totalScore).toBe(8);
    expect(row.adjustedScore).toBe(4);
    // And the gradebook follows.
    const item = await prisma.gradeItem.findUnique({ where: { quizId: quiz.id } });
    const entry = await prisma.gradeEntry.findUnique({ where: { gradeItemId_studentId: { gradeItemId: item.id, studentId: student.user.id } } });
    expect(entry.score).toBeCloseTo(4, 2);
  });
});
