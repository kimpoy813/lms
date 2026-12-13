// Which school a request is about.
//
// One installation can serve several schools — a state college with seven campuses beside a
// DEPED high school, for example — and each has its own catalogue, grading scales and people.
// Every catalogue record, account and class carries a schoolId; this module says which one a
// signed-in person works in.
//
//   • An account belongs to a school (User.schoolId).
//   • A platform administrator has no school of their own and may look at any: the web app sends
//     the one they picked as the `X-School` header.
//   • A signed-out visitor (the sign-in page) gets the default school.
import { prisma } from '../db/prisma.js';

/** The school the sign-in page and new installations belong to. */
export async function defaultSchool(db = prisma) {
  return (
    (await db.school.findFirst({ where: { isDefault: true, isActive: true } })) ??
    (await db.school.findFirst({ where: { isActive: true }, orderBy: { createdAt: 'asc' } }))
  );
}

export async function schoolById(id, db = prisma) {
  if (!id) return null;
  return db.school.findUnique({ where: { id } });
}

const isPlatformAdmin = (user) => user?.role === 'ADMIN' && !user?.schoolId;

/**
 * The school behind a request (after loadSession filled req.user).
 *   signed out            → the default school
 *   platform administrator→ the school named by X-School, else the default one
 *   everyone else         → their own school
 * @returns {Promise<object|null>}
 */
export async function schoolOfRequest(req) {
  if (!req.user) return defaultSchool();
  if (isPlatformAdmin(req.user)) {
    const wanted = String(req.get('x-school') ?? '').trim();
    if (wanted) {
      const school = await schoolById(wanted);
      if (school && (school.isActive || school.id === req.user.schoolId)) return school;
    }
    return defaultSchool();
  }
  if (req.user.schoolId) {
    if (req.school === undefined) req.school = await schoolById(req.user.schoolId);
    if (req.school) return req.school;
  }
  return defaultSchool();
}

/** The id the catalogue helpers filter by, or null when a platform administrator sees every school. */
export async function schoolIdOfRequest(req) {
  const school = await schoolOfRequest(req);
  return school?.id ?? null;
}

/**
 * The school a class belongs to, when a rule needs it (a new class takes its course's school).
 * Classes created before schools existed already have one: the migration filled it in.
 */
export function classSchoolId(cls) {
  return cls?.schoolId ?? null;
}

export { isPlatformAdmin };
