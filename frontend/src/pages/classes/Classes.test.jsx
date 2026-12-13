// Arranging "My classes": a teacher drags or nudges a card, and the order is theirs alone.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Classes from './Classes.jsx';
import { classOrderKey, readClassOrder } from './classOrder.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const TEACHER = { id: 'teacher-1', firstName: 'Maria', lastName: 'Santos', role: 'TEACHER' };

const cls = (id, code) => ({
  id,
  status: 'ACTIVE',
  color: 'indigo',
  room: null,
  schedules: [],
  studentCount: 0,
  course: { id: `course-${id}`, code, title: `${code} title` },
  section: { id: `section-${id}`, name: 'A' },
  semester: { id: 'sem-1', name: 'First Semester', academicYear: { name: 'AY 2026–2027' } },
  teacher: { id: 'teacher-1', name: 'Maria Santos', avatarFileId: null },
});

let classes;
vi.mock('../../auth/AuthContext.jsx', () => ({
  useAuth: () => ({ user: TEACHER, isStudent: false, isAdmin: false, can: () => false }),
}));
vi.mock('../../lib/api.js', () => ({
  api: { get: vi.fn(() => Promise.resolve(classes)), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

let root;
let container;
let client;

beforeEach(() => {
  window.localStorage.clear();
  classes = [cls('c1', 'IT 101'), cls('c2', 'CS 201'), cls('c3', 'GE 105')];
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  client.clear();
  container.remove();
  root = null;
  container = null;
});

const render = async () => {
  act(() => root.render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Classes />
      </MemoryRouter>
    </QueryClientProvider>,
  ));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
};

/** The course codes of the cards, in the order they appear on the page. */
const shownOrder = () => [...container.querySelectorAll('ul.grid > li')].map((li) => li.textContent.split(' ').slice(0, 2).join(' '));

describe('arranging my classes', () => {
  it('moves a class earlier with the button and keeps the order for this teacher', async () => {
    await render();
    expect(shownOrder()).toEqual(['IT 101', 'CS 201', 'GE 105']);

    // The label a card is announced with is "CODE · section".
    const label = 'GE 105 · A';
    // The last card's "later" button is there but switched off.
    expect(container.querySelector(`button[aria-label="Move ${label} later"]`).disabled).toBe(true);
    // The last card can only move earlier; do that twice to put it first.
    for (let i = 0; i < 2; i += 1) {
      act(() => container.querySelector(`button[aria-label="Move ${label} earlier"]`).click());
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
    }
    expect(shownOrder()).toEqual(['GE 105', 'IT 101', 'CS 201']);
    expect(readClassOrder('teacher-1')).toEqual(['c3', 'c1', 'c2']);
    expect(window.localStorage.getItem(classOrderKey('teacher-1'))).toBe(JSON.stringify(['c3', 'c1', 'c2']));

    // It is this teacher's, not everyone's.
    expect(readClassOrder('someone-else')).toEqual([]);
  });

  it('starts again from the default order with Reset order', async () => {
    window.localStorage.setItem(classOrderKey('teacher-1'), JSON.stringify(['c3', 'c2', 'c1']));
    await render();
    expect(shownOrder()).toEqual(['GE 105', 'CS 201', 'IT 101']);

    act(() => [...container.querySelectorAll('button')].find((b) => b.textContent.includes('Reset order')).click());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

    expect(shownOrder()).toEqual(['IT 101', 'CS 201', 'GE 105']);
    expect(readClassOrder('teacher-1')).toEqual([]);
  });

  it('drops a saved class that no longer exists without disturbing the rest', async () => {
    window.localStorage.setItem(classOrderKey('teacher-1'), JSON.stringify(['gone', 'c3']));
    await render();
    // c3 first because it was arranged; the rest keep the server's order after it.
    expect(shownOrder()).toEqual(['GE 105', 'IT 101', 'CS 201']);
  });
});
