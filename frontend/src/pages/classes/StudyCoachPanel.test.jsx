import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../lib/api.js';
import { StudyCoachPanel } from './ModuleView.jsx';

vi.mock('../../lib/api.js', () => ({ api: { post: vi.fn(async (_url, { mode }) => {
  if (mode === 'flashcards') return { cards: [{ front: 'First prompt', back: 'First answer' }, { front: 'Second prompt', back: 'Second answer' }] };
  if (mode === 'practice') return { questions: [{ type: 'FILL_BLANKS', text: 'Fill the blank', answerKey: { blanks: [['HTTP', 'http protocol']] }, explanation: 'Source evidence' }] };
  return { summary: 'Module takeaways' };
}) } }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root;
let container;
afterEach(async () => { vi.clearAllMocks(); if (root) await act(async () => root.unmount()); container?.remove(); });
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
  expect(container.textContent).not.toContain('First answer');
  await click('Reveal answer');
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

it('shows a retryable error, not an empty-deck message, when flashcard loading fails', async () => {
  await mount();
  await click('Review this module');
  api.post.mockRejectedValueOnce(new Error('Could not load flashcards'));
  await click('Flashcards');
  expect(container.textContent).toContain('Could not load flashcards');
  expect(container.textContent).not.toContain('Not enough structured');
  await click('Try again');
  expect(container.textContent).toContain('First prompt');
  expect(api.post).toHaveBeenLastCalledWith('/lessons/lesson-1/study-coach', { mode: 'flashcards' });
});
it('flips by activating the card and respects deck navigation boundaries', async () => {
  await mount();
  await click('Review this module');
  await click('Flashcards');
  const button = (text) => [...container.querySelectorAll('button')].find((el) => el.textContent === text);
  expect(button('Previous').disabled).toBe(true);
  await act(async () => container.querySelector('[aria-pressed]').click());
  expect(container.querySelector('[aria-pressed]').getAttribute('aria-pressed')).toBe('true');
  expect(container.textContent).toContain('First answer');
  await click('Next');
  expect(button('Next').disabled).toBe(true);
  expect(container.querySelector('[aria-pressed]').getAttribute('aria-pressed')).toBe('false');
});
it('reopens on the selected flashcard tab after a failed summary request', async () => {
  await mount();
  api.post.mockRejectedValueOnce(new Error('Summary unavailable'));
  await click('Review this module');
  await click('Flashcards');
  await click('Hide Study Coach');
  await click('Review this module');
  expect(container.textContent).toContain('First prompt');
  expect(api.post).toHaveBeenCalledTimes(2);
});
it('shows an honest empty state when no flashcards can be generated', async () => {
  await mount();
  await click('Review this module');
  api.post.mockResolvedValueOnce({ cards: [] });
  await click('Flashcards');
  expect(container.textContent).toContain('Not enough structured');
  expect(container.querySelector('[aria-pressed]')).toBeNull();
});

it('shows only the active side and returns to the question when requested', async () => {
  await mount();
  await click('Review this module');
  await click('Flashcards');
  expect(container.querySelector('[data-flipped]').getAttribute('data-flipped')).toBe('false');
  expect(container.querySelector('.coach-flashcard-back').textContent).toBe('');
  await click('Reveal answer');
  expect(container.querySelector('[data-flipped]').getAttribute('data-flipped')).toBe('true');
  expect(container.textContent).not.toContain('First prompt');
  expect(container.querySelector('.coach-flashcard-back').textContent).toContain('First answer');
  await click('Show question');
  expect(container.textContent).toContain('First prompt');
  expect(container.textContent).not.toContain('First answer');
});
it('renders chapter takeaways and learning goals in the module review', async () => {
  await mount();
  api.post.mockResolvedValueOnce({ summary: 'Module overview', objectives: ['Explain routing'], chapters: [
    { title: 'Routing basics', takeaways: ['Routers connect networks.'], keyTerms: [{ term: 'Router', definition: 'A network device.' }] },
  ] });
  await click('Review this module');
  expect(container.textContent).toContain('Your learning goals');
  expect(container.textContent).toContain('Explain routing');
  expect(container.textContent).toContain('Routing basics');
  expect(container.textContent).toContain('Routers connect networks.');
  expect(container.textContent).toContain('A network device.');
});

it('provides a keyboard-focusable scroll region isolated from book page turns', async () => {
  await mount();
  const coach = container.querySelector('[data-study-coach]');
  expect(coach.tabIndex).toBe(0);
  expect(coach.hasAttribute('data-no-page-turn')).toBe(true);
  expect(coach.getAttribute('aria-label')).toBe('Module Study Coach');
  await click('Review this module');
  expect(coach.hasAttribute('data-no-page-turn')).toBe(true);
});

it('shows students how to access Study Coach when their teacher has disabled it', async () => {
  await mount();
  await act(async () => root.render(<MemoryRouter><StudyCoachPanel lessonId="lesson-1" lessonTitle="Networking" enabledForStudents={false} /></MemoryRouter>));
  expect(container.querySelector('[aria-label="Module Study Coach"]')).not.toBeNull();
  expect(container.textContent).toContain('Ask your teacher to enable');
  expect(container.textContent).not.toContain('Teacher preview');
  expect(api.post).not.toHaveBeenCalled();
});
