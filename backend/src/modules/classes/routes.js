// Classes: create/manage, schedules, enrolment codes, archive/restore.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db/prisma.js';
import { applyClassOrder, savedClassOrder } from '../../lib/classOrder.js';
import { conflict, fieldErrors, forbidden, notFound } from '../../lib/errors.js';
import {
  created, fullName, idParams, noContent, ok, pageMeta, pageQuery, paging, userSelect, zHtml, zId, zTime,
} from '../../lib/http.js';
import { plainText, sanitizeRichText } from '../../lib/sanitize.js';
import { minutesOf } from '../../lib/time.js';
import { randomCode } from '../../lib/tokens.js';
import { assertPermission, requireAuth, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { audit } from '../../services/audit.js';
import { hasPermission } from '../../services/permissions.js';
import { getSetting } from '../../services/settings.js';
import { schoolOfRequest } from '../../services/school.js';
import { createDefaultGradeSetup } from '../gradebook/defaults.js';
import { copyModule } from '../content/routes.js';
import { loadClassAccess, requireClassManager, requireWritableClassManager } from './access.js';
import { copyClassSetup } from './copySetup.js';

export const classesRouter = Router();
classesRouter.use(requireAuth);

export const CLASS_COLORS = ['indigo', 'violet', 'sky', 'teal', 'emerald', 'amber', 'rose', 'slate'];

const listInclude = {
  course: { select: { id: true, code: true, title: true, units: true } },
  section: { select: { id: true, name: true, campusId: true, yearLevel: true, programId: true } },
  campus: { select: { id: true, code: true, name: true, shortName: true } },
  department: { select: { id: true, code: true, name: true } },
  semester: { select: { id: true, name: true, startDate: true, endDate: true, isCurrent: true, academicYear: { select: { id: true, name: true } } } },
  teacher: { select: { ...userSelect, email: true } },
  schedules: { orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }] },
};

export function serializeClass(cls, { role, counts } = {}) {
  const manage = role === 'TEACHER' || role === 'ADMIN';
  return {
    id: cls.id,
    // The school (and, through the section, the campus) the class belongs to: a teacher of one
    // school never sees a class of another, and the class form filters sections by campus.
    schoolId: cls.schoolId,
    course: cls.course,
    section: cls.section,
    // Where the class meets and who offers it: what the class list is filtered by.
    campusId: cls.campusId ?? null,
    campus: cls.campus ? { id: cls.campus.id, code: cls.campus.code, name: cls.campus.name, shortName: cls.campus.shortName } : null,
    departmentId: cls.departmentId ?? null,
    department: cls.department ? { id: cls.department.id, code: cls.department.code, name: cls.department.name } : null,
    semester: cls.semester
      ? { id: cls.semester.id, name: cls.semester.name, isCurrent: cls.semester.isCurrent, academicYear: cls.semester.academicYear }
      : undefined,
    teacher: cls.teacher
      ? { id: cls.teacher.id, name: fullName(cls.teacher), avatarFileId: cls.teacher.avatarFileId, email: cls.teacher.email }
      : undefined,
    title: `${cls.course.code} — ${cls.course.title}`,
    description: cls.description,
    room: cls.room,
    color: cls.color,
    status: cls.status,
    archivedAt: cls.archivedAt,
    schedules: (cls.schedules ?? []).map((s) => ({ id: s.id, dayOfWeek: s.dayOfWeek, startTime: s.startTime, endTime: s.endTime, room: s.room })),
    enrollmentRequiresApproval: cls.enrollmentRequiresApproval,
    classmatesVisible: cls.classmatesVisible,
    aiStudyCoachEnabled: Boolean(cls.aiStudyCoachEnabled),
    gradeRankingEnabled: Boolean(cls.gradeRankingEnabled),
    gradeRankingShowScores: cls.gradeRankingShowScores !== false,
    gradesFinalizedAt: cls.gradesFinalizedAt,
    myRole: role,
    // The enrolment code is a secret shared by the teacher — students never receive it from the API.
    ...(manage ? { enrollmentCode: cls.enrollmentCode, enrollmentCodeEnabled: cls.enrollmentCodeEnabled } : {}),
    ...(counts ?? {}),
    createdAt: cls.createdAt,
  };
}

async function uniqueEnrollmentCode(tx) {
  for (let i = 0; i < 20; i += 1) {
    const code = randomCode(7);
    if (!(await tx.class.findUnique({ where: { enrollmentCode: code }, select: { id: true } }))) return code;
  }
  throw new Error('could not generate a unique enrolment code');
}

const scheduleSchema = z
  .object({ dayOfWeek: z.number().int().min(0).max(6), startTime: zTime, endTime: zTime, room: z.string().trim().max(60).nullable().optional() })
  .refine((s) => minutesOf(s.endTime) > minutesOf(s.startTime), { message: 'End time must be after the start time', path: ['endTime'] });

/**
 * The campus a teacher works from: the one their department sits in. Catalogue codes are unique
 * inside a campus, so this is where a course or section a teacher adds by name is filed.
 */
async function teacherCampusId(tx, departmentId) {
  if (!departmentId) return null;
  const department = await tx.department.findUnique({ where: { id: departmentId }, select: { campusId: true } });
  return department?.campusId ?? null;
}

function assertNoScheduleOverlap(schedules) {
  for (let i = 0; i < schedules.length; i += 1) {
    for (let j = i + 1; j < schedules.length; j += 1) {
      const a = schedules[i];
      const b = schedules[j];
      if (a.dayOfWeek === b.dayOfWeek && minutesOf(a.startTime) < minutesOf(b.endTime) && minutesOf(b.startTime) < minutesOf(a.endTime)) {
        throw fieldErrors({ schedules: 'Two of the meeting times overlap on the same day.' });
      }
    }
  }
}

/**
 * Meetings of the teacher's other active classes (same semester) that collide with the given
 * schedule. Returned as a warning — a teacher may deliberately merge two sections.
 */
async function teacherScheduleConflicts(teacherId, semesterId, schedules, excludeClassId) {
  if (schedules.length === 0) return [];
  const others = await prisma.classSchedule.findMany({
    where: { class: { teacherId, semesterId, status: 'ACTIVE', ...(excludeClassId ? { id: { not: excludeClassId } } : {}) } },
    include: { class: { select: { id: true, course: { select: { code: true } }, section: { select: { name: true } } } } },
  });
  const conflicts = [];
  for (const s of schedules) {
    for (const o of others) {
      if (s.dayOfWeek === o.dayOfWeek && minutesOf(s.startTime) < minutesOf(o.endTime) && minutesOf(o.startTime) < minutesOf(s.endTime)) {
        conflicts.push({
          dayOfWeek: s.dayOfWeek,
          startTime: o.startTime,
          endTime: o.endTime,
          classId: o.class.id,
          className: `${o.class.course.code}${o.class.section ? ` · ${o.class.section.name}` : ''}`,
        });
      }
    }
  }
  return conflicts;
}

// ── List ──────────────────────────────────────────────────────────────────────
classesRouter.get(
  '/',
  validate({
    query: z.object({
      status: z.enum(['ACTIVE', 'ARCHIVED', 'ALL']).default('ACTIVE'),
      semesterId: zId.optional(),
      search: z.string().trim().max(100).optional(),
      teacherId: zId.optional(),
      /** The campus the class meets in; a teacher's own campus when they do not choose one. */
      campusId: zId.optional(),
      /** The college that offers the class. */
      departmentId: zId.optional(),
      ...pageQuery,
      pageSize: z.coerce.number().int().min(1).max(200).default(100),
    }),
  }),
  async (req, res) => {
    const q = req.valid.query;
    // A teacher opens on their own campus unless they ask for another or for all of them. The
    // default is added only when it cannot hide a class: a teacher's class is theirs, and one
    // recorded on no campus (made before campuses were, or by a teacher who has not chosen one yet)
    // stays in view rather than disappearing from the list.
    const ownCampusId = req.user.role === 'TEACHER' ? req.user.teacherProfile?.campusId ?? null : null;
    const where = {
      ...(q.status === 'ALL' ? {} : { status: q.status }),
      ...(q.semesterId ? { semesterId: q.semesterId } : {}),
      ...(q.campusId ? { campusId: q.campusId } : {}),
      ...(q.departmentId ? { departmentId: q.departmentId } : {}),
      ...(q.search
        ? {
            OR: [
              { course: { code: { contains: q.search, mode: 'insensitive' } } },
              { course: { title: { contains: q.search, mode: 'insensitive' } } },
              { section: { name: { contains: q.search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const filters = { ...where };
    // A teacher who chose no campus sees their own, and any class on no campus at all. It goes in
    // an AND so a search's OR does not replace it (one OR key would keep only the last).
    if (!q.campusId && ownCampusId) {
      filters.AND = [...(filters.AND ?? []), { OR: [{ campusId: ownCampusId }, { campusId: null }] }];
    }
    if (req.user.role === 'TEACHER') filters.teacherId = req.user.id;
    else if (req.user.role === 'STUDENT') filters.enrollments = { some: { studentId: req.user.id, status: 'ENROLLED' } };
    else {
      // An administrator sees the classes of their school (a platform administrator, of every one).
      if (req.user.schoolId) filters.schoolId = req.user.schoolId;
      if (q.teacherId) filters.teacherId = q.teacherId;
    }

    const order = req.user.role === 'TEACHER' && q.status === 'ACTIVE' && !q.search && !q.departmentId
      ? savedClassOrder(req.user)
      : [];
    const orderBy = [{ status: 'asc' }, { semester: { startDate: 'desc' } }, { course: { code: 'asc' } }];
    const [total, rawClasses] = await Promise.all([
      prisma.class.count({ where: filters }),
      prisma.class.findMany({
        where: filters,
        include: listInclude,
        orderBy,
        ...(order.length > 0 ? { take: 500 } : paging(q)),
      }),
    ]);
    let classes = rawClasses;
    if (order.length > 0) {
      if (total <= 500) {
        const { skip, take } = paging(q);
        classes = applyClassOrder(rawClasses, order).slice(skip, skip + take);
      } else {
        classes = await prisma.class.findMany({ where: filters, include: listInclude, orderBy, ...paging(q) });
      }
    }
    const ids = classes.map((c) => c.id);
    const grouped = ids.length
      ? await prisma.enrollment.groupBy({ by: ['classId', 'status'], where: { classId: { in: ids } }, _count: { _all: true } })
      : [];
    const countOf = (classId, status) => grouped.find((g) => g.classId === classId && g.status === status)?._count._all ?? 0;
    const role = req.user.role;
    ok(
      res,
      classes.map((c) =>
        serializeClass(c, {
          role,
          counts: {
            studentCount: countOf(c.id, 'ENROLLED'),
            ...(role !== 'STUDENT' ? { pendingCount: countOf(c.id, 'PENDING') } : {}),
          },
        }),
      ),
      pageMeta(q, total),
    );
  },
);

// ── Create ────────────────────────────────────────────────────────────────────
const classBody = z.object({
  courseId: zId.optional(),
  newCourse: z
    .object({
      code: z.string().trim().min(2).max(20),
      title: z.string().trim().min(2).max(150),
      units: z.number().min(0).max(12).default(3),
    })
    .optional(),
  sectionId: zId.nullable().optional(),
  newSectionName: z.string().trim().min(1).max(60).optional(),
  /** The campus the class meets in: the section list is filtered by it, and a new section joins it. */
  campusId: zId.nullable().optional(),
  semesterId: zId,
  teacherId: zId.optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  room: z.string().trim().max(60).nullable().optional(),
  color: z.enum(CLASS_COLORS).optional(),
  schedules: z.array(scheduleSchema).max(14).default([]),
  enrollmentRequiresApproval: z.boolean().optional(),
  classmatesVisible: z.boolean().optional(),
  aiStudyCoachEnabled: z.boolean().optional(),
  gradeRankingEnabled: z.boolean().optional(),
  gradeRankingShowScores: z.boolean().optional(),
});

classesRouter.post('/', requireRole('TEACHER', 'ADMIN'), validate({ body: classBody }), async (req, res) => {
  const body = req.valid.body;
  await assertPermission(req.user, 'class.create');
  if (!body.courseId && !body.newCourse) throw fieldErrors({ courseId: 'Choose a course or enter a new one.' });
  if ((body.newCourse || body.newSectionName) && !(await hasPermission(req.user.role, 'catalog.create'))) {
    throw forbidden('Only the administrator can add new courses or sections. Choose one from the list.', 'PERMISSION_DENIED');
  }
  assertNoScheduleOverlap(body.schedules);

  let teacherId = req.user.id;
  let teacherDepartmentId = req.user.role === 'TEACHER' ? req.user.teacherProfile?.departmentId ?? null : null;
  let teacherSchoolId = req.user.schoolId ?? null;
  if (req.user.role === 'ADMIN') {
    if (!body.teacherId) throw fieldErrors({ teacherId: 'Choose the teacher for this class.' });
    const teacher = await prisma.user.findFirst({
      where: { id: body.teacherId, role: 'TEACHER', status: 'ACTIVE' },
      select: { id: true, schoolId: true, teacherProfile: { select: { departmentId: true } } },
    });
    if (!teacher) throw fieldErrors({ teacherId: 'Choose an active teacher account.' });
    teacherId = teacher.id;
    teacherDepartmentId = teacher.teacherProfile?.departmentId ?? null;
    teacherSchoolId = teacher.schoolId ?? teacherSchoolId ?? (await schoolOfRequest(req))?.id ?? null;
  }
  const semester = await prisma.semester.findUnique({ where: { id: body.semesterId } });
  if (!semester) throw fieldErrors({ semesterId: 'Choose a semester.' });
  // A class belongs to one school: its teacher's, or (for a platform administrator) the semester's.
  const schoolId = req.user.role === 'TEACHER' ? teacherSchoolId : (teacherSchoolId ?? semester.schoolId);
  if (req.user.schoolId && semester.schoolId !== req.user.schoolId) throw fieldErrors({ semesterId: 'Choose a semester of your school.' });
  const classmatesDefault = await getSetting('privacy.classmatesVisibleDefault');

  const cls = await prisma.$transaction(async (tx) => {
    // What the class is made of, kept on the class so the list can be filtered by campus and
    // department without a join. Filled in as the course and section are chosen below.
    let classCampusId = body.campusId ?? (req.user.role === 'TEACHER' ? req.user.teacherProfile?.campusId ?? null : null);
    let classDepartmentId = teacherDepartmentId;
    let courseId = body.courseId;
    if (courseId) {
      const course = await tx.course.findFirst({ where: { id: courseId, isActive: true, ...(schoolId ? { schoolId } : {}) }, select: { id: true, departmentId: true, schoolId: true, campusId: true } });
      if (!course) throw fieldErrors({ courseId: 'Choose a course from the list.' });
      // A teacher may teach a course of another department: the department on their profile is
      // where they belong, not the only one they can stand in front of a class for. The limit that
      // matters is the school (and, below, the campus the section meets on), so a course of the
      // same school is theirs to choose. The class is filed under the course's department.
      classDepartmentId = course.departmentId ?? classDepartmentId;
      classCampusId = classCampusId ?? course.campusId ?? null;
    } else {
      const code = plainText(body.newCourse.code, 20).toUpperCase().replace(/\s+/g, ' ');
      const title = plainText(body.newCourse.title, 150);
      if (!code || !title) throw fieldErrors({ 'newCourse.code': 'Enter a subject code and title.' });
      // A course code is unique inside a campus, so the course this reuses is one of the campus the
      // class meets in — another campus's "IT 101" is a different course, with its own record.
      // The teacher's campus is where the class meets unless the form says otherwise.
      const campusId = body.campusId ?? (await teacherCampusId(tx, teacherDepartmentId));
      const existing = await tx.course.findFirst({
        where: { code: { equals: code, mode: 'insensitive' }, campusId: campusId ?? null, ...(schoolId ? { schoolId } : {}) },
        select: { id: true, departmentId: true, campusId: true },
      });
      // Reusing a subject already in the catalogue is how a teacher teaches outside their own
      // department: the department on their profile belongs to somebody else's course, and they
      // are the one standing in front of it. The course keeps its own department; the class is
      // filed under it below.
      courseId = existing
        ? existing.id
        : (await tx.course.create({ data: { code, title, units: body.newCourse.units, departmentId: teacherDepartmentId, campusId: campusId ?? null, ...(schoolId ? { schoolId } : {}) } })).id;
      if (existing) classDepartmentId = existing.departmentId ?? classDepartmentId;
    }

    let sectionId = body.sectionId ?? null;
    if (sectionId) {
      const section = await tx.section.findFirst({
        where: { id: sectionId, ...(schoolId ? { schoolId } : {}) },
        select: { id: true, campusId: true, departmentId: true },
      });
      if (!section) throw fieldErrors({ sectionId: 'Choose a section from the list.' });
      // The campus the class meets in and the section's own campus are the same: picking "BSIT 1A"
      // of Candon while the class meets at Main is a mistake worth saying out loud. Without a
      // campus on the form, the teacher's own campus is the one that has to match.
      const wantedCampusId = body.campusId ?? (await teacherCampusId(tx, teacherDepartmentId));
      if (wantedCampusId && section.campusId && wantedCampusId !== section.campusId) {
        throw fieldErrors({ sectionId: 'That section belongs to another campus. Choose the campus it meets at, or another section.' });
      }
      if (section.campusId) classCampusId = section.campusId;
      classDepartmentId = classDepartmentId ?? section.departmentId ?? null;
    } else if (body.newSectionName) {
      const name = plainText(body.newSectionName, 60);
      // A section name is unique inside a campus: "BSIT 1A" exists at the Main campus and again at
      // Candon, and a class at one must not be filed under the other's section.
      const sectionCampusId = body.campusId ?? classCampusId ?? (await teacherCampusId(tx, teacherDepartmentId));
      classCampusId = sectionCampusId ?? classCampusId;
      const existing = await tx.section.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, campusId: sectionCampusId ?? null, ...(schoolId ? { schoolId } : {}) } });
      sectionId = existing
        ? existing.id
        : (await tx.section.create({ data: { name, ...(schoolId ? { schoolId } : {}), campusId: sectionCampusId ?? null, ...(teacherDepartmentId ? { departmentId: teacherDepartmentId } : {}) } })).id;
    }

    const duplicate = await tx.class.findFirst({
      where: { courseId, sectionId, semesterId: body.semesterId, teacherId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (duplicate) {
      throw conflict('You already have an active class for this course, section and semester.', 'DUPLICATE_CLASS');
    }

    const row = await tx.class.create({
      data: {
        courseId,
        sectionId,
        campusId: classCampusId,
        departmentId: classDepartmentId,
        semesterId: body.semesterId,
        teacherId,
        ...(schoolId ? { schoolId } : {}),
        description: body.description ? plainText(body.description, 2000) : null,
        room: body.room ? plainText(body.room, 60) : null,
        color: body.color ?? CLASS_COLORS[Math.floor(Math.random() * CLASS_COLORS.length)],
        enrollmentCode: await uniqueEnrollmentCode(tx),
        enrollmentRequiresApproval: body.enrollmentRequiresApproval ?? false,
        classmatesVisible: body.classmatesVisible ?? classmatesDefault,
        aiStudyCoachEnabled: body.aiStudyCoachEnabled ?? false,
        gradeRankingEnabled: body.gradeRankingEnabled ?? false,
        gradeRankingShowScores: body.gradeRankingShowScores ?? true,
        schedules: { create: body.schedules.map((s) => ({ dayOfWeek: s.dayOfWeek, startTime: s.startTime, endTime: s.endTime, room: s.room || null })) },
      },
      include: listInclude,
    });
    await createDefaultGradeSetup(tx, row.id);
    await audit(req, { action: 'class.create', entityType: 'Class', entityId: row.id, classId: row.id, summary: `Created class ${row.course.code}` }, tx);
    return row;
  });

  const conflicts = await teacherScheduleConflicts(teacherId, body.semesterId, body.schedules, cls.id);
  created(res, { ...serializeClass(cls, { role: req.user.role, counts: { studentCount: 0, pendingCount: 0 } }), scheduleConflicts: conflicts });
});

// ── Read ──────────────────────────────────────────────────────────────────────
classesRouter.get('/:classId', validate({ params: idParams('classId') }), async (req, res) => {
  const { classId } = req.valid.params;
  const access = await loadClassAccess(req.user, classId);
  const cls = await prisma.class.findUnique({
    where: { id: classId },
    include: { ...listInclude, teacher: { select: { ...userSelect, email: true, teacherProfile: { select: { consultationHours: true, position: true } } } } },
  });
  const [studentCount, pendingCount] = await Promise.all([
    prisma.enrollment.count({ where: { classId, status: 'ENROLLED' } }),
    access.canManage ? prisma.enrollment.count({ where: { classId, status: 'PENDING' } }) : Promise.resolve(undefined),
  ]);
  ok(res, {
    ...serializeClass(cls, { role: access.role, counts: { studentCount, ...(access.canManage ? { pendingCount } : {}) } }),
    teacher: {
      id: cls.teacher.id,
      name: fullName(cls.teacher),
      email: cls.teacher.email,
      avatarFileId: cls.teacher.avatarFileId,
      position: cls.teacher.teacherProfile?.position ?? null,
      consultationHours: cls.teacher.teacherProfile?.consultationHours ?? null,
    },
    syllabusHtml: cls.syllabusHtml ?? '',
    learningOutcomes: Array.isArray(cls.learningOutcomes) ? cls.learningOutcomes : [],
  });
});

// ── Update ────────────────────────────────────────────────────────────────────
const updateBody = z.object({
  description: z.string().trim().max(2000).nullable().optional(),
  room: z.string().trim().max(60).nullable().optional(),
  color: z.enum(CLASS_COLORS).optional(),
  sectionId: zId.nullable().optional(),
  schedules: z.array(scheduleSchema).max(14).optional(),
  enrollmentCodeEnabled: z.boolean().optional(),
  enrollmentRequiresApproval: z.boolean().optional(),
  classmatesVisible: z.boolean().optional(),
  aiStudyCoachEnabled: z.boolean().optional(),
  gradeRankingEnabled: z.boolean().optional(),
  gradeRankingShowScores: z.boolean().optional(),
  syllabusHtml: zHtml.optional(),
  learningOutcomes: z.array(z.string().trim().min(1).max(500)).max(30).optional(),
  // Administrators may reassign a class to another teacher.
  teacherId: zId.optional(),
});

classesRouter.patch('/:classId', validate({ params: idParams('classId'), body: updateBody }), async (req, res) => {
  const { classId } = req.valid.params;
  const body = req.valid.body;
  const { cls } = await requireWritableClassManager(req.user, classId);
  const data = {};
  if (body.description !== undefined) data.description = body.description ? plainText(body.description, 2000) : null;
  if (body.room !== undefined) data.room = body.room ? plainText(body.room, 60) : null;
  if (body.color !== undefined) data.color = body.color;
  if (body.enrollmentCodeEnabled !== undefined) data.enrollmentCodeEnabled = body.enrollmentCodeEnabled;
  if (body.enrollmentRequiresApproval !== undefined) data.enrollmentRequiresApproval = body.enrollmentRequiresApproval;
  if (body.classmatesVisible !== undefined) data.classmatesVisible = body.classmatesVisible;
  if (body.aiStudyCoachEnabled !== undefined) data.aiStudyCoachEnabled = body.aiStudyCoachEnabled;
  if (body.gradeRankingEnabled !== undefined) data.gradeRankingEnabled = body.gradeRankingEnabled;
  if (body.gradeRankingShowScores !== undefined) data.gradeRankingShowScores = body.gradeRankingShowScores;
  if (body.syllabusHtml !== undefined) data.syllabusHtml = sanitizeRichText(body.syllabusHtml);
  if (body.learningOutcomes !== undefined) data.learningOutcomes = body.learningOutcomes.map((o) => plainText(o, 500)).filter(Boolean);
  if (body.sectionId !== undefined) {
    const section = body.sectionId
      ? await prisma.section.findFirst({ where: { id: body.sectionId, schoolId: cls.schoolId }, select: { id: true, campusId: true, departmentId: true } })
      : null;
    if (body.sectionId && !section) throw fieldErrors({ sectionId: 'Choose a section from the list.' });
    data.sectionId = body.sectionId;
    // The class moves with its section: where it meets, and who offers it.
    if (section?.campusId) data.campusId = section.campusId;
    if (section?.departmentId && !cls.departmentId) data.departmentId = section.departmentId;
  }
  if (body.teacherId !== undefined && body.teacherId !== cls.teacherId) {
    if (req.user.role !== 'ADMIN') throw forbidden('Only an administrator can reassign a class.');
    const teacher = await prisma.user.findFirst({
      where: { id: body.teacherId, role: 'TEACHER', status: 'ACTIVE' },
      select: { id: true, teacherProfile: { select: { departmentId: true, campusId: true } } },
    });
    if (!teacher) throw fieldErrors({ teacherId: 'Choose an active teacher account.' });
    data.teacherId = teacher.id;
    // The class follows the teacher to their campus and college when the class records neither.
    if (!cls.campusId && teacher.teacherProfile?.campusId) data.campusId = teacher.teacherProfile.campusId;
    if (!cls.departmentId && teacher.teacherProfile?.departmentId) data.departmentId = teacher.teacherProfile.departmentId;
  }
  if (body.schedules) assertNoScheduleOverlap(body.schedules);

  const updated = await prisma.$transaction(async (tx) => {
    if (body.schedules) {
      await tx.classSchedule.deleteMany({ where: { classId } });
      await tx.classSchedule.createMany({
        data: body.schedules.map((s) => ({ classId, dayOfWeek: s.dayOfWeek, startTime: s.startTime, endTime: s.endTime, room: s.room || null })),
      });
    }
    const row = await tx.class.update({ where: { id: classId }, data, include: listInclude });
    await audit(req, {
      action: data.teacherId ? 'class.reassign' : 'class.update',
      entityType: 'Class',
      entityId: classId,
      classId,
      summary: data.teacherId ? 'Class reassigned to another teacher' : 'Class settings updated',
      after: { ...data, syllabusHtml: undefined, schedules: body.schedules },
    }, tx);
    return row;
  });
  const conflicts = body.schedules ? await teacherScheduleConflicts(updated.teacherId, updated.semesterId, body.schedules, classId) : [];
  ok(res, { ...serializeClass(updated, { role: req.user.role }), scheduleConflicts: conflicts });
});

// ── Enrolment code ────────────────────────────────────────────────────────────
classesRouter.post('/:classId/enrollment-code/regenerate', validate({ params: idParams('classId') }), async (req, res) => {
  const { classId } = req.valid.params;
  await requireWritableClassManager(req.user, classId);
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.class.update({
      where: { id: classId },
      data: { enrollmentCode: await uniqueEnrollmentCode(tx), enrollmentCodeEnabled: true },
      select: { enrollmentCode: true, enrollmentCodeEnabled: true },
    });
    await audit(req, { action: 'class.code_regenerated', entityType: 'Class', entityId: classId, classId, summary: 'Enrolment code regenerated' }, tx);
    return row;
  });
  ok(res, updated);
});

const copyClassBody = z.object({
  semesterId: zId,
  sectionId: zId.nullable().optional(),
  newSectionName: z.string().trim().min(1).max(60).optional(),
  room: z.string().trim().max(60).nullable().optional(),
  color: z.enum(CLASS_COLORS).optional(),
  teacherId: zId.optional(),
  includeModules: z.boolean().default(true),
  includeAssignments: z.boolean().default(true),
  includeQuizzes: z.boolean().default(true),
  includeGradeSetup: z.boolean().default(true),
  includeSyllabus: z.boolean().default(true),
});

// ── Whole-class semester rollover / cloning ───────────────────────────────────
classesRouter.post('/:classId/copy', requireRole('TEACHER', 'ADMIN'), validate({ params: idParams('classId'), body: copyClassBody }), async (req, res) => {
  const { classId } = req.valid.params;
  const body = req.valid.body;
  await assertPermission(req.user, 'class.create');
  const { cls: source } = await requireClassManager(req.user, classId);

  if (body.newSectionName && !(await hasPermission(req.user.role, 'catalog.create'))) {
    throw forbidden('Only the administrator can add new sections. Choose one from the list.', 'PERMISSION_DENIED');
  }
  const semester = await prisma.semester.findUnique({ where: { id: body.semesterId } });
  if (!semester) throw fieldErrors({ semesterId: 'Choose a semester.' });
  if (semester.schoolId !== source.schoolId) throw fieldErrors({ semesterId: 'Choose a semester of the same school as this class.' });

  let teacherId = source.teacherId;
  if (req.user.role === 'ADMIN' && body.teacherId) {
    const teacher = await prisma.user.findFirst({ where: { id: body.teacherId, role: 'TEACHER', status: 'ACTIVE' }, select: { id: true } });
    if (!teacher) throw fieldErrors({ teacherId: 'Choose an active teacher account.' });
    teacherId = teacher.id;
  }

  const outcome = await prisma.$transaction(async (tx) => {
    let sectionId = body.sectionId !== undefined ? body.sectionId : source.sectionId;
    let sectionCampusId = null;
    if (sectionId) {
      const section = await tx.section.findFirst({ where: { id: sectionId, schoolId: source.schoolId }, select: { id: true, campusId: true } });
      if (!section) throw fieldErrors({ sectionId: 'Choose a section from the list.' });
      sectionCampusId = section.campusId;
    } else if (body.newSectionName) {
      const name = plainText(body.newSectionName, 60);
      sectionCampusId = source.section?.campusId ?? null;
      const existing = await tx.section.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, campusId: sectionCampusId, schoolId: source.schoolId } });
      sectionId = existing
        ? existing.id
        : (await tx.section.create({ data: { name, schoolId: source.schoolId, campusId: sectionCampusId } })).id;
    }
    const copiedCampusId = sectionCampusId ?? source.campusId ?? null;

    const duplicate = await tx.class.findFirst({
      where: { courseId: source.courseId, sectionId, semesterId: body.semesterId, teacherId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (duplicate) {
      throw conflict('An active class for this course, section, and semester already exists.', 'DUPLICATE_CLASS');
    }

    const createdClass = await tx.class.create({
      data: {
        courseId: source.courseId,
        sectionId,
        semesterId: body.semesterId,
        teacherId,
        schoolId: source.schoolId,
        // The copy meets where its section does, else where the class it was copied from meets.
        campusId: copiedCampusId,
        departmentId: source.departmentId,
        description: source.description,
        room: body.room !== undefined ? (body.room ? plainText(body.room, 60) : null) : source.room,
        color: body.color ?? source.color,
        enrollmentCode: await uniqueEnrollmentCode(tx),
        enrollmentRequiresApproval: source.enrollmentRequiresApproval,
        classmatesVisible: source.classmatesVisible,
        aiStudyCoachEnabled: source.aiStudyCoachEnabled,
        gradeRankingEnabled: source.gradeRankingEnabled,
        gradeRankingShowScores: source.gradeRankingShowScores,
        syllabusHtml: body.includeSyllabus ? source.syllabusHtml : null,
        learningOutcomes: body.includeSyllabus ? source.learningOutcomes : [],
      },
      include: listInclude,
    });

    // Grade setup (periods + categories, keeping a source -> target category map for copied items)
    const categoryMap = new Map();
    const sourcePeriods = body.includeGradeSetup
      ? await tx.gradingPeriod.findMany({
          where: { classId: source.id },
          orderBy: { position: 'asc' },
          include: { categories: { orderBy: { position: 'asc' } } },
        })
      : [];

    if (sourcePeriods.length > 0) {
      for (const period of sourcePeriods) {
        const createdPeriod = await tx.gradingPeriod.create({
          data: { classId: createdClass.id, name: period.name, weight: period.weight, position: period.position },
        });
        for (const cat of period.categories) {
          const createdCat = await tx.gradeCategory.create({
            data: { periodId: createdPeriod.id, name: cat.name, kind: cat.kind, weight: cat.weight, position: cat.position },
          });
          categoryMap.set(cat.id, createdCat.id);
        }
      }
    } else {
      await createDefaultGradeSetup(tx, createdClass.id);
    }

    // Modules & lessons (always copied as DRAFT with prerequisites preserved)
    const moduleMap = new Map();
    const lessonMap = new Map();
    let moduleCount = 0;
    if (body.includeModules) {
      const sourceModules = await tx.learningModule.findMany({
        where: { classId: source.id, deletedAt: null },
        orderBy: { position: 'asc' },
      });
      for (const [index, mod] of sourceModules.entries()) {
        const { module: copiedMod, lessonMap: copiedLessonMap } = await copyModule(tx, mod, createdClass.id, req.user.id, index);
        moduleMap.set(mod.id, copiedMod.id);
        for (const [sourceLessonId, copiedLessonId] of copiedLessonMap) lessonMap.set(sourceLessonId, copiedLessonId);
      }
      for (const mod of sourceModules) {
        if (mod.prerequisiteModuleId && moduleMap.has(mod.prerequisiteModuleId)) {
          await tx.learningModule.update({
            where: { id: moduleMap.get(mod.id) },
            data: { prerequisiteModuleId: moduleMap.get(mod.prerequisiteModuleId) },
          });
        }
      }
      moduleCount = sourceModules.length;
    }

    // Assignments (copied as DRAFT without student deadlines)
    let assignmentCount = 0;
    if (body.includeAssignments) {
      const sourceAssignments = await tx.assignment.findMany({
        where: { classId: source.id, deletedAt: null },
        include: { gradeItem: true },
        orderBy: { createdAt: 'asc' },
      });
      for (const a of sourceAssignments) {
        const copiedAssignment = await tx.assignment.create({
          data: {
            classId: createdClass.id,
            moduleId: a.moduleId ? (moduleMap.get(a.moduleId) ?? null) : null,
            lessonId: a.lessonId ? (lessonMap.get(a.lessonId) ?? null) : null,
            title: a.title,
            instructionsHtml: a.instructionsHtml,
            points: a.points,
            status: 'DRAFT',
            allowLate: a.allowLate,
            latePenaltyType: a.latePenaltyType,
            latePenaltyValue: a.latePenaltyValue,
            latePenaltyMax: a.latePenaltyMax,
            allowText: a.allowText,
            allowFiles: a.allowFiles,
            maxFiles: a.maxFiles,
            allowResubmission: a.allowResubmission,
            rubricId: a.rubricId,
            createdById: req.user.id,
          },
        });
        if (a.gradeItem && categoryMap.has(a.gradeItem.categoryId)) {
          await tx.gradeItem.create({
            data: {
              classId: createdClass.id,
              categoryId: categoryMap.get(a.gradeItem.categoryId),
              title: copiedAssignment.title,
              maxPoints: copiedAssignment.points,
              source: 'ASSIGNMENT',
              assignmentId: copiedAssignment.id,
            },
          });
        }
      }
      assignmentCount = sourceAssignments.length;
    }

    // Quizzes / Exams (copied as DRAFT with questions & random pools preserved)
    let quizCount = 0;
    if (body.includeQuizzes) {
      const sourceQuizzes = await tx.quiz.findMany({
        where: { classId: source.id, deletedAt: null },
        include: {
          questions: { include: { question: { select: { deletedAt: true } } }, orderBy: { position: 'asc' } },
          pools: { include: { bank: { select: { deletedAt: true } } }, orderBy: { position: 'asc' } },
          gradeItem: true,
        },
        orderBy: { createdAt: 'asc' },
      });
      for (const q of sourceQuizzes) {
        const activeQuestions = q.questions.filter((qq) => !qq.question.deletedAt);
        const activePools = q.pools.filter((p) => !p.bank.deletedAt);
        const copiedQuiz = await tx.quiz.create({
          data: {
            classId: createdClass.id,
            moduleId: q.moduleId ? (moduleMap.get(q.moduleId) ?? null) : null,
            lessonId: q.lessonId ? (lessonMap.get(q.lessonId) ?? null) : null,
            title: q.title,
            instructionsHtml: q.instructionsHtml,
            kind: q.kind,
            status: 'DRAFT',
            timeLimitMinutes: q.timeLimitMinutes,
            maxAttempts: q.maxAttempts,
            attemptScoring: q.attemptScoring,
            passingPercent: q.passingPercent,
            shuffleQuestions: q.shuffleQuestions,
            shuffleChoices: q.shuffleChoices,
            strictMode: q.strictMode,
            violationWarnings: q.violationWarnings,
            resultVisibility: q.resultVisibility === 'AFTER_CLOSE' ? 'MANUAL' : q.resultVisibility,
            answerVisibility: q.answerVisibility,
            createdById: req.user.id,
            questions: { create: activeQuestions.map((qq) => ({ questionId: qq.questionId, points: qq.points, position: qq.position })) },
            pools: { create: activePools.map((p) => ({ bankId: p.bankId, topic: p.topic, difficulty: p.difficulty, type: p.type, count: p.count, pointsEach: p.pointsEach, position: p.position })) },
          },
        });
        if (q.gradeItem && categoryMap.has(q.gradeItem.categoryId)) {
          const totalPoints =
            activeQuestions.reduce((sum, qq) => sum + qq.points, 0) +
            activePools.reduce((sum, p) => sum + p.count * p.pointsEach, 0);
          await tx.gradeItem.create({
            data: {
              classId: createdClass.id,
              categoryId: categoryMap.get(q.gradeItem.categoryId),
              title: copiedQuiz.title,
              maxPoints: totalPoints > 0 ? totalPoints : q.gradeItem.maxPoints,
              source: 'QUIZ',
              quizId: copiedQuiz.id,
            },
          });
        }
      }
      quizCount = sourceQuizzes.length;
    }

    await audit(
      req,
      {
        action: 'class.copy',
        entityType: 'Class',
        entityId: createdClass.id,
        classId: createdClass.id,
        summary: `Rolled over ${moduleCount} module(s), ${assignmentCount} assignment(s), and ${quizCount} quiz(zes) from class ${source.course.code}`,
      },
      tx,
    );

    return {
      createdClass,
      summary: {
        modules: moduleCount,
        assignments: assignmentCount,
        quizzes: quizCount,
        periods: sourcePeriods.length,
      },
    };
  });

  created(res, {
    ...serializeClass(outcome.createdClass, { role: req.user.role, counts: { studentCount: 0, pendingCount: 0 } }),
    summary: outcome.summary,
  });
});

// ── Copy setup (category weights, grading policy, syllabus, outcomes) to existing classes ─
const copySetupBody = z.object({
  targetClassIds: z.array(zId).min(1, 'Choose at least one target class.').max(50),
  gradeWeights: z.boolean().default(true),
  gradePolicy: z.boolean().default(false),
  syllabus: z.boolean().default(true),
  learningOutcomes: z.boolean().default(true),
});

classesRouter.post('/:classId/copy-setup', requireRole('TEACHER', 'ADMIN'), validate({ params: idParams('classId'), body: copySetupBody }), async (req, res) => {
  const { classId } = req.valid.params;
  const body = req.valid.body;
  if (!body.gradeWeights && !body.gradePolicy && !body.syllabus && !body.learningOutcomes) {
    throw fieldErrors({ gradeWeights: 'Choose at least one item to copy (category weights, grading policy, syllabus, or learning outcomes).' });
  }
  const { cls: source } = await requireClassManager(req.user, classId);
  const targetIds = [...new Set(body.targetClassIds)].filter((id) => id !== classId);
  if (targetIds.length === 0) {
    throw fieldErrors({ targetClassIds: 'Choose at least one other class.' });
  }
  const targets = [];
  for (const tid of targetIds) {
    const access = await requireWritableClassManager(req.user, tid);
    targets.push(access.cls);
  }
  const allowAttendanceInGrades = body.gradeWeights ? Boolean(await getSetting('grading.allowAttendanceInGrades')) : false;

  const copied = await prisma.$transaction((tx) => copyClassSetup({
    tx,
    req,
    source,
    targets,
    options: {
      gradeWeights: body.gradeWeights,
      gradePolicy: body.gradePolicy,
      syllabus: body.syllabus,
      learningOutcomes: body.learningOutcomes,
    },
    allowAttendanceInGrades,
  }));

  ok(res, {
    sourceClassId: source.id,
    targets: copied,
    copied: {
      gradeWeights: body.gradeWeights,
      gradePolicy: body.gradePolicy,
      syllabus: body.syllabus,
      learningOutcomes: body.learningOutcomes,
    },
  });
});

// ── Archive / restore ─────────────────────────────────────────────────────────
classesRouter.post('/:classId/archive', validate({ params: idParams('classId') }), async (req, res) => {
  const { classId } = req.valid.params;
  const { cls } = await requireClassManager(req.user, classId);
  if (cls.status === 'ARCHIVED') throw conflict('This class is already archived.', 'ALREADY_ARCHIVED');
  await prisma.$transaction(async (tx) => {
    await tx.class.update({ where: { id: classId }, data: { status: 'ARCHIVED', archivedAt: new Date(), enrollmentCodeEnabled: false } });
    // Open attendance sessions cannot stay open in a read-only class.
    await tx.attendanceSession.updateMany({ where: { classId, status: 'OPEN' }, data: { status: 'CLOSED', closedAt: new Date() } });
    await audit(req, { action: 'class.archive', entityType: 'Class', entityId: classId, classId, summary: 'Class archived' }, tx);
  });
  ok(res, { status: 'ARCHIVED' });
});

classesRouter.post('/:classId/restore', validate({ params: idParams('classId') }), async (req, res) => {
  const { classId } = req.valid.params;
  const { cls } = await requireClassManager(req.user, classId);
  if (cls.status !== 'ARCHIVED') throw conflict('This class is not archived.', 'NOT_ARCHIVED');
  await prisma.$transaction(async (tx) => {
    await tx.class.update({ where: { id: classId }, data: { status: 'ACTIVE', archivedAt: null } });
    await audit(req, { action: 'class.restore', entityType: 'Class', entityId: classId, classId, summary: 'Class restored from the archive' }, tx);
  });
  ok(res, { status: 'ACTIVE' });
});

// ── Delete (only a class that never had students or records) ────────────────
classesRouter.delete('/:classId', validate({ params: idParams('classId') }), async (req, res) => {
  const { classId } = req.valid.params;
  await requireClassManager(req.user, classId);
  const counts = await prisma.class.findUnique({
    where: { id: classId },
    select: {
      _count: {
        select: {
          enrollments: true, attendanceSessions: true, modules: true, assignments: true, quizzes: true,
          announcements: true, discussionThreads: true, gradeItems: true, resources: true,
        },
      },
    },
  });
  if (!counts) throw notFound('Class');
  const used = Object.values(counts._count).some((n) => n > 0);
  if (used) {
    throw conflict('This class already has students or content, so it cannot be deleted. Archive it instead — archived classes keep all records.', 'CLASS_IN_USE');
  }
  await prisma.$transaction(async (tx) => {
    await tx.gradeCategory.deleteMany({ where: { period: { classId } } });
    await tx.gradingPeriod.deleteMany({ where: { classId } });
    await tx.class.delete({ where: { id: classId } });
    await audit(req, { action: 'class.delete', entityType: 'Class', entityId: classId, summary: 'Empty class deleted' }, tx);
  });
  noContent(res);
});
