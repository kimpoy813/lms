// Administration of the schools themselves: the college, the DEPED high school beside it, and
// whatever else shares this installation. Only a platform administrator — an administrator whose
// account belongs to no single school — may create, rename or switch schools on and off; the
// administrators of a school manage their own catalogue, people and settings (modules/admin).
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db/prisma.js';
import { conflict, fieldErrors, forbidden, notFound } from '../../lib/errors.js';
import { created, idParams, ok } from '../../lib/http.js';
import { plainText } from '../../lib/sanitize.js';
import { requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { audit } from '../../services/audit.js';
import { defaultSchool, isPlatformAdmin } from '../../services/school.js';

export const schoolsRouter = Router();
schoolsRouter.use(requireRole('ADMIN'));

const KIND = ['COLLEGE', 'SENIOR_HIGH', 'JUNIOR_HIGH', 'K12', 'OTHER'];
const name = (max = 160) => z.string().trim().min(1, 'Required').max(max).transform((v) => plainText(v, max));
const fields = {
  code: z.string().trim().min(2, 'A code of at least two letters').max(20).transform((v) => v.toUpperCase().replace(/[^A-Z0-9]+/g, '-')),
  name: name(),
  shortName: z.string().trim().max(60).nullable().optional().transform((v) => (v ? plainText(v, 60) : v === undefined ? undefined : null)),
  kind: z.enum(KIND).optional(),
  address: z.string().trim().max(300).nullable().optional().transform((v) => (v ? plainText(v, 300) : v === undefined ? undefined : null)),
  timezone: z.string().trim().min(1).max(60).optional(),
  isActive: z.boolean().optional(),
};

const serialize = (s, extra = {}) => ({
  id: s.id, code: s.code, name: s.name, shortName: s.shortName, kind: s.kind, address: s.address,
  timezone: s.timezone, isActive: s.isActive, isDefault: s.isDefault,
  ...(extra.counts ? { counts: extra.counts } : {}),
  ...(extra.mine !== undefined ? { mine: extra.mine } : {}),
});

const member = (user, schoolId) => user.schoolId === schoolId;

/** Every school, with what is in it. A school administrator sees only their own. */
schoolsRouter.get('/', async (req, res) => {
  const platform = isPlatformAdmin(req.user) || !req.user.schoolId;
  const schools = await prisma.school.findMany({
    where: platform ? {} : { id: req.user.schoolId },
    orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    include: {
      _count: { select: { users: true, classes: true, campuses: true, departments: true, sections: true, courses: true, students: true } },
    },
  });
  res.setHeader('Cache-Control', 'no-store');
  ok(res, {
    platform,
    canManage: platform,
    defaultSchoolId: (await defaultSchool())?.id ?? null,
    schools: schools.map((s) => serialize(s, { counts: s._count, mine: platform ? req.user.schoolId === s.id : true })),
  });
});

/** The school the signed-in person works in, and its platforms. */
schoolsRouter.get('/current', async (req, res) => {
  const school = req.user.schoolId
    ? await prisma.school.findUnique({ where: { id: req.user.schoolId }, include: { _count: { select: { campuses: true } } } })
    : await defaultSchool();
  ok(res, school ? serialize(school, { counts: school._count, mine: member(req.user, school.id) }) : null);
});

async function requirePlatform(req) {
  if (!(isPlatformAdmin(req.user) || !req.user.schoolId)) {
    throw forbidden('Only a platform administrator can create or change schools.', 'PLATFORM_ONLY');
  }
}

const assertCodeFree = async (code, existing) => {
  if (!code || (existing && existing.code === code)) return;
  const clash = await prisma.school.findUnique({ where: { code }, select: { id: true } });
  if (clash) throw fieldErrors({ code: `The code "${code}" is already used by ${clash.id === existing?.id ? 'this school' : 'another school'}.` });
};

schoolsRouter.post('/', validate({ body: z.object(fields) }), async (req, res) => {
  await requirePlatform(req);
  const body = req.valid.body;
  await assertCodeFree(body.code, null);
  const school = await prisma.$transaction(async (tx) => {
    const row = await tx.school.create({
      data: { ...body, isDefault: false, isActive: body.isActive ?? true },
    });
    // A new school starts with one campus of its own, so the campus picker is never empty.
    await tx.campus.create({
      data: { schoolId: row.id, code: 'MAIN', name: `${row.shortName || row.name} Main`, shortName: 'Main' },
    });
    await audit(req, { action: 'school.create', entityType: 'School', entityId: row.id, summary: `Created school ${row.name}`, after: body }, tx);
    return row;
  });
  created(res, serialize(school));
});

/**
 * Rename, re-type or switch a school on/off. A school's own administrator may edit it; only a
 * platform administrator may make one the default.
 */
schoolsRouter.patch('/:id', validate({ params: idParams('id'), body: z.object(fields).partial().extend({ isDefault: z.boolean().optional() }) }), async (req, res) => {
  const existing = await prisma.school.findUnique({ where: { id: req.valid.params.id } });
  if (!existing) throw notFound('School');
  const platform = isPlatformAdmin(req.user) || !req.user.schoolId;
  if (!platform && req.user.schoolId !== existing.id) throw forbidden('You can only change your own school.', 'PLATFORM_ONLY');
  const body = req.valid.body;
  if (body.isDefault !== undefined && !platform) throw forbidden('Only a platform administrator can change the default school.', 'PLATFORM_ONLY');
  await assertCodeFree(body.code, existing);
  const school = await prisma.$transaction(async (tx) => {
    if (body.isDefault) await tx.school.updateMany({ where: { id: { not: existing.id } }, data: { isDefault: false } });
    const row = await tx.school.update({
      where: { id: existing.id },
      data: { ...body, ...(body.isDefault !== undefined ? { isDefault: body.isDefault } : {}) },
    });
    // The main school is also the default institution: its name heads the sign-in page.
    if (row.isDefault) {
      await tx.systemSetting.upsert({
        where: { key: 'institution.name' },
        create: { key: 'institution.name', value: row.name, updatedById: req.user.id },
        update: { value: row.name, updatedById: req.user.id },
      });
    }
    await audit(req, { action: 'school.update', entityType: 'School', entityId: row.id, summary: `Updated school ${row.name}`, before: existing, after: body }, tx);
    return row;
  });
  ok(res, serialize(school, { mine: member(req.user, school.id) }));
});

/**
 * A school that has nothing in it can be deleted. One that people or classes belong to is switched
 * off instead: its accounts can no longer sign in and its classes stop meeting, but nothing is lost.
 */
schoolsRouter.delete('/:id', requireRole('ADMIN'), validate({ params: idParams('id') }), async (req, res) => {
  await requirePlatform(req);
  const existing = await prisma.school.findUnique({
    where: { id: req.valid.params.id },
    include: {
      _count: {
        select: {
          users: true, classes: true, departments: true, campuses: true, sections: true,
          courses: true, programs: true, academicYears: true, gradingScales: true,
        },
      },
    },
  });
  if (!existing) throw notFound('School');
  if (existing.isDefault) throw conflict('The main school cannot be deleted. Make another school the main one first.', 'IN_USE');
  // The campus a new school starts with is not content: a school created by mistake and left
  // untouched can still be deleted. A campus that holds anything — or a catalogue row anywhere in
  // the school — stops it, and so do people and classes.
  const occupied = await prisma.campus.count({
    where: {
      schoolId: existing.id,
      OR: [{ departments: { some: {} } }, { sections: { some: {} } }],
    },
  });
  const busy = existing._count.users + existing._count.classes + existing._count.departments + existing._count.sections
    + existing._count.courses + existing._count.programs + existing._count.academicYears + existing._count.gradingScales + occupied;
  if (busy > 0) throw conflict('This school still has people, classes or a catalogue. Switch it off instead, or remove its contents first.', 'IN_USE');
  await prisma.$transaction(async (tx) => {
    // Its campuses hold nothing at this point; they still reference the school, so they go first.
    await tx.campus.deleteMany({ where: { schoolId: existing.id } });
    await tx.school.delete({ where: { id: existing.id } });
    await audit(req, { action: 'school.delete', entityType: 'School', entityId: existing.id, summary: `Deleted school ${existing.name}`, before: existing }, tx);
  });
  res.status(204).end();
});

/** The campuses of a school, for pickers that must work across schools. */
schoolsRouter.get('/:id/campuses', validate({ params: idParams('id') }), async (req, res) => {
  const platform = isPlatformAdmin(req.user) || !req.user.schoolId;
  if (!platform && req.user.schoolId !== req.valid.params.id) throw forbidden();
  const campuses = await prisma.campus.findMany({ where: { schoolId: req.valid.params.id }, orderBy: { name: 'asc' } });
  ok(res, campuses.map((c) => ({ id: c.id, code: c.code, name: c.name, shortName: c.shortName, isActive: c.isActive })));
});

