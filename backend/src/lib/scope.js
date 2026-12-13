// Filters that turn "the catalogue" into "a school's catalogue".
//
// A record without a school (created by a test or a script straight in the database) is treated
// as shared: it is visible everywhere, so old fixtures and the few installation-wide records
// (the default grading scale of a fresh database) keep working. A request without a school — a
// platform administrator who has not picked one — sees everything.
export const scoped = (schoolId) => (schoolId ? { OR: [{ schoolId }, { schoolId: null }] } : {});
export const inSchool = (schoolId) => (schoolId ? { schoolId } : {});
export const forSchool = (schoolId) => (schoolId ? { schoolId } : {});
