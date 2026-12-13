// Institution structure: departments, programmes, academic years (terms), courses, sections,
// grading scales and campuses. Administrators manage them; teachers get read-only lookups for
// their forms.
//
// Every record belongs to one school (see services/school.js): a request from a teacher or an
// administrator of a school only ever sees that school's catalogue, so two schools — a college
// and a high school, or two campuses' departments — cannot see each other's sections, courses or
// terms. Codes and names are unique inside a school, which the database enforces as well.
//
// The whole catalogue of a school can be downloaded as a spreadsheet, filled in by the registrar
// and uploaded again: every department, programme, campus, section, course, school year and
// grading scale arrives in one go (lib/catalogueTemplate.js and lib/catalogueImport.js).
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db/prisma.js';
import { conflict, fieldErrors, notFound } from '../../lib/errors.js';
import { created, idParams, mount, noContent, ok, pageMeta, pageQuery, paging, patchOf, zDateKey, zId } from '../../lib/http.js';
import { plainText } from '../../lib/sanitize.js';
import { dateKeyToDb, dbToDateKey } from '../../lib/time.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { audit } from '../../services/audit.js';
import { schoolIdOfRequest, schoolOfRequest, defaultSchool } from '../../services/school.js';
import { parseCatalogueWorkbook, applyCatalogueImport } from '../../lib/catalogueImport.js';
import { schoolCatalogueTemplate, catalogueCsvTemplate, catalogueXlsxTemplate, sendXlsx } from '../../lib/catalogueTemplate.js';

const code = (max = 20) => z.string().trim().min(1, 'Required').max(max).transform((v) => v.toUpperCase().replace(/\s+/g, ' '));
const name = (max = 150) => z.string().trim().min(1, 'Required').max(max).transform((v) => plainText(v, max));
const optionalText = (max = 1000) => z.string().trim().max(max).nullable().optional().transform((v) => (v ? plainText(v, max) : v === undefined ? undefined : null));
const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  active: z.enum(['true', 'false']).optional(),
  ...pageQuery,
  pageSize: z.coerce.number().int().min(1).max(500).default(200),
});

/**
 * Build list/create/update/delete handlers for a simple catalogue entity.
 * Writes are administrator-only and audited; a delete that would orphan other records is
 * refused by the database (ON DELETE RESTRICT) and reported as a 409.
 *
 * `scope` makes the entity belong to a school: every list is filtered to the request's school and
 * every new row is stamped with it. `check` may return `{ data, schoolId }` to move a record to
 * another school (a platform administrator does that when correcting an import).
 */
function crud({ model, label, createSchema, updateSchema, searchFields = [], include, orderBy, serialize = (r) => r, check, beforeDelete, hasActive = false, filter, scope = null }) {
  const router = Router();
  const delegate = () => prisma[model];
  const scopeWhere = async (req) => (scope ? scope(req) : {});

  router.get('/', validate({ query: listQuery.extend(filter?.query ?? {}) }), async (req, res) => {
    const q = req.valid.query;
    const where = {
      ...(q.search && searchFields.length > 0
        ? { OR: searchFields.map((f) => ({ [f]: { contains: q.search, mode: 'insensitive' } })) }
        : {}),
      ...(hasActive && q.active !== undefined ? { isActive: q.active === 'true' } : {}),
      ...(filter ? filter.where(q) : {}),
      ...(await scopeWhere(req)),
    };
    const [total, rows] = await Promise.all([
      delegate().count({ where }),
      delegate().findMany({ where, include, orderBy, ...paging(q) }),
    ]);
    ok(res, rows.map(serialize), pageMeta(q, total));
  });

  router.post('/', requireRole('ADMIN'), validate({ body: createSchema }), async (req, res) => {
    // `schoolId` in the body names the school a record belongs to (a platform administrator);
    // it is never a column of the record itself.
    const { schoolId: wanted, ...body } = req.valid.body;
    const outcome = check ? await check(body, null) : body;
    const { data, schoolId } = outcome?.data ? outcome : { data: outcome };
    const target = schoolId ?? (scope ? await schoolForWrite(req, wanted) : null);
    const row = await delegate().create({ data: { ...data, ...(target ? { schoolId: target } : {}) }, include });
    await audit(req, { action: `${model}.create`, entityType: label, entityId: row.id, summary: `Created ${label.toLowerCase()}`, after: data });
    created(res, serialize(row));
  });

  router.patch('/:id', requireRole('ADMIN'), validate({ params: idParams('id'), body: updateSchema }), async (req, res) => {
    const existing = await delegate().findUnique({ where: { id: req.valid.params.id } });
    if (!existing) throw notFound(label);
    const outcome = check ? await check(req.valid.body, existing) : req.valid.body;
    const { data, schoolId } = outcome?.data ? outcome : { data: outcome };
    const row = await delegate().update({ where: { id: existing.id }, data: { ...data, ...(scope && schoolId ? { schoolId } : {}) }, include });
    await audit(req, { action: `${model}.update`, entityType: label, entityId: row.id, summary: `Updated ${label.toLowerCase()}`, before: existing, after: data });
    ok(res, serialize(row));
  });

  router.delete('/:id', requireRole('ADMIN'), validate({ params: idParams('id') }), async (req, res) => {
    const existing = await delegate().findUnique({ where: { id: req.valid.params.id } });
    if (!existing) throw notFound(label);
    // Some records can only be deleted while nothing else refers to them; the hook explains why.
    if (beforeDelete) await beforeDelete(existing);
    try {
      await delegate().delete({ where: { id: existing.id } });
    } catch (err) {
      // Foreign keys protect records that still reference this one.
      const state = err?.meta?.driverAdapterError?.cause?.originalCode ?? err?.cause?.originalCode;
      if (err?.code === 'P2003' || err?.code === 'P2014' || state === '23503' || state === '23001') {
        throw conflict(`This ${label.toLowerCase()} is still in use and cannot be deleted.${hasActive ? ' Mark it inactive instead.' : ''}`, 'IN_USE');
      }
      throw err;
    }
    await audit(req, { action: `${model}.delete`, entityType: label, entityId: existing.id, summary: `Deleted ${label.toLowerCase()}`, before: existing });
    noContent(res);
  });

  return router;
}

/**
 * School years, semesters, campuses and grading scales are the whole school's, so their names are
 * unique across it — unlike a department, programme, course or section, whose codes are per campus.
 */
async function assertUniqueInSchool(model, field, value, schoolId, existing, message) {
  if (value === undefined || (existing && String(existing[field]).toLowerCase() === String(value).toLowerCase())) return;
  const inSameSchool = schoolId ? { schoolId } : {};
  const clash = await prisma[model].findFirst({
    where: { [field]: { equals: value, mode: 'insensitive' }, ...inSameSchool, ...(existing ? { id: { not: existing.id } } : {}) },
    select: { id: true },
  });
  if (clash) throw fieldErrors({ [field]: `${message}${schoolId ? ' Use a different code, or choose another school.' : ''}` });
}

/**
 * A code (or name), unique inside one campus of one school.
 *
 * Two schools may both have "CCS"; so may two campuses of one school — that is the point: BSIT at
 * the Main campus and BSIT at Candon are two records a registrar edits separately. `campusId` is
 * the campus the row is (or will be) filed under, `null` for the campus-less ones, which are
 * unique among themselves. `label` names what is being checked, for the message.
 */
async function assertUniqueInCampus(model, field, value, { schoolId, campusId = null, existing = null }) {
  if (value === undefined) return;
  const unchangedField = existing && String(existing[field]).toLowerCase() === String(value).toLowerCase();
  const unchangedCampus = !existing || (existing.campusId ?? null) === (campusId ?? null);
  if (unchangedField && unchangedCampus) return;
  const clash = await prisma[model].findFirst({
    where: {
      [field]: { equals: value, mode: 'insensitive' },
      ...(schoolId ? { schoolId } : {}),
      campusId: campusId ?? null,
      ...(existing ? { id: { not: existing.id } } : {}),
    },
    select: { id: true, campus: { select: { name: true } } },
  });
  if (!clash) return;
  const where = clash.campus?.name ?? 'a record that names no campus';
  throw fieldErrors({ [field]: `Already used at ${where}. Use another code, or offer it at a different campus.` });
}

/**
 * The campus a programme or course belongs to.
 *
 * Naming one settles it. Naming none (or null, which is what a form sends for an empty picker)
 * means the department's campus — the new department's when the record moves, the current one
 * otherwise. A record whose department names no campus belongs to no campus.
 */
async function campusForWrite({ campusId, departmentId, existing }) {
  if (campusId !== undefined && campusId !== null) return campusId;
  const departmentIdForCampus = departmentId ?? existing?.departmentId ?? null;
  if (departmentIdForCampus) {
    const department = await prisma.department.findUnique({ where: { id: departmentIdForCampus }, select: { campusId: true } });
    return department?.campusId ?? null;
  }
  return existing?.campusId ?? null;
}

async function assertExists(model, id, field, message) {
  if (!id) return null;
  const row = await prisma[model].findUnique({ where: { id }, select: { id: true } });
  if (!row) throw fieldErrors({ [field]: message });
  return row;
}

/** The school a record must be created in: the one chosen in the body (a platform administrator), or the request's. */
async function schoolForWrite(req, wanted) {
  if (wanted) {
    const school = await prisma.school.findUnique({ where: { id: wanted }, select: { id: true } });
    if (!school) throw fieldErrors({ schoolId: 'Choose a school.' });
    return school.id;
  }
  return schoolIdOfRequest(req);
}

/** The school a row belongs to, or the request's school for a new one. */
async function requestSchoolFor(existing) {
  if (existing?.schoolId) return { id: existing.schoolId };
  const school = await defaultSchool();
  return school ?? { id: null };
}

function dateRange(body, existing) {
  const start = body.startDate ?? (existing ? dbToDateKey(existing.startDate) : undefined);
  const end = body.endDate ?? (existing ? dbToDateKey(existing.endDate) : undefined);
  if (start && end && end < start) throw fieldErrors({ endDate: 'The end date must not be before the start date.' });
  return {
    ...(body.startDate ? { startDate: dateKeyToDb(body.startDate) } : {}),
    ...(body.endDate ? { endDate: dateKeyToDb(body.endDate) } : {}),
  };
}

/** The school a request works in — what the catalogue page names at the top, and campuses belong to. */
async function schoolSummary(req) {
  const id = await schoolIdOfRequest(req);
  const school = id
    ? await prisma.school.findUnique({ where: { id }, select: { id: true, code: true, name: true, shortName: true, kind: true, timezone: true } })
    : null;
  return school;
}

const scopeOf = (req) => schoolIdOfRequest(req);
const scopeWhere = async (req) => {
  const id = await scopeOf(req);
  return id ? { schoolId: id } : {};
};

// ── Campuses ─────────────────────────────────────────────────────────────────
// A campus is a place a school works from: ISPSC has seven, a DEPED high school usually one. Every
// department may sit in a campus, every section meets at one, and the class form filters sections
// by the campus a teacher chooses.
const campusFields = {
  /** Platform administrators place a record in a chosen school. */
  schoolId: zId.optional(),
  code: code(20),
  name: name(160),
  shortName: z.string().trim().max(60).nullable().optional().transform((v) => (v ? plainText(v, 60) : v === undefined ? undefined : null)),
  address: optionalText(300),
  isActive: z.boolean().optional(),
};

const serializeCampus = (c) => ({
  id: c.id, code: c.code, name: c.name, shortName: c.shortName, address: c.address, isActive: c.isActive,
  departmentCount: c._count?.departments ?? 0, sectionCount: c._count?.sections ?? 0,
});

const campuses = crud({
  model: 'campus', label: 'Campus', hasActive: true, searchFields: ['code', 'name'], orderBy: { name: 'asc' }, scope: scopeWhere,
  include: { _count: { select: { departments: true, sections: true } } },
  createSchema: z.object(campusFields),
  updateSchema: patchOf(z.object(campusFields)),
  check: async (body, existing) => {
    const school = await requestSchoolFor(existing);
    await assertUniqueInSchool('campus', 'code', body.code, school.id, existing, 'Another campus of this school already uses this code.');
    return body;
  },
  // A campus is switched off, not deleted, while something still belongs to it.
  beforeDelete: async (existing) => {
    const counts = await prisma.campus.findUnique({
      where: { id: existing.id },
      select: { _count: { select: { departments: true, sections: true } } },
    });
    if (counts._count.departments + counts._count.sections > 0) {
      throw conflict('This campus still has departments or sections. Move them to another campus, or mark this campus inactive instead.', 'IN_USE');
    }
  },
  serialize: serializeCampus,
});

// ── Departments ───────────────────────────────────────────────────────────────
const departmentFields = {
  /** Platform administrators place a record in a chosen school. */
  schoolId: zId.optional(),
  code: code(), name: name(), description: optionalText(), isActive: z.boolean().optional(),
  campusId: zId.nullable().optional(),
};
const departments = crud({
  model: 'department', label: 'Department', hasActive: true, searchFields: ['code', 'name'],
  orderBy: { code: 'asc' }, scope: scopeWhere,
  include: {
    campus: { select: { id: true, code: true, name: true } },
    _count: { select: { programs: true, courses: true, teachers: true, sections: true } },
  },
  createSchema: z.object(departmentFields),
  updateSchema: patchOf(z.object(departmentFields)),
  filter: { query: { campusId: zId.optional() }, where: (q) => (q.campusId ? { campusId: q.campusId } : {}) },
  check: async (body, existing) => {
    const schoolId = existing?.schoolId ?? (await defaultSchool())?.id ?? null;
    const campusId = body.campusId === undefined ? existing?.campusId ?? null : body.campusId;
    await assertUniqueInCampus('department', 'code', body.code, { schoolId, campusId, existing });
    await assertExists('campus', body.campusId, 'campusId', 'Choose a campus.');
    return body;
  },
  serialize: (d) => ({
    id: d.id, code: d.code, name: d.name, description: d.description, isActive: d.isActive, campusId: d.campusId, campus: d.campus,
    programCount: d._count.programs, courseCount: d._count.courses, teacherCount: d._count.teachers, sectionCount: d._count.sections,
  }),
});

// ── Programmes ────────────────────────────────────────────────────────────────
const programFields = {
  /** Platform administrators place a record in a chosen school. */
  schoolId: zId.optional(),
  code: code(), name: name(), departmentId: zId, description: optionalText(),
  /** The campus that offers it; the department's campus unless named (null for campus-less). */
  campusId: zId.nullable().optional(),
  durationYears: z.number().int().min(1).max(10).nullable().optional(), isActive: z.boolean().optional(),
};
const programs = crud({
  model: 'academicProgram', label: 'Programme', hasActive: true, searchFields: ['code', 'name'],
  orderBy: { code: 'asc' }, scope: scopeWhere,
  include: {
    department: { select: { id: true, code: true, name: true } },
    campus: { select: { id: true, code: true, name: true } },
    _count: { select: { students: true, sections: true } },
  },
  createSchema: z.object(programFields),
  updateSchema: patchOf(z.object(programFields)),
  filter: { query: { campusId: zId.optional() }, where: (q) => (q.campusId ? { campusId: q.campusId } : {}) },
  check: async (body, existing) => {
    const schoolId = existing?.schoolId ?? (await defaultSchool())?.id ?? null;
    await assertExists('department', body.departmentId, 'departmentId', 'Choose a department.');
    const campusId = await campusForWrite({ campusId: body.campusId, departmentId: body.departmentId, existing });
    await assertUniqueInCampus('academicProgram', 'code', body.code, { schoolId, campusId, existing });
    return { ...body, campusId };
  },
  serialize: (p) => ({ id: p.id, code: p.code, name: p.name, description: p.description, durationYears: p.durationYears, isActive: p.isActive, departmentId: p.departmentId, department: p.department, campusId: p.campusId, campus: p.campus, studentCount: p._count.students, sectionCount: p._count.sections }),
});

// ── School years ──────────────────────────────────────────────────────────────
const yearFields = { name: name(40), startDate: zDateKey, endDate: zDateKey, isCurrent: z.boolean().optional() };
const serializeSemester = (s) => ({
  id: s.id, name: s.name, academicYearId: s.academicYearId, academicYear: s.academicYear ? { id: s.academicYear.id, name: s.academicYear.name } : undefined,
  startDate: dbToDateKey(s.startDate), endDate: dbToDateKey(s.endDate), isCurrent: s.isCurrent, classCount: s._count?.classes,
  label: s.academicYear ? `${s.name}, ${s.academicYear.name}` : s.name,
});
const academicYears = crud({
  model: 'academicYear', label: 'School year', searchFields: ['name'],
  orderBy: { startDate: 'desc' }, scope: scopeWhere,
  include: { semesters: { orderBy: { startDate: 'asc' }, include: { _count: { select: { classes: true } } } } },
  createSchema: z.object(yearFields),
  updateSchema: patchOf(z.object(yearFields)),
  check: async (body, existing) => {
    const schoolId = existing?.schoolId ?? (await defaultSchool())?.id ?? null;
    await assertUniqueInSchool('academicYear', 'name', body.name, schoolId, existing, 'This school year already exists in this school.');
    const data = { ...(body.name ? { name: body.name } : {}), ...dateRange(body, existing) };
    if (body.isCurrent !== undefined) {
      data.isCurrent = body.isCurrent;
      // Only one school year is "current" at a time — per school.
      if (body.isCurrent) await prisma.academicYear.updateMany({ where: { ...(existing ? { id: { not: existing.id } } : {}), ...(schoolId ? { schoolId } : {}) }, data: { isCurrent: false } });
    }
    return data;
  },
  serialize: (y) => ({ id: y.id, name: y.name, startDate: dbToDateKey(y.startDate), endDate: dbToDateKey(y.endDate), isCurrent: y.isCurrent, semesters: y.semesters.map(serializeSemester) }),
});

// ── Semesters ─────────────────────────────────────────────────────────────────
const semesterFields = { academicYearId: zId, name: name(60), startDate: zDateKey, endDate: zDateKey, isCurrent: z.boolean().optional() };
const semesters = crud({
  model: 'semester', label: 'Semester', searchFields: ['name'],
  orderBy: [{ startDate: 'desc' }], scope: scopeWhere,
  include: { academicYear: true, _count: { select: { classes: true } } },
  createSchema: z.object(semesterFields),
  updateSchema: patchOf(z.object(semesterFields)),
  check: async (body, existing) => {
    const academicYearId = body.academicYearId ?? existing?.academicYearId;
    const year = await prisma.academicYear.findUnique({ where: { id: academicYearId } });
    if (!year) throw fieldErrors({ academicYearId: 'Choose a school year.' });
    const semesterName = body.name ?? existing?.name;
    const clash = await prisma.semester.findFirst({
      where: { academicYearId, name: { equals: semesterName, mode: 'insensitive' }, ...(existing ? { id: { not: existing.id } } : {}) },
      select: { id: true },
    });
    if (clash) throw fieldErrors({ name: 'This school year already has a semester with that name.' });
    const data = { ...(body.academicYearId ? { academicYearId } : {}), ...(body.name ? { name: body.name } : {}), ...dateRange(body, existing), ...(body.academicYearId ? { schoolId: year.schoolId } : {}) };
    const start = body.startDate ?? dbToDateKey(existing.startDate);
    const end = body.endDate ?? dbToDateKey(existing.endDate);
    if (start < dbToDateKey(year.startDate) || end > dbToDateKey(year.endDate)) {
      throw fieldErrors({ startDate: `The semester must fall inside school year ${year.name} (${dbToDateKey(year.startDate)} to ${dbToDateKey(year.endDate)}).` });
    }
    if (body.isCurrent !== undefined) {
      data.isCurrent = body.isCurrent;
      if (body.isCurrent) await prisma.semester.updateMany({ where: { ...(existing ? { id: { not: existing.id } } : {}), schoolId: year.schoolId }, data: { isCurrent: false } });
    }
    return data;
  },
  serialize: serializeSemester,
});

// ── Courses ───────────────────────────────────────────────────────────────────
const courseFields = {
  /** Platform administrators place a record in a chosen school. */
  schoolId: zId.optional(),
  code: code(), title: name(), description: optionalText(2000), units: z.number().min(0).max(12).optional(),
  departmentId: zId.nullable().optional(),
  /** The campus that offers it; the department's campus unless named (null for campus-less). */
  campusId: zId.nullable().optional(),
  isActive: z.boolean().optional(),
};
const courses = crud({
  model: 'course', label: 'Course', hasActive: true, searchFields: ['code', 'title'],
  orderBy: { code: 'asc' }, scope: scopeWhere,
  include: {
    department: { select: { id: true, code: true, name: true } },
    campus: { select: { id: true, code: true, name: true } },
    _count: { select: { classes: true } },
  },
  createSchema: z.object(courseFields),
  updateSchema: patchOf(z.object(courseFields)),
  filter: {
    query: { departmentId: zId.optional(), campusId: zId.optional() },
    where: (q) => ({ ...(q.departmentId ? { departmentId: q.departmentId } : {}), ...(q.campusId ? { campusId: q.campusId } : {}) }),
  },
  check: async (body, existing) => {
    const schoolId = existing?.schoolId ?? (await defaultSchool())?.id ?? null;
    await assertExists('department', body.departmentId, 'departmentId', 'Choose a department.');
    const campusId = await campusForWrite({ campusId: body.campusId, departmentId: body.departmentId, existing });
    await assertUniqueInCampus('course', 'code', body.code, { schoolId, campusId, existing });
    return { ...body, campusId };
  },
  serialize: (c) => ({ id: c.id, code: c.code, title: c.title, description: c.description, units: c.units, isActive: c.isActive, departmentId: c.departmentId, department: c.department, campusId: c.campusId, campus: c.campus, classCount: c._count.classes }),
});

// ── Sections ──────────────────────────────────────────────────────────────────
// A section belongs to a campus (its department) and, when the school has programmes, to one.
// The class form offers the sections of the campus the teacher chooses.
const sectionFields = {
  /** Platform administrators place a record in a chosen school. */
  schoolId: zId.optional(),
  name: name(60), programId: zId.nullable().optional(), departmentId: zId.nullable().optional(),
  campusId: zId.nullable().optional(), yearLevel: z.number().int().min(1).max(12).nullable().optional(),
  isActive: z.boolean().optional(),
};
const sectionInclude = {
  program: { select: { id: true, code: true, name: true } },
  department: { select: { id: true, code: true, name: true } },
  campus: { select: { id: true, code: true, name: true } },
  _count: { select: { classes: true, students: true } },
};
const serializeSection = (s) => ({
  id: s.id, name: s.name, programId: s.programId, program: s.program, departmentId: s.departmentId, department: s.department,
  campusId: s.campusId, campus: s.campus, yearLevel: s.yearLevel, isActive: s.isActive,
  classCount: s._count.classes, studentCount: s._count.students,
});
const sections = crud({
  model: 'section', label: 'Section', hasActive: true, searchFields: ['name'],
  orderBy: { name: 'asc' }, scope: scopeWhere, include: sectionInclude,
  createSchema: z.object(sectionFields),
  updateSchema: patchOf(z.object(sectionFields)),
  filter: {
    query: { programId: zId.optional(), departmentId: zId.optional(), campusId: zId.optional() },
    where: (q) => ({
      ...(q.programId ? { programId: q.programId } : {}),
      ...(q.departmentId ? { departmentId: q.departmentId } : {}),
      // A section may name its campus directly, or sit in a department of that campus.
      ...(q.campusId ? { OR: [{ campusId: q.campusId }, { department: { campusId: q.campusId } }] } : {}),
    }),
  },
  check: async (body, existing) => {
    const schoolId = existing?.schoolId ?? (await defaultSchool())?.id ?? null;
    await assertExists('academicProgram', body.programId, 'programId', 'Choose a programme.');
    await assertExists('department', body.departmentId, 'departmentId', 'Choose a department.');
    await assertExists('campus', body.campusId, 'campusId', 'Choose a campus.');
    const data = { ...body };
    // A section filed under a programme takes the programme's department — and that department's
    // campus — when it names neither.
    if (body.programId && (body.departmentId === undefined || body.departmentId === null)) {
      const program = await prisma.academicProgram.findUnique({ where: { id: body.programId }, select: { departmentId: true, campusId: true } });
      if (program?.departmentId) {
        data.departmentId = program.departmentId;
        if (body.campusId === undefined || body.campusId === null) data.campusId = program.campusId ?? null;
      }
    }
    // …and a section in a department meets where the department sits, unless told otherwise.
    if (data.departmentId && (body.campusId === undefined || body.campusId === null)) {
      const department = await prisma.department.findUnique({ where: { id: data.departmentId }, select: { campusId: true } });
      if (department?.campusId) data.campusId = department.campusId;
    }
    // A section name is unique inside its campus: every campus has its own "BSIT 1A".
    const campusId = data.campusId ?? (body.campusId === undefined ? existing?.campusId ?? null : body.campusId ?? null);
    await assertUniqueInCampus('section', 'name', body.name, { schoolId, campusId, existing });
    return data;
  },
  serialize: serializeSection,
});

// ── Grading scales ────────────────────────────────────────────────────────────
const scaleEntry = z.object({
  minPercent: z.number().min(0).max(100),
  label: z.string().trim().min(1).max(20),
  remark: z.string().trim().max(60).nullable().optional(),
  isPassing: z.boolean(),
});
const scaleBody = z.object({
  name: name(80),
  description: optionalText(500),
  isDefault: z.boolean().optional(),
  entries: z.array(scaleEntry).min(2, 'Add at least two grade bands').max(40),
});

function checkEntries(entries) {
  const mins = entries.map((e) => e.minPercent);
  if (new Set(mins).size !== mins.length) throw fieldErrors({ entries: 'Two bands start at the same percentage.' });
  if (!mins.includes(0)) throw fieldErrors({ entries: 'One band must start at 0% so every score maps to a grade.' });
  return [...entries].sort((a, b) => b.minPercent - a.minPercent).map((e) => ({
    minPercent: e.minPercent, label: plainText(e.label, 20), remark: e.remark ? plainText(e.remark, 60) : null, isPassing: e.isPassing,
  }));
}

const serializeScale = (s) => ({
  id: s.id, name: s.name, description: s.description, isDefault: s.isDefault, classCount: s._count?.classes ?? 0,
  entries: [...s.entries].sort((a, b) => b.minPercent - a.minPercent).map((e) => ({ minPercent: e.minPercent, label: e.label, remark: e.remark, isPassing: e.isPassing })),
});
const scaleInclude = { entries: true, _count: { select: { classes: true } } };

const gradingScales = Router();
gradingScales.get('/', async (req, res) => {
  const schoolId = await schoolIdOfRequest(req);
  const scales = await prisma.gradingScale.findMany({
    where: schoolId ? { schoolId } : {},
    include: scaleInclude,
    orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
  });
  ok(res, scales.map(serializeScale));
});
gradingScales.post('/', requireRole('ADMIN'), validate({ body: scaleBody }), async (req, res) => {
  const body = req.valid.body;
  const schoolId = await schoolIdOfRequest(req);
  await assertUniqueInSchool('gradingScale', 'name', body.name, schoolId, null, 'A grading scale with this name already exists.');
  const entries = checkEntries(body.entries);
  const scale = await prisma.$transaction(async (tx) => {
    if (body.isDefault) await tx.gradingScale.updateMany({ where: schoolId ? { schoolId } : {}, data: { isDefault: false } });
    const row = await tx.gradingScale.create({
      data: { name: body.name, description: body.description ?? null, isDefault: body.isDefault ?? false, entries: { create: entries }, ...(schoolId ? { schoolId } : {}) },
      include: scaleInclude,
    });
    await audit(req, { action: 'gradingScale.create', entityType: 'GradingScale', entityId: row.id, summary: `Created grading scale "${row.name}"`, after: { entries } }, tx);
    return row;
  });
  created(res, serializeScale(scale));
});
gradingScales.put('/:id', requireRole('ADMIN'), validate({ params: idParams('id'), body: scaleBody }), async (req, res) => {
  const body = req.valid.body;
  const existing = await prisma.gradingScale.findUnique({ where: { id: req.valid.params.id }, include: { entries: true } });
  if (!existing) throw notFound('Grading scale');
  await assertUniqueInSchool('gradingScale', 'name', body.name, existing.schoolId, existing, 'A grading scale with this name already exists.');
  const entries = checkEntries(body.entries);
  const scale = await prisma.$transaction(async (tx) => {
    if (body.isDefault) await tx.gradingScale.updateMany({ where: { id: { not: existing.id }, schoolId: existing.schoolId }, data: { isDefault: false } });
    await tx.gradingScaleEntry.deleteMany({ where: { scaleId: existing.id } });
    const row = await tx.gradingScale.update({
      where: { id: existing.id },
      data: { name: body.name, description: body.description ?? null, isDefault: body.isDefault ?? existing.isDefault, entries: { create: entries } },
      include: scaleInclude,
    });
    await audit(req, {
      action: 'gradingScale.update', entityType: 'GradingScale', entityId: row.id, summary: `Updated grading scale "${row.name}"`,
      before: { entries: existing.entries.map((e) => ({ minPercent: e.minPercent, label: e.label })) }, after: { entries },
    }, tx);
    return row;
  });
  ok(res, serializeScale(scale));
});
gradingScales.delete('/:id', requireRole('ADMIN'), validate({ params: idParams('id') }), async (req, res) => {
  const existing = await prisma.gradingScale.findUnique({ where: { id: req.valid.params.id }, include: { _count: { select: { classes: true } } } });
  if (!existing) throw notFound('Grading scale');
  if (existing.isDefault) throw conflict('The default grading scale cannot be deleted. Make another scale the default first.', 'IN_USE');
  if (existing._count.classes > 0) throw conflict('Classes are using this grading scale, so it cannot be deleted.', 'IN_USE');
  await prisma.gradingScale.delete({ where: { id: existing.id } });
  await audit(req, { action: 'gradingScale.delete', entityType: 'GradingScale', entityId: existing.id, summary: `Deleted grading scale "${existing.name}"` });
  noContent(res);
});

// ── Spreadsheet template: fill it in, upload it, everything arrives ─────────
//
// The administrator downloads an Excel file with one sheet per kind of record (campuses,
// departments, programmes, school years, sections, courses, grading scales) and a Notes sheet
// that explains the cells. The file can also be saved as CSV, which the import reads too, so an
// office without Excel can still fill it in.
const templateRouter = Router();
templateRouter.get('/:format', requireRole('ADMIN'), async (req, res) => {
  const format = req.params.format === 'csv' ? 'csv' : 'xlsx';
  const school = await schoolOfRequest(req);
  const data = await schoolCatalogueTemplate(school?.id ?? null);
  const filename = `catalogue-${(school?.code ?? 'school').toLowerCase()}`;
  if (format === 'csv') {
    const csv = catalogueCsvTemplate(data);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}.csv"`);
    return res.send(csv);
  }
  const buffer = catalogueXlsxTemplate(data);
  return sendXlsx(res, `${filename}.xlsx`, buffer);
});

const importBody = z.object({
  /** The workbook as a base64 string, when the browser read it itself. */
  content: z.string().max(8_000_000).optional(),
  /** Or the text of a CSV saved from the template. */
  csv: z.string().max(2_000_000).optional(),
  /** Import into this school instead of the one the request belongs to (platform administrators). */
  schoolId: zId.optional(),
});

/**
 * Read the filled-in template. Nothing is written: the answer lists every change the file would
 * make, and any problem with a row, so the administrator can look first. `dryRun: false` applies
 * it — all or nothing.
 */
const importSchema = importBody.extend({ dryRun: z.boolean().optional(), removeMissing: z.boolean().optional() });

templateRouter.post('/import', requireRole('ADMIN'), validate({ body: importSchema }), async (req, res) => {
  const { dryRun = true, removeMissing = false } = req.valid.body;
  const schoolId = await schoolForWrite(req, req.valid.body.schoolId);
  const parsed = await parseCatalogueWorkbook({ body: req.valid.body });
  const outcome = await applyCatalogueImport({ schoolId, parsed, dryRun, removeMissing });
  ok(res, outcome);
});

/**
 * Mounted at /api/catalog. Reads are open to teachers and administrators (teachers need the
 * lists to create classes); every write inside is restricted to administrators.
 */
export const catalogRouter = Router();
catalogRouter.use(requireAuth, requireRole('ADMIN', 'TEACHER'));
catalogRouter.get('/school', async (req, res) => ok(res, await schoolSummary(req)));
mount(catalogRouter, '/campuses', campuses);
mount(catalogRouter, '/departments', departments);
mount(catalogRouter, '/programs', programs);
mount(catalogRouter, '/academic-years', academicYears);
mount(catalogRouter, '/semesters', semesters);
mount(catalogRouter, '/courses', courses);
mount(catalogRouter, '/sections', sections);
mount(catalogRouter, '/grading-scales', gradingScales);
mount(catalogRouter, '/template', templateRouter);
