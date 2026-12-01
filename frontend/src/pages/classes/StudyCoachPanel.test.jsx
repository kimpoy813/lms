import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { StudyCoachPanel } from './ModuleView.jsx';

vi.mock('../../lib/api.js', () => ({ api: { post: vi.fn(async (_url, { mode }) => {
  if (mode === 'flashcards') return { cards: [{ front: 'First prompt', back: 'First answer' }, { front: 'Second prompt', back: 'Second answer' }] };
  if (mode === 'practice') return { questions: [{ type: 'FILL_BLANKS', text: 'Fill the blank', answerKey: { blanks: [['HTTP', 'http protocol']] }, explanation: 'Source evidence' }] };
  return { summary: 'Module takeaways' };
}) } }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root;
let container;
afterEach(async () => { if (root) await act(async () => root.unmount()); container?.remove(); });
async function mount() {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<MemoryRouter><StudyCoachPanel lessonId="lesson-1" lessonTitle="Networking" enabledForStudents /></MemoryRouter>));
}
async function click(text) {
  const button = [...container.querySelectorAll('button')].find((el) => el.textContent === text);
  expect(button).toBeTruthy();
  await act(async () => button.click());
}
it('opens the module review, flips cards, and resets the answer on navigation', async () => {
  await mount();
  await click('Review this module');
  expect(container.textContent).toContain('Module takeaways');
  await click('Flashcards');
  expect(container.textContent).toContain('First prompt');
  await click('Flip');
  expect(container.textContent).toContain('First answer');
  await click('Next');
  expect(container.textContent).toContain('Second prompt');
  expect(container.textContent).not.toContain('Second answer');
  await click('Previous');
  expect(container.textContent).toContain('First prompt');
});
it('does not allow submitting unanswered practice questions', async () => {
  await mount();
  await click('Review this module');
  await click('Quick check');
  const check = [...container.querySelectorAll('button')].find((el) => el.textContent === 'Check answers');
  expect(check.disabled).toBe(true);
  expect(container.querySelector('input').getAttribute('aria-label')).toBe('Answer to question 1');
});
