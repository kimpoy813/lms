import { beforeAll, describe, expect, it } from 'vitest';
import {
  actor, anonymous, app, clearSetting, createUser, loginAs, PASSWORD, prepare, prisma, setSetting, uid,
  createDepartment, testCampus,
} from '../helpers/index.js';
import request from 'supertest';

beforeAll(prepare);

const mailbox = async () => (await anonymous().get('/api/dev/mailbox')).body.data;
const tokenFrom = (mail) => new URL(mail.actionUrl).searchParams.get('token');

describe('sign in', () => {
  it('signs in with correct credentials and sets a hardened session cookie', async () => {
    const user = await createUser('STUDENT');
    const res = await anonymous().post('/api/auth/login').send({ email: user.email.toUpperCase(), password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({ id: user.id, role: 'STUDENT', email: user.email });
    expect(res.body.data.user.passwordHash).toBeUndefined();
    expect(res.body.data.csrfToken).toBeTruthy();
    const cookie = res.headers['set-cookie'].join(';');
    expect(cookie).toMatch(/es_sid=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\//);
    // The raw token is never stored: only its SHA-256.
    const token = /es_sid=([^;]+)/.exec(cookie)[1];
    expect(await prisma.session.findFirst({ where: { tokenHash: token } })).toBeNull();
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(1);
  });

  it('rejects a wrong password and an unknown e-mail with the same answer', async () => {
    const user = await createUser('STUDENT');
    const wrong = await anonymous().post('/api/auth/login').send({ email: user.email, password: 'not-the-password' });
    const unknown = await anonymous().post('/api/auth/login').send({ email: `${uid('nobody')}@test.edu`, password: PASSWORD });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error).toEqual(unknown.body.error);
    expect(wrong.headers['set-cookie']).toBeUndefined();
  });

  it('validates input', async () => {
    const res = await anonymous().post('/api/auth/login').send({ email: 'not-an-email', password: '' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(Object.keys(res.body.error.details.fields)).toEqual(expect.arrayContaining(['email', 'password']));
  });

  it('locks the account after repeated failures and unlocks after the lockout window', async () => {
    const user = await createUser('STUDENT');
    for (let i = 0; i < 5; i += 1) {
      const res = await anonymous().post('/api/auth/login').send({ email: user.email, password: 'wrong-password' });
      expect(res.status).toBe(401);
    }
    const locked = await anonymous().post('/api/auth/login').send({ email: user.email, password: PASSWORD });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
    expect(await prisma.auditLog.count({ where: { entityId: user.id, action: 'auth.account_locked' } })).toBe(1);

    await prisma.user.update({ where: { id: user.id }, data: { lockedUntil: new Date(Date.now() - 1000) } });
    const after = await anonymous().post('/api/auth/login').send({ email: user.email, password: PASSWORD });
    expect(after.status).toBe(200);
  });

  it.each([
    ['SUSPENDED', 'ACCOUNT_SUSPENDED'],
    ['DEACTIVATED', 'ACCOUNT_DEACTIVATED'],
    ['PENDING', 'ACCOUNT_PENDING'],
  ])('refuses a %s account', async (status, code) => {
    const user = await createUser('TEACHER', { status });
    const res = await anonymous().post('/api/auth/login').send({ email: user.email, password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe(code);
  });

  it('requires e-mail verification when the institution demands it', async () => {
    await setSetting('registration.requireEmailVerification', true);
    try {
      const user = await createUser('STUDENT', { emailVerifiedAt: null });
      const res = await anonymous().post('/api/auth/login').send({ email: user.email, password: PASSWORD });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    } finally {
      await clearSetting('registration.requireEmailVerification');
    }
  });
});

describe('sessions', () => {
  it('returns the current session and rejects anonymous callers', async () => {
    expect((await anonymous().get('/api/auth/session')).status).toBe(401);
    // The web app's start-up probe: "nobody is signed in" is an ordinary answer, not an error.
    const probe = await anonymous().get('/api/auth/session?optional=1');
    expect(probe.status).toBe(200);
    expect(probe.body.data).toBeNull();
    const student = await actor('STUDENT');
    const res = await student.get('/api/auth/session');
    expect(res.status).toBe(200);
    expect(res.body.data.user.id).toBe(student.user.id);
    expect(res.body.data.permissions).toContain('discussion.create_thread');
    expect(res.body.data.settings['institution.timezone']).toBe('Asia/Manila');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('ends the session on sign-out', async () => {
    const student = await actor('STUDENT');
    expect((await student.post('/api/auth/logout')).status).toBe(204);
    expect((await student.get('/api/auth/session')).status).toBe(401);
  });

  it('ignores a forged or expired session cookie', async () => {
    const forged = await request(app).get('/api/auth/session').set('Cookie', 'es_sid=forged-value');
    expect(forged.status).toBe(401);

    const student = await actor('STUDENT');
    await prisma.session.updateMany({ where: { userId: student.user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await student.get('/api/auth/session')).status).toBe(401);
  });

  it('kills live sessions when the account is suspended', async () => {
    const admin = await actor('ADMIN');
    const teacher = await actor('TEACHER');
    expect((await teacher.get('/api/auth/session')).status).toBe(200);
    const res = await admin.post(`/api/admin/users/${teacher.user.id}/suspend`, { reason: 'Policy violation under review' });
    expect(res.status).toBe(200);
    expect((await teacher.get('/api/auth/session')).status).toBe(401);
  });

  it('lets a user list and revoke their own sessions only', async () => {
    const user = await createUser('STUDENT');
    const a = await loginAs(user);
    const b = await loginAs(user);
    const other = await actor('STUDENT');

    const list = await a.get('/api/auth/sessions');
    expect(list.body.data).toHaveLength(2);
    expect(list.body.data.filter((s) => s.current)).toHaveLength(1);
    const bSession = list.body.data.find((s) => !s.current);

    // Another user cannot revoke it …
    expect((await other.delete(`/api/auth/sessions/${bSession.id}`)).status).toBe(404);
    expect((await b.get('/api/auth/session')).status).toBe(200);
    // … the owner can.
    expect((await a.delete(`/api/auth/sessions/${bSession.id}`)).status).toBe(204);
    expect((await b.get('/api/auth/session')).status).toBe(401);
    expect((await a.get('/api/auth/session')).status).toBe(200);
  });
});

describe('CSRF protection', () => {
  it('rejects state-changing requests without the CSRF token', async () => {
    const student = await actor('STUDENT');
    const res = await student.agent.patch('/api/auth/profile').send({ phone: '0917 000 0000' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('BAD_CSRF_TOKEN');
  });

  it('rejects a wrong CSRF token and another session\'s token', async () => {
    const a = await actor('STUDENT');
    const b = await actor('STUDENT');
    const wrong = await a.agent.patch('/api/auth/profile').set('x-csrf-token', 'nope').send({ phone: '1' });
    const swapped = await a.agent.patch('/api/auth/profile').set('x-csrf-token', b.csrf).send({ phone: '1' });
    expect(wrong.status).toBe(403);
    expect(swapped.status).toBe(403);
  });

  it('accepts the request when the token matches', async () => {
    const student = await actor('STUDENT');
    const res = await student.patch('/api/auth/profile', { phone: '0917 000 0000' });
    expect(res.status).toBe(200);
    expect(res.body.data.phone).toBe('0917 000 0000');
  });

  it('blocks cross-site origins even with a valid token, and allows trusted ones', async () => {
    const student = await actor('STUDENT');
    const evil = await student.agent.patch('/api/auth/profile').set('x-csrf-token', student.csrf).set('Origin', 'https://evil.example').send({ phone: '2' });
    expect(evil.status).toBe(403);
    expect(evil.body.error.code).toBe('BAD_ORIGIN');
    const good = await student.agent.patch('/api/auth/profile').set('x-csrf-token', student.csrf).set('Origin', 'http://localhost:5173').send({ phone: '3' });
    expect(good.status).toBe(200);
  });

  it('blocks cross-site sign-in attempts (login CSRF)', async () => {
    const user = await createUser('STUDENT');
    const res = await anonymous().post('/api/auth/login').set('Origin', 'https://evil.example').send({ email: user.email, password: PASSWORD });
    expect(res.status).toBe(403);
  });
});

describe('self-registration', () => {
  const form = (overrides = {}) => ({
    role: 'STUDENT', firstName: 'Maria', lastName: 'Santos', email: `${uid('reg')}@test.edu`,
    password: 'Lakbay-Aral-2026', studentNumber: uid('SN'), acceptPrivacyNotice: true, ...overrides,
  });

  it('creates a student account that can sign in', async () => {
    const body = form();
    const res = await anonymous().post('/api/auth/register').send(body);
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('ACTIVE');
    const user = await prisma.user.findUnique({ where: { email: body.email }, include: { studentProfile: true } });
    expect(user.role).toBe('STUDENT');
    expect(user.passwordHash).not.toContain(body.password);
    expect(user.studentProfile.studentNumber).toBe(body.studentNumber);
    expect((await anonymous().post('/api/auth/login').send({ email: body.email, password: body.password })).status).toBe(200);
  });

  it('reports every invalid field', async () => {
    const res = await anonymous().post('/api/auth/register').send(form({ password: 'short', studentNumber: '', acceptPrivacyNotice: false, email: 'bad' }));
    expect(res.status).toBe(422);
    expect(res.body.error.details.fields.email).toBeTruthy();
    expect(res.body.error.details.fields.acceptPrivacyNotice).toMatch(/privacy notice/);
    const second = await anonymous().post('/api/auth/register').send(form({ password: 'short', studentNumber: '' }));
    expect(second.body.error.details.fields).toMatchObject({ password: expect.any(String), studentNumber: expect.any(String) });
  });

  it('refuses duplicate e-mail addresses and student numbers', async () => {
    const body = form();
    await anonymous().post('/api/auth/register').send(body);
    const dupEmail = await anonymous().post('/api/auth/register').send(form({ email: body.email }));
    const dupNumber = await anonymous().post('/api/auth/register').send(form({ studentNumber: body.studentNumber }));
    expect(dupEmail.status).toBe(422);
    expect(dupEmail.body.error.details.fields.email).toBeTruthy();
    expect(dupNumber.body.error.details.fields.studentNumber).toBeTruthy();
  });

  it('never lets a visitor create an administrator', async () => {
    const res = await anonymous().post('/api/auth/register').send(form({ role: 'ADMIN' }));
    expect(res.status).toBe(422);
  });

  it('keeps teacher sign-up closed unless enabled, and pending when enabled', async () => {
    const closed = await anonymous().post('/api/auth/register').send(form({ role: 'TEACHER', studentNumber: undefined }));
    expect(closed.status).toBe(403);
    await setSetting('registration.allowTeacherSelfSignup', true);
    try {
      const missingDepartment = await anonymous().post('/api/auth/register').send(form({ role: 'TEACHER', studentNumber: undefined }));
      expect(missingDepartment.status).toBe(422);
      expect(missingDepartment.body.error.details.fields.departmentId).toBeTruthy();
      const department = await createDepartment({ name: 'Teacher Signup Department' });
      // Whatever campuses earlier files made, the request names one: a school with campuses
      // requires it, and this test is about approval, not about that rule.
      const campus = await testCampus();
      const body = form({ role: 'TEACHER', studentNumber: undefined, departmentId: department.id, campusId: campus.id });
      const open = await anonymous().post('/api/auth/register').send(body);
      expect(open.status).toBe(201);
      expect(open.body.data.requiresApproval).toBe(true);
      const createdTeacher = await prisma.user.findUnique({ where: { email: body.email }, include: { teacherProfile: true } });
      expect(createdTeacher.teacherProfile.departmentId).toBe(department.id);
      const login = await anonymous().post('/api/auth/login').send({ email: body.email, password: body.password });
      expect(login.body.error.code).toBe('ACCOUNT_PENDING');
    } finally {
      await clearSetting('registration.allowTeacherSelfSignup');
    }
  });

  it('asks a teacher for a campus once the school has one, and records it', async () => {
    const main = await testCampus();
    const far = await prisma.campus.create({ data: { schoolId: main.schoolId, code: uid('FAR').toUpperCase(), name: `Far ${uid()}` } });
    await setSetting('registration.allowTeacherSelfSignup', true);
    try {
      const department = await createDepartment(); // names no campus: the choice is the teacher's
      // A school with campuses set up cannot have a teacher without one.
      const without = await anonymous().post('/api/auth/register').send(form({ role: 'TEACHER', studentNumber: undefined, departmentId: department.id }));
      expect(without.status).toBe(422);
      expect(without.body.error.details.fields.campusId).toBe('Choose your campus.');

      const body = form({ role: 'TEACHER', studentNumber: undefined, departmentId: department.id, campusId: far.id });
      expect((await anonymous().post('/api/auth/register').send(body)).status).toBe(201);
      const created = await prisma.user.findUnique({ where: { email: body.email }, include: { teacherProfile: true } });
      expect(created.teacherProfile.campusId).toBe(far.id);

      // A department that sits in a campus settles it, and a disagreeing choice is refused.
      const inMain = await createDepartment({ campusId: main.id });
      const settled = form({ role: 'TEACHER', studentNumber: undefined, departmentId: inMain.id });
      expect((await anonymous().post('/api/auth/register').send(settled)).status).toBe(201);
      const auto = await prisma.user.findUnique({ where: { email: settled.email }, include: { teacherProfile: true } });
      expect(auto.teacherProfile.campusId).toBe(main.id);
      const clash = await anonymous().post('/api/auth/register').send(form({ role: 'TEACHER', studentNumber: undefined, departmentId: inMain.id, campusId: far.id }));
      expect(clash.body.error.details.fields.campusId).toContain('another campus');

      // A campus that is not the school's is refused.
      const elsewhere = await prisma.campus.create({ data: { schoolId: main.schoolId, code: uid('OFF').toUpperCase(), name: `Off ${uid()}`, isActive: false } });
      const inactive = await anonymous().post('/api/auth/register').send(form({ role: 'TEACHER', studentNumber: undefined, departmentId: department.id, campusId: elsewhere.id }));
      expect(inactive.body.error.details.fields.campusId).toBe('Choose an active campus from the list.');
    } finally {
      await clearSetting('registration.allowTeacherSelfSignup');
    }
  });

  it('tells every active administrator that a teacher is waiting for approval', async () => {
    // An admin whose queue the request should land in, plus one who can no longer act on it.
    const onDuty = await createUser('ADMIN');
    const retired = await createUser('ADMIN', { status: 'SUSPENDED' });
    const department = await createDepartment({ name: 'Notification Department' });
    // The test school has a campus by now, so the request names one.
    const campus = await testCampus();
    await setSetting('registration.allowTeacherSelfSignup', true);
    try {
      const body = form({ role: 'TEACHER', studentNumber: undefined, departmentId: department.id, campusId: campus.id });
      const res = await anonymous().post('/api/auth/register').send(body);
      expect(res.status).toBe(201);

      const admin = await loginAs(onDuty);
      const mine = (await admin.get('/api/notifications')).body.data.filter((n) => n.type === 'account.requested');
      const alert = mine.find((n) => n.body.includes(body.email));
      expect(alert, 'the administrator is told a teacher is waiting').toBeTruthy();
      expect(alert.title).toContain('waiting for approval');
      // The link opens the review list already filtered to what needs a decision.
      expect(alert.link).toBe('/admin/users?status=PENDING&role=TEACHER');
      expect(alert.readAt).toBeNull();

      // The request lands in the administrator's badge count, so the bell shows it without a reload.
      const badges = (await admin.get('/api/notifications/badges')).body.data;
      expect(badges.notifications).toBeGreaterThanOrEqual(1);

      // A suspended administrator is not asked to act on anything.
      const retiredBox = await prisma.notification.count({ where: { userId: retired.id, type: 'account.requested' } });
      expect(retiredBox).toBe(0);
    } finally {
      await clearSetting('registration.allowTeacherSelfSignup');
    }
  });

  it('does not notify administrators about a student registering normally', async () => {
    const admin = await createUser('ADMIN');
    const res = await anonymous().post('/api/auth/register').send(form({ role: 'STUDENT' }));
    expect(res.status).toBe(201);
    const box = await prisma.notification.count({ where: { userId: admin.id, type: 'account.requested' } });
    expect(box).toBe(0);
  });

  it('can be switched off by the administrator', async () => {
    await setSetting('registration.allowStudentSelfSignup', false);
    try {
      expect((await anonymous().post('/api/auth/register').send(form())).status).toBe(403);
    } finally {
      await clearSetting('registration.allowStudentSelfSignup');
    }
  });

  it('sends a single-use verification link when verification is required', async () => {
    await setSetting('registration.requireEmailVerification', true);
    try {
      const body = form();
      await anonymous().post('/api/auth/register').send(body);
      const login = await anonymous().post('/api/auth/login').send({ email: body.email, password: body.password });
      expect(login.body.error.code).toBe('EMAIL_NOT_VERIFIED');

      const mail = (await mailbox()).find((m) => m.to === body.email);
      const token = tokenFrom(mail);
      expect((await anonymous().post('/api/auth/verify-email').send({ token })).status).toBe(200);
      expect((await anonymous().post('/api/auth/verify-email').send({ token })).status).toBe(400); // single use
      expect((await anonymous().post('/api/auth/login').send({ email: body.email, password: body.password })).status).toBe(200);
    } finally {
      await clearSetting('registration.requireEmailVerification');
    }
  });
});

describe('password reset', () => {
  it('resets the password with an e-mailed single-use link and signs out every device', async () => {
    const user = await createUser('STUDENT');
    const session = await loginAs(user);
    const res = await anonymous().post('/api/auth/forgot-password').send({ email: user.email });
    expect(res.status).toBe(200);

    const token = tokenFrom((await mailbox()).find((m) => m.to === user.email));
    // Only the hash of the token is stored.
    expect(await prisma.authToken.findFirst({ where: { tokenHash: token } })).toBeNull();

    const weak = await anonymous().post('/api/auth/reset-password').send({ token, password: 'short' });
    expect(weak.status).toBe(422);
    const done = await anonymous().post('/api/auth/reset-password').send({ token, password: 'Brand-New-Secret-9' });
    expect(done.status).toBe(200);
    const reuse = await anonymous().post('/api/auth/reset-password').send({ token, password: 'Another-Secret-10' });
    expect(reuse.status).toBe(400);

    expect((await session.get('/api/auth/session')).status).toBe(401);
    expect((await anonymous().post('/api/auth/login').send({ email: user.email, password: PASSWORD })).status).toBe(401);
    expect((await anonymous().post('/api/auth/login').send({ email: user.email, password: 'Brand-New-Secret-9' })).status).toBe(200);
  });

  it('answers identically for unknown addresses and sends nothing', async () => {
    const email = `${uid('ghost')}@test.edu`;
    const res = await anonymous().post('/api/auth/forgot-password').send({ email });
    expect(res.status).toBe(200);
    expect((await mailbox()).some((m) => m.to === email)).toBe(false);
  });

  it('rejects expired and made-up tokens', async () => {
    const user = await createUser('STUDENT');
    await anonymous().post('/api/auth/forgot-password').send({ email: user.email });
    const token = tokenFrom((await mailbox()).find((m) => m.to === user.email));
    await prisma.authToken.updateMany({ where: { userId: user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await anonymous().post('/api/auth/reset-password').send({ token, password: 'Brand-New-Secret-9' })).status).toBe(400);
    expect((await anonymous().post('/api/auth/reset-password').send({ token: 'x'.repeat(43), password: 'Brand-New-Secret-9' })).status).toBe(400);
  });

  it('a reset token cannot be used as a verification token', async () => {
    const user = await createUser('STUDENT', { emailVerifiedAt: null });
    await anonymous().post('/api/auth/forgot-password').send({ email: user.email });
    const token = tokenFrom((await mailbox()).find((m) => m.to === user.email));
    expect((await anonymous().post('/api/auth/verify-email').send({ token })).status).toBe(400);
  });
});

describe('changing the password', () => {
  it('requires the current password, applies the policy and signs out other devices', async () => {
    const user = await createUser('TEACHER');
    const here = await loginAs(user);
    const elsewhere = await loginAs(user);

    const wrong = await here.post('/api/auth/change-password', { currentPassword: 'nope', newPassword: 'Totally-New-Pass-7' });
    expect(wrong.status).toBe(422);
    expect(wrong.body.error.details.fields.currentPassword).toBeTruthy();
    const weak = await here.post('/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'password123' });
    expect(weak.body.error.details.fields.newPassword).toMatch(/common/);
    const same = await here.post('/api/auth/change-password', { currentPassword: PASSWORD, newPassword: PASSWORD });
    expect(same.status).toBe(422);

    const res = await here.post('/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'Totally-New-Pass-7' });
    expect(res.status).toBe(200);
    expect((await here.get('/api/auth/session')).status).toBe(200);
    expect((await elsewhere.get('/api/auth/session')).status).toBe(401);
  });
});

describe('profile', () => {
  it('keeps the teacher’s own class-card arrangement, so every device they sign in to shows it', async () => {
    const teacher = await actor('TEACHER');
    // A fresh account has no arrangement, so the list keeps the server's order.
    const start = await teacher.get('/api/auth/session');
    expect(start.body.data.user.teacherProfile.classOrder).toEqual([]);

    const ids = ['class-c', 'class-a', 'class-b'];
    const saved = await teacher.patch('/api/auth/profile', { teacherProfile: { classOrder: ids } });
    expect(saved.status).toBe(200);
    expect(saved.body.data.teacherProfile.classOrder).toEqual(ids);

    // The account itself carries it, not the browser it was saved in: a second device reads it
    // from the session, which is what the phone signs in with.
    const elsewhere = await loginAs(teacher.user);
    const session = await elsewhere.get('/api/auth/session');
    expect(session.body.data.user.teacherProfile.classOrder).toEqual(ids);
    // Only ids are kept, and the order is rewritten whole.
    expect((await prisma.teacherProfile.findUnique({ where: { userId: teacher.user.id } })).classOrder).toEqual(ids);

    // Another teacher's arrangement is untouched.
    const other = await actor('TEACHER');
    expect((await other.get('/api/auth/session')).body.data.user.teacherProfile.classOrder).toEqual([]);
  });

  it('refuses an arrangement that is not a list of ids', async () => {
    const teacher = await actor('TEACHER');
    for (const classOrder of ['not-an-array', [1, 2], null]) {
      const res = await teacher.patch('/api/auth/profile', { teacherProfile: { classOrder } });
      expect(res.status).toBe(422);
    }
    // A student has no teacher profile to keep one on.
    const student = await actor('STUDENT');
    const res = await student.patch('/api/auth/profile', { teacherProfile: { classOrder: ['class-a'] } });
    expect(res.status).toBe(200);
    expect((await student.get('/api/auth/session')).body.data.user.teacherProfile).toBeNull();
  });

  it('lets a teacher choose an active department on their profile', async () => {
    const teacher = await actor('TEACHER');
    const department = await createDepartment({ name: 'Profile Department' });
    const updated = await teacher.patch('/api/auth/profile', { teacherProfile: { departmentId: department.id } });
    expect(updated.status).toBe(200);
    expect(updated.body.data.teacherProfile.departmentId).toBe(department.id);
    const inactive = await createDepartment({ name: 'Inactive Department', isActive: false });
    const rejected = await teacher.patch('/api/auth/profile', { teacherProfile: { departmentId: inactive.id } });
    expect(rejected.status).toBe(422);
    expect(rejected.body.error.details.fields['teacherProfile.departmentId']).toMatch(/active department/);
  });

  it('lets a teacher choose a campus, and refuses one their department does not sit in', async () => {
    const main = await testCampus();
    const far = await prisma.campus.create({ data: { schoolId: main.schoolId, code: uid('FAR').toUpperCase(), name: `Far ${uid()}` } });
    const teacher = await actor('TEACHER');
    const chosen = await teacher.patch('/api/auth/profile', { teacherProfile: { campusId: far.id } });
    expect(chosen.status).toBe(200);
    expect(chosen.body.data.teacherProfile).toMatchObject({ campusId: far.id, campus: { id: far.id, name: far.name } });

    // A department that names a campus and a campus that disagrees cannot both be saved.
    const inMain = await createDepartment({ campusId: main.id });
    const clash = await teacher.patch('/api/auth/profile', { teacherProfile: { campusId: far.id, departmentId: inMain.id } });
    expect(clash.status).toBe(422);
    expect(clash.body.error.details.fields['teacherProfile.campusId']).toContain('another campus');
    // Choosing the campus the department sits in is accepted, and clears the disagreement.
    const together = await teacher.patch('/api/auth/profile', { teacherProfile: { campusId: main.id, departmentId: inMain.id } });
    expect(together.status).toBe(200);
    expect(together.body.data.teacherProfile).toMatchObject({ campusId: main.id, departmentId: inMain.id });

    const inactive = await prisma.campus.create({ data: { schoolId: main.schoolId, code: uid('OFF').toUpperCase(), name: `Off ${uid()}`, isActive: false } });
    const refused = await teacher.patch('/api/auth/profile', { teacherProfile: { campusId: inactive.id } });
    expect(refused.status).toBe(422);
    expect(refused.body.error.details.fields['teacherProfile.campusId']).toMatch(/active campus/);
  });

  it('lets a user edit their own details but not their role or e-mail', async () => {
    const student = await actor('STUDENT');
    const res = await student.patch('/api/auth/profile', { firstName: '<b>Ana</b>', role: 'ADMIN', email: 'x@y.z', emailNotifications: true });
    expect(res.status).toBe(200);
    expect(res.body.data.firstName).toBe('Ana');
    expect(res.body.data.role).toBe('STUDENT');
    expect(res.body.data.email).toBe(student.user.email);
    expect(res.body.data.emailNotifications).toBe(true);
  });

  it('only accepts an avatar the user uploaded themselves', async () => {
    const a = await actor('STUDENT');
    const b = await actor('STUDENT');
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const up = await a.upload([{ name: 'me.png', content: png }]);
    expect(up.status).toBe(201);
    const fileId = up.body.data[0].id;
    expect((await b.patch('/api/auth/profile', { avatarFileId: fileId })).status).toBe(422);
    expect((await a.patch('/api/auth/profile', { avatarFileId: fileId })).status).toBe(200);
  });
});

describe('rate limiting', () => {
  it('throttles repeated sign-in attempts for one account', async () => {
    const email = `${uid('rl')}@test.edu`;
    let last;
    for (let i = 0; i < 17; i += 1) {
      last = await anonymous().post('/api/auth/login').set('x-test-rate-limit', '1').send({ email, password: 'whatever-password' });
    }
    expect(last.status).toBe(429);
    expect(last.body.error.code).toBe('RATE_LIMITED');
  });

  it('does not count successful sign-ins against the limit', async () => {
    const user = await createUser('STUDENT');
    for (let i = 0; i < 18; i += 1) {
      const res = await anonymous().post('/api/auth/login').set('x-test-rate-limit', '1').send({ email: user.email, password: PASSWORD });
      expect(res.status).toBe(200);
    }
    // …while wrong passwords for the same account still add up (the account locks first, which is also a refusal).
    const wrong = await anonymous().post('/api/auth/login').set('x-test-rate-limit', '1').send({ email: user.email, password: 'not-the-password' });
    expect(wrong.status).toBe(401);
  });
});

describe('security headers', () => {
  it('sends a restrictive content security policy and no framework banner', async () => {
    const res = await anonymous().get('/api/auth/config');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'self'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
  });

  it('returns JSON 404s for unknown API routes without leaking internals', async () => {
    const res = await anonymous().get('/api/definitely-not-here');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('rejects malformed JSON cleanly', async () => {
    const res = await anonymous().post('/api/auth/login').set('Content-Type', 'application/json').send('{"email":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });
});

describe('development mailbox', () => {
  it('is readable on this computer, including through a local dev-server proxy', async () => {
    expect((await anonymous().get('/api/dev/mailbox')).status).toBe(200);
    expect((await anonymous().get('/api/dev/mailbox').set('X-Forwarded-For', '127.0.0.1')).status).toBe(200);
    expect((await anonymous().get('/api/dev/mailbox').set('X-Forwarded-For', '::1')).status).toBe(200);
  });

  it('is hidden from every visitor that reaches the dev server from another machine', async () => {
    // The captured e-mails contain password-reset links, so a shared or tunnelled dev server must not leak them.
    for (const forwarded of ['203.0.113.9', '192.168.1.20', '127.0.0.1, 203.0.113.9', '203.0.113.9, 127.0.0.1']) {
      const res = await anonymous().get('/api/dev/mailbox').set('X-Forwarded-For', forwarded);
      expect(res.status, forwarded).toBe(404);
      expect(res.body.data).toBeUndefined();
    }
    expect((await anonymous().delete('/api/dev/mailbox').set('X-Forwarded-For', '203.0.113.9')).status).toBe(404);
  });
});
