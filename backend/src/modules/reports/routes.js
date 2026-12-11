// Problem reports: a one-way "something is wrong" channel from anyone to the administrators.
//
// This is deliberately not a conversation. A person describes what went wrong and it lands in the
// administrators' queue; they read it, and can send one short note back when it is resolved. There
// is no reply thread, because a student or teacher reporting a broken screen does not want to be
// drawn into a discussion — they want it fixed. Messaging between people stays where it was.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db/prisma.js';
import { conflict, fieldErrors, forbidden, notFound } from '../../lib/errors.js';
import { created, fullName, idParams, noContent, ok, pageMeta, pageQuery, paging } from '../../lib/http.js';
import { cleanText } from '../../lib/sanitize.js';
import { requireAuth } from '../../middleware/auth.js';
import { messageLimiter } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import { audit } from '../../services/audit.js';
import { activeAdminIds, notify } from '../../services/notifications.js';

export const reportsRouter = Router();
reportsRouter.use(requireAuth);

export const CATEGORIES = ['BUG', 'CONTENT', 'ACCESS', 'PERFORMANCE', 'OTHER'];
export const STATUSES = ['OPEN', 'RESOLVED', 'DISMISSED'];
const CATEGORY_HELP = {
  BUG: 'Something does not work: a button does nothing, a page shows an error.',
  CONTENT: 'Something is wrong or missing in a lesson, quiz, grade or announcement.',
  ACCESS: 'You cannot get into something you should be able to open.',
  PERFORMANCE: 'The app is slow, freezes, or fails to load.',
  OTHER: 'Anything else.',
};

const person = { id: true, firstName: true, lastName: true, role: true, email: true };
const reportView = (r) => ({
  id: r.id,
  body: r.body,
  pageUrl: r.pageUrl,
  category: r.category,
  status: r.status,
  // The reporter sees their own report; the note is the only thing that comes back.
  adminNote: r.adminNote,
  createdAt: r.createdAt,
  handledAt: r.handledAt,
  handledBy: r.handledBy ? fullName(r.handledBy) : null,
});

// ── The reporter's side ───────────────────────────────────────────────────────
reportsRouter.get('/categories', (req, res) => {
  ok(res, CATEGORIES.map((value) => ({ value, help: CATEGORY_HELP[value] })));
});

/** File a report. One request, no follow-up needed. */
reportsRouter.post(
  '/',
  messageLimiter,
  validate({
    body: z.object({
      body: z.string().trim().min(10, 'Describe what happened in a sentence or two.').max(5000),
      category: z.enum(CATEGORIES).default('BUG'),
      pageUrl: z.string().trim().max(500).optional(),
      fileIds: z.array(z.string()).max(5).default([]),
    }),
  }),
  async (req, res) => {
    if (req.user.role === 'ADMIN') throw forbidden('Administrators read reports rather than filing them.', 'ADMIN_CANNOT_REPORT');
    const text = cleanText(req.valid.body.body, 5000);
    if (!text) throw fieldErrors({ body: 'Describe what happened.' });
    const { category, pageUrl, fileIds } = req.valid.body;
    if (fileIds.length > 0) throw fieldErrors({ fileIds: 'Screenshots are not stored with reports yet; please describe what you see.' });

    const admins = await activeAdminIds();
    // A report is still stored when nobody is on duty — it is a record, not a delivery — but say so
    // rather than silently accepting something nobody may read for a while.
    const report = await prisma.problemReport.create({
      data: { reporterId: req.user.id, body: text, category, pageUrl: pageUrl || null },
      include: { handledBy: { select: person } },
    });

    await audit(req, {
      action: 'report.submit',
      entityType: 'ProblemReport',
      entityId: report.id,
      summary: `${fullName(req.user)} reported a ${category.toLowerCase()} problem`,
      after: { pageUrl: pageUrl ?? null },
    });

    if (admins.length > 0) {
      await notify(admins, {
        type: 'report.submitted',
        title: `Problem report from ${fullName(req.user)}`,
        body: text.slice(0, 200),
        link: '/admin/reports',
      });
    }

    created(res, {
      ...reportView(report),
      administratorsNotified: admins.length,
      message: admins.length > 0
        ? 'Thank you. An administrator has been told and will look into it.'
        : 'Thank you. Your report is saved and will be read when an administrator is available.',
    });
  },
);

/** The reporter's own reports — so they can see it was received and what came of it. */
reportsRouter.get('/', validate({ query: z.object({ ...pageQuery }) }), async (req, res) => {
  const q = req.valid.query;
  const where = { reporterId: req.user.id };
  const [total, rows] = await Promise.all([
    prisma.problemReport.count({ where }),
    prisma.problemReport.findMany({ where, include: { handledBy: { select: person } }, orderBy: { createdAt: 'desc' }, ...paging(q) }),
  ]);
  ok(res, rows.map(reportView), pageMeta(q, total));
});

// ── The administrators' side ──────────────────────────────────────────────────
function requireAdmin(req) {
  if (req.user.role !== 'ADMIN') throw forbidden('Only administrators can read problem reports.', 'FORBIDDEN');
}

reportsRouter.get(
  '/admin',
  validate({ query: z.object({ status: z.enum(STATUSES).optional(), ...pageQuery }) }),
  async (req, res) => {
    requireAdmin(req);
    const q = req.valid.query;
    const where = q.status ? { status: q.status } : {};
    const [total, rows, counts] = await Promise.all([
      prisma.problemReport.count({ where }),
      prisma.problemReport.findMany({
        where,
        include: { reporter: { select: person }, handledBy: { select: person } },
        // Anything still open sorts ahead of anything closed: handledAt is null until then.
        orderBy: [{ handledAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }],
        ...paging(q),
      }),
      prisma.problemReport.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    const byStatus = Object.fromEntries(counts.map((c) => [c.status, c._count._all]));
    ok(res, rows.map((r) => ({
      ...reportView(r),
      reporter: r.reporter ? { ...r.reporter, name: fullName(r.reporter) } : null,
    })), { ...pageMeta(q, total), statusCounts: { OPEN: 0, RESOLVED: 0, DISMISSED: 0, ...byStatus } });
  },
);

reportsRouter.get('/admin/:reportId', validate({ params: idParams('reportId') }), async (req, res) => {
  requireAdmin(req);
  const report = await prisma.problemReport.findUnique({
    where: { id: req.valid.params.reportId },
    include: { reporter: { select: person }, handledBy: { select: person } },
  });
  if (!report) throw notFound('Report');
  ok(res, { ...reportView(report), reporter: report.reporter ? { ...report.reporter, name: fullName(report.reporter) } : null });
});

/**
 * Close a report: resolved, or dismissed when it turns out not to be a problem.
 * A note is optional, and is the single thing the reporter ever hears back.
 */
reportsRouter.post(
  '/admin/:reportId/resolve',
  validate({
    params: idParams('reportId'),
    body: z.object({
      status: z.enum(['RESOLVED', 'DISMISSED']).default('RESOLVED'),
      note: z.string().trim().max(1000).optional(),
    }),
  }),
  async (req, res) => {
    requireAdmin(req);
    const report = await prisma.problemReport.findUnique({ where: { id: req.valid.params.reportId }, include: { reporter: { select: person } } });
    if (!report) throw notFound('Report');
    if (report.status !== 'OPEN') throw conflict('This report has already been closed.', 'ALREADY_CLOSED');
    const { status, note } = req.valid.body;
    const updated = await prisma.problemReport.update({
      where: { id: report.id },
      data: {
        status,
        adminNote: note ? cleanText(note, 1000) : null,
        handledById: req.user.id,
        handledAt: new Date(),
      },
      include: { handledBy: { select: person } },
    });
    await audit(req, {
      action: 'report.resolve',
      entityType: 'ProblemReport',
      entityId: report.id,
      summary: `Marked a problem report ${status.toLowerCase()}`,
      after: { status, note: note ?? null },
    });
    // The person hears the outcome once. There is no thread to continue.
    await notify([report.reporterId], {
      type: 'report.resolved',
      title: status === 'RESOLVED' ? 'Your problem report was resolved' : 'Your problem report was closed',
      body: (note ? cleanText(note, 1000) : null) ?? report.body.slice(0, 160),
      link: '/reports',
    });
    ok(res, reportView(updated));
  },
);

/** Administrators cannot file reports, but everyone else can read the categories. */
reportsRouter.delete('/:reportId', validate({ params: idParams('reportId') }), async (req, res) => {
  // A person may withdraw their own report while it is still open.
  const report = await prisma.problemReport.findUnique({ where: { id: req.valid.params.reportId } });
  if (!report || report.reporterId !== req.user.id) throw notFound('Report');
  if (report.status !== 'OPEN') throw conflict('A closed report cannot be withdrawn.', 'ALREADY_CLOSED');
  await prisma.problemReport.delete({ where: { id: report.id } });
  noContent(res);
});
