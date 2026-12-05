import { describe, expect, it } from 'vitest';
import { gradeImportTemplate, parseGradeImport } from './assignmentGradeImport.js';

const students = [
  { student: { id: 'student-1', firstName: 'Ana', lastName: 'Santos', studentNumber: '2024-01' }, status: 'SUBMITTED' },
  { student: { id: 'student-2', firstName: 'Ben', lastName: 'Reyes', studentNumber: null }, status: 'MISSING' },
];

describe('assignment grade CSV import', () => {
  it('creates a template with exact student IDs and blank score and feedback fields', () => {
    expect(gradeImportTemplate(students)).toBe([
      'student_id,student_number,student_name,score,feedback',
      'student-1,2024-01,Ana Santos,,',
      'student-2,,Ben Reyes,,',
      '',
    ].join('\r\n'));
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

  it('requires a matching identifier and will not overwrite grades already saved or returned', () => {
    expect(parseGradeImport('name,score\nNobody,5', students, 10).errors[0]).toContain('exact name');
    const graded = [{ ...students[0], status: 'GRADED' }];
    expect(parseGradeImport('student_id,score\nstudent-1,5', graded, 10).errors[0]).toContain('already has a grade');
  });

  it('rejects ambiguous names and malformed scores', () => {
    const roster = [students[0], { student: { ...students[1].student, id: 'student-3', studentNumber: '2024-02' }, status: 'SUBMITTED' }];
    const sameName = [{ student: { id: 'x', firstName: 'Ana', lastName: 'Santos' }, status: 'SUBMITTED' }, { student: { id: 'y', firstName: 'Ana', lastName: 'Santos' }, status: 'SUBMITTED' }];
    expect(parseGradeImport('student_name,score\nAna Santos,5', sameName, 10).errors[0]).toContain('not unique');
    expect(parseGradeImport('student_id,score\nstudent-1,8e1', roster, 100).errors[0]).toContain('not a valid score');
  });
});
