// The teacher's live monitor: a roster that can be read at a glance (everyone's clock in one
// column, presence on every avatar), sorted so the problems come first, with the decisions a
// teacher makes during an exam on the row itself.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LiveMonitor from './LiveMonitor.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { apiGet, apiPost, apiDelete } = vi.hoisted(() => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiDelete: vi.fn() }));

vi.mock('../../../lib/api.js', () => ({
  api: {
    get: (...a) => apiGet(...a),
    post: (...a) => apiPost(...a),
    delete: (...a) => apiDelete(...a),
  },
}));
vi.mock('../../../lib/socket.js', () => ({ getSocket: () => null, useSocketEvent: () => {} }));
vi.mock('../../../lib/live.js', () => ({ useLiveInterval: () => false }));
vi.mock('../../../auth/AuthContext.jsx', () => ({ useAuth: () => ({ runtime: { realtime: true }, user: { name: 'Teacher' } }) }));
vi.mock('../useClass.js', () => ({ useClass: () => ({ cls: { id: 'class-1', status: 'ACTIVE' }, canManage: true, base: '/classes/class-1' }) }));

const now = Date.now();
const ago = (s) => new Date(now - s * 1000).toISOString();

const attempt = (id, over = {}) => ({
  id,
  attemptNumber: 1,
  status: 'IN_PROGRESS',
  startedAt: ago(600),
  submittedAt: null,
  deadlineAt: null,
  secondsLeft: null,
  answered: 0,
  total: 10,
  progress: 0,
  lastSeenAt: ago(5),
  lastSeenAgo: 5,
  online: false,
  away: false,
  violationCount: 0,
  terminated: null,
  reopened: null,
  needsManualGrading: false,
  totalScore: null,
  maxScore: 10,
  late: null,
  ...over,
});

const live = {
  at: new Date().toISOString(),
  quiz: { id: 'quiz-1', title: 'Midterm Examination', kind: 'EXAM', status: 'PUBLISHED', availableFrom: null, availableUntil: '2026-12-20T10:00:00.000Z', timeLimitMinutes: 45, strictMode: true },
  summary: { enrolled: 5, inProgress: 2, online: 1, submitted: 1, needsGrading: 1, terminated: 1, excused: 0, notStarted: 1, violations: 2, averageProgress: 0.5 },
  students: [
    { student: { id: 's1', name: 'Ana Cruz', studentNumber: '2026-001' }, enrollmentStatus: 'ENROLLED', status: 'IN_PROGRESS', excused: null,
      attempt: attempt('a1', { answered: 4, progress: 0.4, online: true, secondsLeft: 1800, deadlineAt: ago(-1800) }) },
    { student: { id: 's2', name: 'Ben Diaz', studentNumber: '2026-002' }, enrollmentStatus: 'ENROLLED', status: 'IN_PROGRESS', excused: null,
      attempt: attempt('a2', { answered: 2, progress: 0.2, away: true }) },
    { student: { id: 's3', name: 'Carl Esguerra', studentNumber: '2026-003' }, enrollmentStatus: 'ENROLLED', status: 'TERMINATED', excused: null,
      attempt: attempt('a3', { status: 'SUBMITTED', answered: 5, progress: 0.5, violationCount: 2, submittedAt: ago(120), terminated: { at: ago(120), kind: 'LEFT_PAGE', text: 'left the quiz page' } }) },
    { student: { id: 's4', name: 'Dan Flores', studentNumber: '2026-004' }, enrollmentStatus: 'ENROLLED', status: 'NEEDS_GRADING', excused: null,
      attempt: attempt('a4', { status: 'SUBMITTED', answered: 10, progress: 1, submittedAt: ago(300), needsManualGrading: true }) },
    { student: { id: 's5', name: 'Eva Garcia', studentNumber: '2026-005' }, enrollmentStatus: 'ENROLLED', status: 'NOT_STARTED', excused: null, attempt: null },
  ],
  feed: [
    { at: ago(120), type: 'VIOLATION', text: 'was caught leaving the quiz page', attemptId: 'a3', studentId: 's3', name: 'Carl Esguerra' },
    { at: ago(300), type: 'SUBMITTED', text: 'handed in the quiz', attemptId: 'a4', studentId: 's4', name: 'Dan Flores' },
    { at: ago(600), type: 'STARTED', text: 'started the quiz', attemptId: 'a1', studentId: 's1', name: 'Ana Cruz' },
  ],
};

let root;
let container;

async function render() {
  apiGet.mockImplementation(() => Promise.resolve(structuredClone(live)));
  apiPost.mockImplementation(() => Promise.resolve({}));
  apiDelete.mockImplementation(() => Promise.resolve({}));
  container = document.createElement('div');
  document.body.appendChild(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root = createRoot(container);
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/classes/class-1/quizzes/quiz-1/live']}>
          <Routes>
            <Route path="/classes/:classId/quizzes/:quizId/live" element={<LiveMonitor />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await settle('Writing now');
  return container;
}

async function settle(text) {
  for (let i = 0; i < 100 && !container.textContent.includes(text); i += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  }
}

async function settleBody(text) {
  for (let i = 0; i < 100 && !document.body.textContent.includes(text); i += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  }
}

const click = (el) => act(async () => { el.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
const rowFor = (name) => [...container.querySelectorAll('button')].find((b) => b.textContent.includes(name) && b.getAttribute('aria-expanded') !== null);
/** A button inside the open dialog (row buttons can share the same label). */
const dialogButton = (label) => [...document.body.querySelector('[role="dialog"]').querySelectorAll('button')].find((b) => b.textContent === label);

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  document.body.querySelectorAll('[role="dialog"]').forEach((el) => el.closest('[data-modal]')?.remove());
  vi.clearAllMocks();
});

describe('the live monitor', () => {
  it('shows the class at a glance: summary, clocks, presence and flags', async () => {
    await render();
    // The summary cards.
    expect(container.textContent).toContain('Enrolled');
    expect(container.textContent).toContain('Average progress');
    expect(container.textContent).toContain('50%'); // of those still writing
    expect(container.textContent).toContain('Ended for violations');
    // The quiz context chips.
    expect(container.textContent).toContain('Examination');
    expect(container.textContent).toContain('45 min');
    expect(container.textContent).toContain('Strict rules');
    // The default view is "Still in the exam": the finished student is not on the roster
    // (he may still appear in the activity feed, where his submission is news).
    const roster = () => [...container.querySelectorAll('button[aria-expanded]')].map((b) => b.textContent);
    for (const name of ['Ana Cruz', 'Ben Diaz', 'Carl Esguerra', 'Eva Garcia']) expect(roster().some((t) => t.includes(name))).toBe(true);
    expect(roster().some((t) => t.includes('Dan Flores'))).toBe(false);
    await click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Everyone'));
    expect(roster().some((t) => t.includes('Dan Flores'))).toBe(true);
    // The problems' language, at a glance.
    expect(container.textContent).toContain('Writing · away');
    expect(container.textContent).toContain('on the page now');
    expect(container.textContent).toContain('Ended (violation)');
    // A clock in the Time column: Ana has 30:00 left.
    expect(container.textContent).toContain('30:00');
    expect(container.textContent).toContain('left');
    // Flags for Carl.
    expect(container.textContent).toContain('2 flags');
  });

  it('puts the rows that need attention first, and filters and sorts on request', async () => {
    await render();
    const names = () => [...container.querySelectorAll('button[aria-expanded]')].map((b) => b.textContent.match(/(Ana Cruz|Ben Diaz|Carl Esguerra|Dan Flores|Eva Garcia)/)?.[1]).filter(Boolean);
    // Carl (ended for a violation) comes before the students who are merely writing.
    expect(names()[0]).toBe('Carl Esguerra');

    // Filter: only the two students writing now.
    await click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Writing'));
    expect(names()).toEqual(['Ben Diaz', 'Ana Cruz'].sort((a, b) => a.localeCompare(b)));

    // Search narrows within the filter.
    const search = container.querySelector('input[aria-label="Find a student"]');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(search, 'ana');
      search.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    expect(names()).toEqual(['Ana Cruz']);

    // Back to everyone, sorted by name.
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(search, '');
      search.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    await click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Everyone'));
    const sortSelect = container.querySelector('select[aria-label="Sort students"]');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
      setter.call(sortSelect, 'name');
      sortSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    expect(names()).toEqual(['Ana Cruz', 'Ben Diaz', 'Carl Esguerra', 'Dan Flores', 'Eva Garcia']);
  });

  it('offers the decisions on the row itself: reopen, count and remove', async () => {
    await render();
    // Open Carl's row: his attempt was ended for a violation.
    await click(rowFor('Carl Esguerra'));
    await settle('Recent activity');
    expect(container.textContent).toContain('left the quiz page');

    // Reopen: a short dialog, then the API is asked.
    await click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Reopen the attempt'));
    await settleBody('Reopen this attempt');
    await click(dialogButton('Reopen'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(apiPost).toHaveBeenCalledWith('/attempts/a3/reopen', {});

    // Count the answers is one click too.
    await click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Count the answers'));
    await settleBody('Count these answers?');
    await click(dialogButton('Count the answers'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(apiPost).toHaveBeenCalledWith('/attempts/a3/count-answers', {});

    // And a finished attempt can be removed with a reason (finished students live under
    // "Everyone" — the default view is for those still in the exam).
    await click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Everyone'));
    await click(rowFor('Dan Flores'));
    await settle('handed in');
    await click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Remove attempt'));
    await settleBody('Remove this attempt?');
    await click(dialogButton('Remove attempt'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(apiDelete).toHaveBeenCalledWith('/attempts/a4', { reason: '' });
  });

  it('clears the activity feed on request', async () => {
    await render();
    expect(container.textContent).toContain('was caught leaving the quiz page');
    await click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Clear'));
    await settle('Nothing new since you cleared the feed.');
    expect(container.textContent).not.toContain('was caught leaving the quiz page');
  });
});
