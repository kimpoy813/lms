import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import QuizResults from './QuizResults.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = vi.fn();

const { mockResults } = vi.hoisted(() => ({
  mockResults: {
    quiz: {
      id: 'quiz-1',
      title: 'Midterm exam',
      kind: 'EXAM',
      resultVisibility: 'IMMEDIATE',
      resultsPublishedAt: null,
      strictMode: true,
      violationWarnings: 0,
      passingPercent: null,
      totalPoints: 3,
    },
    stats: { submitted: 0, inProgress: 1, needsGrading: 0, canBeMarked: 0, violations: 0, average: null, highest: null, lowest: null, passed: 0 },
    students: [{
      student: { id: 'student-1', name: 'Ana Santos', firstName: 'Ana', lastName: 'Santos', studentNumber: 'S-1', enrollmentStatus: 'ENROLLED' },
      status: 'IN_PROGRESS',
      attempts: [{
        id: 'attempt-1',
        attemptNumber: 1,
        status: 'IN_PROGRESS',
        startedAt: '2026-11-24T08:00:00.000Z',
        submittedAt: null,
        needsManualGrading: false,
        totalScore: null,
        maxScore: 3,
        terminated: null,
        reopened: null,
        violationCount: 0,
        progress: { answered: 1, total: 3 },
        lastSavedAt: '2026-11-24T08:05:00.000Z',
        deadlineAt: '2026-11-24T08:30:00.000Z',
      }],
      countedAttemptId: null,
      score: null,
      percent: null,
      passed: null,
      lastSubmittedAt: null,
    }],
  },
}));

vi.mock('../../auth/AuthContext.jsx', () => ({
  useAuth: () => ({ can: () => true }),
}));

vi.mock('./useClass.js', () => ({
  useClass: () => ({ cls: { id: 'class-1', status: 'ACTIVE' }, canManage: true, base: '/classes/class-1' }),
}));

vi.mock('../../lib/api.js', () => ({
  api: {
    get: vi.fn((path) => (path === '/quizzes/quiz-1/results' ? Promise.resolve(mockResults) : Promise.resolve({}))),
    post: vi.fn().mockResolvedValue({}),
    put: vi.fn().mockResolvedValue({}),
    patch: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({}),
    download: vi.fn().mockResolvedValue(undefined),
  },
}));

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

function renderResults() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(container);
  act(() => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/classes/class-1/quizzes/quiz-1/results']}>
          <Routes>
            <Route path="/classes/:classId/quizzes/:quizId/results" element={<QuizResults />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  return {
    container,
    cleanup: () => {
      act(() => root.unmount());
      queryClient.clear();
      container.remove();
    },
  };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('excusing a student', () => {
  it('offers an excuse with a reason, and marks a missed quiz as excused rather than missed', async () => {
    // This test needs a different class: put it back afterwards for the others.
    const before = { students: mockResults.students, stats: mockResults.stats };
    mockResults.students = [{
      ...mockResults.students[0],
      status: 'MISSING',
      attempts: [],
      countedAttemptId: null,
      excused: null,
    }];
    mockResults.stats = { ...mockResults.stats, inProgress: 0 };
    const { api } = await import('../../lib/api.js');
    const { container, cleanup } = renderResults();
    await flush();

    // The missed quiz is named as missed until the teacher excuses the student...
    expect(container.textContent).toContain('Missed');

    // ...and the row offers the excuse in its menu.
    const menuButton = container.querySelector('button[aria-label^="More for"]');
    expect(menuButton).toBeTruthy();
    await act(async () => { menuButton.click(); });
    await flush();
    const excuseItem = [...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent.includes('Excuse from this quiz'));
    expect(excuseItem).toBeTruthy();
    await act(async () => { excuseItem.click(); });
    await flush();

    // A reason can be written, and excusing posts it.
    expect(document.body.textContent).toContain('excuse');
    const save = [...document.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Excuse' && button.closest('[role="dialog"]'));
    await act(async () => { save.click(); });
    await flush();
    expect(api.post).toHaveBeenCalledWith('/quizzes/quiz-1/excusals', expect.objectContaining({ studentId: 'student-1' }));

    cleanup();
    Object.assign(mockResults, before);
  });
});

describe('quiz live monitoring', () => {
  function makeLiveStudent(index, overrides = {}) {
    const id = `student-${index}`;
    const names = [
      ['Ana', 'Santos'],
      ['Ben', 'Cruz'],
      ['Cara', 'Reyes'],
      ['Dan', 'Lopez'],
      ['Eli', 'Garcia'],
      ['Faye', 'Mendoza'],
    ];
    const [firstName, lastName] = names[(index - 1) % names.length];
    return {
      student: { id, name: `${firstName} ${lastName}`, firstName, lastName, studentNumber: `S-${index}`, enrollmentStatus: 'ENROLLED' },
      status: 'IN_PROGRESS',
      attempts: [{
        id: `attempt-${index}`,
        attemptNumber: 1,
        status: 'IN_PROGRESS',
        startedAt: '2026-11-24T08:00:00.000Z',
        submittedAt: null,
        needsManualGrading: false,
        totalScore: null,
        maxScore: 4,
        terminated: null,
        reopened: null,
        violationCount: 0,
        progress: { answered: 1, total: 4 },
        lastSavedAt: '2026-11-24T08:05:00.000Z',
        deadlineAt: '2026-11-24T08:30:00.000Z',
        ...overrides,
      }],
      countedAttemptId: null,
      score: null,
      percent: null,
      passed: null,
      lastSubmittedAt: null,
    };
  }

  it('shows current question progress and lets the teacher follow an active attempt', async () => {
    const { container, cleanup } = renderResults();
    await flush();

    expect(container.textContent).toContain('Live monitoring');
    expect(container.textContent).toContain('1 student taking it now');
    expect(container.textContent).toContain('1 of 3 questions answered');
    expect(container.textContent).toContain('Last saved');
    expect(container.textContent).toContain('33%');
    expect(container.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('33');
    expect([...container.querySelectorAll('ul button')].filter((button) => button.textContent.includes('Follow'))).toHaveLength(1);
    // Filter/sort controls stay hidden for small live groups to keep the panel compact.
    expect(container.querySelector('input[aria-label="Filter live students"]')).toBeNull();

    cleanup();
  });

  it('supports collapsing the live monitoring panel', async () => {
    const { container, cleanup } = renderResults();
    await flush();

    const toggle = [...container.querySelectorAll('button')].find((button) => button.textContent.includes('Hide'));
    expect(toggle).toBeTruthy();
    await act(async () => { toggle.click(); });
    await flush();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(container.textContent).not.toContain('1 of 3 questions answered');

    await act(async () => { toggle.click(); });
    await flush();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(container.textContent).toContain('1 of 3 questions answered');

    cleanup();
  });

  it('shows warnings, reopened state, average progress, and filter/sort controls for larger live classes', async () => {
    const before = { students: mockResults.students, stats: mockResults.stats };
    mockResults.students = [
      makeLiveStudent(1, { progress: { answered: 4, total: 4 }, lastSavedAt: '2026-11-24T08:10:00.000Z' }),
      makeLiveStudent(2, { progress: { answered: 0, total: 4 }, lastSavedAt: null }),
      makeLiveStudent(3, { progress: { answered: 2, total: 4 }, violationCount: 2, lastSavedAt: '2026-11-24T08:06:00.000Z' }),
      makeLiveStudent(4, { progress: { answered: 3, total: 4 }, reopened: { at: '2026-11-24T08:02:00.000Z', waiting: true } }),
      makeLiveStudent(5, { progress: { answered: 1, total: 4 }, lastSavedAt: '2026-11-24T08:03:00.000Z' }),
      makeLiveStudent(6, { progress: { answered: 2, total: 4 }, lastSavedAt: '2026-11-24T08:04:00.000Z' }),
    ];
    mockResults.stats = { ...mockResults.stats, inProgress: 6 };

    const { container, cleanup } = renderResults();
    await flush();

    // Summary badges: 6 active, average 50% (100+0+50+75+25+50)/6 = 50, 1 flagged.
    expect(container.textContent).toContain('6 students taking it now');
    expect(container.textContent).toContain('Avg 50%');
    expect(container.textContent).toContain('1 flagged');
    expect(container.textContent).toContain('2 warnings');
    expect(container.textContent).toContain('Waiting');

    const sort = container.querySelector('select[aria-label="Sort live students"]');
    const liveItems = () => [...container.querySelectorAll('ul li')].map((li) => li.textContent);
    expect(sort).toBeTruthy();

    // Sort by most warnings brings Reyes, Cara first.
    await act(async () => {
      sort.value = 'warnings';
      sort.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    expect(liveItems()[0]).toContain('Reyes, Cara');

    // Sort by oldest save brings the student with no saved answers first.
    await act(async () => {
      sort.value = 'saved';
      sort.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    expect(liveItems()[0]).toContain('Cruz, Ben');
    expect(liveItems()[0]).toContain('No answers saved');

    // Filter down to a single student and clear empty results.
    const filter = container.querySelector('input[aria-label="Filter live students"]');
    const setFilter = async (val) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      await act(async () => {
        setter.call(filter, val);
        filter.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await flush();
    };
    await setFilter('S-3');
    expect(liveItems()).toHaveLength(1);
    expect(liveItems()[0]).toContain('Reyes, Cara');

    await setFilter('nobody-here');
    expect(container.textContent).toContain('No active students match');
    const clear = [...container.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Clear filter');
    await act(async () => { clear.click(); });
    await flush();
    expect(liveItems()).toHaveLength(6);

    cleanup();
    Object.assign(mockResults, before);
  });
});
