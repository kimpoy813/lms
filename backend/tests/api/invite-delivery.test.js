import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { sendMail } = vi.hoisted(() => ({ sendMail: vi.fn() }));
vi.mock('../../src/services/mail.js', async (original) => ({
  ...await original(), sendMail, mailAvailable: () => true, mailConfigured: () => true,
}));
import { actor, createUser, prepare, prisma } from '../helpers/index.js';

beforeAll(async () => { await prepare(); });
beforeEach(() => { sendMail.mockReset(); });
describe('administrator set-password email delivery', () => {
  it('reports SMTP failure without recording a successful invite or leaving a valid token', async () => {
    sendMail.mockResolvedValue({ delivered: false });
    const admin = await actor('ADMIN');
    const user = await createUser('TEACHER');
    const result = await admin.post(`/api/admin/users/${user.id}/send-invite`);
    expect(result.status).toBe(503);
    expect(result.body.error.code).toBe('EMAIL_DELIVERY_FAILED');
    expect(result.body.error.message).toContain('Reset password');
    expect(await prisma.auditLog.count({ where: { entityId: user.id, action: 'user.invite_sent' } })).toBe(0);
    expect(await prisma.authToken.count({ where: { userId: user.id, usedAt: null } })).toBe(0);
  });
  it('gives administrators actionable SMTP authentication guidance', async () => {
    sendMail.mockResolvedValue({ delivered: false, reason: 'AUTHENTICATION_FAILED' });
    const admin = await actor('ADMIN');
    const user = await createUser('TEACHER');
    const result = await admin.post(`/api/admin/users/${user.id}/send-invite`);
    expect(result.status).toBe(503);
    expect(result.body.error.message).toContain('full email address');
    expect(result.body.error.message).toContain('provider app password');
  });
  it('reports SMTP acceptance only after the send succeeds', async () => {
    sendMail.mockResolvedValue({ delivered: true });
    const admin = await actor('ADMIN');
    const user = await createUser('TEACHER');
    const result = await admin.post(`/api/admin/users/${user.id}/send-invite`);
    expect(result.status).toBe(200);
    expect(result.body.data.delivered).toBe(true);
    expect(result.body.data.message).toContain('mail server accepted');
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: user.email }));
    expect(await prisma.authToken.count({ where: { userId: user.id, usedAt: null } })).toBe(1);
  });
});
