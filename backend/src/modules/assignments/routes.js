// Assignments, student submissions, grading, feedback and returning work.
import { Router } from 'express';
import { zipSync } from 'fflate';
import { z } from 'zod';
import { Prisma, lockKey, prisma } from '../../db/prisma.js';
import { AppError, conflict, fieldErrors, forbidden, notFound } from '../../lib/errors.js';
import { canFinishAfterResponse, runInBackground } from '../../lib/background.js';
import { safeFilename, sendBuffer } from '../../lib/exporter.js';
import { created, fullName, idParams, noContent, ok, patchOf, round, zDateTime, zHtml, zId, zOptionalDateTime, zTitle } from '../../lib/http.js';
import { escapeHtml, excerpt, plainText, sanitizeRichText } from '../../lib/sanitize.js';
import { formatDateTimeInZone } from '../../lib/time.js';
import { logger } from '../../lib/logger.js';
import { isPublished, publishedWhere, resolvePublication } from '../../lib/visibility.js';
import { assertPermission, requireAuth, requireRole } from '../../middleware/auth.js';
import { aiLimiter } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import { audit } from '../../services/audit.js';
import { enrolledStudentIds, notify } from '../../services/notifications.js';
import { getTimeZone } from '../../services/settings.js';
import { cloneFilesForParent, fileSummary, readStoredFile, syncAttachments } from '../../services/storage.js';
import { assertClassWritable, classLabel, loadClassAccess, requireClassManager, requireWritableClassManager } from '../classes/access.js';
import { cleanupStoredFiles, matchingCategoryId, matchingLessonId, matchingModuleId, resolveTargetClasses } from '../classes/distribute.js';
import { generateAiRubricSuggestion } from '../../services/aiRubricGrading.js';
import { assertItemOpen, recordGrade, syncLinkedItem } from '../gradebook/service.js';
import { applyPenalty, latePenalty } from './penalty.js';
import { rubricTotal, rubricView } from './rubrics.js';

export const classAssignmentsRouter = Router({ mergeParams: true }); // /classes/:classId/assignments
classAssignmentsRouter.use(requireAuth);
export const assignmentsRouter = Router(); // /assignments
assignmentsRouter.use(requireAuth);

const classParams = idParams('classId');
const assignmentParams = idParams('assignmentId');
const MAX_ARCHIVE_BYTES = 250 * 1024 * 1024;

const include = {
  attachments: { where: { deletedAt: null } },
  rubric: { include: { criteria: true } },
  gradeItem: { select: { id: true, categoryId: true, category: { select: { name: true, period: { select: { name: true, lockedAt: true } } } } } },
  module: { select: { id: true, title: true } },
  lesson: { select: { id: true, title: true, moduleId: true, deletedAt: true } },
};

// ── Availability rules (the server clock is the only one that counts) ────────

/**
 * Can this student hand in work right now?
 * @returns {{ open: boolean, late: boolean, reason?: string, code?: string, extended?: boolean }}
 */
export function submissionWindow(assignment, submission, now = new Date()) {
  if (submission?.reopenedUntil && submission.reopenedUntil > now) return { open: true, late: false, extended: true };
  if (assignment.availableFrom && assignment.availableFrom > now) {
    return { open: false, late: false, code: 'NOT_OPEN', reason: 'This assignment is not open for submissions yet.' };
  }
  if (!assignment.dueAt || now <= assignment.dueAt) {
    if (assignment.closeAt && now > assignment.closeAt) return { open: false, late: false, code: 'CLOSED', reason: 'This assignment is closed.' };
    return { open: true, late: false };
  }
  if (!assignment.allowLate) return { open: false, late: true, code: 'CLOSED', reason: 'The deadline has passed and late submissions are not accepted.' };
  if (assignment.closeAt && now > assignment.closeAt) return { open: false, late: true, code: 'CLOSED', reason: 'The late-submission period has ended.' };
  return { open: true, late: true };
}

const hasSubmitted = (s) => Boolean(s) && s.status !== 'DRAFT';

/** Status a student sees. A grade that has not been returned yet is not revealed. */
function studentStatus(assignment, submission, now) {
  if (submission?.status === 'RETURNED') return 'RETURNED';
  if (hasSubmitted(submission)) return 'SUBMITTED';
  if (assignment.dueAt && assignment.dueAt <= now) return 'MISSING';
  return submission ? 'DRAFT' : 'NOT_SUBMITTED';
}

// ── Serialisation ────────────────────────────────────────────────────────────
function baseView(a) {
  return {
    id: a.id,
    classId: a.classId,
    title: a.title,
    points: a.points,
    availableFrom: a.availableFrom,
    dueAt: a.dueAt,
    closeAt: a.closeAt,
    allowLate: a.allowLate,
    latePenaltyType: a.latePenaltyType,
    latePenaltyValue: a.latePenaltyValue,
    latePenaltyMax: a.latePenaltyMax,
    allowText: a.allowText,
    allowFiles: a.allowFiles,
    maxFiles: a.maxFiles,
    allowResubmission: a.allowResubmission,
    module: a.module ?? null,
    lesson: a.lesson ? { id: a.lesson.id, title: a.lesson.title, moduleId: a.lesson.moduleId } : null,
    gradeCategory: a.gradeItem ? { id: a.gradeItem.categoryId, name: a.gradeItem.category.name, period: a.gradeItem.category.period.name } : null,
    hasRubric: Boolean(a.rubricId),
  };
}

const detailView = (a) => ({
  ...baseView(a),
  instructionsHtml: a.instructionsHtml,
  attachments: a.attachments.map(fileSummary),
  rubric: a.rubric ? rubricView(a.rubric) : null,
});

const manageFields = (a, now) => ({ status: a.status, publishAt: a.publishAt, publishedAt: a.publishedAt, isVisible: isPublished(a, now), createdAt: a.createdAt, updatedAt: a.updatedAt });

function submissionView(s, { forStudent }) {
  if (!s) return null;
  const released = !forStudent || s.status === 'RETURNED';
  return {
    id: s.id,
    status: forStudent && ['GRADED', 'UNDER_REVIEW'].includes(s.status) ? 'SUBMITTED' : s.status,
    textContent: s.textContent,
    files: (s.files ?? []).filter((f) => !f.deletedAt).map(fileSummary),
    attemptNumber: s.attemptNumber,
    submittedAt: s.submittedAt,
    isLate: s.isLate,
    penaltyPercent: s.penaltyPercent,
    reopenedUntil: s.reopenedUntil,
    rawScore: released ? s.rawScore : null,
    finalScore: released ? s.finalScore : null,
    feedback: released ? s.feedback : null,
    rubricScores: released ? s.rubricScores : null,
    gradedAt: released ? s.gradedAt : null,
    returnedAt: s.returnedAt,
    ...(forStudent ? {} : {
      aiGrading: s.aiGradingStatus ? {
        status: s.aiGradingStatus,
        suggestions: s.aiGradingStatus === 'COMPLETED' ? s.aiRubricSuggestions : null,
        error: s.aiGradingError,
        model: s.aiGradingModel,
        startedAt: s.aiGradingStartedAt,
        completedAt: s.aiGradingCompletedAt,
      } : null,
    }),
    updatedAt: s.updatedAt,
  };
}

// ── Listing ──────────────────────────────────────────────────────────────────
classAssignmentsRouter.get('/', validate({ params: classParams }), async (req, res) => {
  const access = await loadClassAccess(req.user, req.valid.params.classId);
  const now = new Date();
  const assignments = await prisma.assignment.findMany({
    where: { classId: access.cls.id, deletedAt: null, ...(access.canManage ? {} : publishedWhere(now)) },
    include: { gradeItem: include.gradeItem, module: include.module, lesson: include.lesson },
    orderBy: [{ dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
  });
  if (!access.canManage) {
    const mine = await prisma.assignmentSubmission.findMany({ where: { studentId: req.user.id, assignmentId: { in: assignments.map((a) => a.id) } } });
    const byAssignment = new Map(mine.map((s) => [s.assignmentId, s]));
    ok(res, assignments.map((a) => {
      const s = byAssignment.get(a.id);
      return {
        ...baseView(a),
        myStatus: studentStatus(a, s, now),
        isLate: Boolean(s?.isLate) && hasSubmitted(s),
        submittedAt: hasSubmitted(s) ? s.submittedAt : null,
        score: s?.status === 'RETURNED' ? s.finalScore : null,
        window: submissionWindow(a, s, now),
      };
    }));
    return;
  }
  const enrolled = await enrolledStudentIds(access.cls.id);
  const groups = await prisma.assignmentSubmission.groupBy({
    by: ['assignmentId', 'status', 'isLate'],
    where: { assignmentId: { in: assignments.map((a) => a.id) }, studentId: { in: enrolled } },
    _count: { _all: true },
  });
  ok(res, assignments.map((a) => {
    const mine = groups.filter((g) => g.assignmentId === a.id);
    const count = (pred) => mine.filter(pred).reduce((s, g) => s + g._count._all, 0);
    const submitted = count((g) => g.status !== 'DRAFT');
    return {
      ...baseView(a),
      ...manageFields(a, now),
      stats: {
        enrolled: enrolled.length,
        submitted,
        toGrade: count((g) => ['SUBMITTED', 'UNDER_REVIEW'].includes(g.status)),
        graded: count((g) => ['GRADED', 'RETURNED'].includes(g.status)),
        returned: count((g) => g.status === 'RETURNED'),
        late: count((g) => g.isLate && g.status !== 'DRAFT'),
        missing: a.dueAt && a.dueAt <= now && isPublished(a, now) ? Math.max(0, enrolled.length - submitted) : 0,
      },
    };
  }));
});

// ── Create / update ──────────────────────────────────────────────────────────
const body = z.object({
  title: zTitle,
  instructionsHtml: zHtml.default(''),
  points: z.number().positive('Points must be more than zero').max(10_000).default(100),
  status: z.enum(['DRAFT', 'SCHEDULED', 'PUBLISHED']).default('DRAFT'),
  publishAt: zOptionalDateTime,
  availableFrom: zOptionalDateTime,
  dueAt: zOptionalDateTime,
  closeAt: zOptionalDateTime,
  allowLate: z.boolean().default(true),
  latePenaltyType: z.enum(['NONE', 'PERCENT_PER_DAY', 'PERCENT_FLAT']).default('NONE'),
  latePenaltyValue: z.number().min(0).max(100).default(0),
  latePenaltyMax: z.number().min(0).max(100).default(100),
  allowText: z.boolean().default(true),
  allowFiles: z.boolean().default(true),
  maxFiles: z.number().int().min(1).max(10).default(5),
  allowResubmission: z.boolean().default(true),
  rubricId: zId.nullable().optional(),
  moduleId: zId.nullable().optional(),
  lessonId: zId.nullable().optional(),
  /** Grade category this assignment counts under; null = not graded. */
  categoryId: zId.nullable().optional(),
  fileIds: z.array(zId).max(10).default([]),
});

/** Cross-field rules, applied to the values the assignment will have after the change. */
function assertSchedule(a) {
  const errors = {};
  if (a.availableFrom && a.dueAt && a.dueAt <= a.availableFrom) errors.dueAt = 'The due date must be after the opening date.';
  if (a.closeAt && a.dueAt && a.closeAt < a.dueAt) errors.closeAt = 'The closing date cannot be before the due date.';
  if (a.closeAt && !a.dueAt && a.availableFrom && a.closeAt <= a.availableFrom) errors.closeAt = 'The closing date must be after the opening date.';
  if (!a.allowText && !a.allowFiles) errors.allowText = 'Allow text, file uploads, or both.';
  if (a.latePenaltyType !== 'NONE' && a.latePenaltyValue <= 0) errors.latePenaltyValue = 'Enter the deduction, or choose "no penalty".';
  if (Object.keys(errors).length > 0) throw fieldErrors(errors);
}

async function resolveLinks(user, classId, { rubricId, moduleId, lessonId }) {
  let rubric = null;
  if (rubricId) {
    rubric = await prisma.rubric.findFirst({ where: { id: rubricId, ...(user.role === 'ADMIN' ? {} : { ownerId: user.id }) }, include: { criteria: true } });
    if (!rubric) throw fieldErrors({ rubricId: 'Choose one of your rubrics.' });
  }
  if (moduleId) {
    const mod = await prisma.learningModule.findFirst({ where: { id: moduleId, classId, deletedAt: null }, select: { id: true } });
    if (!mod) throw fieldErrors({ moduleId: 'Choose a module from this class.' });
  }
  if (lessonId) {
    if (!moduleId) throw fieldErrors({ lessonId: 'Choose a module before choosing a lesson.' });
    const lesson = await prisma.lesson.findFirst({
      where: { id: lessonId, moduleId, deletedAt: null, module: { classId, deletedAt: null } },
      select: { id: true },
    });
    if (!lesson) throw fieldErrors({ lessonId: 'Choose an active lesson from this module and class.' });
  }
  return rubric;
}

async function announce(assignment, cls) {
  const tz = await getTimeZone();
  const opensLater = assignment.availableFrom && assignment.availableFrom > new Date();
  const parts = [classLabel(cls)];
  if (assignment.points != null) parts.push(`${assignment.points} pts`);
  if (assignment.dueAt) parts.push(`Due ${formatDateTimeInZone(assignment.dueAt, tz)}`);
  if (opensLater) parts.push(`Opens ${formatDateTimeInZone(assignment.availableFrom, tz)}`);
  const desc = assignment.instructionsHtml ? excerpt(assignment.instructionsHtml, 140) : '';
  await notify(await enrolledStudentIds(cls.id), {
    type: 'assignment.published',
    title: `New assignment in ${classLabel(cls)}: ${assignment.title}`,
    body: desc ? `${parts.join(' · ')} — ${desc}` : `${parts.join(' · ')}. Open Discenda to view instructions and submit.`,
    link: `/classes/${cls.id}/assignments/${assignment.id}`,
    classId: cls.id,
  });
}

const fullAssignment = (id, db = prisma) => db.assignment.findUnique({ where: { id }, include });

const createBody = body.extend({
  targetClassIds: z.array(zId).max(50).default([]),
});

classAssignmentsRouter.post('/', validate({ params: classParams, body: createBody }), async (req, res) => {
  const { cls } = await requireWritableClassManager(req.user, req.valid.params.classId);
  const b = req.valid.body;
  const publication = resolvePublication(b, null);
  if (publication.error) throw fieldErrors({ publishAt: publication.error });
  assertSchedule(b);
  const rubric = await resolveLinks(req.user, cls.id, b);
  const targets = await resolveTargetClasses(req.user, cls.id, b.targetClassIds);
  const points = rubric ? rubricTotal(rubric) : b.points;
  const title = plainText(b.title, 200);
  const instructionsHtml = sanitizeRichText(b.instructionsHtml);
  const createdStoredNames = [];

  let result;
  try {
    result = await prisma.$transaction(async (tx) => {
      const row = await tx.assignment.create({
        data: {
          classId: cls.id, moduleId: b.moduleId ?? null, lessonId: b.lessonId ?? null, title, instructionsHtml, points, ...publication,
          availableFrom: b.availableFrom ?? null, dueAt: b.dueAt ?? null, closeAt: b.closeAt ?? null, allowLate: b.allowLate,
          latePenaltyType: b.latePenaltyType, latePenaltyValue: b.latePenaltyValue, latePenaltyMax: b.latePenaltyMax,
          allowText: b.allowText, allowFiles: b.allowFiles, maxFiles: b.maxFiles, allowResubmission: b.allowResubmission,
          rubricId: rubric?.id ?? null, createdById: req.user.id,
        },
      });
      await syncAttachments(tx, { fileIds: b.fileIds, ownerId: req.user.id, field: 'assignmentId', parentId: row.id });
      if (b.categoryId) {
        const item = await syncLinkedItem(tx, { classId: cls.id, categoryId: b.categoryId, title, maxPoints: points, dueAt: b.dueAt, assignmentId: row.id });
        if (item?.error) throw fieldErrors({ categoryId: item.error });
      }

      const copies = [];
      if (targets.length > 0) {
        const sourceAttachments = b.fileIds.length > 0
          ? await tx.file.findMany({ where: { assignmentId: row.id, deletedAt: null } })
          : [];
        const sourceMod = b.moduleId
          ? await tx.learningModule.findUnique({ where: { id: b.moduleId }, select: { id: true, title: true } })
          : null;
        const sourceLesson = b.lessonId
          ? await tx.lesson.findUnique({ where: { id: b.lessonId }, select: { id: true, title: true, deletedAt: true } })
          : null;
        for (const target of targets) {
          const targetModuleId = sourceMod ? await matchingModuleId(tx, sourceMod, target.cls.id) : null;
          const targetLessonId = sourceLesson && targetModuleId ? await matchingLessonId(tx, sourceLesson, targetModuleId) : null;
          const copyRow = await tx.assignment.create({
            data: {
              classId: target.cls.id, moduleId: targetModuleId, lessonId: targetLessonId, title, instructionsHtml, points, ...publication,
              availableFrom: b.availableFrom ?? null, dueAt: b.dueAt ?? null, closeAt: b.closeAt ?? null, allowLate: b.allowLate,
              latePenaltyType: b.latePenaltyType, latePenaltyValue: b.latePenaltyValue, latePenaltyMax: b.latePenaltyMax,
              allowText: b.allowText, allowFiles: b.allowFiles, maxFiles: b.maxFiles, allowResubmission: b.allowResubmission,
              rubricId: rubric?.id ?? null, createdById: req.user.id,
            },
          });
          if (sourceAttachments.length > 0) {
            await cloneFilesForParent(tx, sourceAttachments, {
              ownerId: req.user.id,
              field: 'assignmentId',
              parentId: copyRow.id,
              createdStoredNames,
            });
          }
          if (b.categoryId) {
            const catId = await matchingCategoryId(tx, b.categoryId, target.cls.id);
            if (catId) {
              await syncLinkedItem(tx, { classId: target.cls.id, categoryId: catId, title, maxPoints: points, dueAt: b.dueAt, assignmentId: copyRow.id });
            }
          }
          copies.push({ row: copyRow, cls: target.cls });
        }
      }
      return { assignment: row, copies };
    });
  } catch (err) {
    await cleanupStoredFiles(createdStoredNames);
    throw err;
  }

  const { assignment, copies } = result;
  if (assignment.status === 'PUBLISHED') {
    await announce(assignment, cls);
    for (const c of copies) await announce(c.row, c.cls);
  }
  const full = await fullAssignment(assignment.id);
  const view = { ...detailView(full), ...manageFields(full, new Date()) };
  created(res, copies.length > 0 ? { ...view, createdCopies: copies.map((c) => ({ id: c.row.id, classId: c.cls.id, classLabel: classLabel(c.cls), status: c.row.status })) } : view);
});

async function loadAssignment(assignmentId) {
  const assignment = await fullAssignment(assignmentId);
  if (!assignment || assignment.deletedAt) throw notFound('Assignment');
  return assignment;
}

async function loadManaged(req, { writable = true } = {}) {
  const assignment = await loadAssignment(req.valid.params.assignmentId);
  const access = await requireClassManager(req.user, assignment.classId);
  if (writable) assertClassWritable(access.cls);
  return { assignment, cls: access.cls };
}

/** For a student: the assignment must be published in a class they are enrolled in. */
async function loadForStudent(req) {
  const assignment = await loadAssignment(req.valid.params.assignmentId);
  const access = await loadClassAccess(req.user, assignment.classId);
  if (!access.isStudent) throw forbidden('Only students enrolled in this class can do that.');
  if (!isPublished(assignment)) throw notFound('Assignment');
  return { assignment, cls: access.cls };
}

assignmentsRouter.get('/:assignmentId', validate({ params: assignmentParams }), async (req, res) => {
  const assignment = await loadAssignment(req.valid.params.assignmentId);
  const access = await loadClassAccess(req.user, assignment.classId);
  const now = new Date();
  if (access.canManage) {
    ok(res, { ...detailView(assignment), ...manageFields(assignment, now) });
    return;
  }
  if (!isPublished(assignment, now)) throw notFound('Assignment');
  const submission = await prisma.assignmentSubmission.findUnique({
    where: { assignmentId_studentId: { assignmentId: assignment.id, studentId: req.user.id } }, include: { files: { where: { deletedAt: null } } },
  });
  ok(res, {
    ...detailView(assignment),
    myStatus: studentStatus(assignment, submission, now),
    window: submissionWindow(assignment, submission, now),
    submission: submissionView(submission, { forStudent: true }),
    serverTime: now,
  });
});

assignmentsRouter.patch('/:assignmentId', validate({ params: assignmentParams, body: patchOf(body) }), async (req, res) => {
  const { assignment, cls } = await loadManaged(req);
  const b = req.valid.body;
  const next = { ...assignment, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) };
  assertSchedule(next);
  const publication = resolvePublication({ status: b.status, publishAt: b.publishAt ?? assignment.publishAt }, assignment);
  if (publication.error) throw fieldErrors({ publishAt: publication.error });
  const placementSupplied = b.moduleId !== undefined || b.lessonId !== undefined;
  const nextModuleId = b.moduleId === undefined ? assignment.moduleId : b.moduleId;
  const nextLessonId = b.lessonId === undefined
    ? b.moduleId !== undefined && b.moduleId !== assignment.moduleId ? null : assignment.lessonId
    : b.lessonId;
  const placementChanged = placementSupplied && (nextModuleId !== assignment.moduleId || nextLessonId !== assignment.lessonId);
  const rubric = b.rubricId !== undefined || placementSupplied
    ? await resolveLinks(req.user, cls.id, {
        rubricId: b.rubricId === undefined ? assignment.rubricId : b.rubricId,
        moduleId: placementSupplied ? nextModuleId : null,
        lessonId: placementSupplied ? nextLessonId : null,
      })
    : assignment.rubric;
  const points = rubric ? rubricTotal(rubric) : next.points;
  const title = b.title !== undefined ? plainText(b.title, 200) : assignment.title;

  if (b.rubricId !== undefined && b.rubricId !== assignment.rubricId) {
    const scored = await prisma.assignmentSubmission.count({ where: { assignmentId: assignment.id, rubricScores: { not: Prisma.AnyNull } } });
    if (scored > 0) throw conflict('Submissions have already been graded with the current rubric, so it cannot be replaced.', 'RUBRIC_IN_USE');
  }
  if (points < assignment.points) {
    const above = await prisma.assignmentSubmission.count({ where: { assignmentId: assignment.id, rawScore: { gt: points } } });
    if (above > 0) throw fieldErrors({ points: `${above} submission(s) already have a score above ${points}. Lower those scores first.` });
  }
  const wasVisible = isPublished(assignment);
  const dueChanged = b.dueAt !== undefined && (b.dueAt?.getTime() ?? null) !== (assignment.dueAt?.getTime() ?? null);
  const openChanged = b.availableFrom !== undefined && (b.availableFrom?.getTime() ?? null) !== (assignment.availableFrom?.getTime() ?? null);

  await prisma.$transaction(async (tx) => {
    await tx.assignment.update({
      where: { id: assignment.id },
      data: {
        title,
        points,
        ...(b.instructionsHtml !== undefined ? { instructionsHtml: sanitizeRichText(b.instructionsHtml) } : {}),
        ...Object.fromEntries(
          ['availableFrom', 'dueAt', 'closeAt', 'allowLate', 'latePenaltyType', 'latePenaltyValue', 'latePenaltyMax', 'allowText', 'allowFiles', 'maxFiles', 'allowResubmission']
            .filter((k) => b[k] !== undefined)
            .map((k) => [k, b[k]]),
        ),
        ...(placementChanged ? { moduleId: nextModuleId, lessonId: nextLessonId } : {}),
        ...(b.rubricId !== undefined ? { rubricId: rubric?.id ?? null } : {}),
        // A new deadline deserves a new reminder.
        ...(dueChanged ? { reminderSentAt: null } : {}),
        // A new opening time deserves a new opening reminder.
        ...(openChanged ? { openingReminderSentAt: null } : {}),
        ...publication,
      },
    });
    if (b.fileIds !== undefined) await syncAttachments(tx, { fileIds: b.fileIds, ownerId: req.user.id, field: 'assignmentId', parentId: assignment.id });
    const categoryId = b.categoryId === undefined ? assignment.gradeItem?.categoryId ?? null : b.categoryId;
    const item = await syncLinkedItem(tx, { classId: cls.id, categoryId, title, maxPoints: points, dueAt: next.dueAt, assignmentId: assignment.id });
    if (item?.error) throw fieldErrors({ categoryId: item.error });
    if (item && b.categoryId !== undefined && !assignment.gradeItem) {
      // Newly added to the gradebook: bring over the scores that already exist.
      const graded = await tx.assignmentSubmission.findMany({ where: { assignmentId: assignment.id, status: { in: ['GRADED', 'RETURNED'] }, finalScore: { not: null } } });
      for (const s of graded) {
        await recordGrade(tx, { gradeItemId: item.id, studentId: s.studentId, score: s.finalScore, status: 'GRADED', isLate: s.isLate, source: 'AUTO_SYNC', changedById: req.user.id });
      }
    }
    if (dueChanged && wasVisible) {
      await audit(req, { action: 'assignment.deadline.change', entityType: 'Assignment', entityId: assignment.id, classId: cls.id, summary: `Changed the due date of "${title}"`, before: { dueAt: assignment.dueAt }, after: { dueAt: b.dueAt } }, tx);
    }
  });
  const full = await fullAssignment(assignment.id);
  if (!wasVisible && full.status === 'PUBLISHED') await announce(full, cls);
  else if ((dueChanged || openChanged) && wasVisible && isPublished(full)) {
    const tz = await getTimeZone();
    const changes = [];
    if (openChanged) changes.push(full.availableFrom ? `Opens ${formatDateTimeInZone(full.availableFrom, tz)}` : 'The opening date was removed.');
    if (dueChanged) changes.push(full.dueAt ? `due ${formatDateTimeInZone(full.dueAt, tz)}` : 'the due date was removed');
    await notify(await enrolledStudentIds(cls.id), {
      type: 'assignment.updated',
      title: `Dates changed: ${full.title}`,
      body: `${classLabel(cls)} — ${changes.join(' · ')}.`,
      link: `/classes/${cls.id}/assignments/${full.id}`,
      classId: cls.id,
    });
  }
  ok(res, { ...detailView(full), ...manageFields(full, new Date()) });
});

assignmentsRouter.delete('/:assignmentId', validate({ params: assignmentParams }), async (req, res) => {
  const { assignment, cls } = await loadManaged(req);
  await prisma.$transaction(async (tx) => {
    const submissions = await tx.assignmentSubmission.count({ where: { assignmentId: assignment.id, status: { not: 'DRAFT' } } });
    // Removes the gradebook column too — refused while its grading period is locked.
    await syncLinkedItem(tx, { classId: cls.id, categoryId: null, assignmentId: assignment.id });
    await tx.assignment.update({ where: { id: assignment.id }, data: { deletedAt: new Date() } });
    await audit(req, { action: 'assignment.delete', entityType: 'Assignment', entityId: assignment.id, classId: cls.id, summary: `Deleted assignment "${assignment.title}" (${submissions} submission(s))` }, tx);
  });
  noContent(res);
});

const copyAssignmentBody = z.object({
  targetClassId: zId.optional(),
  targetClassIds: z.array(zId).min(1).max(50).optional(),
  status: z.enum(['DRAFT', 'PUBLISHED']).default('DRAFT'),
  includeDates: z.boolean().optional(),
});

assignmentsRouter.post('/:assignmentId/copy', validate({ params: assignmentParams, body: copyAssignmentBody }), async (req, res) => {
  const { assignment } = await loadManaged(req, { writable: false });
  const b = req.valid.body;
  const multiMode = Boolean(b.targetClassIds?.length);
  const rawTargets = multiMode ? [...new Set(b.targetClassIds)] : [b.targetClassId ?? assignment.classId];
  const targets = [];
  for (const id of rawTargets) targets.push(await requireWritableClassManager(req.user, id));
  const preserveDates = b.includeDates ?? multiMode;
  const now = new Date();
  const pub = b.status === 'PUBLISHED' ? { status: 'PUBLISHED', publishAt: now, publishedAt: now } : { status: 'DRAFT' };
  const createdStoredNames = [];

  let copied;
  try {
    copied = await prisma.$transaction(async (tx) => {
      const out = [];
      for (const target of targets) {
        const sameClass = target.cls.id === assignment.classId;
        const targetModuleId = sameClass
          ? assignment.moduleId
          : assignment.module
            ? await matchingModuleId(tx, assignment.module, target.cls.id)
            : null;
        const targetLessonId = sameClass
          ? assignment.lessonId
          : assignment.lesson && targetModuleId
            ? await matchingLessonId(tx, assignment.lesson, targetModuleId)
            : null;
        const row = await tx.assignment.create({
          data: {
            classId: target.cls.id,
            title: sameClass ? `${assignment.title} (copy)`.slice(0, 200) : assignment.title,
            instructionsHtml: assignment.instructionsHtml,
            points: assignment.points,
            ...pub,
            ...(preserveDates ? { availableFrom: assignment.availableFrom, dueAt: assignment.dueAt, closeAt: assignment.closeAt } : {}),
            allowLate: assignment.allowLate,
            latePenaltyType: assignment.latePenaltyType,
            latePenaltyValue: assignment.latePenaltyValue,
            latePenaltyMax: assignment.latePenaltyMax,
            allowText: assignment.allowText,
            allowFiles: assignment.allowFiles,
            maxFiles: assignment.maxFiles,
            allowResubmission: assignment.allowResubmission,
            rubricId: assignment.rubricId,
            moduleId: targetModuleId,
            lessonId: targetLessonId,
            createdById: req.user.id,
          },
        });
        if (assignment.attachments.length > 0) {
          await cloneFilesForParent(tx, assignment.attachments, {
            ownerId: req.user.id,
            field: 'assignmentId',
            parentId: row.id,
            createdStoredNames,
          });
        }
        if (!sameClass && assignment.gradeItem?.categoryId) {
          const catId = await matchingCategoryId(tx, assignment.gradeItem.categoryId, target.cls.id);
          if (catId) {
            await syncLinkedItem(tx, {
              classId: target.cls.id,
              categoryId: catId,
              title: row.title,
              maxPoints: row.points,
              dueAt: row.dueAt,
              assignmentId: row.id,
            });
          }
        }
        out.push({ row, cls: target.cls });
      }
      return out;
    });
  } catch (err) {
    await cleanupStoredFiles(createdStoredNames);
    throw err;
  }

  if (b.status === 'PUBLISHED') {
    for (const item of copied) await announce(item.row, item.cls);
  }
  const full = await fullAssignment(copied[0].row.id);
  const view = { ...detailView(full), ...manageFields(full, new Date()) };
  if (!multiMode && copied.length === 1) {
    created(res, view);
    return;
  }
  created(res, {
    ...view,
    createdCopies: copied.map((c) => ({ id: c.row.id, classId: c.cls.id, classLabel: classLabel(c.cls), status: c.row.status })),
  });
});

// ── Student: save and submit ─────────────────────────────────────────────────
const submissionBody = z.object({
  textContent: z.string().max(200_000).nullable().optional(),
  fileIds: z.array(zId).max(10).default([]),
  submit: z.boolean().default(false),
});

assignmentsRouter.put('/:assignmentId/submission', requireRole('STUDENT'), validate({ params: assignmentParams, body: submissionBody }), async (req, res) => {
  const { assignment, cls } = await loadForStudent(req);
  assertClassWritable(cls);
  const b = req.valid.body;
  const text = assignment.allowText && b.textContent ? sanitizeRichText(b.textContent) : null;
  const hasTypedRubricAnswer = Boolean(assignment.rubric?.criteria?.length && excerpt(text ?? '', 5));
  const fileIds = assignment.allowFiles ? b.fileIds : [];
  if (!assignment.allowFiles && b.fileIds.length > 0) throw fieldErrors({ fileIds: 'This assignment does not accept file uploads.' });
  if (fileIds.length > assignment.maxFiles) throw fieldErrors({ fileIds: `You can upload at most ${assignment.maxFiles} file(s) for this assignment.` });

  const saved = await prisma.$transaction(async (tx) => {
    // One submission per student: concurrent requests (a double click, two tabs) are serialised.
    await lockKey(tx, `submission:${assignment.id}:${req.user.id}`);
    const now = new Date();
    const existing = await tx.assignmentSubmission.findUnique({ where: { assignmentId_studentId: { assignmentId: assignment.id, studentId: req.user.id } } });
    const window = submissionWindow(assignment, existing, now);
    if (!window.open) throw new AppError(409, window.code, window.reason);

    if (hasSubmitted(existing)) {
      // Submitted work is frozen. Changing it means submitting again, under the rules below.
      if (!b.submit) throw conflict('You have already submitted this assignment. Submit again to replace your work.', 'ALREADY_SUBMITTED');
      const reviewed = ['GRADED', 'RETURNED'].includes(existing.status);
      if (reviewed && !window.extended) throw conflict('This work has already been graded. Ask your teacher to reopen it if you need to resubmit.', 'ALREADY_GRADED');
      if (!reviewed && !assignment.allowResubmission) throw conflict('Resubmission is not allowed for this assignment.', 'RESUBMISSION_NOT_ALLOWED');
    }
    if (b.submit && !excerpt(text ?? '', 5) && fileIds.length === 0) {
      throw fieldErrors({ [assignment.allowText ? 'textContent' : 'fileIds']: assignment.allowText && assignment.allowFiles ? 'Write your answer or attach a file before submitting.' : assignment.allowText ? 'Write your answer before submitting.' : 'Attach a file before submitting.' });
    }
    const penalty = b.submit && window.late
      ? latePenalty({ dueAt: assignment.dueAt, submittedAt: now, type: assignment.latePenaltyType, value: assignment.latePenaltyValue, max: assignment.latePenaltyMax })
      : { isLate: false, penaltyPercent: 0 };
    const data = b.submit
      ? {
          textContent: text, status: 'SUBMITTED', submittedAt: now, attemptNumber: (existing?.attemptNumber ?? 0) + 1,
          isLate: penalty.isLate, penaltyPercent: penalty.penaltyPercent,
          // A resubmission is a new attempt: neither the previous official grade nor AI draft applies.
          rawScore: null, finalScore: null, feedback: null, rubricScores: Prisma.DbNull,
          gradedById: null, gradedAt: null, returnedAt: null,
          aiGradingStatus: hasTypedRubricAnswer ? 'PENDING' : null,
          aiRubricSuggestions: Prisma.DbNull, aiGradingError: null, aiGradingModel: null,
          aiGradingStartedAt: null, aiGradingCompletedAt: null,
          // An extension granted by the teacher is used up by this submission.
          reopenedUntil: null,
        }
      : { textContent: text };
    const row = existing
      ? await tx.assignmentSubmission.update({ where: { id: existing.id }, data })
      : await tx.assignmentSubmission.create({ data: { assignmentId: assignment.id, studentId: req.user.id, ...data } });
    if (b.submit && existing?.rawScore != null && assignment.gradeItem) {
      await recordGrade(tx, {
        gradeItemId: assignment.gradeItem.id, studentId: req.user.id, score: null, status: 'UNGRADED',
        isLate: penalty.isLate, feedback: null, source: 'AUTO_SYNC',
      });
    }
    await syncAttachments(tx, { fileIds, ownerId: req.user.id, field: 'submissionId', parentId: row.id, max: assignment.maxFiles });
    return tx.assignmentSubmission.findUnique({ where: { id: row.id }, include: { files: { where: { deletedAt: null } } } });
  });
  if (saved.aiGradingStatus === 'PENDING') {
    const generate = () => generateAiRubricSuggestion(saved.id, saved.attemptNumber);
    if (canFinishAfterResponse()) runInBackground(generate, 'automatic AI rubric grading');
    else {
      try {
        await generate();
      } catch (err) {
        logger.error({ err, submissionId: saved.id }, 'automatic AI rubric grading failed before the response could finish');
      }
    }
  }
  const now = new Date();
  ok(res, { submission: submissionView(saved, { forStudent: true }), myStatus: studentStatus(assignment, saved, now), window: submissionWindow(assignment, saved, now) });
});

// ── Teacher: review and grade ────────────────────────────────────────────────
const rosterStatus = (assignment, s, now, enrollment) => {
  if (hasSubmitted(s)) return s.status;
  if (enrollment?.status === 'DROPPED' && (!assignment.dueAt || (enrollment.droppedAt && assignment.dueAt > enrollment.droppedAt))) {
    return 'NOT_SUBMITTED';
  }
  return assignment.dueAt && assignment.dueAt <= now && isPublished(assignment, now) ? 'MISSING' : 'NOT_SUBMITTED';
};

async function roster(assignment) {
  const [enrollments, submissions] = await Promise.all([
    prisma.enrollment.findMany({
      where: { classId: assignment.classId, status: { in: ['ENROLLED', 'DROPPED'] } },
      select: {
        status: true,
        droppedAt: true,
        student: { select: { id: true, firstName: true, lastName: true, avatarFileId: true, studentProfile: { select: { studentNumber: true } } } },
      },
      orderBy: [{ student: { lastName: 'asc' } }, { student: { firstName: 'asc' } }],
    }),
    prisma.assignmentSubmission.findMany({ where: { assignmentId: assignment.id }, include: { _count: { select: { files: { where: { deletedAt: null } } } } } }),
  ]);
  const byStudent = new Map(submissions.map((s) => [s.studentId, s]));
  const now = new Date();
  return enrollments.map(({ status: enrollmentStatus, droppedAt, student }) => {
    const s = byStudent.get(student.id);
    return {
      student: {
        id: student.id,
        name: fullName(student),
        firstName: student.firstName,
        lastName: student.lastName,
        avatarFileId: student.avatarFileId,
        studentNumber: student.studentProfile?.studentNumber ?? null,
        enrollmentStatus,
        droppedAt: droppedAt ?? null,
      },
      status: rosterStatus(assignment, s, now, { status: enrollmentStatus, droppedAt }),
      submittedAt: hasSubmitted(s) ? s.submittedAt : null,
      isLate: Boolean(s?.isLate) && hasSubmitted(s),
      attemptNumber: s?.attemptNumber ?? 0,
      fileCount: s?._count.files ?? 0,
      rawScore: s?.rawScore ?? null,
      finalScore: s?.finalScore ?? null,
      aiGradingStatus: s?.aiGradingStatus ?? null,
      penaltyPercent: s?.penaltyPercent ?? 0,
      returnedAt: s?.returnedAt ?? null,
      reopenedUntil: s?.reopenedUntil ?? null,
    };
  });
}

assignmentsRouter.get('/:assignmentId/submissions', validate({ params: assignmentParams }), async (req, res) => {
  const { assignment } = await loadManaged(req, { writable: false });
  ok(res, { assignment: { ...baseView(assignment), rubric: assignment.rubric ? rubricView(assignment.rubric) : null, ...manageFields(assignment, new Date()) }, students: await roster(assignment) });
});

assignmentsRouter.get('/:assignmentId/submissions/:studentId', validate({ params: idParams('assignmentId', 'studentId') }), async (req, res) => {
  const { assignment } = await loadManaged(req, { writable: false });
  const students = await roster(assignment);
  const index = students.findIndex((s) => s.student.id === req.valid.params.studentId);
  if (index === -1) throw notFound('Student');
  const submission = await prisma.assignmentSubmission.findUnique({
    where: { assignmentId_studentId: { assignmentId: assignment.id, studentId: req.valid.params.studentId } },
    include: { files: { where: { deletedAt: null } }, gradedBy: { select: { firstName: true, lastName: true } } },
  });
  ok(res, {
    assignment: detailView(assignment),
    student: students[index].student,
    status: students[index].status,
    submission: submission ? { ...submissionView(submission, { forStudent: false }), gradedBy: submission.gradedBy ? fullName(submission.gradedBy) : null } : null,
    previousStudentId: students[index - 1]?.student.id ?? null,
    nextStudentId: students[index + 1]?.student.id ?? null,
    position: index + 1,
    total: students.length,
  });
});

/** Retry a failed automatic suggestion; it remains private until the teacher saves a grade. */
assignmentsRouter.post('/:assignmentId/submissions/:studentId/ai-grading/retry', aiLimiter, validate({ params: idParams('assignmentId', 'studentId') }), async (req, res) => {
  const { assignment } = await loadManaged(req);
  const { studentId } = req.valid.params;
  const existing = await prisma.assignmentSubmission.findUnique({ where: { assignmentId_studentId: { assignmentId: assignment.id, studentId } } });
  if (!existing || existing.status === 'DRAFT') throw notFound('Submission');
  if (!assignment.rubric?.criteria?.length || !excerpt(existing.textContent ?? '', 5)) {
    throw conflict('AI rubric suggestions require a typed answer and an attached rubric.', 'AI_GRADING_UNAVAILABLE');
  }
  if (existing.aiGradingStatus !== 'FAILED') throw conflict('Only a failed AI suggestion can be retried.', 'AI_GRADING_NOT_FAILED');
  const reset = await prisma.assignmentSubmission.updateMany({
    where: { id: existing.id, attemptNumber: existing.attemptNumber, aiGradingStatus: 'FAILED' },
    data: {
      aiGradingStatus: 'PENDING', aiRubricSuggestions: Prisma.DbNull, aiGradingError: null,
      aiGradingModel: null, aiGradingStartedAt: null, aiGradingCompletedAt: null,
    },
  });
  if (reset.count !== 1) throw conflict('The AI suggestion changed. Reload this submission and try again.', 'AI_GRADING_CHANGED');
  const pending = await prisma.assignmentSubmission.findUnique({ where: { id: existing.id }, include: { files: { where: { deletedAt: null } } } });
  const generate = () => generateAiRubricSuggestion(pending.id, pending.attemptNumber);
  if (canFinishAfterResponse()) runInBackground(generate, 'retried AI rubric grading');
  else {
    try {
      await generate();
    } catch (err) {
      logger.error({ err, submissionId: pending.id }, 'retried AI rubric grading failed before the response could finish');
    }
  }
  ok(res, submissionView(pending, { forStudent: false }));
});

const gradeBody = z.object({
  score: z.number().min(0).max(10_000).nullable().optional(),
  rubricScores: z.record(zId, z.object({ points: z.number().min(0).max(1000), comment: z.string().trim().max(1000).optional().default('') })).optional(),
  feedback: z.string().trim().max(10_000).nullable().optional(),
  waivePenalty: z.boolean().optional(),
  return: z.boolean().default(false),
});

assignmentsRouter.put('/:assignmentId/submissions/:studentId/grade', validate({ params: idParams('assignmentId', 'studentId'), body: gradeBody }), async (req, res) => {
  const { assignment, cls } = await loadManaged(req);
  const { studentId } = req.valid.params;
  const b = req.valid.body;
  const enrollment = await prisma.enrollment.findUnique({ where: { classId_studentId: { classId: cls.id, studentId } }, select: { status: true } });
  if (!enrollment || !['ENROLLED', 'DROPPED'].includes(enrollment.status)) throw notFound('Student');

  let rawScore;
  let rubricScores = null;
  if (assignment.rubric && b.rubricScores) {
    const criteria = new Map(assignment.rubric.criteria.map((c) => [c.id, c]));
    rubricScores = {};
    for (const [criterionId, value] of Object.entries(b.rubricScores)) {
      const c = criteria.get(criterionId);
      if (!c) throw fieldErrors({ rubricScores: 'The rubric changed. Reload the page and grade again.' });
      if (value.points > c.maxPoints) throw fieldErrors({ rubricScores: `"${c.title}" is worth at most ${c.maxPoints} points.` });
      rubricScores[criterionId] = { points: value.points, comment: plainText(value.comment ?? '', 1000) };
    }
    if (Object.keys(rubricScores).length !== criteria.size) throw fieldErrors({ rubricScores: 'Score every criterion of the rubric.' });
    rawScore = round(Object.values(rubricScores).reduce((s, v) => s + v.points, 0), 2);
  } else {
    if (b.score === null || b.score === undefined) throw fieldErrors({ score: assignment.rubric ? 'Score the rubric, or enter a score.' : 'Enter a score.' });
    rawScore = round(b.score, 2);
  }
  if (rawScore > assignment.points) throw fieldErrors({ score: `The score cannot be more than ${assignment.points} points.` });

  const result = await prisma.$transaction(async (tx) => {
    await lockKey(tx, `submission:${assignment.id}:${studentId}`);
    const now = new Date();
    const existing = await tx.assignmentSubmission.findUnique({ where: { assignmentId_studentId: { assignmentId: assignment.id, studentId } } });
    const penaltyPercent = b.waivePenalty ? 0 : existing?.penaltyPercent ?? 0;
    const finalScore = applyPenalty(rawScore, penaltyPercent);
    const returning = b.return || existing?.status === 'RETURNED';
    const data = {
      rawScore, finalScore, penaltyPercent, rubricScores: rubricScores ?? undefined,
      feedback: b.feedback === undefined ? existing?.feedback ?? null : b.feedback ? sanitizeRichText(b.feedback) : null,
      status: returning ? 'RETURNED' : 'GRADED', gradedById: req.user.id, gradedAt: now,
      ...(returning ? { returnedAt: existing?.returnedAt ?? now } : {}),
    };
    // Work handed in on paper has no online submission: grading creates the record.
    const row = existing
      ? await tx.assignmentSubmission.update({ where: { id: existing.id }, data })
      : await tx.assignmentSubmission.create({ data: { assignmentId: assignment.id, studentId, ...data } });
    if (assignment.gradeItem) {
      await recordGrade(tx, { gradeItemId: assignment.gradeItem.id, studentId, score: finalScore, status: 'GRADED', isLate: row.isLate, source: 'AUTO_SYNC', changedById: req.user.id });
    }
    const wasReleased = existing?.status === 'RETURNED';
    if (wasReleased && existing.finalScore !== finalScore) {
      await audit(req, {
        action: 'submission.regrade', entityType: 'AssignmentSubmission', entityId: row.id, classId: cls.id, summary: `Changed a returned grade for "${assignment.title}"`,
        before: { rawScore: existing.rawScore, finalScore: existing.finalScore }, after: { rawScore, finalScore },
      }, tx);
    }
    if (b.waivePenalty && (existing?.penaltyPercent ?? 0) > 0) {
      await audit(req, { action: 'submission.penalty.waive', entityType: 'AssignmentSubmission', entityId: row.id, classId: cls.id, summary: `Waived the ${existing.penaltyPercent}% late penalty for "${assignment.title}"` }, tx);
    }
    return { row, newlyReturned: returning && !wasReleased, changedAfterReturn: wasReleased && existing.finalScore !== finalScore };
  });
  if (enrollment.status === 'ENROLLED' && (result.newlyReturned || result.changedAfterReturn)) {
    await notify([studentId], {
      type: 'assignment.returned', title: `${result.changedAfterReturn ? 'Grade updated' : 'Graded'}: ${assignment.title}`,
      body: `${classLabel(cls)} — ${result.row.finalScore} / ${assignment.points}`, link: `/classes/${cls.id}/assignments/${assignment.id}`, classId: cls.id,
    });
  }
  const saved = await prisma.assignmentSubmission.findUnique({ where: { id: result.row.id }, include: { files: { where: { deletedAt: null } } } });
  ok(res, submissionView(saved, { forStudent: false }));
});

/**
 * Take back a grade that was given to work that was never handed in.
 *
 * Grading a student who had submitted nothing creates a row to hold the score — that is how work
 * handed in on paper is recorded — and that row makes them GRADED. A zero typed by mistake, or
 * before the student has had a chance to submit, should leave them exactly as they were: missing
 * when the deadline has passed, not submitted when it has not. So the score is cleared and the row
 * goes back to being empty, which is what `rosterStatus` reads as nothing handed in.
 *
 * A row that does have something on it — text, a file, a handed-in attempt — is not this: the
 * teacher is clearing a real grade, so the submission itself stays and only the grading is undone.
 * That is a regrade to ungraded, and only the submission's own grading fields change.
 */
assignmentsRouter.delete(
  '/:assignmentId/submissions/:studentId/grade',
  validate({ params: idParams('assignmentId', 'studentId') }),
  async (req, res) => {
    const { assignment, cls } = await loadManaged(req);
    const { studentId } = req.valid.params;
    const enrollment = await prisma.enrollment.findUnique({ where: { classId_studentId: { classId: cls.id, studentId } }, select: { status: true } });
    if (!enrollment || !['ENROLLED', 'DROPPED'].includes(enrollment.status)) throw notFound('Student');
    // The grade lives in the gradebook, so a locked period blocks taking it back — with the same
    // message as regrading, not a message about a missing score.
    if (assignment.gradeItem) await assertItemOpen(prisma, assignment.gradeItem.id);

    const result = await prisma.$transaction(async (tx) => {
      await lockKey(tx, `submission:${assignment.id}:${studentId}`);
      const existing = await tx.assignmentSubmission.findUnique({
        where: { assignmentId_studentId: { assignmentId: assignment.id, studentId } },
        include: { files: { where: { deletedAt: null }, select: { id: true } } },
      });
      if (!existing || existing.rawScore === null) throw conflict('This student has no grade to take back.', 'NOT_GRADED');

      const hadSomething = Boolean(existing.submittedAt) || Boolean((existing.textContent ?? '').trim()) || existing.files.length > 0;
      const now = new Date();
      const cleared = {
        rawScore: null, finalScore: null, penaltyPercent: 0, rubricScores: Prisma.DbNull,
        feedback: null, gradedById: null, gradedAt: null, returnedAt: null,
      };

      if (hadSomething) {
        // A handed-in attempt: keep it, ungrade it.
        await tx.assignmentSubmission.update({ where: { id: existing.id }, data: { ...cleared, status: 'SUBMITTED' } });
      } else {
        // Nothing was ever handed in. With an extension still running the student is expected to
        // submit, so the row stays as a plain placeholder; otherwise the row was only ever there to
        // hold the score, so it goes, and nothing about this student remains.
        if (existing.reopenedUntil && existing.reopenedUntil > now) {
          await tx.assignmentSubmission.update({
            where: { id: existing.id },
            data: { ...cleared, status: 'DRAFT', isLate: false },
          });
        } else {
          await tx.assignmentSubmission.delete({ where: { id: existing.id } });
        }
      }

      if (assignment.gradeItem) {
        await recordGrade(tx, {
          gradeItemId: assignment.gradeItem.id, studentId, score: null, status: 'UNGRADED',
          isLate: false, feedback: null, source: 'AUTO_SYNC', changedById: req.user.id, reason: 'Grade taken back: no work was handed in',
        });
        // recordGrade keeps the old grader on the row; on an ungraded entry that reads as if
        // somebody had graded it. The history keeps the record of who did and what changed.
        await tx.gradeEntry.updateMany({
          where: { gradeItemId: assignment.gradeItem.id, studentId, status: 'UNGRADED' },
          data: { gradedById: null, gradedAt: null },
        });
      }

      // Removing the grade removes any "Graded" notice the student was sent about it.
      let notifications = 0;
      if (existing.status === 'RETURNED' || existing.returnedAt) {
        const removed = await tx.notification.deleteMany({
          where: { userId: studentId, type: 'assignment.returned', link: `/classes/${cls.id}/assignments/${assignment.id}` },
        });
        notifications = removed.count;
      }

      await audit(req, {
        action: 'submission.ungrade',
        entityType: 'AssignmentSubmission',
        entityId: hadSomething ? existing.id : null,
        classId: cls.id,
        summary: hadSomething
          ? `Took back the grade for "${assignment.title}" — the submission stays, ungraded`
          : `Took back the grade for "${assignment.title}" — nothing had been handed in`,
        before: { rawScore: existing.rawScore, finalScore: existing.finalScore, status: existing.status },
        after: { submissionRemoved: !hadSomething && !(existing.reopenedUntil && existing.reopenedUntil > now) },
      }, tx);

      return { hadSomething, notifications };
    });

    ok(res, {
      status: result.hadSomething ? 'SUBMITTED' : 'NOT_SUBMITTED',
      removed: !result.hadSomething,
      notificationsRemoved: result.notifications,
    });
  },
);

/** Return graded work to students (all of it, or the selected students). */
assignmentsRouter.post('/:assignmentId/return', validate({ params: assignmentParams, body: z.object({ studentIds: z.array(zId).max(1000).optional() }) }), async (req, res) => {
  const { assignment, cls } = await loadManaged(req);
  const now = new Date();
  const graded = await prisma.assignmentSubmission.findMany({
    where: { assignmentId: assignment.id, status: 'GRADED', ...(req.valid.body.studentIds ? { studentId: { in: req.valid.body.studentIds } } : {}) },
    select: { id: true, studentId: true },
  });
  if (graded.length > 0) {
    await prisma.assignmentSubmission.updateMany({ where: { id: { in: graded.map((g) => g.id) }, status: 'GRADED' }, data: { status: 'RETURNED', returnedAt: now } });
    const activeIds = await prisma.enrollment.findMany({ where: { classId: cls.id, studentId: { in: graded.map((g) => g.studentId) }, status: 'ENROLLED' }, select: { studentId: true } });
    await notify(activeIds.map((e) => e.studentId), {
      type: 'assignment.returned',
      title: `Graded: ${assignment.title}`,
      body: `${classLabel(cls)} — your score and feedback have been returned.`,
      link: `/classes/${cls.id}/assignments/${assignment.id}`,
      classId: cls.id,
    });
  }
  ok(res, { returned: graded.length });
});

/** Let one student submit (again) after the deadline or after grading. */
assignmentsRouter.post(
  '/:assignmentId/submissions/:studentId/reopen',
  validate({ params: idParams('assignmentId', 'studentId'), body: z.object({ until: zDateTime, note: z.string().trim().max(500).optional() }) }),
  async (req, res) => {
    const { assignment, cls } = await loadManaged(req);
    const { studentId } = req.valid.params;
    const { until, note } = req.valid.body;
    if (until <= new Date()) throw fieldErrors({ until: 'Choose a time in the future.' });
    const enrollment = await prisma.enrollment.findUnique({ where: { classId_studentId: { classId: cls.id, studentId } }, select: { status: true } });
    if (enrollment?.status !== 'ENROLLED') throw notFound('Student');
    const row = await prisma.assignmentSubmission.upsert({
      where: { assignmentId_studentId: { assignmentId: assignment.id, studentId } },
      create: { assignmentId: assignment.id, studentId, reopenedUntil: until },
      update: { reopenedUntil: until },
    });
    const tz = await getTimeZone();
    await audit(req, { action: 'submission.reopen', entityType: 'AssignmentSubmission', entityId: row.id, classId: cls.id, summary: `Reopened "${assignment.title}" for one student until ${until.toISOString()}${note ? ` — ${plainText(note, 500)}` : ''}` });
    await notify([studentId], {
      type: 'assignment.reopened',
      title: `You can submit again: ${assignment.title}`,
      body: note ? plainText(note, 200) : `${classLabel(cls)} — open until ${formatDateTimeInZone(until, tz)}.`,
      link: `/classes/${cls.id}/assignments/${assignment.id}`,
      classId: cls.id,
    });
    ok(res, { reopenedUntil: row.reopenedUntil });
  },
);

/** Submitted work as one ZIP, scoped to the selected submissions filter. */
assignmentsRouter.get('/:assignmentId/submissions-archive', validate({
  params: assignmentParams,
  query: z.object({ filter: z.enum(['ALL', 'TO_GRADE', 'GRADED', 'MISSING']).default('ALL') }),
}), async (req, res) => {
  const { assignment, cls } = await loadManaged(req, { writable: false });
  await assertPermission(req.user, 'submissions.download');
  const filter = req.valid.query.filter;
  if (filter === 'MISSING') throw conflict('There are no submitted answers in the Missing filter.', 'NOTHING_TO_DOWNLOAD');
  const submissionStatuses = filter === 'TO_GRADE'
    ? { in: ['SUBMITTED', 'UNDER_REVIEW'] }
    : filter === 'GRADED'
      ? { in: ['GRADED', 'RETURNED'] }
      : { not: 'DRAFT' };
  const submissions = await prisma.assignmentSubmission.findMany({
    where: { assignmentId: assignment.id, status: submissionStatuses },
    include: { files: { where: { deletedAt: null } }, student: { select: { firstName: true, lastName: true, studentProfile: { select: { studentNumber: true } } } } },
  });
  if (submissions.length === 0) throw conflict('No submitted answers match the selected filter.', 'NOTHING_TO_DOWNLOAD');
  const total = submissions.reduce((sum, s) => sum + s.files.reduce((x, f) => x + f.sizeBytes, 0), 0);
  if (total > MAX_ARCHIVE_BYTES) throw new AppError(413, 'ARCHIVE_TOO_LARGE', 'These submissions are too large to download together. Download them student by student.');

  const entries = {};
  const usedFolders = new Set();
  for (const s of submissions) {
    let folder = safeFilename(`${s.student.lastName}, ${s.student.firstName}${s.student.studentProfile?.studentNumber ? ` (${s.student.studentProfile.studentNumber})` : ''}`) || 'student';
    while (usedFolders.has(folder)) folder = `${folder}_`;
    usedFolders.add(folder);
    if (s.textContent) {
      const html = `<!doctype html><meta charset="utf-8"><title>${escapeHtml(assignment.title)}</title><h1>${escapeHtml(assignment.title)}</h1><p><strong>${escapeHtml(fullName(s.student))}</strong> — submitted ${s.submittedAt?.toISOString() ?? ''}${s.isLate ? ' (late)' : ''}</p><hr>${s.textContent}`;
      entries[`${folder}/answer.html`] = new TextEncoder().encode(html);
    }
    const usedNames = new Set(['answer.html']);
    for (const f of s.files) {
      let name = safeFilename(f.originalName) || `file.${f.extension}`;
      while (usedNames.has(name)) name = `_${name}`;
      usedNames.add(name);
      try {
        entries[`${folder}/${name}`] = new Uint8Array(await readStoredFile(f));
      } catch {
        entries[`${folder}/${name}.MISSING.txt`] = new TextEncoder().encode('This file could not be read from storage.');
      }
    }
  }
  const auditFilter = filter === 'TO_GRADE' ? 'ungraded ' : filter === 'GRADED' ? 'graded ' : '';
  await audit(req, { action: 'submissions.download', entityType: 'Assignment', entityId: assignment.id, classId: cls.id, summary: `Downloaded ${submissions.length} ${auditFilter}submission(s) of "${assignment.title}"` });
  // Most uploads (PDF, DOCX, images) are already compressed, so the archive is stored, not deflated.
  const archiveSuffix = filter === 'TO_GRADE' ? 'submissions-to-grade' : filter === 'GRADED' ? 'submissions-graded' : 'submissions';
  sendBuffer(res, Buffer.from(zipSync(entries, { level: 0 })), `${safeFilename(`${cls.course.code}-${assignment.title}`)}-${archiveSuffix}.zip`, 'application/zip');
});
