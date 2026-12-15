// Taking a quiz should be smooth: keyboard navigation and answering, a jump to the questions that
// still need an answer, and the same jump from the submit dialog before it is too late.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import QuizAttempt from './QuizAttempt.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { apiGet, apiPut, apiPost } = vi.hoisted(() => ({ apiGet: vi.fn(), apiPut: vi.fn(), apiPost: vi.fn() }));

vi.mock('../../lib/api.js', () => ({
  api: {
    get: (...a) => apiGet(...a),
    put: (...a) => apiPut(...a),
    post: (...a) => apiPost(...a),
  },
}));

vi.mock('../../lib/quizGuard.js', () => ({
  disarmGuard: vi.fn(),
  forgetOpening: vi.fn(),
  hasOpened: () => true,
  openAttempt: vi.fn(),
  pendingReports: () => [],
  recordReport: vi.fn(),
  sendPendingReports: vi.fn(),
  sendReport: vi.fn(),
  watchQuiz: () => ({ stop: vi.fn(), expectFileDialog: vi.fn() }),
}));

vi.mock('../../auth/AuthContext.jsx', () => ({ useAuth: () => ({ user: { name: 'Ana', email: 'ana@test.edu' } }) }));
vi.mock('../../components/CodeWorkbench.jsx', () => ({ ProgrammingAnswer: () => null }));
vi.mock('../../components/LazyCodeEditor.jsx', () => ({ preloadCodeEditor: vi.fn() }));
vi.mock('../../components/toast.jsx', () => ({ toast: { warning: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

/** Three questions, none answered; the second one is flagged for review. */
const attempt = {
  id: 'a1',
  attemptNumber: 1,
  status: 'IN_PROGRESS',
  serverTime: new Date().toISOString(),
  deadlineAt: null,
  lastSavedAt: null,
  rules: null,
  strictRules: null,
  quiz: { kind: 'QUIZ', title: 'Algebra warm-up' },
  parts: null,
  questions: [
    {
      position: 0, points: 2, answered: false, flagged: false, response: null, files: [],
      question: { type: 'MULTIPLE_CHOICE', text: '<p>2 + 2 = ?</p>', choices: [{ id: 'c1', text: 'three' }, { id: 'c2', text: 'four' }] },
    },
    {
      position: 1, points: 2, answered: false, flagged: true, response: null, files: [],
      question: { type: 'IDENTIFICATION', text: '<p>Capital of France?</p>' },
    },
    {
      position: 2, points: 2, answered: false, flagged: false, response: null, files: [],
      question: { type: 'TRUE_FALSE', text: '<p>The sky is blue.</p>', choices: [{ id: 't', text: 'True' }, { id: 'f', text: 'False' }] },
    },
  ],
};

let root;
let container;

async function render() {
  apiGet.mockImplementation(() => Promise.resolve(structuredClone(attempt)));
  apiPut.mockImplementation(() => Promise.resolve({ savedAt: new Date().toISOString() }));
  container = document.createElement('div');
  document.body.appendChild(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root = createRoot(container);
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/classes/class-1/quizzes/quiz-1/attempts/a1']}>
          <Routes>
            <Route path="/classes/:classId/quizzes/:quizId/attempts/:attemptId" element={<QuizAttempt />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await settle('Question 1');
  return container;
}

/** Waits (in real time) until the page shows the text, so async queries and saves settle. */
async function settle(text) {
  for (let i = 0; i < 100 && !container.textContent.includes(text); i += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  }
}

/** Waits until document.body (where dialogs are portaled) shows `text` and no longer `gone`. */
async function settleBody(text, gone = null) {
  const shown = () => document.body.textContent.includes(text) && !(gone && document.body.textContent.includes(gone));
  for (let i = 0; i < 100 && !shown(); i += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  }
}

const click = (el) => act(async () => { el.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); });
const key = (k) => act(async () => { window.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true })); });

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  vi.clearAllMocks();
});

describe('taking a quiz', () => {
  it('moves between questions and answers with the keyboard', async () => {
    await render();
    expect(container.textContent).toContain('Question 1');

    await key('ArrowRight');
    expect(container.textContent).toContain('Question 2');
    await key('ArrowRight');
    expect(container.textContent).toContain('Question 3');

    // Digit 1 picks the first choice of the true/false question; the answer saves itself.
    await key('1');
    const chosen = container.querySelector('input[name="q-2"]:checked');
    expect(chosen).not.toBeNull();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 250)); });
    expect(apiPut).toHaveBeenCalledWith('/attempts/a1/answers/2', { response: { choiceId: 't' }, flagged: false });

    await key('ArrowLeft');
    expect(container.textContent).toContain('Question 2');
  });

  it('jumps to an unanswered question from the palette and from the submit dialog', async () => {
    await render();
    // Answer the first question by picking a choice.
    await click(container.querySelector('input[name="q-0"] + span'));
    const done = container.querySelectorAll('input[name="q-0"]');
    expect(done[0].checked).toBe(true);

    await click(container.querySelector('[data-testid="jump-unanswered"]'));
    await settle('Question 2');
    expect(container.textContent).toContain('Question 2');

    // The submit dialog counts what is left and offers a way back to it. (The dialog is portaled
    // to document.body, not to the page container.)
    await click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Submit'));
    await settleBody('Submit your answers?');
    expect(document.body.textContent).toContain('2 questions have no answer yet');
    expect(document.body.textContent).toContain('1 question flagged for review');

    await click(document.body.querySelector('[data-testid="dialog-jump-unanswered"]'));
    await settleBody('Question 2', 'Submit your answers?');
    expect(document.body.textContent).not.toContain('Submit your answers?');
    expect(container.textContent).toContain('Question 2');

    // And back to the flagged one.
    await click([...container.querySelectorAll('button')].find((b) => b.textContent === 'Submit'));
    await settleBody('Submit your answers?');
    await click(document.body.querySelector('[data-testid="dialog-jump-flagged"]'));
    await settleBody('Question 2', 'Submit your answers?');
    expect(container.textContent).toContain('Question 2');
  });
});
