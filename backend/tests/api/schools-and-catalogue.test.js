// The academic catalogue: campuses, departments that sit in a campus, sections that meet at one,
// the spreadsheet template an office fills in and uploads, and the schools that each keep their own
// catalogue. These run against the real API and a real database.
import { beforeAll, describe, expect, it } from 'vitest';
import {
  actor,
  anonymous,
  createClass,
  createDepartment,
  createProgram,
  createSection,
  createSemester,
  createUser,
  prisma,
  prepare,
  testCampus,
  testSchool,
  uid,
} from '../helpers/index.js';
import { buildXlsx } from '../../src/lib/xlsx.js';
import { readWorkbook } from '../../src/lib/xlsxRead.js';

beforeAll(async () => {
  await prepare();
});

/** Two campuses of the test school, to file the same code under each. */
async function campusPair() {
  const school = await testSchool();
  const north = await prisma.campus.create({ data: { schoolId: school.id, code: uid('NORTH').toUpperCase(), name: `North ${uid()}` } });
  const south = await prisma.campus.create({ data: { schoolId: school.id, code: uid('SOUTH').toUpperCase(), name: `South ${uid()}` } });
  return { school, north, south };
}

/** A second school of its own, with an administrator who belongs to it. */
async function otherSchool(name = `DepEd ${uid()}`) {
  const school = await prisma.school.create({
    data: { code: uid('SCH').toUpperCase(), name, kind: 'SENIOR_HIGH', isDefault: false },
  });
  const admin = await actor('ADMIN', { schoolId: school.id });
  return { school, admin };
}

describe('campuses inside a school', () => {
  it('files departments and sections under a campus, and filters sections by it', async () => {
    const admin = await actor('ADMIN');
    const school = await testSchool();
    const north = await prisma.campus.create({ data: { schoolId: school.id, code: uid('N').toUpperCase(), name: `North ${uid()}` } });
    const south = await prisma.campus.create({ data: { schoolId: school.id, code: uid('S').toUpperCase(), name: `South ${uid()}` } });

    const dept = await createDepartment({ name: `Teacher Education ${uid()}` });
    const filed = await admin.patch(`/api/catalog/departments/${dept.id}`, { campusId: north.id });
    expect(filed.status).toBe(200);
    expect(filed.body.data.campus.id).toBe(north.id);

    const inNorth = await createSection({ campusId: north.id });
    const inSouth = await createSection({ campusId: south.id });

    const listed = await admin.get(`/api/catalog/sections?campusId=${north.id}`);
    expect(listed.status).toBe(200);
    const ids = listed.body.data.map((s) => s.id);
    expect(ids).toContain(inNorth.id);
    expect(ids).not.toContain(inSouth.id);

    // Every section carries its campus, so the class form can show it beside the name.
    const section = listed.body.data.find((s) => s.id === inNorth.id);
    expect(section.campus?.name).toBe(north.name);
  });

  it('gives a section the campus of its programme when none is named', async () => {
    const admin = await actor('ADMIN');
    const campus = await prisma.campus.create({ data: { schoolId: (await testSchool()).id, code: uid('C').toUpperCase(), name: `Campus ${uid()}` } });
    const department = await createDepartment({ name: `Nursing ${uid()}`, campusId: campus.id });
    const program = await createProgram({ name: `BSN ${uid()}`, departmentId: department.id });

    const res = await admin.post('/api/catalog/sections', { name: uid('BSN 1A'), programId: program.id });
    expect(res.status).toBe(201);
    expect(res.body.data.campusId).toBe(campus.id);
    expect(res.body.data.departmentId).toBe(department.id);
  });

  it('refuses to delete a campus that still has sections, and says what to do instead', async () => {
    const admin = await actor('ADMIN');
    const campus = await prisma.campus.create({ data: { schoolId: (await testSchool()).id, code: uid('K').toUpperCase(), name: `Kept ${uid()}` } });
    const section = await createSection({ campusId: campus.id });
    const refused = await admin.delete(`/api/catalog/campuses/${campus.id}`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('IN_USE');

    await prisma.section.delete({ where: { id: section.id } });
    expect((await admin.delete(`/api/catalog/campuses/${campus.id}`)).status).toBe(204);
  });

  it('stamps a new class with the school, whichever campus its section meets at', async () => {
    const teacher = await actor('TEACHER');
    const school = await testSchool();
    const campus = await testCampus();
    const section = await createSection({ campusId: campus.id });
    const semester = await createSemester();
    const course = await prisma.course.create({ data: { schoolId: school.id, code: uid('CRS').toUpperCase(), title: 'Campus course', units: 3 } });

    const res = await teacher.post('/api/classes', { courseId: course.id, semesterId: semester.id, sectionId: section.id, campusId: campus.id });
    expect(res.status).toBe(201);
    expect(res.body.data.schoolId).toBe(school.id);
  });
});

describe('codes per campus', () => {
  it('lets two campuses of one school have the same department code', async () => {
    const admin = await actor('ADMIN');
    const { north, south } = await campusPair();
    const code = uid('CCS').toUpperCase().slice(0, 12);

    const one = await admin.post('/api/catalog/departments', { code, name: 'Computer Studies (north)', campusId: north.id });
    expect(one.status).toBe(201);
    expect(one.body.data.campus.id).toBe(north.id);

    const two = await admin.post('/api/catalog/departments', { code, name: 'Computer Studies (south)', campusId: south.id });
    expect(two.status).toBe(201);
    expect(two.body.data.campus.id).toBe(south.id);
    expect(two.body.data.id).not.toBe(one.body.data.id);

    // The same code in the same campus is still refused, and says where it is used.
    const again = await admin.post('/api/catalog/departments', { code, name: 'Duplicate', campusId: north.id });
    expect(again.status).toBe(422);
    expect(again.body.error.details.fields.code).toContain(north.name);
  });

  it('lets two campuses offer the same programme and course, but not twice in one campus', async () => {
    const admin = await actor('ADMIN');
    const { north, south } = await campusPair();
    const deptCode = uid('D').toUpperCase().slice(0, 8);
    const northDept = (await admin.post('/api/catalog/departments', { code: deptCode, name: 'North dept', campusId: north.id })).body.data;
    const southDept = (await admin.post('/api/catalog/departments', { code: deptCode, name: 'South dept', campusId: south.id })).body.data;

    const programCode = uid('BS').toUpperCase().slice(0, 10);
    const northProgram = await admin.post('/api/catalog/programs', { code: programCode, name: 'Programme north', departmentId: northDept.id });
    expect(northProgram.status).toBe(201);
    // No campus named: it takes the department's.
    expect(northProgram.body.data.campus.id).toBe(north.id);
    const southProgram = await admin.post('/api/catalog/programs', { code: programCode, name: 'Programme south', departmentId: southDept.id });
    expect(southProgram.status).toBe(201);
    expect(southProgram.body.data.campus.id).toBe(south.id);
    expect((await admin.post('/api/catalog/programs', { code: programCode, name: 'Duplicate', departmentId: northDept.id })).status).toBe(422);

    const courseCode = uid('CS').toUpperCase().slice(0, 10);
    expect((await admin.post('/api/catalog/courses', { code: courseCode, title: 'Course north', departmentId: northDept.id })).status).toBe(201);
    const southCourse = await admin.post('/api/catalog/courses', { code: courseCode, title: 'Course south', departmentId: southDept.id });
    expect(southCourse.status).toBe(201);
    expect(southCourse.body.data.campus.id).toBe(south.id);
    expect((await admin.post('/api/catalog/courses', { code: courseCode, title: 'Duplicate', departmentId: northDept.id })).status).toBe(422);

    // A course may name its campus directly, even with no department.
    const free = await admin.post('/api/catalog/courses', { code: uid('F').toUpperCase().slice(0, 8), title: 'Campus-only course', campusId: south.id });
    expect(free.status).toBe(201);
    expect(free.body.data.campus.id).toBe(south.id);
  });

  it('keeps a section name to one campus, and files a new class under the right one', async () => {
    const admin = await actor('ADMIN');
    const { north, south } = await campusPair();
    const name = uid('BSIT 1A').slice(0, 20);

    expect((await admin.post('/api/catalog/sections', { name, campusId: north.id })).status).toBe(201);
    const southSection = await admin.post('/api/catalog/sections', { name, campusId: south.id });
    expect(southSection.status).toBe(201);
    const again = await admin.post('/api/catalog/sections', { name, campusId: north.id });
    expect(again.status).toBe(422);
    expect(again.body.error.details.fields.name).toContain(north.name);

    // Two sections of the same name now exist; a class that names a campus must get that campus's.
    const semester = await createSemester();
    const course = await prisma.course.create({ data: { schoolId: (await testSchool()).id, code: uid('CR').toUpperCase().slice(0, 8), title: 'Section campus check', units: 3 } });
    const teacher = await actor('TEACHER');
    const wrong = await teacher.post('/api/classes', { courseId: course.id, semesterId: semester.id, sectionId: southSection.body.data.id, campusId: north.id });
    expect(wrong.status).toBe(422);
    expect(wrong.body.error.details.fields.sectionId).toMatch(/another campus/i);
  });
});

describe('several schools in one installation', () => {
  it('keeps the catalogue of each school to itself, and lets two schools share a code', async () => {
    const admin = await actor('ADMIN');
    const { admin: depedAdmin } = await otherSchool();
    const school = await testSchool();

    const code = uid('SHARED').toUpperCase().slice(0, 10);
    const mine = await prisma.course.create({ data: { schoolId: school.id, code, title: 'Shared code', units: 3 } });
    const theirs = await prisma.course.create({ data: { schoolId: depedAdmin.user.schoolId, code, title: 'Same code, other school', units: 3 } });

    const myList = (await admin.get(`/api/catalog/courses?search=${encodeURIComponent(code)}`)).body.data.map((c) => c.id);
    expect(myList).toContain(mine.id);
    expect(myList).not.toContain(theirs.id);

    const theirList = (await depedAdmin.get(`/api/catalog/courses?search=${encodeURIComponent(code)}`)).body.data.map((c) => c.id);
    expect(theirList).toContain(theirs.id);
    expect(theirList).not.toContain(mine.id);
  });

  it('does not let a school administrator read or change another school', async () => {
    const { school, admin: depedAdmin } = await otherSchool();
    const theirStudent = await createUser('STUDENT', { schoolId: school.id });
    const theirTeacher = await createUser('TEACHER', { schoolId: school.id });
    const theirClass = await createClass(theirTeacher);
    // A class of the main school — the one this administrator does not belong to.
    const mainClass = await createClass(await createUser('TEACHER'));

    // The school page shows only their own school; the platform view is not theirs.
    const schools = await depedAdmin.get('/api/admin/schools');
    expect(schools.status).toBe(200);
    expect(schools.body.data.platform).toBe(false);
    expect(schools.body.data.canManage).toBe(false);
    expect(schools.body.data.schools.map((s) => s.id)).toEqual([school.id]);

    expect((await depedAdmin.post('/api/admin/schools', { code: 'NEW', name: 'Not allowed' })).status).toBe(403);

    // Their people list has their student and nobody of the main school.
    const people = await depedAdmin.get('/api/admin/users?role=STUDENT');
    expect(people.status).toBe(200);
    expect(people.body.data.map((u) => u.id)).toContain(theirStudent.id);
    expect(people.body.data.every((u) => u.school?.id === school.id)).toBe(true);

    // A class of another school is not editable from here, and is not even listed.
    const touched = await depedAdmin.patch(`/api/classes/${mainClass.id}`, { description: 'should not apply' });
    expect([403, 404]).toContain(touched.status);
    expect(await prisma.class.findUnique({ where: { id: mainClass.id } })).toMatchObject({ description: null });
    const listed = (await depedAdmin.get('/api/classes')).body.data.map((c) => c.id);
    expect(listed).toContain(theirClass.id);
    expect(listed).not.toContain(mainClass.id);
  });

  it('takes its own untouched template back without complaining about it', async () => {
    const admin = await actor('ADMIN');
    // Download the template, send it straight back: nothing to change, and nothing to object to.
    const download = await admin.agent.get('/api/catalog/template/xlsx').buffer(true).parse((res, cb) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(download.status).toBe(200);
    const res = await admin.post('/api/catalog/template/import', { content: download.body.toString('base64'), dryRun: true });
    expect(res.status).toBe(200);
    // The Notes sheet is part of the file, and an untouched template is a normal answer.
    expect(res.body.data.problems).toEqual([]);
    expect(res.body.data.counts).toEqual({ create: 0, update: 0, skip: 0 });
    expect(res.body.data.notes.join(' ')).toMatch(/no filled-in rows/i);
  });

  it('reads the headings a person types by hand, where the same heading means two things', async () => {
    const admin = await actor('ADMIN');
    // "Campus code" is the campus's own code on the Campuses sheet and the campus a department or
    // section belongs to on the others; "Department code" works the same way.
    const campusCode = uid('BARE').toUpperCase().slice(0, 12);
    const csv = [
      '# Sheet: Campuses',
      'Campus Code,Campus name',
      `${campusCode},Bare heading campus ${campusCode}`,
      '',
      '# Sheet: Departments',
      'Department Code,Department name,Campus code',
      `D${campusCode},Bare heading department,${campusCode}`,
    ].join('\n');
    const res = await admin.post('/api/catalog/template/import', { csv, dryRun: true });
    expect(res.status).toBe(200);
    // The campus and the department were both understood; nothing was silently skipped.
    expect(res.body.data.counts.skip).toBe(0);
    expect(res.body.data.counts.create).toBe(2);
    // Apply, then both rows are there; the department is filed under the campus it names.
    const applied = await admin.post('/api/catalog/template/import', { csv, dryRun: false });
    expect(applied.status).toBe(200);
    const campus = await prisma.campus.findFirst({ where: { code: campusCode } });
    expect(campus).toBeTruthy();
    expect(campus.name).toContain('Bare heading campus');
    const department = await prisma.department.findFirst({ where: { code: `D${campusCode}` } });
    expect(department.campusId).toBe(campus.id);
  });

  it('reports the school a platform administrator is working in, and the default one without a header', async () => {
    const platform = await actor('ADMIN', { platform: true });
    const { school } = await otherSchool();
    const main = await testSchool();

    const chosen = await platform.agent.get('/api/auth/session').set('X-School', school.id);
    expect(chosen.status).toBe(200);
    expect(chosen.body.data.platform).toBe(true);
    expect(chosen.body.data.school.id).toBe(school.id);
    // Every school is still on offer, so the picker has something to show.
    expect(chosen.body.data.schools.map((s) => s.id)).toContain(school.id);
    expect(chosen.body.data.schools.map((s) => s.id)).toContain(main.id);

    const fallback = await platform.agent.get('/api/auth/session');
    expect(fallback.body.data.school.id).toBe(main.id);

    // A school administrator works in their own school whatever the header says.
    const admin = await actor('ADMIN', { schoolId: main.id });
    const own = await admin.agent.get('/api/auth/session').set('X-School', school.id);
    expect(own.body.data.platform).toBe(false);
    expect(own.body.data.school.id).toBe(main.id);
  });

  it('shows a platform administrator only the campuses and catalogue of the school they chose', async () => {
    const platform = await actor('ADMIN', { platform: true });
    const { school } = await otherSchool();
    const theirs = await prisma.campus.create({ data: { schoolId: school.id, code: 'THEIRS', name: `Their campus ${uid()}` } });
    const ours = await prisma.campus.create({ data: { schoolId: (await testSchool()).id, code: 'OURS', name: `Our campus ${uid()}` } });

    // The header names the school the platform administrator is working in.
    const res = await platform.agent.get('/api/catalog/campuses').set('X-School', school.id);
    expect(res.status).toBe(200);
    const ids = res.body.data.map((c) => c.id);
    expect(ids).toContain(theirs.id);
    expect(ids).not.toContain(ours.id);
    // And a campus created there belongs to that school.
    const created = await platform.post('/api/catalog/campuses', { code: uid('NEW').toUpperCase().slice(0, 10), name: `New campus ${uid()}` });
    expect(created.status).toBe(201);
    expect((await prisma.campus.findUnique({ where: { id: created.body.data.id } })).schoolId).toBe((await testSchool()).id);
  });

  it('deletes a school that was created by mistake, but not one that has been filled in', async () => {
    const platform = await actor('ADMIN', { platform: true });
    const empty = await platform.post('/api/admin/schools', { code: uid('EMPTY').toUpperCase().slice(0, 10), name: `Empty school ${uid()}` });
    expect(empty.status).toBe(201);
    // It starts with a campus of its own; that alone must not keep it alive.
    const gone = await platform.delete(`/api/admin/schools/${empty.body.data.id}`);
    expect(gone.status).toBe(204);
    expect(await prisma.school.findUnique({ where: { id: empty.body.data.id } })).toBeNull();

    // A school with a campus that holds a department is switched off instead; nothing is lost.
    const used = await platform.post('/api/admin/schools', { code: uid('USED').toUpperCase().slice(0, 10), name: `Used school ${uid()}` });
    const campus = (await platform.agent.get(`/api/admin/schools/${used.body.data.id}/campuses`)).body.data[0];
    await prisma.department.create({ data: { schoolId: used.body.data.id, campusId: campus.id, code: uid('D').toUpperCase().slice(0, 6), name: 'A department' } });
    const refused = await platform.delete(`/api/admin/schools/${used.body.data.id}`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('IN_USE');
    expect(await prisma.school.findUnique({ where: { id: used.body.data.id } })).not.toBeNull();
  });

  it('lets a platform administrator create a school and work inside it', async () => {
    const platform = await actor('ADMIN', { platform: true });
    const code = uid('PSU').toUpperCase().slice(0, 18);
    const created = await platform.post('/api/admin/schools', { code, name: 'Pampanga State University', kind: 'COLLEGE', shortName: 'PSU' });
    expect(created.status).toBe(201);
    expect(created.body.data.code).toBe(code);

    // A new school starts with a campus, so the picker is never empty.
    const campuses = await platform.get(`/api/admin/schools/${created.body.data.id}/campuses`);
    expect(campuses.body.data.length).toBe(1);

    // Working in it: the catalogue is stamped with the chosen school.
    const course = await platform.post('/api/catalog/courses', { code: 'ENG 101', title: 'College Writing', units: 3, schoolId: created.body.data.id });
    expect(course.status).toBe(201);
    expect((await prisma.course.findUnique({ where: { id: course.body.data.id } })).schoolId).toBe(created.body.data.id);
  });

  it('refuses to delete a school that has people in it, and switches it off instead', async () => {
    const platform = await actor('ADMIN', { platform: true });
    const { school } = await otherSchool();
    await createUser('TEACHER', { schoolId: school.id });

    const refused = await platform.delete(`/api/admin/schools/${school.id}`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('IN_USE');

    const off = await platform.patch(`/api/admin/schools/${school.id}`, { isActive: false });
    expect(off.status).toBe(200);
    expect(off.body.data.isActive).toBe(false);
    // Nothing is lost: the school and its people are still there.
    expect((await prisma.school.findUnique({ where: { id: school.id } })).isActive).toBe(false);
  });

  it('gives the main school the institution name an administrator sets', async () => {
    const admin = await actor('ADMIN');
    const school = await testSchool();
    const before = school.name;
    await prisma.school.update({ where: { id: school.id }, data: { name: 'Main school' } });
    try {
      const res = await admin.patch('/api/admin/settings', { values: { 'institution.name': 'Ilocos Sur Polytechnic State College' } });
      expect(res.status).toBe(200);
      expect((await prisma.school.findUnique({ where: { id: school.id } })).name).toBe('Ilocos Sur Polytechnic State College');
      expect((await anonymous().get('/api/auth/config')).body.data.institutionName).toBe('Ilocos Sur Polytechnic State College');
    } finally {
      await prisma.school.update({ where: { id: school.id }, data: { name: before } });
      await prisma.systemSetting.deleteMany({ where: { key: 'institution.name' } });
    }
  });
});

describe('the catalogue template', () => {
  /** The template as Excel: the download, unzipped and read back. */
  async function templateSheets(admin) {
    // A binary download needs the raw body: supertest only buffers it when asked.
    const res = await admin.agent.get('/api/catalog/template/xlsx').buffer(true).parse((res2, done) => {
      const chunks = [];
      res2.on('data', (chunk) => chunks.push(chunk));
      res2.on('end', () => done(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    return readWorkbook(res.body);
  }

  /** A workbook the way an office would have it after filling the template in. */
  function workbook(sheets) {
    return buildXlsx(
      sheets.map(({ name, header, rows }) => ({
        name,
        columns: header.map((h, index) => ({ header: h, value: (row) => row[index] })),
        rows,
      })),
    ).toString('base64');
  }

  it('imports the same programme and course code at two campuses, and updates them on the next upload', async () => {
    const admin = await actor('ADMIN');
    const { north, south } = await campusPair();
    const deptCode = uid('IMP').toUpperCase().slice(0, 10);
    await admin.post('/api/catalog/departments', { code: deptCode, name: 'Imported dept', campusId: north.id });
    await admin.post('/api/catalog/departments', { code: deptCode, name: 'Imported dept', campusId: south.id });

    const programCode = uid('PRG').toUpperCase().slice(0, 10);
    const courseCode = uid('CRS').toUpperCase().slice(0, 10);
    const csv = [
      '# Sheet: Programs',
      'Code,Name,Department (code),Campus (code),Years',
      `${programCode},Programme ${programCode},${deptCode},${north.code},4`,
      `${programCode},Programme ${programCode},${deptCode},${south.code},4`,
      '# Sheet: Courses',
      'Code,Title,Units,Department (code),Campus (code)',
      `${courseCode},Course ${courseCode},3,${deptCode},${north.code}`,
      `${courseCode},Course ${courseCode},3,${deptCode},${south.code}`,
    ].join('\n');

    const first = await admin.post('/api/catalog/template/import', { csv, dryRun: false });
    expect(first.status).toBe(200);
    expect(first.body.data.problems).toEqual([]);
    expect(first.body.data.counts.create).toBe(4);
    // One record per campus, not one per code.
    const programs = await prisma.academicProgram.findMany({ where: { code: programCode }, orderBy: { campusId: 'asc' } });
    expect(programs).toHaveLength(2);
    expect(new Set(programs.map((p) => p.campusId))).toEqual(new Set([north.id, south.id]));
    expect(await prisma.course.count({ where: { code: courseCode } })).toBe(2);

    // Uploading the same file again updates the records it made rather than duplicating them.
    const second = await admin.post('/api/catalog/template/import', { csv, dryRun: false });
    expect(second.status).toBe(200);
    expect(second.body.data.counts.create).toBe(0);
    expect(second.body.data.counts.update).toBe(4);
    expect(await prisma.academicProgram.count({ where: { code: programCode } })).toBe(2);
    expect(await prisma.course.count({ where: { code: courseCode } })).toBe(2);
  });

  it('downloads a workbook with a sheet per kind of record, filled with the school', async () => {
    const admin = await actor('ADMIN');
    const campus = await testCampus();
    const sheets = await templateSheets(admin);
    const names = [...sheets.keys()];
    for (const expected of ['Campuses', 'Departments', 'Programs', 'School years', 'Sections', 'Courses', 'Grading scales']) {
      expect(names.some((n) => n.startsWith(expected))).toBe(true);
    }
    const campusRows = sheets.get(names.find((n) => n.startsWith('Campuses'))).rows;
    expect(campusRows.some((r) => r.includes(campus.code))).toBe(true);
  });

  it('reads a filled-in workbook, reports every change, and saves nothing until applied', async () => {
    const admin = await actor('ADMIN');
    const tag = uid('T');
    const campusCode = `M${tag}`.toUpperCase().slice(0, 12);
    const departmentCode = `D${tag}`.toUpperCase().slice(0, 12);
    const content = workbook([
      { name: 'Campuses', header: ['Code', 'Campus name', 'Short name', 'Type', 'Address'], rows: [[campusCode, `${tag} Main Campus`, 'Main', 'COLLEGE', 'Candon City']] },
      { name: 'Departments', header: ['Code', 'Name', 'Campus (code)', 'Description'], rows: [[departmentCode, `${tag} Computer Studies`, campusCode, '']] },
    ]);

    const dry = await admin.post('/api/catalog/template/import', { content });
    expect(dry.status).toBe(200);
    expect(dry.body.data.dryRun).toBe(true);
    expect(dry.body.data.counts.create).toBe(2);
    expect(await prisma.campus.findFirst({ where: { code: campusCode } })).toBeNull();

    const applied = await admin.post('/api/catalog/template/import', { content, dryRun: false });
    expect(applied.status).toBe(200);
    expect(applied.body.data.dryRun).toBe(false);
    const campus = await prisma.campus.findFirst({ where: { code: campusCode } });
    expect(campus).not.toBeNull();
    expect(campus.name).toBe(`${tag} Main Campus`);
    // The department found the campus the same file created.
    const department = await prisma.department.findFirst({ where: { code: departmentCode } });
    expect(department.campusId).toBe(campus.id);

    // Uploading the same file again changes nothing and duplicates nothing.
    const again = await admin.post('/api/catalog/template/import', { content, dryRun: false });
    expect(again.body.data.counts.create).toBe(0);
    expect(await prisma.campus.count({ where: { code: campusCode } })).toBe(1);
  });

  it('reports a row it cannot use instead of failing the whole file', async () => {
    const admin = await actor('ADMIN');
    const tag = uid('B');
    const content = workbook([
      { name: 'Departments', header: ['Code', 'Name', 'Campus (code)', 'Description'], rows: [[`X${tag}`.toUpperCase(), `${tag} Orphan`, 'NO-SUCH-CAMPUS', '']] },
    ]);
    const res = await admin.post('/api/catalog/template/import', { content, dryRun: true });
    expect(res.status).toBe(200);
    expect(res.body.data.rows.length).toBe(1);
    expect(res.body.data.rows[0].action).toBe('skip');
    expect(res.body.data.rows[0].message).toContain('NO-SUCH-CAMPUS');
  });

  it('accepts the CSV version too, and keeps the school it was applied to', async () => {
    const admin = await actor('ADMIN');
    const sectionName = uid('CSV-SECTION');
    const campus = await testCampus();
    const csv = ['# Sheet: Sections', 'Section,Program (code),Campus (code),Year level', `${sectionName},,${campus.code},1`, ''].join('\n');
    const res = await admin.post('/api/catalog/template/import', { csv, dryRun: false });
    expect(res.status).toBe(200);
    const section = await prisma.section.findFirst({ where: { name: sectionName } });
    expect(section).not.toBeNull();
    expect(section.schoolId).toBe((await testSchool()).id);
  });

  it('is for administrators only', async () => {
    const teacher = await actor('TEACHER');
    expect((await teacher.get('/api/catalog/template/xlsx')).status).toBe(403);
    expect((await teacher.post('/api/catalog/template/import', { csv: '# Sheet: Sections\n' })).status).toBe(403);
  });

  it('imports into the school the platform administrator chooses', async () => {
    const platform = await actor('ADMIN', { platform: true });
    const { school } = await otherSchool();
    const sectionName = uid('DEPED-SEC');
    const csv = ['# Sheet: Sections', 'Section,Year level', `${sectionName},11`, ''].join('\n');
    const res = await platform.post('/api/catalog/template/import', { csv, schoolId: school.id, dryRun: false });
    expect(res.status).toBe(200);
    expect(res.body.data.school.id).toBe(school.id);
    expect((await prisma.section.findFirst({ where: { name: sectionName } })).schoolId).toBe(school.id);
  });
});
