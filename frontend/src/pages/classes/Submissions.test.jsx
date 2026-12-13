// Taking back a grade given to work that was never handed in.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Submissions from './Submissions.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { state, apiMock } = vi.hoisted(() => ({
  state: { score: 0, submittedAt: null, textContent: null },
  apiMock: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), download: vi.fn() },
}));

vi.mock('../../auth/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 't1', role: 'TEACHER' }, can: () => true }),
  useOptionalAuth: () => ({ user: { id: 't1', role: 'TEACHER' }, can: () => true }),
}));
vi.mock('./useClass.js', () => ({
  useClass: () => ({ cls: { id: 'cls-1', status: 'ACTIVE', label: 'IT 101 · BSIT 1A' }, canManage: true, base: '/classes/cls-1' }),
  classLabel: (c) => c.course?.code ?? '',
}));
vi.mock('../../lib/api.js', () => ({ api: apiMock }));

const ASSIGNMENT = {
  id: 'a1', title: 'Activity 1', points: 50, rubric: null, allowText: true, allowFiles: false,
  maxFiles: 0, allowResubmission: false, dueAt: '2026-12-01T09:00:00.000Z', availableFrom: null,
  closeAt: null, allowLate: true, latePenaltyType: 'NONE', latePenaltyValue: 0, latePenaltyMax: null,
  attachments: [], module: null, lesson: null, gradeCategory: null, hasRubric: false, status: 'PUBLISHED',
};
const STUDENT = {
  id: 's1', name: 'Carlo Aquino', firstName: 'Carlo', lastName: 'Aquino',
  avatarFileId: null, studentNumber: '2026-0001', enrollmentStatus: 'ENROLLED', droppedAt: null,
};
const roster = [{
  student: STUDENT, status: 'MISSING', submittedAt: null, isLate: false, attemptNumber: 0,
  fileCount: 0, rawScore: 0, finalScore: 0, aiGradingStatus: null, penaltyPercent: 0,
  returnedAt: null, reopenedUntil: null,
}];
const submission = () => ({
  id: 'sub-1', status: 'GRADED', textContent: state.textContent, files: [], attemptNumber: state.submittedAt ? 1 : 0,
  submittedAt: state.submittedAt, isLate: false, penaltyPercent: 0, reopenedUntil: null,
  rawScore: state.score, finalScore: state.score, feedback: null, rubricScores: null,
  gradedAt: '2026-12-02T09:00:00.000Z', returnedAt: null, aiGrading: null, updatedAt: '2026-12-02T09:00:00.000Z',
});

apiMock.get.mockImplementation((path) => {
  if (path.endsWith('/submissions')) return Promise.resolve({ assignment: ASSIGNMENT, students: roster });
  if (path.includes('/submissions/s1')) {
    return Promise.resolve({
      assignment: ASSIGNMENT, student: STUDENT, status: 'MISSING',
      submission: submission(), previousStudentId: null, nextStudentId: null, position: 1, total: 1,
    });
  }
  return Promise.resolve({});
});
apiMock.delete.mockResolvedValue({ status: 'NOT_SUBMITTED', removed: true, notificationsRemoved: 0 });

let root;
let container;
let client;

beforeEach(() => {
  state.score = 0;
  state.submittedAt = null;
  state.textContent = null;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  client.clear();
  container.remove();
  vi.clearAllMocks();
});

const flush = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

async function render() {
  act(() => root.render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/classes/cls-1/assignments/a1/submissions?student=s1']}>
        <Routes><Route path="/classes/:classId/assignments/:assignmentId/submissions" element={<Submissions />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  ));
  await flush();
}

const byText = (text) => [...container.querySelectorAll('button')].find((b) => b.textContent.includes(text));

describe('taking back a grade', () => {
  it('warns that nothing was handed in, then clears the grade', async () => {
    await render();
    expect(byText('Take back grade')).toBeTruthy();

    act(() => byText('Take back grade').click());
    await flush(20);
    // The dialog says what will happen, naming the student's state.
    const dialog = document.querySelector('[role="dialog"]') ?? container;
    expect(dialog.textContent).toContain('Nothing was handed in');
    expect(dialog.textContent).toContain('Carlo goes back to');
    expect(dialog.textContent).toContain('missing');

    const confirm = [...(dialog.querySelectorAll('button'))].find((b) => b.textContent.trim() === 'Take back grade');
    act(() => confirm.click());
    await flush();
    expect(apiMock.delete).toHaveBeenCalledWith('/assignments/a1/submissions/s1/grade');
  });

  it('says the submission stays when there is real work behind the grade', async () => {
    state.submittedAt = '2026-12-01T08:00:00.000Z';
    state.textContent = '<p>The work I did.</p>';
    await render();

    act(() => byText('Take back grade').click());
    await flush(20);
    const dialog = document.querySelector('[role="dialog"]') ?? container;
    expect(dialog.textContent).toContain('Their submission stays, ungraded');
  });

  it('offers nothing to take back when the student is ungraded', async () => {
    state.score = null;
    apiMock.get.mockImplementation((path) => {
      if (path.endsWith('/submissions')) return Promise.resolve({ assignment: ASSIGNMENT, students: roster });
      if (path.includes('/submissions/s1')) {
        return Promise.resolve({
          assignment: ASSIGNMENT, student: STUDENT, status: 'MISSING', submission: null,
          previousStudentId: null, nextStudentId: null, position: 1, total: 1,
        });
      }
      return Promise.resolve({});
    });
    await render();
    expect(byText('Take back grade')).toBeFalsy();
  });
});
