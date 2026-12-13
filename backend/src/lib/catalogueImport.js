// Reading the filled-in catalogue template back (lib/catalogueTemplate.js writes it).
//
// The file is a spreadsheet — the workbook as base64, or the CSV Excel saves from it. This module
// turns it into plain rows keyed by their column headings (so a person may re-order columns, or
// write their own file with the same headings), then applies the rows to one school: departments,
// campuses, programmes, sections, courses, school years with semesters, and grading scales.
//
// Nothing is written before `dryRun: false`. A dry run answers with every change the file would
// make and every row that cannot be applied and why, so an office sees what will happen before
// anything does; applying the file is one transaction — all of it or none.
import { prisma } from '../db/prisma.js';
import { plainText } from './sanitize.js';
import { parseCsv } from './csv.js';
import { csvToRows, readWorkbook, WorkbookError } from './xlsxRead.js';

const MAX_ROWS_PER_SHEET = 5_000;

const normalizeHeader = (value) =>
  String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** The heading a person typed → the field the importer knows. Matched loosely. */
const HEADER_ALIASES = new Map(Object.entries({
  // campuses
  'code': 'code', 'campus': 'name', 'campus name': 'name', 'name': 'name', 'short name': 'shortName', 'type': 'kind', 'kind': 'kind', 'address': 'address',
  // departments and programmes
  'department': 'code', 'department name': 'name', 'college': 'name',
  'program': 'code', 'program code': 'code', 'programme': 'code', 'programme code': 'code', 'program name': 'name', 'programme name': 'name',
  'years': 'durationYears', 'duration': 'durationYears', 'duration years': 'durationYears', 'length': 'durationYears',
  // school years
  'school year': 'name', 'academic year': 'name', 'year': 'name',
  'starts': 'startDate', 'start': 'startDate', 'start date': 'startDate', 'begins': 'startDate',
  'ends': 'endDate', 'end': 'endDate', 'end date': 'endDate', 'finishes': 'endDate',
  'semester': 'semester', 'term': 'semester', 'quarter': 'semester', 'semester starts': 'semesterStart', 'semester ends': 'semesterEnd',
  'current': 'current',
  // sections
  'section': 'name', 'section name': 'name',
  'year level': 'yearLevel', 'grade level': 'yearLevel', 'level': 'yearLevel',
  // courses
  'course code': 'code', 'subject code': 'code', 'title': 'title', 'course title': 'title', 'subject title': 'title', 'subject': 'title',
  'units': 'units', 'credits': 'units',
  // grading scales
  'scale': 'scale', 'grading scale': 'scale', 'scale name': 'scale',
  'from': 'minPercent', 'from %': 'minPercent', 'minimum': 'minPercent', 'min': 'minPercent', 'minimum percent': 'minPercent', 'from percent': 'minPercent',
  'grade': 'label', 'remark': 'remark', 'remarks': 'remark', 'description': 'remark',
  'passing': 'isPassing', 'is passing': 'isPassing', 'default': 'isDefault', 'is default': 'isDefault',
}));

/**
 * "Campus code" heads the code of a campus on the Campuses sheet, and the campus a department or a
 * section belongs to everywhere else; "department code" is the same for departments. Resolved once
 * the sheet is known, because one heading cannot mean both.
 */
const AMBIGUOUS = new Map([
  ['campus code', { own: ['campuses'], field: 'code', otherwise: 'campusCode' }],
  ['department code', { own: ['departments'], field: 'code', otherwise: 'departmentCode' }],
]);

/** The field a heading stands for on this kind of sheet, or null when the importer does not know it. */
function fieldFor(heading, kind) {
  const normalized = normalizeHeader(heading);
  const ambiguous = AMBIGUOUS.get(normalized);
  if (ambiguous) return ambiguous.own.includes(kind) ? ambiguous.field : ambiguous.otherwise;
  return HEADER_ALIASES.get(normalized) ?? null;
}

const SHEET_KINDS = new Map([
  ['notes', 'notes'], ['read me', 'notes'], ['readme', 'notes'], ['instructions', 'notes'],
  ['campuses', 'campuses'], ['campus', 'campuses'],
  ['departments', 'departments'], ['departments and colleges', 'departments'], ['colleges', 'departments'],
  ['programs', 'programs'], ['programmes', 'programs'],
  ['school years', 'years'], ['school years and semesters', 'years'], ['terms', 'years'], ['academic years', 'years'],
  ['sections', 'sections'],
  ['courses', 'courses'], ['subjects', 'courses'],
  ['grading scales', 'scales'], ['scales', 'scales'], ['grades', 'scales'],
]);

/** "YES", "y", "true", "1" → true; "NO", "n", "false", "0", "" → false; anything else → null. */
function yesNo(value) {
  const v = String(value ?? '').trim().toLowerCase();
  if (['yes', 'y', 'true', '1', 'x', '✓', 'current'].includes(v)) return true;
  if (['no', 'n', 'false', '0', ''].includes(v)) return false;
  return null;
}

const dateKey = (value) => {
  const text = String(value ?? '').trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (!iso) return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : null;
  return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
};

const isExample = (row) => {
  const first = String(Object.values(row)[0] ?? '').trim().toUpperCase();
  return first.startsWith('EXAMPLE-');
};

/** One sheet → { kind, rows: [{ line, values }] } ; unknown sheets are reported, not read. */
function readSheet(sheet) {
  const rows = sheet.rows;
  const headerIndex = rows.findIndex((r) => r.some((c) => c !== ''));
  if (headerIndex < 0) return { kind: SHEET_KINDS.get(normalizeHeader(sheet.name)) ?? null, rows: [], problems: [] };
  const kind = SHEET_KINDS.get(normalizeHeader(sheet.name)) ?? null;
  const header = rows[headerIndex].map((h) => fieldFor(h, kind));
  const out = [];
  for (let i = headerIndex + 1; i < rows.length; i += 1) {
    const cells = rows[i] ?? [];
    if (cells.every((c) => c === '')) continue;
    const values = {};
    header.forEach((field, index) => {
      if (!field) return;
      const value = String(cells[index] ?? '').trim();
      if (value !== '') values[field] = value;
    });
    if (Object.keys(values).length === 0) continue;
    out.push({ line: i + 1, values });
    if (out.length > MAX_ROWS_PER_SHEET) throw new WorkbookError(`The sheet "${sheet.name}" has more than ${MAX_ROWS_PER_SHEET} rows. Split it into two files.`);
  }
  return { kind, rows: out, problems: kind ? [] : [`The sheet "${sheet.name}" is not part of the template and was ignored.`] };
}

/**
 * The file as rows per kind of record. Throws a 422 (as WorkbookError) when it cannot be read at
 * all; everything else is reported per row.
 * @param {{ body: { content?: string, csv?: string } }} request
 */
export async function parseCatalogueWorkbook({ body }) {
  let sheets;
  if (typeof body.csv === 'string' && body.csv.trim()) {
    const lines = body.csv.replace(/^\ufeff/, '').split(/\r?\n/);
    // The CSV template writes every sheet one after the other, each behind "# Sheet: Name".
    if (lines.some((line) => /^#\s*Sheet\s*:/i.test(line))) {
      sheets = [];
      let current = null;
      for (const line of lines) {
        const heading = /^#\s*Sheet\s*:\s*(.+)$/i.exec(line.trim());
        if (heading) {
          current = { name: heading[1].trim(), rows: [] };
          sheets.push(current);
        } else if (current) current.rows.push(parseCsv(line)[0] ?? []);
      }
    } else {
      // One sheet without a heading: told apart by its own columns.
      const table = csvToRows(body.csv);
      const first = table[0]?.map(normalizeHeader) ?? [];
      const guessed = first.includes('scale') || first.includes('grading scale') ? 'Grading scales'
        : first.includes('semester') || first.includes('school year') || first.includes('academic year') ? 'School years'
          : first.includes('units') || first.includes('title') || first.includes('course code') ? 'Courses'
            : first.includes('year level') || first.includes('year level') ? 'Sections'
              : first.includes('department code') && (first.includes('years') || first.includes('duration')) ? 'Programs'
                : first.includes('campus code') ? 'Campuses'
                  : first.includes('code') && first.includes('name') ? 'Departments'
                    : 'Unknown';
      sheets = [{ name: guessed, rows: table }];
    }
  } else if (typeof body.content === 'string' && body.content.trim()) {
    let buffer;
    try {
      buffer = Buffer.from(body.content, 'base64');
    } catch {
      throw new WorkbookError('The workbook could not be read. Choose the file again.');
    }
    const workbook = readWorkbook(buffer);
    sheets = [...workbook.values()].map((sheet) => ({ name: sheet.name, rows: sheet.rows }));
  } else {
    throw new WorkbookError('Choose the filled-in template (an Excel file, or the CSV saved from it).');
  }

  const result = { campuses: [], departments: [], programs: [], years: [], sections: [], courses: [], scales: [], problems: [], notes: [] };
  let read = 0;
  for (const sheet of sheets) {
    const { kind, rows, problems } = readSheet({ name: sheet.name, rows: sheet.rows.map((r) => r.map((c) => String(c ?? ''))) });
    result.problems.push(...problems);
    // The Notes sheet explains the file; it holds no records.
    if (!kind || kind === 'notes') continue;
    for (const row of rows) {
      if (isExample(row.values)) continue;
      result[kind].push(row);
      read += 1;
    }
  }
  if (read === 0) result.notes.push('The file has no filled-in rows yet. Fill in a sheet of the template and upload it again.');
  return result;
}

// ── Applying ─────────────────────────────────────────────────────────────────

const codeOf = (value) => String(value ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
const text = (value, max) => plainText(String(value ?? '').trim(), max);

/**
 * Apply the parsed file to one school.
 * @returns {Promise<{ dryRun: boolean, school: object, counts: object, creates: object, updates: object, rows: Array<{ sheet: string, line: number, action: string, name: string, message?: string }>, problems: string[], notes: string[] }>}
 */
export async function applyCatalogueImport({ schoolId, parsed, dryRun = true, removeMissing = false }) {
  const school = schoolId
    ? await prisma.school.findUnique({ where: { id: schoolId } })
    : await prisma.school.findFirst({ where: { isDefault: true } });
  if (!school) throw new WorkbookError('The school for this import could not be found.');
  const rows = [];
  const problems = [...parsed.problems];
  const counts = { create: 0, update: 0, skip: 0 };
  const creates = {};
  const updates = {};

  // Load what the school has already, by code and by name.
  const [campuses, departments, programs, years, semesters, sections, courses, scales] = await Promise.all([
    prisma.campus.findMany({ where: { schoolId: school.id } }),
    prisma.department.findMany({ where: { schoolId: school.id } }),
    prisma.academicProgram.findMany({ where: { schoolId: school.id } }),
    prisma.academicYear.findMany({ where: { schoolId: school.id } }),
    prisma.semester.findMany({ where: { schoolId: school.id } }),
    prisma.section.findMany({ where: { schoolId: school.id } }),
    prisma.course.findMany({ where: { schoolId: school.id } }),
    prisma.gradingScale.findMany({ where: { schoolId: school.id }, include: { entries: true } }),
  ]);
  // Codes are unique inside a campus, so the same code may appear once per campus — keys carry
  // both. A row that names no campus is keyed under '' and matched only against campus-less rows.
  const key = (campusId, code) => `${campusId ?? ''}|${code.toUpperCase()}`;
  const byCode = (list) => new Map(list.map((r) => [key(r.campusId, r.code), r]));
  const campusByCode = new Map(campuses.map((c) => [c.code.toUpperCase(), c]));
  const campusCodeById = new Map(campuses.map((c) => [c.id, c.code.toUpperCase()]));
  const deptByCode = byCode(departments);
  const programByCode = byCode(programs);
  const courseByCode = byCode(courses);
  const campusIdFor = (campusCode) => (campusCode ? campusByCode.get(campusCode.toUpperCase())?.id ?? null : null);
  /**
   * The department a row names, matched by code and — when the row names a campus — by that
   * campus too. Without a campus, a single department with that code is enough; two of them is
   * ambiguous and the row is reported rather than guessed at.
   */
  const findDepartment = (deptCode, wantedCampusCode) => {
    if (!deptCode) return null;
    // A department already in the school carries its campus id, one planned from this file carries
    // its campus code; both are read as a code so the two can be compared with the row's.
    const campusCodeOf = (d) => (d.data ? d.data.campusCode ?? '' : campusCodeById.get(d.campusId) ?? '');
    const codeOfRow = (d) => (d.data ? d.data.code : d.code);
    const matches = (d) => codeOfRow(d) === deptCode && (!wantedCampusCode || campusCodeOf(d) === wantedCampusCode);
    const hits = [...departments.filter(matches), ...plan.departments.filter(matches)];
    return hits.length === 1 ? { ...hits[0], campusCode: campusCodeOf(hits[0]) || null } : null;
  };
  /**
   * The programme a row names, matched by code and — when the row names a campus — by its campus.
   * Without a campus, a single programme with that code is enough.
   */
  const findProgram = (programCode, wantedCampusCode) => {
    if (!programCode) return null;
    const campusCodeOf = (p) => (p.data ? p.data.campusCode ?? '' : campusCodeById.get(p.campusId) ?? '');
    const codeOfRow = (p) => (p.data ? p.data.code : p.code);
    const matches = (p) => codeOfRow(p) === programCode && (!wantedCampusCode || campusCodeOf(p) === wantedCampusCode);
    const hits = [...programs.filter(matches), ...plan.programs.filter(matches)];
    return hits.length === 1 ? { ...hits[0], campusCode: campusCodeOf(hits[0]) || null } : null;
  };
  const yearByName = new Map(years.map((y) => [y.name.toLowerCase(), y]));
  const semesterByName = new Map(semesters.map((s) => [`${s.academicYearId}|${s.name.toLowerCase()}`, s]));
  const sectionByName = new Map(sections.map((s) => [key(s.campusId, s.name), s]));
  const scaleByName = new Map(scales.map((s) => [s.name.toLowerCase(), s]));

  // Planned changes are collected, then written in one transaction (or only reported).
  const plan = {
    campuses: [], departments: [], programs: [], years: [], semesters: [], sections: [], courses: [], scales: [],
  };
  const report = (sheet, row, action, name, message) => {
    rows.push({ sheet, line: row.line, action, name, ...(message ? { message } : {}) });
    if (action === 'create') counts.create += 1;
    else if (action === 'update') counts.update += 1;
    else if (action === 'skip') counts.skip += 1;
    if (action !== 'skip') creates[sheet] = (creates[sheet] ?? 0) + (action === 'create' ? 1 : 0);
    if (action === 'update') updates[sheet] = (updates[sheet] ?? 0) + 1;
  };

  // Campuses
  for (const row of parsed.campuses) {
    const code = codeOf(row.values.code);
    const name = text(row.values.name, 160);
    if (!code || !name) {
      report('campuses', row, 'skip', code || name || '—', 'A campus needs a code and a name.');
      continue;
    }
    const existing = campusByCode.get(code);
    plan.campuses.push({ existing, data: { code, name, shortName: row.values.shortName ? text(row.values.shortName, 60) : null, address: row.values.address ? text(row.values.address, 300) : existing?.address ?? null } });
    report('campuses', row, existing ? 'update' : 'create', `${code} — ${name}`);
  }

  // Departments
  for (const row of parsed.departments) {
    const code = codeOf(row.values.code);
    const name = text(row.values.name, 150);
    if (!code || !name) {
      report('departments', row, 'skip', code || name || '—', 'A department needs a code and a name.');
      continue;
    }
    // A campus named in this same file counts: it is created just before the department.
    const wantedCampusCode = row.values.campusCode ? codeOf(row.values.campusCode) : '';
    const campus = wantedCampusCode
      ? campusByCode.get(wantedCampusCode) ?? plan.campuses.find((c) => c.data.code === wantedCampusCode)
      : null;
    if (wantedCampusCode && !campus) {
      report('departments', row, 'skip', code, `The campus "${row.values.campusCode}" is not in the file or in this school.`);
      continue;
    }
    // Two campuses may both file a "CCS": the row matches the one at the campus it names.
    const existing = deptByCode.get(key(campus?.id ?? null, code)) ?? null;
    plan.departments.push({ existing, data: { code, name, campusCode: campus ? wantedCampusCode : null, description: row.values.description ? text(row.values.description, 1000) : existing?.description ?? null } });
    report('departments', row, existing ? 'update' : 'create', `${code} — ${name}`);
  }

  // Programmes
  for (const row of parsed.programs) {
    const code = codeOf(row.values.code);
    const name = text(row.values.name, 150);
    if (!code || !name) {
      report('programs', row, 'skip', code || name || '—', 'A programme needs a code and a name.');
      continue;
    }
    const deptCode = codeOf(row.values.departmentCode);
    const wantedDeptCampus = row.values.campusCode ? codeOf(row.values.campusCode) : '';
    const department = findDepartment(deptCode, wantedDeptCampus);
    if (!deptCode || !department) {
      report('programs', row, 'skip', code, `The department "${row.values.departmentCode ?? ''}" is not in the file or in this school${wantedDeptCampus ? ` at campus "${row.values.campusCode}"` : ''}.`);
      continue;
    }
    const duration = row.values.durationYears === undefined ? undefined : Number(row.values.durationYears);
    if (duration !== undefined && (!Number.isInteger(duration) || duration < 1 || duration > 10)) {
      report('programs', row, 'skip', code, 'The number of years must be a whole number from 1 to 10.');
      continue;
    }
    // The campus is the department's: the same programme may be listed under CCS at MAIN and
    // under CCS at SM, and each row updates its own record.
    const campusCode = department.campusCode;
    const existing = programByCode.get(key(campusIdFor(campusCode), code)) ?? null;
    plan.programs.push({ existing, data: { code, name, departmentCode: deptCode, campusCode, durationYears: duration ?? existing?.durationYears ?? null, description: row.values.description ? text(row.values.description, 1000) : existing?.description ?? null } });
    report('programs', row, existing ? 'update' : 'create', `${code} — ${name}`);
  }

  // School years and their semesters
  const seenYears = new Map();
  for (const row of parsed.years) {
    const name = text(row.values.name, 40);
    if (!name) {
      report('years', row, 'skip', '—', 'A school year needs a name.');
      continue;
    }
    const startDate = row.values.startDate ? dateKey(row.values.startDate) : null;
    const endDate = row.values.endDate ? dateKey(row.values.endDate) : null;
    if (!startDate || !endDate) {
      report('years', row, 'skip', name, 'A school year needs a start and an end date (YYYY-MM-DD).');
      continue;
    }
    if (endDate < startDate) {
      report('years', row, 'skip', name, 'The school year ends before it starts.');
      continue;
    }
    const existing = yearByName.get(name.toLowerCase()) ?? seenYears.get(name.toLowerCase());
    const yearPlan = { existing, data: { name, startDate, endDate }, line: row.line, isNew: !existing };
    if (!seenYears.has(name.toLowerCase())) {
      seenYears.set(name.toLowerCase(), yearPlan);
      plan.years.push(yearPlan);
      report('years', row, existing ? 'update' : 'create', name);
    }
    if (row.values.semester) {
      const semesterName = text(row.values.semester, 60);
      const semStart = row.values.semesterStart ? dateKey(row.values.semesterStart) : startDate;
      const semEnd = row.values.semesterEnd ? dateKey(row.values.semesterEnd) : endDate;
      if (!semStart || !semEnd) {
        report('years', row, 'skip', `${name} · ${semesterName}`, 'A semester needs a start and an end date.');
        continue;
      }
      if (semStart < startDate || semEnd > endDate) {
        report('years', row, 'skip', `${name} · ${semesterName}`, `The semester must fall inside ${name} (${startDate} to ${endDate}).`);
        continue;
      }
      const existingSemester = existing ? semesterByName.get(`${existing.id}|${semesterName.toLowerCase()}`) : null;
      plan.semesters.push({ yearName: name, existing: existingSemester, data: { name: semesterName, startDate: semStart, endDate: semEnd, current: yesNo(row.values.current) } });
      report('years', row, existingSemester ? 'update' : 'create', `${name} · ${semesterName}`);
    }
  }

  // Sections
  for (const row of parsed.sections) {
    const name = text(row.values.name, 60);
    if (!name) {
      report('sections', row, 'skip', '—', 'A section needs a name.');
      continue;
    }
    const campusCode = row.values.campusCode ? codeOf(row.values.campusCode) : '';
    const campus = campusCode ? campusByCode.get(campusCode) ?? plan.campuses.find((c) => c.data.code === campusCode) : null;
    if (campusCode && !campus) {
      report('sections', row, 'skip', name, `The campus "${row.values.campusCode}" is not in the file or in this school.`);
      continue;
    }
    // A programme is found by code and by campus, since the same code may exist at several.
    const programCode = row.values.programCode ? codeOf(row.values.programCode) : '';
    const program = findProgram(programCode, campusCode);
    if (programCode && !program) {
      report('sections', row, 'skip', name, `The programme "${row.values.programCode}" is not in the file or in this school${campusCode ? ` at campus "${row.values.campusCode}"` : ''}.`);
      continue;
    }
    const yearLevel = row.values.yearLevel === undefined ? undefined : Number(row.values.yearLevel);
    if (yearLevel !== undefined && (!Number.isInteger(yearLevel) || yearLevel < 1 || yearLevel > 12)) {
      report('sections', row, 'skip', name, 'The year level must be a whole number from 1 to 12.');
      continue;
    }
    // A section meets where it says; without a campus, where its programme is offered.
    const sectionCampusCode = campusCode || program?.campusCode || null;
    const existing = sectionByName.get(key(campusIdFor(sectionCampusCode), name)) ?? null;
    plan.sections.push({ existing, data: { name, programCode: programCode || null, campusCode: sectionCampusCode, yearLevel: yearLevel ?? existing?.yearLevel ?? null } });
    report('sections', row, existing ? 'update' : 'create', name);
  }

  // Courses
  for (const row of parsed.courses) {
    const code = codeOf(row.values.code);
    const title = text(row.values.title, 150);
    if (!code || !title) {
      report('courses', row, 'skip', code || title || '—', 'A course needs a code and a title.');
      continue;
    }
    const units = row.values.units === undefined ? undefined : Number(row.values.units);
    if (units !== undefined && (!Number.isFinite(units) || units < 0 || units > 12)) {
      report('courses', row, 'skip', code, 'Units must be a number from 0 to 12.');
      continue;
    }
    const deptCode = row.values.departmentCode ? codeOf(row.values.departmentCode) : '';
    const wantedDeptCampus = row.values.campusCode ? codeOf(row.values.campusCode) : '';
    const department = deptCode ? findDepartment(deptCode, wantedDeptCampus) : null;
    if (deptCode && !department) {
      report('courses', row, 'skip', code, `The department "${row.values.departmentCode}" is not in the file or in this school${wantedDeptCampus ? ` at campus "${row.values.campusCode}"` : ''}.`);
      continue;
    }
    // The campus is the one named, or the department's; the code is unique inside it.
    const campusCode = wantedDeptCampus || department?.campusCode || null;
    const existing = courseByCode.get(key(campusIdFor(campusCode), code)) ?? null;
    plan.courses.push({ existing, data: { code, title, units: units ?? existing?.units ?? 3, departmentCode: deptCode || null, campusCode, description: row.values.description ? text(row.values.description, 2000) : existing?.description ?? null } });
    report('courses', row, existing ? 'update' : 'create', `${code} — ${title}`);
  }

  // Grading scales: several rows per scale, grouped by name
  const scaleGroups = new Map();
  for (const row of parsed.scales) {
    const scaleName = text(row.values.scale, 80);
    const label = text(row.values.label, 20);
    const minPercent = Number(row.values.minPercent);
    if (!scaleName || !label) {
      report('scales', row, 'skip', scaleName || label || '—', 'Every row needs the scale name and the grade.');
      continue;
    }
    if (!Number.isFinite(minPercent) || minPercent < 0 || minPercent > 100) {
      report('scales', row, 'skip', `${scaleName} · ${label}`, 'The starting percentage must be a number from 0 to 100.');
      continue;
    }
    if (!scaleGroups.has(scaleName.toLowerCase())) scaleGroups.set(scaleName.toLowerCase(), { name: scaleName, entries: [], isDefault: false, line: row.line });
    const group = scaleGroups.get(scaleName.toLowerCase());
    if (group.entries.some((e) => e.minPercent === minPercent)) {
      report('scales', row, 'skip', `${scaleName} · ${label}`, 'Two bands of this scale start at the same percentage.');
      continue;
    }
    group.entries.push({ minPercent, label, remark: row.values.remark ? text(row.values.remark, 60) : null, isPassing: yesNo(row.values.isPassing) ?? true });
    if (yesNo(row.values.isDefault)) group.isDefault = true;
  }
  for (const group of scaleGroups.values()) {
    if (!group.entries.some((e) => e.minPercent === 0)) {
      report('scales', { line: group.line }, 'skip', group.name, 'One band of this scale must start at 0%.');
      continue;
    }
    const existing = scaleByName.get(group.name.toLowerCase());
    plan.scales.push({ existing, data: { name: group.name, entries: group.entries.sort((a, b) => b.minPercent - a.minPercent), isDefault: group.isDefault } });
    const changed = existing
      ? JSON.stringify(existing.entries.map((e) => [e.minPercent, e.label, e.isPassing])) !== JSON.stringify(group.entries.map((e) => [e.minPercent, e.label, e.isPassing]))
      : true;
    report('scales', { line: group.line }, existing && !changed ? 'skip' : existing ? 'update' : 'create', group.name, existing && !changed ? 'Unchanged.' : undefined);
  }

  // What an office needs to know before applying, without opening each sheet.
  if (dryRun) {
    return {
      dryRun: true,
      school: { id: school.id, code: school.code, name: school.name },
      counts,
      creates,
      updates,
      rows,
      problems,
      notes: [
        ...parsed.notes,
        'Nothing has been saved yet. Check the list, then apply it.',
        ...(removeMissing ? ['Rows that the file no longer has are not removed by an import. Deactivate them in the catalogue instead.'] : []),
      ],
    };
  }

  // Everything in one transaction: a file that fails half-way changes nothing.
  const summary = await prisma.$transaction(async (tx) => {
    const campusId = new Map(); // code → id
    const deptId = new Map();
    const programId = new Map();
    const yearId = new Map();
    for (const c of campuses) campusId.set(c.code.toUpperCase(), c.id);
    for (const d of departments) deptId.set(d.code.toUpperCase(), d.id);
    for (const p of programs) programId.set(key(p.campusId, p.code), p.id);
    for (const y of years) yearId.set(y.name.toLowerCase(), y.id);

    for (const item of plan.campuses) {
      const row = item.existing
        ? await tx.campus.update({ where: { id: item.existing.id }, data: item.data })
        : await tx.campus.create({ data: { ...item.data, schoolId: school.id } });
      campusId.set(item.data.code, row.id);
    }
    for (const item of plan.departments) {
      const data = { code: item.data.code, name: item.data.name, description: item.data.description, campusId: item.data.campusCode ? campusId.get(item.data.campusCode) ?? null : item.existing?.campusId ?? null };
      const row = item.existing
        ? await tx.department.update({ where: { id: item.existing.id }, data })
        : await tx.department.create({ data: { ...data, schoolId: school.id } });
      deptId.set(item.data.code, row.id);
    }
    for (const item of plan.programs) {
      const data = {
        code: item.data.code, name: item.data.name, departmentId: deptId.get(item.data.departmentCode),
        campusId: item.data.campusCode ? campusId.get(item.data.campusCode) ?? null : null,
        durationYears: item.data.durationYears, description: item.data.description,
      };
      const row = item.existing
        ? await tx.academicProgram.update({ where: { id: item.existing.id }, data })
        : await tx.academicProgram.create({ data: { ...data, schoolId: school.id } });
      programId.set(key(row.campusId, item.data.code), row.id);
    }
    for (const item of plan.years) {
      const data = { name: item.data.name, startDate: new Date(`${item.data.startDate}T00:00:00.000Z`), endDate: new Date(`${item.data.endDate}T00:00:00.000Z`) };
      const row = item.existing
        ? await tx.academicYear.update({ where: { id: item.existing.id }, data })
        : await tx.academicYear.create({ data: { ...data, schoolId: school.id } });
      yearId.set(item.data.name.toLowerCase(), row.id);
    }
    for (const item of plan.semesters) {
      const academicYearId = yearId.get(item.yearName.toLowerCase());
      const data = { name: item.data.name, startDate: new Date(`${item.data.startDate}T00:00:00.000Z`), endDate: new Date(`${item.data.endDate}T00:00:00.000Z`), schoolId: school.id };
      const row = item.existing
        ? await tx.semester.update({ where: { id: item.existing.id }, data })
        : await tx.semester.create({ data: { ...data, academicYearId, schoolId } });
      if (item.data.current) {
        await tx.semester.updateMany({ where: { schoolId: school.id, id: { not: row.id } }, data: { isCurrent: false } });
        await tx.academicYear.updateMany({ where: { schoolId: school.id, id: { not: academicYearId } }, data: { isCurrent: false } });
        await tx.semester.update({ where: { id: row.id }, data: { isCurrent: true } });
        await tx.academicYear.update({ where: { id: academicYearId }, data: { isCurrent: true } });
      }
    }
    // Section → programme → department, whichever of those the file has just created.
    // A programme code may belong to more than one campus, so a section's programme is looked up by
    // both its code and its campus (the section's own campus, or the programme's when it names none).
    const newProgramDepartment = new Map(plan.programs.map((p) => [p.data.code, p.data.departmentCode]));
    const programCampus = new Map(plan.programs.map((p) => [p.data.code, p.data.campusCode]));
    for (const item of plan.sections) {
      const departmentCode = item.data.programCode ? newProgramDepartment.get(item.data.programCode) : null;
      const data = {
        name: item.data.name,
        programId: item.data.programCode
          ? programId.get(key(campusId.get(item.data.campusCode ?? programCampus.get(item.data.programCode) ?? '') ?? null, item.data.programCode)) ?? null
          : null,
        campusId: item.data.campusCode ? campusId.get(item.data.campusCode) ?? null : null,
        departmentId: departmentCode ? deptId.get(departmentCode) ?? null : null,
        yearLevel: item.data.yearLevel,
      };
      if (item.existing) await tx.section.update({ where: { id: item.existing.id }, data });
      else await tx.section.create({ data: { ...data, schoolId: school.id } });
    }
    for (const item of plan.courses) {
      const data = {
        code: item.data.code, title: item.data.title, units: item.data.units,
        departmentId: item.data.departmentCode ? deptId.get(item.data.departmentCode) ?? null : null,
        campusId: item.data.campusCode ? campusId.get(item.data.campusCode) ?? null : null,
        description: item.data.description,
      };
      if (item.existing) await tx.course.update({ where: { id: item.existing.id }, data });
      else await tx.course.create({ data: { ...data, schoolId: school.id } });
    }
    for (const item of plan.scales) {
      if (item.data.isDefault) await tx.gradingScale.updateMany({ where: { schoolId: school.id }, data: { isDefault: false } });
      if (item.existing) {
        await tx.gradingScaleEntry.deleteMany({ where: { scaleId: item.existing.id } });
        await tx.gradingScale.update({
          where: { id: item.existing.id },
          data: { name: item.data.name, isDefault: item.data.isDefault || item.existing.isDefault, entries: { create: item.data.entries } },
        });
      } else {
        await tx.gradingScale.create({ data: { name: item.data.name, isDefault: item.data.isDefault, schoolId: school.id, entries: { create: item.data.entries } } });
      }
    }
    return null;
  });

  void summary;
  return {
    dryRun: false,
    school: { id: school.id, code: school.code, name: school.name },
    counts,
    creates,
    updates,
    rows: rows.map((r) => ({ ...r, action: r.action === 'skip' ? 'skip' : 'saved' })),
    problems,
    notes: ['The catalogue was saved. Teachers see the new sections, courses and terms immediately.'],
  };
}
