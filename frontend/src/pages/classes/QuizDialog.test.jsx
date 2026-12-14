import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import QuizDialog from './QuizDialog.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { patch } = vi.hoisted(() => ({ patch: vi.fn() }));
vi.mock('../../lib/api.js', () => ({ api: { get: vi.fn(async () => []), patch, post: vi.fn() }, ApiError: class extends Error {}, errorMessage: () => 'Error' }));
vi.mock('./useClass.js', () => ({ useClass: () => ({ cls: { id: 'class-1' }, base: '/classes/class-1' }) }));
vi.mock('../../components/LazyEditor.jsx', () => ({ default: () => null }));
vi.mock('../../components/ClassTargets.jsx', () => ({ AlsoPostToClasses: () => null }));

let root, client, container;
afterEach(() => { if (root) act(() => root.unmount()); client?.clear(); container?.remove(); patch.mockReset(); });
function button(text) { return [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === text); }
async function click(text) { expect(button(text)).toBeTruthy(); await act(async () => button(text).click()); }
async function setup(passwordSet) {
  container = document.createElement('div'); document.body.appendChild(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  root = createRoot(container);
  patch.mockResolvedValue({ id: 'q1' });
  await act(async () => root.render(<QueryClientProvider client={client}><QuizDialog quiz={{ id: 'q1', title: 'Test quiz', passwordSet }} onClose={() => {}} /></QueryClientProvider>));
}

it('generates and sends a password, with no editable password field', async () => {
  await setup(false);
  expect(document.body.textContent).toContain('Copy the generated password before saving');
  await click('Generate password');
  const code = document.querySelector('.font-mono').textContent;
  expect(code).toMatch(/^[0-9A-F]{16}$/);
  expect([...document.querySelectorAll('input')].some((input) => input.value === code)).toBe(false);
  await click('Save settings');
  expect(patch).toHaveBeenCalledWith('/quizzes/q1', expect.objectContaining({ accessCode: code }));
});

it('leaves an existing password unchanged unless replaced or removed', async () => {
  await setup(true);
  expect(document.body.textContent).toContain('A password is set.');
  await click('Save settings');
  expect(patch.mock.calls.at(-1)[1]).not.toHaveProperty('accessCode');
  await click('Generate new password');
  const code = document.querySelector('.font-mono').textContent;
  await click('Save settings');
  expect(patch.mock.calls.at(-1)[1].accessCode).toBe(code);
  await click('Remove');
  await click('Save settings');
  expect(patch.mock.calls.at(-1)[1].accessCode).toBeNull();
});

it('loads saved late-work settings when editing a quiz', async () => {
  container = document.createElement('div'); document.body.appendChild(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  root = createRoot(container);
  patch.mockResolvedValue({ id: 'q1' });
  const quiz = {
    id: 'q1',
    title: 'Test quiz',
    passwordSet: false,
    lateWork: { enabled: true, penaltyPercent: 10, maxDays: 5 },
  };
  await act(async () => root.render(<QueryClientProvider client={client}><QuizDialog quiz={quiz} onClose={() => {}} /></QueryClientProvider>));

  // The saved late-work values should be visible, not reset to the defaults.
  expect(document.body.textContent).toContain('Taken off per day (%)');
  const numberInputs = [...document.querySelectorAll('input[type="number"]')].map((i) => i.value);
  expect(numberInputs).toContain('10');
  expect(numberInputs).toContain('5');

  await click('Save settings');
  expect(patch).toHaveBeenCalledWith('/quizzes/q1', expect.objectContaining({
    lateWorkEnabled: true,
    latePenaltyPercent: 10,
    lateMaxDays: 5,
  }));
});
