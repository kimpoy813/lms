import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AssignmentGradeImportModal from './AssignmentGradeImportModal.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { mockPut } = vi.hoisted(() => ({ mockPut: vi.fn().mockResolvedValue({}) }));
vi.mock('../../lib/api.js', () => ({ api: { put: mockPut } }));

const initialStudents = [{
  student: { id: 'student-1', firstName: 'Kaizer', lastName: 'Balite', studentNumber: 'S-1' },
  status: 'SUBMITTED',
}];

function mount({ assignment = { id: 'assignment-1', title: 'Written work', points: 10 }, students = initialStudents } = {}) {
  const container = document.createElement('div');
  document.body.append(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(container);
  const props = {
    assignment,
    students,
    invalidate: [['class', 'class-1', 'assignment', 'assignment-1', 'submissions']],
    onClose: vi.fn(),
  };
  const render = (students = props.students) => act(() => root.render(
    <QueryClientProvider client={client}><AssignmentGradeImportModal {...props} students={students} /></QueryClientProvider>,
  ));
  render();
  return {
    container,
    render,
    cleanup: () => {
      act(() => root.unmount());
      client.clear();
      container.remove();
    },
  };
}

afterEach(() => {
  document.body.innerHTML = '';
  mockPut.mockClear();
});

describe('assignment score import modal', () => {
  it('sends each imported criterion score and comment as rubricScores', async () => {
    const assignment = {
      id: 'assignment-1', title: 'Written work', points: 10,
      rubric: { criteria: [
        { id: 'criterion-1', title: 'Reasoning', maxPoints: 4 },
        { id: 'criterion-2', title: 'Evidence', maxPoints: 6 },
      ] },
    };
    const { cleanup } = mount({ assignment });
    const file = {
      name: 'rubric-scores.csv', size: 300,
      text: async () => 'student_id,criterion[criterion-1] Reasoning,criterion_comment[criterion-1] Reasoning feedback,criterion[criterion-2] Evidence,criterion_comment[criterion-2] Evidence feedback,feedback\nstudent-1,3.5,Clear logic,5,Good support,Overall note',
    };
    const input = document.body.querySelector('input[type="file"]');
    await act(async () => {
      Object.defineProperty(input, 'files', { configurable: true, value: [file] });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const save = [...document.body.querySelectorAll('button')].find((button) => button.textContent.includes('Save 1 score'));
    expect(save).toBeTruthy();
    await act(async () => save.click());

    expect(mockPut).toHaveBeenCalledWith('/assignments/assignment-1/submissions/student-1/grade', {
      rubricScores: {
        'criterion-1': { points: 3.5, comment: 'Clear logic' },
        'criterion-2': { points: 5, comment: 'Good support' },
      },
      feedback: '<p>Overall note</p>',
      return: false,
    });
    cleanup();
  });

  it('requires explicit confirmation before replacing existing grades, then allows resaving them', async () => {
    const gradedStudents = [{ ...initialStudents[0], status: 'GRADED', rawScore: 5, finalScore: 5 }];
    const { cleanup } = mount({ students: gradedStudents });
    const file = { name: 'replacement-scores.csv', size: 150, text: async () => 'student_id,score\nstudent-1,8' };
    const input = document.body.querySelector('input[type="file"]');
    await act(async () => {
      Object.defineProperty(input, 'files', { configurable: true, value: [file] });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(document.body.textContent).toContain('already has a saved grade');
    const save = [...document.body.querySelectorAll('button')].find((button) => button.textContent.includes('Save and replace'));
    expect(save.disabled).toBe(true);
    const confirm = document.body.querySelector('input[type="checkbox"]');
    await act(async () => confirm.click());
    expect(save.disabled).toBe(false);
    await act(async () => save.click());

    expect(mockPut).toHaveBeenCalledWith('/assignments/assignment-1/submissions/student-1/grade', { score: 8, return: false });
    expect(document.body.textContent).toContain('Saved 1 grade');
    cleanup();
  });

  it('shows a successful completion instead of revalidating imported rows against the refreshed graded roster', async () => {
    const { render, cleanup } = mount();
    const file = { name: 'ai-scores.csv', size: 150, text: async () => 'student_id,score\nstudent-1,8' };
    const input = document.body.querySelector('input[type="file"]');
    await act(async () => {
      Object.defineProperty(input, 'files', { configurable: true, value: [file] });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const save = [...document.body.querySelectorAll('button')].find((button) => button.textContent.includes('Save 1 score'));
    expect(save).toBeTruthy();
    await act(async () => save.click());

    expect(mockPut).toHaveBeenCalledWith('/assignments/assignment-1/submissions/student-1/grade', { score: 8, return: false });
    expect(document.body.textContent).toContain('Saved 1 grade');

    const refreshedStudents = [{ ...initialStudents[0], status: 'GRADED', rawScore: 8, finalScore: 8 }];
    render(refreshedStudents);
    expect(document.body.textContent).toContain('Saved 1 grade');
    expect(document.body.textContent).not.toContain('Fix these CSV issues before saving');
    expect(document.body.textContent).not.toContain('already has a grade');
    cleanup();
  });
});
