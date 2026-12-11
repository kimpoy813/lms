// Problem reports: a one-way note from a student or teacher to the administrators.
//
// The point of these tests is the shape of the feature as much as the code: filing a report must
// never create a conversation, because a person reporting a broken screen should not be pulled into
// a discussion. What they get back is the status of their own report.
import { beforeAll, describe, expect, it } from 'vitest';
import { actor, anonymous, prepare, prisma } from '../helpers/index.js';

beforeAll(prepare);

const file = (overrides = {}) => ({
  body: 'I opened my grades and Quiz 1 says missing, but I submitted it on Monday.',
  category: 'BUG',
  pageUrl: '/grades',
  ...overrides,
});

describe('problem reports', () => {
  it('stores a report and tells the administrators, without opening a conversation', async () => {
    const admin = await actor('ADMIN');
    const student = await actor('STUDENT');
    const before = await prisma.conversation.count();

    const res = await student.post('/api/reports').send(file());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'OPEN', category: 'BUG', pageUrl: '/grades', adminNote: null });
    expect(res.body.data.administratorsNotified).toBeGreaterThanOrEqual(1);

    // Nothing was recorded as a message: this is not a chat.
    expect(await prisma.conversation.count()).toBe(before);
    expect(await prisma.message.count({ where: { senderId: student.user.id } })).toBe(0);

    // The administrator was told, and the notification points at the queue.
    const notes = await prisma.notification.findMany({ where: { userId: admin.user.id, type: 'report.submitted' } });
    expect(notes).toHaveLength(1);
    expect(notes[0].link).toBe('/admin/reports');
    expect(notes[0].body).toContain('Quiz 1 says missing');
  });

  it('shows the reporter only their own reports, with the outcome', async () => {
    const student = await actor('STUDENT');
    const other = await actor('STUDENT');
    await student.post('/api/reports').send(file({ body: 'The calendar is blank on my phone screen.' }));
    await other.post('/api/reports').send(file({ body: 'Uploading a PDF fails with a server error.' }));

    const mine = (await student.get('/api/reports')).body.data;
    expect(mine).toHaveLength(1);
    expect(mine[0].body).toContain('calendar is blank');
  });

  it('closes a report and tells the reporter once, with the note', async () => {
    const admin = await actor('ADMIN');
    const student = await actor('STUDENT');
    const id = (await student.post('/api/reports').send(file())).body.data.id;

    const closed = await admin.post(`/api/reports/admin/${id}/resolve`).send({ status: 'RESOLVED', note: 'Fixed — the grade cache was stale.' });
    expect(closed.status).toBe(200);
    expect(closed.body.data).toMatchObject({ status: 'RESOLVED', adminNote: 'Fixed — the grade cache was stale.' });

    const heard = await prisma.notification.findMany({ where: { userId: student.user.id, type: 'report.resolved' } });
    expect(heard).toHaveLength(1);
    expect(heard[0].body).toBe('Fixed — the grade cache was stale.');

    // Closing twice is refused rather than silently re-notifying.
    expect((await admin.post(`/api/reports/admin/${id}/resolve`).send({})).status).toBe(409);
  });

  it('closes without a note when there is nothing to add', async () => {
    const admin = await actor('ADMIN');
    const teacher = await actor('TEACHER');
    const id = (await teacher.post('/api/reports').send(file({ category: 'OTHER', body: 'I think this is expected behaviour after all.' }))).body.data.id;
    const closed = await admin.post(`/api/reports/admin/${id}/resolve`).send({ status: 'DISMISSED' });
    expect(closed.body.data).toMatchObject({ status: 'DISMISSED', adminNote: null });
    const heard = await prisma.notification.findFirst({ where: { userId: teacher.user.id, type: 'report.resolved' } });
    expect(heard.title).toContain('closed');
  });

  it('keeps the queue to administrators', async () => {
    const student = await actor('STUDENT');
    const teacher = await actor('TEACHER');
    expect((await student.get('/api/reports/admin')).status).toBe(403);
    expect((await teacher.get('/api/reports/admin')).status).toBe(403);
  });

  it('lets an administrator see every report, newest first, with counts by status', async () => {
    const admin = await actor('ADMIN');
    const student = await actor('STUDENT');
    const first = (await student.post('/api/reports').send(file({ body: 'The first problem I noticed today.' }))).body.data.id;
    await admin.post(`/api/reports/admin/${first}/resolve`).send({});
    await student.post('/api/reports').send(file({ body: 'And here is a second problem, still open.' }));

    const queue = await admin.get('/api/reports/admin').send();
    expect(queue.status).toBe(200);
    const open = queue.body.data.filter((r) => r.reporter?.id === student.user.id);
    expect(open).toHaveLength(2);
    expect(queue.body.meta.statusCounts).toMatchObject({ OPEN: expect.any(Number), RESOLVED: expect.any(Number) });
    // Open reports sort ahead of closed ones.
    expect(queue.body.data[0].status).toBe('OPEN');
  });

  it('lets a person withdraw their own open report, but not anyone else\'s', async () => {
    const student = await actor('STUDENT');
    const other = await actor('STUDENT');
    const id = (await student.post('/api/reports').send(file())).body.data.id;

    expect((await other.delete(`/api/reports/${id}`)).status).toBe(404);
    expect((await student.delete(`/api/reports/${id}`)).status).toBe(204);
    expect(await prisma.problemReport.count({ where: { id } })).toBe(0);
  });

  it('refuses a report from an administrator, and one too short to act on', async () => {
    const admin = await actor('ADMIN');
    const student = await actor('STUDENT');
    const self = await admin.post('/api/reports').send(file());
    expect(self.status).toBe(403);
    expect(self.body.error.code).toBe('ADMIN_CANNOT_REPORT');
    expect((await student.post('/api/reports').send(file({ body: 'broken' }))).status).toBe(422);
    expect((await anonymous().post('/api/reports').send(file())).status).toBe(401);
  });

  it('still stores a report when no administrator is active, and says so', async () => {
    const student = await actor('STUDENT');
    const admins = await prisma.user.findMany({ where: { role: 'ADMIN', status: 'ACTIVE' }, select: { id: true } });
    await prisma.user.updateMany({ where: { id: { in: admins.map((a) => a.id) } }, data: { status: 'SUSPENDED' } });
    try {
      const res = await student.post('/api/reports').send(file());
      expect(res.status).toBe(201);
      expect(res.body.data.administratorsNotified).toBe(0);
      expect(res.body.data.message).toContain('saved');
    } finally {
      await prisma.user.updateMany({ where: { id: { in: admins.map((a) => a.id) } }, data: { status: 'ACTIVE' } });
    }
  });
});
