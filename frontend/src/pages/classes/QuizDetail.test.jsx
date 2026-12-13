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

const { startAttempt } = vi.hoisted(() => ({ startAttempt: vi.fn() }));

vi.mock('../../lib/api.js', () => ({
  api: {
    get: vi.fn(() => Promise.resolve(mockQuiz)),
    post: vi.fn((path, body) => startAttempt(path, body)),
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
});
