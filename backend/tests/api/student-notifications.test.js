// Everything that changes a student's work should reach them: a lesson that goes live, quiz or
// assignment dates that move, and a nudge the day before something opens — not only reminders
// as things close.
import { beforeAll, describe, expect, it } from 'vitest';
import { sendOpeningReminders } from '../../src/jobs/publishing.js';
import { actor, classroom, createClass, enroll, minutesFromNow, prepare, prisma } from '../helpers/index.js';

beforeAll(async () => {
  await prepare();
});

const iso = (m) => minutesFromNow(m).toISOString();
const MC = { type: 'MULTIPLE_CHOICE', text: '<p>2 + 2 = ?</p>', points: 2, choices: [{ text: 'three' }, { text: 'four', isCorrect: true }] };

const lessonIn = (teacher, modId, body = {}) => teacher.post(`/api/modules/${modId}/lessons`, { title: 'Photosynthesis', contentHtml: '<p>How plants eat.</p>', ...body });

describe('students are notified about new lessons', () => {
  it('announces a lesson that goes live in a module the class can already see', async () => {
    const { teacher, cls, students } = await classroom(1);
    const mod = (await teacher.post(`/api/classes/${cls.id}/modules`, { title: 'Biology', status: 'PUBLISHED' })).body.data;

    // A draft lesson stays between the teacher and the draft.
    const draft = await lessonIn(teacher, mod.id, { title: 'Cells', status: 'DRAFT' });
    expect(draft.status).toBe(201);
    expect(await prisma.notification.count({ where: { userId: students[0].user.id, type: 'lesson.published' } })).toBe(0);

    // Publishing the draft announces it.
    expect((await teacher.patch(`/api/lessons/${draft.body.data.id}`, { status: 'PUBLISHED' })).status).toBe(200);
    expect(await prisma.notification.count({ where: { userId: students[0].user.id, type: 'lesson.published' } })).toBe(1);

    // A lesson created already-published announces itself at once.
    expect((await lessonIn(teacher, mod.id, { title: 'Tissues', status: 'PUBLISHED' })).status).toBe(201);
    const rows = await prisma.notification.findMany({ where: { userId: students[0].user.id, type: 'lesson.published' }, orderBy: { createdAt: 'asc' } });
    expect(rows).toHaveLength(2);
    expect(rows[0].title).toContain('Cells');
    expect(rows[1].title).toContain('Tissues');
    expect(rows[1].body).toContain('"Biology"');
    expect(rows[1].link).toBe(`/classes/${cls.id}/modules/${mod.id}`);
  });

  it('does not double-announce a lesson copied into a module that announces itself', async () => {
    const { teacher, cls, students } = await classroom(1);
    const otherCls = await createClass(teacher.user);
    const otherStudent = await actor('STUDENT');
    await enroll(otherCls, otherStudent.user);
    const mod = (await teacher.post(`/api/classes/${cls.id}/modules`, { title: 'Physics', status: 'PUBLISHED' })).body.data;

    // The copy lands in a module created for it: that module's announcement is the one notice.
    expect((await lessonIn(teacher, mod.id, { title: 'Motion', status: 'PUBLISHED', targetClassIds: [otherCls.id] })).status).toBe(201);
    expect(await prisma.notification.count({ where: { userId: students[0].user.id, type: 'lesson.published' } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: otherStudent.user.id, type: 'module.published' } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: otherStudent.user.id, type: 'lesson.published' } })).toBe(0);
  });

  it('says nothing while the module itself is still a draft', async () => {
    const { teacher, cls, students } = await classroom(1);
    const mod = (await teacher.post(`/api/classes/${cls.id}/modules`, { title: 'Chemistry', status: 'DRAFT' })).body.data;
    expect((await lessonIn(teacher, mod.id, { title: 'Atoms', status: 'PUBLISHED' })).status).toBe(201);
    expect(await prisma.notification.count({ where: { userId: students[0].user.id, type: 'lesson.published' } })).toBe(0);
  });
});

describe('students are notified when dates move', () => {
  it('tells the class about a new window or time limit on a published quiz', async () => {
    const { teacher, cls, students } = await classroom(1);
    const created = await teacher.post(`/api/classes/${cls.id}/quizzes`, { title: 'Recitation quiz', timeLimitMinutes: 45, availableFrom: iso(60 * 2), availableUntil: iso(60 * 24 * 7) });
    expect(created.status).toBe(201);
    const id = created.body.data.id;
    expect((await teacher.post(`/api/quizzes/${id}/questions`, { question: MC })).status).toBe(201);
    expect((await teacher.patch(`/api/quizzes/${id}`, { status: 'PUBLISHED' })).status).toBe(200);

    // The announcement names the window and the time limit.
    const [published] = await prisma.notification.findMany({ where: { userId: students[0].user.id, type: 'quiz.published' } });
    expect(published.body).toContain('45 min');
    expect(published.body).toContain('Opens');
    expect(await prisma.notification.count({ where: { userId: students[0].user.id, type: 'quiz.updated' } })).toBe(0);

    // A new closing date is news; so is a new time limit.
    expect((await teacher.patch(`/api/quizzes/${id}`, { availableUntil: iso(60 * 24 * 10) })).status).toBe(200);
    expect((await teacher.patch(`/api/quizzes/${id}`, { timeLimitMinutes: 30 })).status).toBe(200);
    expect(await prisma.notification.count({ where: { userId: students[0].user.id, type: 'quiz.updated' } })).toBe(2);

    // A retitled quiz is not.
    expect((await teacher.patch(`/api/quizzes/${id}`, { title: 'Recitation quiz (v2)' })).status).toBe(200);
    expect(await prisma.notification.count({ where: { userId: students[0].user.id, type: 'quiz.updated' } })).toBe(2);
  });

  it('tells the class when an assignment opens later than planned', async () => {
    const { teacher, cls, students } = await classroom(1);
    const id = (await teacher.post(`/api/classes/${cls.id}/assignments`, { title: 'Essay 2', points: 50, status: 'PUBLISHED', dueAt: iso(60 * 24 * 7) })).body.data.id;
    expect(await prisma.notification.count({ where: { userId: students[0].user.id, type: 'assignment.updated' } })).toBe(0);

    expect((await teacher.patch(`/api/assignments/${id}`, { availableFrom: iso(60 * 24) })).status).toBe(200);
    const rows = await prisma.notification.findMany({ where: { userId: students[0].user.id, type: 'assignment.updated' } });
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toContain('Dates changed');
  });
});

describe('the day-before nudge', () => {
  it('reminds students once, the day before a quiz or assignment opens', async () => {
    const { teacher, cls, students } = await classroom(2);
    const q = (await teacher.post(`/api/classes/${cls.id}/quizzes`, { title: 'Opening quiz', availableFrom: iso(60 * 20), availableUntil: iso(60 * 24 * 3) })).body.data;
    expect((await teacher.post(`/api/quizzes/${q.id}/questions`, { question: MC })).status).toBe(201);
    expect((await teacher.patch(`/api/quizzes/${q.id}`, { status: 'PUBLISHED' })).status).toBe(200);
    expect((await teacher.post(`/api/classes/${cls.id}/assignments`, { title: 'Opening essay', points: 50, status: 'PUBLISHED', availableFrom: iso(60 * 20), dueAt: iso(60 * 24 * 3) })).status).toBe(201);

    await sendOpeningReminders();
    await sendOpeningReminders();
    for (const s of students) {
      expect(await prisma.notification.count({ where: { userId: s.user.id, type: 'quiz.opening_soon' } })).toBe(1);
      expect(await prisma.notification.count({ where: { userId: s.user.id, type: 'assignment.opening_soon' } })).toBe(1);
    }
  });

  it('skips students who already submitted, and re-arms when the opening moves', async () => {
    const { teacher, cls, students } = await classroom(2);
    const id = (await teacher.post(`/api/classes/${cls.id}/assignments`, { title: 'Early bird', points: 50, status: 'PUBLISHED', dueAt: iso(60 * 24 * 2) })).body.data.id;
    expect((await students[0].put(`/api/assignments/${id}/submission`, { textContent: '<p>Done.</p>', submit: true })).status).toBe(200);

    // The opening moves to tomorrow: the reminder is armed again.
    expect((await teacher.patch(`/api/assignments/${id}`, { availableFrom: iso(60 * 20) })).status).toBe(200);
    await sendOpeningReminders();
    expect(await prisma.notification.count({ where: { userId: students[1].user.id, type: 'assignment.opening_soon' } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: students[0].user.id, type: 'assignment.opening_soon' } })).toBe(0);
  });
});
