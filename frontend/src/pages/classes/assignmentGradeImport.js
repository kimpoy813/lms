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

const criterionColumn = (id, title, suffix = '') => `criterion${suffix}[${id}] ${title}`;

export function gradeImportTemplate(students, rubric = null) {
  const identity = ['student_id', 'student_number', 'student_name'];
  const criterionHeaders = rubric?.criteria.flatMap((criterion) => [
    criterionColumn(criterion.id, `${criterion.title} (max ${criterion.maxPoints})`),
    criterionColumn(criterion.id, `${criterion.title} feedback`, '_comment'),
  ]) ?? [];
  const scoring = rubric ? criterionHeaders : ['score'];
  return toCsv([
    [...identity, ...scoring, 'feedback'],
    ...students.map(({ student }) => [
      student.id,
      student.studentNumber ?? '',
      `${student.firstName} ${student.lastName}`,
      ...scoring.map(() => ''),
      '',
    ]),
  ]);
}

/** Parse and validate AI- or teacher-prepared CSV without making any changes. */
export function parseGradeImport(text, students, maxScore, rubric = null) {
  const table = parseCsv(text).filter((row) => row.some((cell) => cell.trim() !== ''));
  if (table.length < 2) return { rows: [], errors: ['The CSV needs a header row and at least one score.'] };

  const headers = table[0].map((header) => {
    const field = HEADERS[headerKey(header)];
    if (field) return { kind: 'field', name: field };
    const comment = /^criterion_comment\s*\[([^\]]+)\]/i.exec(clean(header));
    if (comment) return { kind: 'criterionComment', id: comment[1].trim() };
    const criterion = /^criterion\s*\[([^\]]+)\]/i.exec(clean(header));
    return criterion ? { kind: 'criterion', id: criterion[1].trim() } : null;
  });
  const column = (name) => headers.findIndex((header) => header?.kind === 'field' && header.name === name);
  const criterionColumnIndex = (kind, id) => headers.findIndex((header) => header?.kind === kind && header.id === id);
  const rubricCriteria = rubric?.criteria ?? [];
  const errors = [];

  if (rubric) {
    const known = new Set(rubricCriteria.map((criterion) => criterion.id));
    for (const header of headers) {
      if (header && ['criterion', 'criterionComment'].includes(header.kind) && !known.has(header.id)) {
        errors.push(`The CSV contains a rubric criterion that is not part of this assignment. Download a fresh template.`);
        break;
      }
    }
    for (const criterion of rubricCriteria) {
      if (criterionColumnIndex('criterion', criterion.id) === -1) errors.push(`Missing score column for rubric criterion “${criterion.title}”.`);
    }
  } else if (column('score') === -1) {
    return { rows: [], errors: ['Add a score column (header: score or points).'] };
  }

  if (column('studentId') === -1 && column('studentNumber') === -1 && column('studentName') === -1) {
    errors.push('Include at least one matching column: student_id, student_number, or student_name.');
  }
  if (errors.length) return { rows: [], errors };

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
  const seen = new Set();
  const cell = (row, name) => {
    const at = column(name);
    return at < 0 ? '' : clean(row[at]);
  };

  for (let index = 1; index < table.length; index += 1) {
    const cells = table[index];
    const line = index + 1;
    const scoreText = cell(cells, 'score');
    const hasAnyCriterionScore = rubricCriteria.some((criterion) => {
      const at = criterionColumnIndex('criterion', criterion.id);
      return at >= 0 && clean(cells[at]);
    });
    if (rubric ? !hasAnyCriterionScore : !scoreText) continue;

    const studentId = cell(cells, 'studentId');
    const studentNumber = cell(cells, 'studentNumber');
    const studentName = cell(cells, 'studentName');
    const idMatch = studentId ? byId.get(studentId) : null;
    const numberMatches = studentNumber ? byNumber.get(key(studentNumber)) ?? [] : [];
    const numberMatch = numberMatches.length === 1 ? numberMatches[0] : null;
    const nameMatches = studentName ? byName.get(key(studentName)) ?? [] : [];
    const nameMatch = nameMatches.length === 1 ? nameMatches[0] : null;
    const matchedCandidates = [idMatch, numberMatch, nameMatch].filter(Boolean);
    if (new Set(matchedCandidates.map((candidate) => candidate.student.id)).size > 1) {
      errors.push(`Line ${line}: the student ID, number, and name point to different students. Check the row identifiers.`);
      continue;
    }
    const match = idMatch ?? numberMatch ?? nameMatch;
    if (!match) {
      if (!studentId && !studentNumber && !studentName) {
        errors.push(`Line ${line}: add a student ID, student number, or student name.`);
      } else if (!idMatch && numberMatches.length > 1) {
        errors.push(`Line ${line}: student number “${studentNumber}” matches more than one student.`);
      } else if (!idMatch && !numberMatch && nameMatches.length > 1) {
        errors.push(`Line ${line}: “${studentName}” is not unique; include their student ID or number.`);
      } else {
        errors.push(`Line ${line}: student could not be matched to this class using the supplied ID, number, or exact name.`);
      }
      continue;
    }
    const { student } = match;
    const alreadyGraded = ['GRADED', 'RETURNED'].includes(match.status);
    if (seen.has(student.id)) {
      errors.push(`Line ${line}: ${student.firstName} ${student.lastName} appears more than once.`);
      continue;
    }

    let score;
    let rubricScores;
    if (rubric) {
      rubricScores = {};
      let total = 0;
      let invalid = false;
      for (const criterion of rubricCriteria) {
        const value = clean(cells[criterionColumnIndex('criterion', criterion.id)]);
        if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) {
          errors.push(`Line ${line}: enter a numeric score for “${criterion.title}” (up to ${criterion.maxPoints}).`);
          invalid = true;
          continue;
        }
        const points = Number(value);
        if (!Number.isFinite(points) || points < 0 || points > criterion.maxPoints) {
          errors.push(`Line ${line}: “${criterion.title}” must be scored from 0 to ${criterion.maxPoints}.`);
          invalid = true;
          continue;
        }
        const commentIndex = criterionColumnIndex('criterionComment', criterion.id);
        const comment = commentIndex < 0 ? '' : clean(cells[commentIndex]);
        if (comment.length > 1000) {
          errors.push(`Line ${line}: feedback for “${criterion.title}” must be 1,000 characters or fewer.`);
          invalid = true;
          continue;
        }
        rubricScores[criterion.id] = { points, comment };
        total += points;
      }
      if (invalid) continue;
      score = Math.round((total + Number.EPSILON) * 100) / 100;
      if (score > maxScore) {
        errors.push(`Line ${line}: total rubric score must be from 0 to ${maxScore}.`);
        continue;
      }
    } else {
      if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(scoreText)) {
        errors.push(`Line ${line}: “${scoreText}” is not a valid score. Use a number such as 8 or 8.5.`);
        continue;
      }
      score = Number(scoreText);
      if (!Number.isFinite(score) || score < 0 || score > maxScore) {
        errors.push(`Line ${line}: score must be from 0 to ${maxScore}.`);
        continue;
      }
    }

    const feedback = cell(cells, 'feedback');
    if (feedback.length > 10_000) {
      errors.push(`Line ${line}: feedback must be 10,000 characters or fewer.`);
      continue;
    }
    seen.add(student.id);
    rows.push({ studentId: student.id, studentName: `${student.firstName} ${student.lastName}`, score, ...(alreadyGraded ? { alreadyGraded: true, wasReturned: match.status === 'RETURNED' } : {}), ...(rubricScores ? { rubricScores } : {}), feedback });
  }

  if (rows.length === 0 && errors.length === 0) errors.push(`No scores found. Fill in ${rubric ? 'the rubric score fields' : 'the score column'} for at least one student.`);
  return { rows, errors };
}
