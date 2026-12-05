import { parseCsv, toCsv } from '../../lib/csv.js';

const clean = (value) => String(value ?? '').normalize('NFKC').trim();
const key = (value) => clean(value).replace(/\s+/g, ' ').toLocaleLowerCase();
const headerKey = (value) => clean(value).toLocaleLowerCase().replace(/[^a-z0-9]/g, '');

const HEADERS = {
  studentid: 'studentId',
  id: 'studentId',
  studentnumber: 'studentNumber',
  studentname: 'studentName',
  name: 'studentName',
  score: 'score',
  points: 'score',
  feedback: 'feedback',
  comment: 'feedback',
};

export function gradeImportTemplate(students) {
  return toCsv([
    ['student_id', 'student_number', 'student_name', 'score', 'feedback'],
    ...students.map(({ student }) => [student.id, student.studentNumber ?? '', `${student.firstName} ${student.lastName}`, '', '']),
  ]);
}

/** Parse and validate AI- or teacher-prepared CSV without making any changes. */
export function parseGradeImport(text, students, maxScore) {
  const table = parseCsv(text).filter((row) => row.some((cell) => cell.trim() !== ''));
  if (table.length < 2) return { rows: [], errors: ['The CSV needs a header row and at least one score.'] };

  const headers = table[0].map((header) => HEADERS[headerKey(header)] ?? null);
  const column = (name) => headers.indexOf(name);
  if (column('score') === -1) return { rows: [], errors: ['Add a score column (header: score or points).'] };
  if (column('studentId') === -1 && column('studentNumber') === -1 && column('studentName') === -1) {
    return { rows: [], errors: ['Include at least one matching column: student_id, student_number, or student_name.'] };
  }

  const byId = new Map(students.map((item) => [item.student.id, item]));
  const byNumber = new Map();
  const byName = new Map();
  for (const item of students) {
    const number = key(item.student.studentNumber);
    if (number) byNumber.set(number, [...(byNumber.get(number) ?? []), item]);
    const name = key(`${item.student.firstName} ${item.student.lastName}`);
    byName.set(name, [...(byName.get(name) ?? []), item]);
  }

  const rows = [];
  const errors = [];
  const seen = new Set();
  const cell = (row, name) => {
    const at = column(name);
    return at < 0 ? '' : clean(row[at]);
  };

  for (let index = 1; index < table.length; index += 1) {
    const cells = table[index];
    const line = index + 1;
    const scoreText = cell(cells, 'score');
    if (!scoreText) continue;

    let match;
    const studentId = cell(cells, 'studentId');
    const studentNumber = cell(cells, 'studentNumber');
    const studentName = cell(cells, 'studentName');
    if (studentId) match = byId.get(studentId);
    else if (studentNumber) {
      const found = byNumber.get(key(studentNumber)) ?? [];
      if (found.length > 1) errors.push(`Line ${line}: student number “${studentNumber}” matches more than one student.`);
      else [match] = found;
    } else if (studentName) {
      const found = byName.get(key(studentName)) ?? [];
      if (found.length > 1) errors.push(`Line ${line}: “${studentName}” is not unique; include their student ID or number.`);
      else [match] = found;
    } else {
      errors.push(`Line ${line}: add a student ID, student number, or student name.`);
      continue;
    }
    if (!match) {
      errors.push(`Line ${line}: student could not be matched to this class. Check the ID, number, or exact name.`);
      continue;
    }
    const { student } = match;
    if (['GRADED', 'RETURNED'].includes(match.status)) {
      errors.push(`Line ${line}: ${student.firstName} ${student.lastName} already has a grade. Remove this row to avoid changing it.`);
      continue;
    }
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(scoreText)) {
      errors.push(`Line ${line}: “${scoreText}” is not a valid score. Use a number such as 8 or 8.5.`);
      continue;
    }
    const score = Number(scoreText);
    if (!Number.isFinite(score) || score < 0 || score > maxScore) {
      errors.push(`Line ${line}: score must be from 0 to ${maxScore}.`);
      continue;
    }
    if (seen.has(student.id)) {
      errors.push(`Line ${line}: ${student.firstName} ${student.lastName} appears more than once.`);
      continue;
    }
    const feedback = cell(cells, 'feedback');
    if (feedback.length > 10_000) {
      errors.push(`Line ${line}: feedback must be 10,000 characters or fewer.`);
      continue;
    }
    seen.add(student.id);
    rows.push({ studentId: student.id, studentName: `${student.firstName} ${student.lastName}`, score, feedback });
  }

  if (rows.length === 0 && errors.length === 0) errors.push('No scores found. Fill in the score column for at least one student.');
  return { rows, errors };
}
