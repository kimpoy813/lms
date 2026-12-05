import { describe, expect, it } from 'vitest';
import { gradeImportTemplate, parseGradeImport } from './assignmentGradeImport.js';

const students = [
  { student: { id: 'student-1', firstName: 'Ana', lastName: 'Santos', studentNumber: '2024-01' }, status: 'SUBMITTED' },
  { student: { id: 'student-2', firstName: 'Ben', lastName: 'Reyes', studentNumber: null }, status: 'MISSING' },
];
const rubric = {
  criteria: [
    { id: 'criterion-1', title: 'Reasoning', maxPoints: 4 },
    { id: 'criterion-2', title: 'Evidence', maxPoints: 6 },
  ],
};

describe('assignment grade CSV import', () => {
  it('creates a template with exact student IDs and blank score and feedback fields', () => {
    expect(gradeImportTemplate(students)).toBe([
      'student_id,student_number,student_name,score,feedback',
      'student-1,2024-01,Ana Santos,,',
      'student-2,,Ben Reyes,,',
      '',
    ].join('\r\n'));
  });

  it('adds one stable score and comment column per rubric criterion to the template', () => {
    const rows = gradeImportTemplate(students.slice(0, 1), rubric).trimEnd().split('\r\n');
    expect(rows[0]).toBe('student_id,student_number,student_name,criterion[criterion-1] Reasoning (max 4),criterion_comment[criterion-1] Reasoning feedback,criterion[criterion-2] Evidence (max 6),criterion_comment[criterion-2] Evidence feedback,feedback');
    expect(rows[1]).toBe('student-1,2024-01,Ana Santos,,,,,');
  });

  it('matches by ID and number, skips blank template scores, and parses feedback', () => {
    const result = parseGradeImport([
      'student_id,student_number,student_name,score,feedback',
      'student-1,2024-01,Ana Santos,8.5,"Good work, Ana"',
      ',,Ben Reyes,7,',
      'student-2,,, ,',
    ].join('\n'), students, 10);
    expect(result.errors).toEqual([]);
    expect(result.rows).toEqual([
      { studentId: 'student-1', studentName: 'Ana Santos', score: 8.5, feedback: 'Good work, Ana' },
      { studentId: 'student-2', studentName: 'Ben Reyes', score: 7, feedback: '' },
    ]);
  });

  it('imports criterion points and per-criterion comments as rubric score objects', () => {
    const csv = [
      'student_id,student_number,student_name,criterion[criterion-1] Reasoning (max 4),criterion_comment[criterion-1] Reasoning feedback,criterion[criterion-2] Evidence (max 6),criterion_comment[criterion-2] Evidence feedback,feedback',
      'student-1,2024-01,Ana Santos,3.5,"Clear logic",5,"Good support",Overall note',
    ].join('\n');
    const result = parseGradeImport(csv, students, 10, rubric);
    expect(result.errors).toEqual([]);
    expect(result.rows[0]).toEqual({
      studentId: 'student-1',
      studentName: 'Ana Santos',
      score: 8.5,
      rubricScores: {
        'criterion-1': { points: 3.5, comment: 'Clear logic' },
        'criterion-2': { points: 5, comment: 'Good support' },
      },
      feedback: 'Overall note',
    });
  });

  it('requires valid scores for every rubric criterion and enforces each criterion maximum', () => {
    const csv = [
      'student_id,criterion[criterion-1] Reasoning,criterion[criterion-2] Evidence',
      'student-1,5,',
    ].join('\n');
    const result = parseGradeImport(csv, students, 10, rubric);
    expect(result.rows).toEqual([]);
    expect(result.errors).toHaveLength(2);
    expect(result.errors.join(' ')).toContain('Reasoning” must be scored from 0 to 4');
    expect(result.errors.join(' ')).toContain('enter a numeric score for “Evidence”');
  });

  it('flags unknown students, out-of-range scores, and duplicate score rows before applying anything', () => {
    const result = parseGradeImport([
      'student_id,score',
      'no-one,4',
      'student-1,11',
      'student-1,7',
      'student-1,6',
    ].join('\n'), students, 10);
    expect(result.rows).toHaveLength(1);
    expect(result.errors).toHaveLength(3);
    expect(result.errors.join(' ')).toContain('could not be matched');
    expect(result.errors.join(' ')).toContain('from 0 to 10');
    expect(result.errors.join(' ')).toContain('appears more than once');
  });

  it('falls back to a unique exact name when a supplied student number is not in the roster', () => {
    const result = parseGradeImport('student_id,student_number,student_name,score\n,wrong-number,Ana Santos,7', students, 10);
    expect(result.errors).toEqual([]);
    expect(result.rows[0]).toMatchObject({ studentId: 'student-1', studentName: 'Ana Santos', score: 7 });
  });

  it('rejects rows whose known identifiers point to different students', () => {
    const result = parseGradeImport('student_number,student_name,score\n2024-01,Ben Reyes,7', students, 10);
    expect(result.rows).toEqual([]);
    expect(result.errors[0]).toContain('point to different students');
  });

  it('requires a matching identifier but permits an intentional re-import of saved grades', () => {
    expect(parseGradeImport('name,score\nNobody,5', students, 10).errors[0]).toContain('exact name');
    const graded = [{ ...students[0], status: 'GRADED' }];
    const gradeUpdate = parseGradeImport('student_id,score\nstudent-1,5', graded, 10);
    expect(gradeUpdate.errors).toEqual([]);
    expect(gradeUpdate.rows[0]).toMatchObject({ studentId: 'student-1', score: 5, alreadyGraded: true, wasReturned: false });

    const returned = [{ ...students[0], status: 'RETURNED' }];
    const returnedUpdate = parseGradeImport('student_id,score\nstudent-1,6', returned, 10);
    expect(returnedUpdate.rows[0]).toMatchObject({ alreadyGraded: true, wasReturned: true });
  });

  it('rejects ambiguous names and malformed scores', () => {
    const roster = [students[0], { student: { ...students[1].student, id: 'student-3', studentNumber: '2024-02' }, status: 'SUBMITTED' }];
    const sameName = [{ student: { id: 'x', firstName: 'Ana', lastName: 'Santos' }, status: 'SUBMITTED' }, { student: { id: 'y', firstName: 'Ana', lastName: 'Santos' }, status: 'SUBMITTED' }];
    expect(parseGradeImport('student_name,score\nAna Santos,5', sameName, 10).errors[0]).toContain('not unique');
    expect(parseGradeImport('student_id,score\nstudent-1,8e1', roster, 100).errors[0]).toContain('not a valid score');
  });
});
