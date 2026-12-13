// The academic catalogue as a spreadsheet: one sheet per kind of record, filled in by the office
// and uploaded again (lib/catalogueImport.js reads it back).
//
// The template is exported from what the school already has, so an institution that has been
// using Discenda gets its own catalogue back, ready to extend or correct; a school that is new
// gets two example rows per sheet that are not imported (they are marked and the importer passes
// over them).
import { prisma } from '../db/prisma.js';
import { dbToDateKey } from './time.js';
import { buildXlsx } from './xlsx.js';

const KIND_LABEL = {
  COLLEGE: 'College or university',
  SENIOR_HIGH: 'Senior high school',
  JUNIOR_HIGH: 'Junior high school',
  K12: 'K-12 school',
  OTHER: 'Other',
};

export const SHEETS = {
  campuses: {
    sheet: 'Campuses',
    title: 'Campuses',
    key: 'campuses',
    columns: [
      { header: 'Code', field: 'code', hint: 'Short code, e.g. SM (Santa Maria). Required.' },
      { header: 'Campus name', field: 'name', hint: 'e.g. ISPSC Main Campus. Required.' },
      { header: 'Short name', field: 'shortName', hint: 'e.g. Main' },
      { header: 'Type', field: 'kind', hint: 'COLLEGE, SENIOR_HIGH, JUNIOR_HIGH, K12 or OTHER' },
      { header: 'Address', field: 'address', hint: 'Street, town, province' },
    ],
    example: [
      { code: 'MAIN', name: 'ISPSC Main Campus', shortName: 'Main', kind: 'COLLEGE', address: 'Brgy. San Nicolas, Candon City, Ilocos Sur' },
      { code: 'SM', name: 'ISPSC Santa Maria Campus', shortName: 'Santa Maria', kind: 'COLLEGE', address: 'Santa Maria, Ilocos Sur' },
    ],
  },
  departments: {
    sheet: 'Departments',
    title: 'Departments and colleges',
    key: 'departments',
    columns: [
      { header: 'Code', field: 'code', hint: 'e.g. CCS. Required; the same code may be used again at another campus.' },
      { header: 'Name', field: 'name', hint: 'e.g. College of Computer Studies. Required.' },
      { header: 'Campus (code)', field: 'campusCode', hint: 'Which campus this department sits in. A section in it is shown at that campus.' },
      { header: 'Description', field: 'description', hint: '' },
    ],
    example: [
      { code: 'CCS', name: 'College of Computer Studies', campusCode: 'MAIN', description: 'IT and computer science programmes' },
      { code: 'CTE', name: 'College of Teacher Education', campusCode: 'SM', description: 'Education programmes' },
    ],
  },
  programs: {
    sheet: 'Programs',
    title: 'Programmes',
    key: 'programs',
    columns: [
      { header: 'Code', field: 'code', hint: 'e.g. BSIT. Required; unique inside its campus, so another campus may offer BSIT too.' },
      { header: 'Name', field: 'name', hint: 'e.g. Bachelor of Science in Information Technology. Required.' },
      { header: 'Department (code)', field: 'departmentCode', hint: 'Required: the department that offers it.' },
      { header: 'Campus (code)', field: 'campusCode', hint: 'The campus that offers it. Blank: the department\'s campus.' },
      { header: 'Years', field: 'durationYears', hint: 'e.g. 4' },
      { header: 'Description', field: 'description', hint: '' },
    ],
    example: [
      { code: 'BSIT', name: 'Bachelor of Science in Information Technology', departmentCode: 'CCS', campusCode: 'MAIN', durationYears: 4, description: '' },
      { code: 'BSIT', name: 'Bachelor of Science in Information Technology', departmentCode: 'CCS', campusCode: 'SM', durationYears: 4, description: 'Also offered at Santa Maria' },
    ],
  },
  years: {
    sheet: 'School years',
    title: 'School years and semesters',
    key: 'years',
    columns: [
      { header: 'School year', field: 'name', hint: 'e.g. AY 2026–2027. Required.' },
      { header: 'Starts', field: 'startDate', hint: 'YYYY-MM-DD. Required.' },
      { header: 'Ends', field: 'endDate', hint: 'YYYY-MM-DD. Required.' },
      { header: 'Semester', field: 'semester', hint: 'e.g. First Semester, First Quarter, Trimester 1. One row per semester.' },
      { header: 'Semester starts', field: 'semesterStart', hint: 'YYYY-MM-DD' },
      { header: 'Semester ends', field: 'semesterEnd', hint: 'YYYY-MM-DD' },
      { header: 'Current', field: 'current', hint: 'YES on the year and semester that run now (one per school).' },
    ],
    example: [
      { name: 'AY 2026–2027', startDate: '2026-08-01', endDate: '2027-05-31', semester: 'First Semester', semesterStart: '2026-08-03', semesterEnd: '2026-12-18', current: 'YES' },
      { name: 'AY 2026–2027', startDate: '2026-08-01', endDate: '2027-05-31', semester: 'Second Semester', semesterStart: '2027-01-11', semesterEnd: '2027-05-28', current: '' },
    ],
  },
  sections: {
    sheet: 'Sections',
    title: 'Sections',
    key: 'sections',
    columns: [
      { header: 'Section', field: 'name', hint: 'e.g. BSIT 1A, Grade 11 – STEM A. Required; unique inside its campus.' },
      { header: 'Program (code)', field: 'programCode', hint: 'Optional: the programme the section belongs to.' },
      { header: 'Campus (code)', field: 'campusCode', hint: 'The campus the section meets at. The class form filters by this.' },
      { header: 'Year level', field: 'yearLevel', hint: 'e.g. 1, 11, 12' },
    ],
    example: [
      { name: 'BSIT 1A', programCode: 'BSIT', campusCode: 'MAIN', yearLevel: 1 },
      { name: 'BSIT 1B', programCode: 'BSIT', campusCode: 'MAIN', yearLevel: 1 },
    ],
  },
  courses: {
    sheet: 'Courses',
    title: 'Courses',
    key: 'courses',
    columns: [
      { header: 'Code', field: 'code', hint: 'e.g. IT 101. Required; unique inside its campus, so another campus may offer it too.' },
      { header: 'Title', field: 'title', hint: 'e.g. Introduction to Computing. Required.' },
      { header: 'Units', field: 'units', hint: 'e.g. 3 or 4.25. Default 3.' },
      { header: 'Department (code)', field: 'departmentCode', hint: 'Optional; a teacher may only pick courses of their department.' },
      { header: 'Campus (code)', field: 'campusCode', hint: 'The campus that offers it. Blank: the department\'s campus.' },
      { header: 'Description', field: 'description', hint: '' },
    ],
    example: [
      { code: 'IT 101', title: 'Introduction to Computing', units: 3, departmentCode: 'CCS', campusCode: 'MAIN', description: '' },
      { code: 'IT 101', title: 'Introduction to Computing', units: 3, departmentCode: 'CCS', campusCode: 'SM', description: 'The same subject taught at Santa Maria' },
    ],
  },
  scales: {
    sheet: 'Grading scales',
    title: 'Grading scales',
    key: 'scales',
    columns: [
      { header: 'Scale', field: 'scale', hint: 'Name of the scale, e.g. Collegiate 1.00–5.00. One row per grade band.' },
      { header: 'From (%)', field: 'minPercent', hint: 'The lowest percentage that earns this grade. One band must start at 0.' },
      { header: 'Grade', field: 'label', hint: 'e.g. 1.00, A, 90–100' },
      { header: 'Remark', field: 'remark', hint: 'e.g. Excellent, Passed, Failed' },
      { header: 'Passing', field: 'isPassing', hint: 'YES or NO' },
      { header: 'Default', field: 'isDefault', hint: 'YES on every row of the scale new classes start with.' },
    ],
    example: [],
  },
};

const NOTES = [
  'Academic catalogue — one school',
  '',
  'Fill in one sheet at a time. Unknown campuses, departments, programmes and sections are reported',
  'before anything is saved: you see exactly what would change, then choose to apply it.',
  '',
  'Rules that save you from mistakes:',
  '  • A department, programme or course code is unique inside a campus, so one school can offer',
  '    BSIT at Main and at Candon as two records it edits separately. Leave Campus (code) out and',
  "    the record takes its department's campus.",
  '  • A section name is unique inside a campus: every campus may have its own BSIT 1A.',
  '  • A department may name a campus; sections of that department are then filtered by it.',
  '  • A semester must fall inside its school year.',
  '  • A grading scale needs one band that starts at 0%.',
  '',
  'The sheet names and column headings are how the file is read: keep them as they are. Rows that',
  'are already there (the same code or name at the same campus) are updated, not duplicated. Cells',
  'left empty clear a value only when the sheet says so; a new record simply gets nothing.',
  '',
  'Rows starting with "EXAMPLE-" are samples and are always skipped.',
];

/** Everything the school has, in the template's shape. */
export async function schoolCatalogueTemplate(schoolId) {
  const where = schoolId ? { schoolId } : {};
  const [campuses, departments, programs, years, sections, courses, scales] = await Promise.all([
    prisma.campus.findMany({ where, orderBy: { name: 'asc' } }),
    prisma.department.findMany({ where, orderBy: { code: 'asc' } }),
    prisma.academicProgram.findMany({ where, orderBy: { code: 'asc' } }),
    prisma.academicYear.findMany({ where, orderBy: { startDate: 'desc' }, include: { semesters: { orderBy: { startDate: 'asc' } } } }),
    prisma.section.findMany({ where, orderBy: { name: 'asc' }, include: { program: { select: { code: true } } } }),
    prisma.course.findMany({ where, orderBy: { code: 'asc' }, include: { department: { select: { code: true } } } }),
    prisma.gradingScale.findMany({ where, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }], include: { entries: { orderBy: { minPercent: 'desc' } } } }),
  ]);
  const campusCode = new Map(campuses.map((c) => [c.id, c.code]));
  const deptCode = new Map(departments.map((d) => [d.id, d.code]));
  const programCode = new Map(programs.map((p) => [p.id, p.code]));
  return {
    schoolId,
    campuses: campuses.map((c) => ({ code: c.code, name: c.name, shortName: c.shortName ?? '', kind: c.kind, address: c.address ?? '', active: c.isActive ? 'YES' : 'NO' })),
    departments: departments.map((d) => ({ code: d.code, name: d.name, campusCode: campusCode.get(d.campusId) ?? '', description: d.description ?? '', active: d.isActive ? 'YES' : 'NO' })),
    programs: programs.map((p) => ({ code: p.code, name: p.name, departmentCode: deptCode.get(p.departmentId) ?? '', durationYears: p.durationYears ?? '', description: p.description ?? '', active: p.isActive ? 'YES' : 'NO' })),
    years: years.flatMap((y) => (y.semesters.length === 0
      ? [{ name: y.name, startDate: dbToDateKey(y.startDate), endDate: dbToDateKey(y.endDate), semester: '', semesterStart: '', semesterEnd: '', current: y.isCurrent ? 'YES' : '' }]
      : y.semesters.map((s) => ({
        name: y.name, startDate: dbToDateKey(y.startDate), endDate: dbToDateKey(y.endDate),
        semester: s.name, semesterStart: dbToDateKey(s.startDate), semesterEnd: dbToDateKey(s.endDate),
        current: s.isCurrent ? 'YES' : '',
      })))),
    sections: sections.map((s) => ({ name: s.name, programCode: programCode.get(s.programId) ?? '', campusCode: campusCode.get(s.campusId) ?? '', yearLevel: s.yearLevel ?? '', active: s.isActive ? 'YES' : 'NO' })),
    courses: courses.map((c) => ({ code: c.code, title: c.title, units: c.units, departmentCode: deptCode.get(c.departmentId) ?? '', description: c.description ?? '', active: c.isActive ? 'YES' : 'NO' })),
    scales: scales.flatMap((sc) => sc.entries.map((e) => ({
      scale: sc.name, minPercent: e.minPercent, label: e.label, remark: e.remark ?? '',
      isPassing: e.isPassing ? 'YES' : 'NO', isDefault: sc.isDefault ? 'YES' : 'NO',
    }))),
  };
}

/** Every sheet as an .xlsx buffer. */
export function catalogueXlsxTemplate(data) {
  const sheets = Object.values(SHEETS).map((spec) => {
    const rows = (data[spec.key] ?? []).length > 0 ? data[spec.key] : spec.example;
    return {
      name: spec.sheet,
      titleRows: [spec.title, 'Fill in a row for each record. Rows beginning with EXAMPLE- are samples and are not imported.'],
      columns: spec.columns.map((c) => ({ header: c.header, value: (row) => row[c.field] ?? '', width: Math.max(12, c.header.length + 4) })),
      rows,
    };
  });
  sheets.push({
    name: 'Notes',
    titleRows: ['How this file works'],
    columns: [{ header: 'Note', value: (row) => row, width: 100 }],
    rows: NOTES,
  });
  return buildXlsx(sheets);
}

/**
 * A CSV version of the template (the sheets written one after the other, each under its own
 * heading). Excel keeps only the active sheet when it saves CSV, so one file holds every sheet
 * with a `# Sheet: Name` line in front of each — which the importer understands.
 */
export function catalogueCsvTemplate(data) {
  const cell = (value) => {
    let s = value === null || value === undefined ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [];
  for (const spec of Object.values(SHEETS)) {
    const rows = (data[spec.key] ?? []).length > 0 ? data[spec.key] : spec.example;
    lines.push(`# Sheet: ${spec.sheet}`);
    lines.push(spec.columns.map((c) => cell(c.header)).join(','));
    for (const row of rows) lines.push(spec.columns.map((c) => cell(row[c.field] ?? '')).join(','));
    lines.push('');
  }
  return `\ufeff${lines.join('\r\n')}`;
}

export function sendXlsx(res, filename, buffer) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`);
  res.send(buffer);
}

export { KIND_LABEL };
