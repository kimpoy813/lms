import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AiStudio from '../AiStudio.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { apiGet, apiPost, apiDelete } = vi.hoisted(() => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiDelete: vi.fn() }));
vi.mock('../../lib/api.js', () => ({ api: { get: apiGet, post: apiPost, delete: apiDelete } }));
vi.mock('../../auth/AuthContext.jsx', () => ({ useAuth: () => ({ isAdmin: false }) }));

let root;
let container;

function setValue(control, value) {
  const prototype = control instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(control, value);
  control.dispatchEvent(new Event('input', { bubbles: true }));
}

async function flush() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

async function renderPage(entry) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await act(async () => {
    root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[entry]}><AiStudio /></MemoryRouter></QueryClientProvider>);
  });
  await flush();
}

function button(name) {
  return [...container.querySelectorAll('button')].find((item) => item.textContent.trim() === name);
}

afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  root = null;
  container = null;
});

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  apiGet.mockReset().mockImplementation(async (path) => {
    if (path === '/ai/status') return { configured: false, provider: 'none', quota: null };
    if (path === '/ai/material' || path === '/ai/requests' || path === '/classes' || path === '/question-banks') return [];
    throw new Error(`Unexpected request: ${path}`);
  });
  apiPost.mockReset();
  apiDelete.mockReset();
});

describe('minimal AI Studio layout', () => {
  it('keeps optional module settings, privacy notes and external AI details collapsed by default', async () => {
    await renderPage('/ai?tool=module');
    expect(button('Use external AI')?.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('textarea[placeholder="Paste the AI response here…"]')).toBeNull();
    expect([...container.querySelectorAll('details')].every((item) => !item.open)).toBe(true);
    expect(button('Generate draft')).toBeTruthy();
  });
});

describe('choosing what a quiz is made from', () => {
  const MATERIAL = [{
    id: 'cls-1', label: 'IT 101 · BSIT 1A', courseTitle: 'Intro to Computing',
    modules: [
      { id: 'm1', title: 'Unit 1: Matter', status: 'PUBLISHED', lessonCount: 2, lessons: [{ id: 'l1', title: 'States of matter', hasText: true }, { id: 'l2', title: 'Changes of state', hasText: true }] },
      { id: 'm2', title: 'Unit 2: Energy', status: 'PUBLISHED', lessonCount: 1, lessons: [{ id: 'l3', title: 'Heat transfer', hasText: true }] },
    ],
  }];

  // The input sits beside its label, linked by id, rather than inside it.
  const checkbox = (label) => {
    const found = [...container.querySelectorAll('label')].find((l) => l.textContent.includes(label));
    return found ? container.querySelector(`input[type="checkbox"]#${CSS.escape(found.htmlFor)}`) : null;
  };

  beforeEach(() => {
    apiGet.mockReset().mockImplementation(async (path) => {
      if (path === '/ai/status') return { configured: true, provider: 'builtin', quota: null };
      if (path === '/ai/material') return MATERIAL;
      if (path === '/classes' || path === '/question-banks') return [];
      throw new Error(`Unexpected request: ${path}`);
    });
    apiPost.mockReset().mockResolvedValue({ questions: [], rejected: 0, skipped: 0, truncated: 0, source: null, needsReview: true });
  });

  it('drafts from two modules at once', async () => {
    await renderPage('/ai?tool=questions');
    await act(async () => { button('Choose modules').click(); });
    await act(async () => { checkbox('Unit 1: Matter').click(); });
    await act(async () => { checkbox('Unit 2: Energy').click(); });
    await flush();
    expect(container.textContent).toContain('Using 2 modules.');

    await act(async () => { button('Draft questions').click(); });
    await flush();
    expect(apiPost).toHaveBeenCalledWith('/ai/questions', expect.objectContaining({ moduleIds: ['m1', 'm2'] }));
    // Nothing was ticked lesson by lesson, so no lesson list is sent.
    expect(apiPost.mock.calls.at(-1)[1].lessonIds).toBeUndefined();
  });

  it('drafts from only the lessons that were ticked', async () => {
    await renderPage('/ai?tool=questions');
    await act(async () => { button('Choose modules').click(); });
    await act(async () => { checkbox('Unit 1: Matter').click(); });
    await flush();
    // With one module chosen, the teacher may narrow it to some of its lessons.
    await act(async () => { button('Choose lessons').click(); });
    await flush();
    await act(async () => { checkbox('States of matter').click(); });
    await flush();

    await act(async () => { button('Draft questions').click(); });
    await flush();
    const body = apiPost.mock.calls.at(-1)[1];
    expect(body.moduleIds).toEqual(['m1']);
    expect(body.lessonIds).toEqual(['l1']);
  });

  it('will not draft from "only some lessons" until a lesson is ticked', async () => {
    await renderPage('/ai?tool=questions');
    await act(async () => { button('Choose modules').click(); });
    await act(async () => { checkbox('Unit 1: Matter').click(); });
    await flush();
    expect(button('Draft questions').disabled).toBe(false);
    await act(async () => { button('Choose lessons').click(); });
    await flush();
    // Unticked lessons would quietly mean the whole module, so nothing is drafted yet.
    expect(button('Draft questions').disabled).toBe(true);
    await act(async () => { checkbox('Changes of state').click(); });
    await flush();
    expect(button('Draft questions').disabled).toBe(false);
  });

  it('offers no lesson choice until exactly one module is chosen', async () => {
    await renderPage('/ai?tool=questions');
    expect(button('Choose lessons')).toBeUndefined();
    await act(async () => { button('Choose modules').click(); });
    await act(async () => { checkbox('Unit 1: Matter').click(); });
    expect(button('Choose lessons')).toBeTruthy();
    await act(async () => { checkbox('Unit 2: Energy').click(); });
    await flush();
    // Two modules have no lessons to pick between, so the choice goes away.
    expect(button('Choose lessons')).toBeUndefined();
  });
});

describe('AI Studio external authoring', () => {
  it('lets a teacher copy an external quiz prompt and review the pasted questions without built-in AI', async () => {
    apiPost.mockImplementation(async (path, body) => {
      if (path === '/ai/questions/prompt') return { prompt: 'Write these questions as JSON.' };
      if (path === '/ai/questions/import') return {
        questions: [{ type: 'TRUE_FALSE', text: 'A byte contains eight bits.', answer: true, points: 1, difficulty: 'EASY' }],
        rejected: 0, skipped: 0, truncated: 0, source: null, needsReview: true,
      };
      throw new Error(`Unexpected request: ${path} ${JSON.stringify(body)}`);
    });

    await renderPage('/ai?tool=questions');
    const topic = container.querySelector('input[placeholder="e.g. Parts of the CPU"]');
    await act(async () => { setValue(topic, 'Computer memory'); });
    expect(button('Draft questions').disabled).toBe(true);

    await act(async () => { button('Use external AI').click(); });
    await act(async () => { button('Get prompt for external AI').click(); });
    await flush();
    await act(async () => { button('View prompt').click(); });
    expect(container.textContent).toContain('Write these questions as JSON.');
    expect(apiPost).toHaveBeenCalledWith('/ai/questions/prompt', expect.objectContaining({ topic: 'Computer memory', purpose: 'QUIZ' }));

    await act(async () => { button('I already have a response').click(); });
    const response = container.querySelector('textarea[placeholder="Paste the AI response here…"]');
    await act(async () => { setValue(response, '{"questions":[{"type":"TRUE_FALSE"}]}'); });
    await act(async () => { button('Review questions from response').click(); });
    await flush();

    expect(apiPost).toHaveBeenCalledWith('/ai/questions/import', expect.objectContaining({ topic: 'Computer memory', pastedResponse: '{"questions":[{"type":"TRUE_FALSE"}]}' }));
    expect(container.textContent).toContain('A byte contains eight bits.');
    expect(container.textContent).toContain('draft question to review');
  });

  it('lets a teacher import an external assignment draft when no built-in AI is configured', async () => {
    apiPost.mockImplementation(async (path, body) => {
      if (path === '/ai/assignment/prompt') return { prompt: 'Write an assignment as JSON.' };
      if (path === '/ai/assignment/import') return { title: 'External assignment', instructionsHtml: '<p>Compare two examples.</p>', points: 50, rubric: null, source: null, needsReview: true };
      throw new Error(`Unexpected request: ${path} ${JSON.stringify(body)}`);
    });

    await renderPage('/ai?tool=assignment');
    const topic = container.querySelector('input[placeholder="e.g. Technology in daily life"]');
    await act(async () => { setValue(topic, 'Compare two examples'); });
    expect(button('Draft assignment').disabled).toBe(true);

    await act(async () => { button('Use external AI').click(); });
    await act(async () => { button('Get prompt for external AI').click(); });
    await flush();
    await act(async () => { button('View prompt').click(); });
    expect(container.textContent).toContain('Write an assignment as JSON.');
    expect(apiPost).toHaveBeenCalledWith('/ai/assignment/prompt', expect.objectContaining({ topic: 'Compare two examples', points: 100, withRubric: true }));

    await act(async () => { button('I already have a response').click(); });
    const response = container.querySelector('textarea[placeholder="Paste the AI response here…"]');
    await act(async () => { setValue(response, '{"title":"External assignment","instructionsHtml":"<p>Compare two examples.</p>"}'); });
    await act(async () => { button('Review assignment draft').click(); });
    await flush();

    expect(apiPost).toHaveBeenCalledWith('/ai/assignment/import', expect.objectContaining({ topic: 'Compare two examples', pastedResponse: '{"title":"External assignment","instructionsHtml":"<p>Compare two examples.</p>"}' }));
    expect(container.textContent).toContain('External assignment');
    expect(container.textContent).toContain('Compare two examples.');
  });

  it('lets a teacher paste a module response directly without filling topic, preserves pasted text on prompt refresh, and shows stale notice', async () => {
    apiPost.mockImplementation(async (path, body) => {
      if (path === '/ai/modules/prompt') return { prompt: `Prompt for ${body.topic}`, estimatedTokens: 120, referenceShortened: false, references: [] };
      if (path === '/ai/modules/import') return { id: 'req1', status: 'COMPLETED', generated: { id: 'gen1', title: 'Direct Paste Module', reviewStatus: 'DRAFT' } };
      throw new Error(`Unexpected request: ${path}`);
    });

    await renderPage('/ai?tool=module');
    // Paste directly without generating a prompt or entering a topic.
    await act(async () => { button('Use external AI').click(); });
    await act(async () => { button('I already have a response').click(); });
    await flush();
    const response = container.querySelector('textarea[placeholder="Paste the AI response here…"]');
    const sampleJson = '{"title":"Direct Paste Module","lessons":[{"title":"Ch 1","contentHtml":"<p>Hi</p>"}]}';
    await act(async () => { setValue(response, sampleJson); });
    expect(container.textContent).toContain('Ready: “Direct Paste Module”');
    expect(container.textContent).toContain('1 chapter');
    expect(button('Create draft from response').disabled).toBe(false);

    // Generating a prompt must NOT wipe the pasted reply, and changing topic shows stale prompt banner.
    const topic = container.querySelector('input[placeholder="e.g. Binary and hexadecimal number systems"]');
    await act(async () => { setValue(topic, 'First Topic'); });
    await act(async () => { button('Get prompt for external AI').click(); });
    await flush();
    await act(async () => { button('View prompt').click(); });
    expect(container.textContent).toContain('Prompt for First Topic');
    expect(container.querySelector('textarea[placeholder="Paste the AI response here…"]').value).toBe(sampleJson);

    await act(async () => { setValue(topic, 'Updated Topic'); });
    expect(container.textContent).toContain('Form settings changed');
    expect(button('Refresh prompt')).toBeTruthy();

    // Importing sends the snapshotted prompt payload ("First Topic"), not the edited unsynced topic.
    await act(async () => { button('Create draft from response').click(); });
    await flush();
    expect(apiPost).toHaveBeenCalledWith('/ai/modules/import', expect.objectContaining({ topic: 'First Topic', pastedResponse: sampleJson }));
  });
});
