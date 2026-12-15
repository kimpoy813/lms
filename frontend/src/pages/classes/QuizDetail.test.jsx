import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import QuizDetail from './QuizDetail.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/** A published quiz that needs a password and lets late work in. */
const mockQuiz = vi.hoisted(() => ({
  id: 'quiz-1',
  title: 'Long quiz 3',
  kind: 'QUIZ',
  questionCount: 2,
  totalPoints: 10,
  maxAttempts: 1,
  attemptsUsed: 0,
  timeLimitMinutes: null,
  strictMode: false,
  violationWarnings: 0,
  passwordRequired: true,
  lateWork: { enabled: true, penaltyPercent: 10, maxDays: null },
  lateEntry: false,
  excused: false,
  availableUntil: '2026-12-01T08:00:00.000Z',
  submitted: false,
  myStatus: 'NOT_STARTED',
  resultsVisible: true,
  attempts: [],
  start: { ok: true, resume: false },
}));

const { startAttempt, apiGet, toastError } = vi.hoisted(() => ({ startAttempt: vi.fn(), apiGet: vi.fn(), toastError: vi.fn() }));

vi.mock('../../lib/api.js', () => ({
  api: {
    get: (...args) => apiGet(...args),
    post: vi.fn((path, body) => startAttempt(path, body)),
  },
  ApiError: class ApiError extends Error {},
  errorMessage: (err) => err?.message ?? 'Error',
}));

vi.mock('../../components/toast.jsx', () => ({
  toast: {
    error: (...args) => toastError(...args),
    success: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('./useClass.js', () => ({
  useClass: () => ({ cls: { id: 'class-1', status: 'ACTIVE' }, canManage: false, base: '/classes/class-1' }),
}));

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

function renderQuiz() {
  apiGet.mockImplementation(() => Promise.resolve(mockQuiz));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(container);
  act(() => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/classes/class-1/quizzes/quiz-1']}>
          <Routes>
            <Route path="/classes/:classId/quizzes/:quizId" element={<QuizDetail />} />
            <Route path="/classes/:classId/quizzes/:quizId/attempt/:attemptId" element={<div data-testid="attempt-page">Attempt opened</div>} />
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
  startAttempt.mockReset();
  apiGet.mockReset();
  toastError.mockReset();
});

describe('starting a quiz that needs a password', () => {
  it('asks for the password, keeps the start disabled until it is typed, and sends it', async () => {
    const { container, cleanup } = renderQuiz();
    await flush();

    // The start dialog opens, and asks for the password before the quiz does.
    const startButton = [...container.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Start');
    expect(startButton).toBeTruthy();
    await act(async () => { startButton.click(); });
    await flush();
    expect(document.body.textContent).toContain('Password');
    expect(startAttempt).not.toHaveBeenCalled();

    // The button that starts it is disabled until something is typed.
    const input = document.querySelector('input[placeholder="The password from your teacher"]');
    expect(input).toBeTruthy();
    const go = [...document.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Start' && button.closest('[role="dialog"]'));
    expect(go.disabled).toBe(true);

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'SUNFLOWER-42');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();
    const ready = [...document.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Start' && button.closest('[role="dialog"]'));
    expect(ready.disabled).toBe(false);
    startAttempt.mockResolvedValue({ attemptId: 'attempt-1' });
    await act(async () => { ready.click(); });
    await flush();
    expect(startAttempt).toHaveBeenCalledWith('/quizzes/quiz-1/attempts', expect.objectContaining({ acceptRules: true, password: 'SUNFLOWER-42' }));

    cleanup();
  });

  it('tells a student who is taking it late what the deduction is', async () => {
    mockQuiz.lateEntry = true;
    const { container, cleanup } = renderQuiz();
    await flush();
    expect(container.textContent).toContain('You are taking this quiz late');
    expect(container.textContent).toContain('10% is taken off the score for each whole day late');
    cleanup();
    mockQuiz.lateEntry = false;
  });

  it('tells an excused student that nothing is taken off', async () => {
    mockQuiz.excused = true;
    const { container, cleanup } = renderQuiz();
    await flush();
    expect(container.textContent).toContain('You are excused from this quiz');
    expect(container.textContent).toContain('no points are taken off');
    cleanup();
    mockQuiz.excused = false;
  });

  it('resumes an in-progress password-protected quiz immediately without prompting again', async () => {
    const before = { myStatus: mockQuiz.myStatus, start: mockQuiz.start, attemptsUsed: mockQuiz.attemptsUsed };
    mockQuiz.myStatus = 'IN_PROGRESS';
    mockQuiz.attemptsUsed = 1;
    mockQuiz.start = { ok: true, resume: true };
    startAttempt.mockResolvedValue({ attemptId: 'attempt-1', resumed: true });

    const { container, cleanup } = renderQuiz();
    await flush();

    const resumeButton = [...container.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Resume');
    expect(resumeButton).toBeTruthy();
    await act(async () => { resumeButton.click(); });
    await flush();

    expect(startAttempt).toHaveBeenCalledWith('/quizzes/quiz-1/attempts', { acceptRules: true });
    expect(container.querySelector('[data-testid="attempt-page"]')?.textContent).toContain('Attempt opened');

    cleanup();
    Object.assign(mockQuiz, before);
  });

  it('does not swallow QUIZ_PASSWORD_REQUIRED when clicking Resume directly', async () => {
    const before = { myStatus: mockQuiz.myStatus, start: mockQuiz.start, attemptsUsed: mockQuiz.attemptsUsed };
    mockQuiz.myStatus = 'IN_PROGRESS';
    mockQuiz.attemptsUsed = 1;
    mockQuiz.start = { ok: true, resume: true };
    startAttempt.mockRejectedValue(Object.assign(new Error('This quiz needs the password your teacher gave you.'), { code: 'QUIZ_PASSWORD_REQUIRED' }));

    const { container, cleanup } = renderQuiz();
    await flush();
    const initialGets = apiGet.mock.calls.length;

    const resumeButton = [...container.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Resume');
    await act(async () => { resumeButton.click(); });
    await flush();

    expect(toastError).toHaveBeenCalledWith('This quiz needs the password your teacher gave you.');
    expect(apiGet.mock.calls.length).toBeGreaterThan(initialGets);

    cleanup();
    Object.assign(mockQuiz, before);
  });

  it('continues a teacher-reopened password-protected quiz without asking for the password again', async () => {
    const before = { myStatus: mockQuiz.myStatus, start: mockQuiz.start, attemptsUsed: mockQuiz.attemptsUsed, reopened: mockQuiz.reopened, strictMode: mockQuiz.strictMode };
    mockQuiz.myStatus = 'IN_PROGRESS';
    mockQuiz.attemptsUsed = 1;
    mockQuiz.start = { ok: true, resume: true };
    mockQuiz.strictMode = true;
    mockQuiz.reopened = { at: '2026-12-15T00:00:00.000Z', seconds: 600, deadlineAt: null };
    startAttempt.mockResolvedValue({ attemptId: 'attempt-1', resumed: true });

    const { container, cleanup } = renderQuiz();
    await flush();

    const continueButton = [...container.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Continue');
    expect(continueButton).toBeTruthy();
    await act(async () => { continueButton.click(); });
    await flush();

    expect(document.querySelector('input[placeholder="The password from your teacher"]')).toBeNull();
    const confirmButton = [...document.querySelectorAll('button')].find((button) => button.textContent.trim() === 'I understand, continue');
    expect(confirmButton.disabled).toBe(false);
    await act(async () => { confirmButton.click(); });
    await flush();

    expect(startAttempt).toHaveBeenCalledWith('/quizzes/quiz-1/attempts', { acceptRules: true });
    expect(container.querySelector('[data-testid="attempt-page"]')?.textContent).toContain('Attempt opened');

    cleanup();
    Object.assign(mockQuiz, before);
  });
});
