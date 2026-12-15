// Excuse letters for a class date. The date is checked against the class's weekly meetings and
// the school calendar first: a date with no class never becomes a request — the answer carries
// the reason and the next real class dates instead. Cancelling the meeting resolves what waits.
import { beforeAll, describe, expect, it } from 'vitest';
import { actor, classroom, prepare, prisma } from '../helpers/index.js';
import { dateKeyToDb } from '../../src/lib/time.js';

beforeAll(async () => {
  await prepare();
});

/** A class that meets on Wednesdays (dayOfWeek 3) of the test term. */
async function wednesdayClass(n = 1) {
  const room = await classroom(n);
  await prisma.classSchedule.create({ data: { classId: room.cls.id, dayOfWeek: 3, startTime: '08:00', endTime: '09:30', room: 'R1' } });
  return room;
}

const WED = '2026-11-04'; // a Wednesday inside the test term
const SAT = '2026-11-07'; // a Saturday — the class does not meet
const WED_AFTER = '2026-11-18'; // another Wednesday, for the cancellation test
// The Wednesdays the suggestions can name. Other test files add institution holidays near the
// moment the suite runs, which may hide one of them — so the checks below allow a missing one,
// never an invented one.
const CANDIDATES = ['2026-11-11', '2026-11-18', '2026-11-25'];

const check = (client, classId, date) => client.get(`/api/attendance/excuse-check?classId=${classId}&date=${date}`);

function expectSuggestions(dates) {
  expect(dates.length).toBeGreaterThanOrEqual(2);
  expect(dates.every((d) => CANDIDATES.includes(d))).toBe(true);
  expect([...dates].sort()).toEqual(dates);
}

/** A class meeting with one record, made straight in the database (the session API needs a room). */
async function meetingWith({ cls, teacher, student, on, status = 'ABSENT' }) {
  const session = await prisma.attendanceSession.create({
    data: {
      classId: cls.id,
      teacherId: teacher.id,
      date: dateKeyToDb(on),
      startTime: new Date(`${on}T00:00:00.000Z`),
      endTime: new Date(`${on}T01:30:00.000Z`),
      status: 'CLOSED',
    },
  });
  await prisma.attendanceRecord.create({ data: { sessionId: session.id, studentId: student.id, status, verificationMethod: 'AUTO_ABSENT' } });
  return session;
}

describe('the class-day check behind excuse letters', () => {
  it('tells class days from days with no class, and names the next meetings', async () => {
    const { teacher, students, cls } = await wednesdayClass(1);
    const student = students[0];

    const on = await check(student, cls.id, WED);
    expect(on.status).toBe(200);
    expect(on.body.data).toMatchObject({ date: WED, isClassDay: true, reason: null });
    expect(on.body.data.meetings).toEqual([{ startTime: '08:00', endTime: '09:30', room: 'R1' }]);
    expectSuggestions(on.body.data.nextDates);

    const off = await check(student, cls.id, SAT);
    expect(off.body.data).toMatchObject({ date: SAT, isClassDay: false, reason: 'WEEKEND' });
    expectSuggestions(off.body.data.nextDates);

    const outside = await check(student, cls.id, '2027-01-06');
    expect(outside.body.data).toMatchObject({ isClassDay: false, reason: 'OUTSIDE_TERM' });

    // The teacher may check too; a student outside the class may not.
    expect((await check(teacher, cls.id, WED)).status).toBe(200);
    expect((await check(await actor('STUDENT'), cls.id, WED)).status).toBe(404);
  });

  it('refuses an excuse letter for a date with no class and names the next class days', async () => {
    const { students, cls } = await wednesdayClass(1);
    const student = students[0];

    const refused = await student.post('/api/attendance/excuse-letters', { classId: cls.id, forDate: SAT, reason: 'I will be at a family reunion.' });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('NO_CLASS_ON_DATE');
    expectSuggestions(refused.body.error.details.nextDates);
    expect(refused.body.error.message).toContain('no class');
    expect(await prisma.attendanceExcuseRequest.count({ where: { classId: cls.id } })).toBe(0);
  });

  it('takes a letter for a real class day, one at a time, and lets the teacher decide', async () => {
    const { teacher, students, cls } = await wednesdayClass(1);
    const student = students[0];

    const sent = await student.post('/api/attendance/excuse-letters', { classId: cls.id, forDate: WED, reason: 'I have a medical appointment and will bring a certificate.' });
    expect(sent.status).toBe(201);
    expect(sent.body.data).toMatchObject({ forDate: WED, status: 'PENDING', type: 'EXCUSE' });

    const again = await student.post('/api/attendance/excuse-letters', { classId: cls.id, forDate: WED, reason: 'Sending this twice by mistake.' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('REQUEST_PENDING');

    // The teacher sees it with the student's name; declining needs a reason to tell the student.
    const list = (await teacher.get('/api/attendance/excuse-letters')).body.data;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ forDate: WED, status: 'PENDING', student: { id: student.user.id } });
    expect((await teacher.post(`/api/attendance/excuse-letters/${sent.body.data.id}/reject`, {})).status).toBe(422);

    // Approving marks the record of the meeting that day excused.
    await meetingWith({ cls, teacher: teacher.user, student: student.user, on: WED });
    expect((await teacher.post(`/api/attendance/excuse-letters/${sent.body.data.id}/approve`, { note: 'Get well soon.' })).status).toBe(200);
    const record = await prisma.attendanceRecord.findFirst({ where: { session: { classId: cls.id, date: dateKeyToDb(WED) }, studentId: student.user.id } });
    expect(record).toMatchObject({ status: 'EXCUSED', verificationMethod: 'CORRECTION_APPROVED' });

    const studentSide = (await student.get(`/api/attendance/excuse-letters?classId=${cls.id}`)).body.data;
    expect(studentSide[0]).toMatchObject({ status: 'APPROVED', reviewNote: 'Get well soon.' });

    // Deciding twice is refused; only the class's own people may decide.
    expect((await teacher.post(`/api/attendance/excuse-letters/${sent.body.data.id}/approve`, {})).status).toBe(409);
    expect((await student.post(`/api/attendance/excuse-letters/${sent.body.data.id}/approve`, {})).status).toBe(403);
  });

  it('resolves waiting letters on its own when the class meeting is cancelled', async () => {
    const { teacher, students, cls } = await wednesdayClass(1);
    const student = students[0];
    const session = await meetingWith({ cls, teacher: teacher.user, student: student.user, on: WED_AFTER });

    const sent = await student.post('/api/attendance/excuse-letters', { classId: cls.id, forDate: WED_AFTER, reason: 'I will be away for a school competition.' });
    expect(sent.status).toBe(201);

    expect((await teacher.post(`/api/attendance/sessions/${session.id}/cancel`, { reason: 'Typhoon class suspension' })).status).toBe(200);
    const letter = await prisma.attendanceExcuseRequest.findUnique({ where: { id: sent.body.data.id } });
    expect(letter.status).toBe('APPROVED');
    expect(letter.reviewNote).toContain('cancelled');

    // And the cancelled meeting is no longer a class day: the next letter is refused at once.
    const refused = await student.post('/api/attendance/excuse-letters', { classId: cls.id, forDate: WED_AFTER, reason: 'Trying again for the cancelled day.' });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('NO_CLASS_ON_DATE');
  });
});
