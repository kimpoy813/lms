import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminCatalog from './Catalog.jsx';
import Classes from '../classes/Classes.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView ??= () => {};

const { mockGet, mockPost } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockPost: vi.fn(),
}));

vi.mock('../../auth/AuthContext.jsx', () => ({
  useAuth: () => ({
    user: { id: 'a1', role: 'ADMIN' },
    isStudent: false,
    isAdmin: true,
    isTeacher: false,
    can: () => true,
  }),
}));

vi.mock('../../lib/api.js', () => ({
  api: {
    get: mockGet,
    post: mockPost,
    patch: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({}),
  },
}));

function setNativeValue(el, value) {
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
}

async function chooseCourseOption(dialog, optionId) {
  const picker = dialog.querySelector('[data-course-picker="true"]');
  await act(async () => {
    picker.click();
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  const option = document.body.querySelector(`[data-course-option="${optionId}"]`);
  expect(option).toBeTruthy();
  await act(async () => {
    option.click();
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

function render(ui, initialEntry = '/') {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(container);
  act(() => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[initialEntry]}>
          {ui}
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('course units decimal precision', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockPost.mockReset();
    mockPost.mockResolvedValue({ id: 'created-1' });
    mockGet.mockImplementation((path) => {
      if (path === '/catalog/courses') return Promise.resolve([]);
      if (path === '/catalog/departments') return Promise.resolve([]);
      if (path === '/catalog/programs') return Promise.resolve([]);
      if (path === '/catalog/sections') return Promise.resolve([]);
      if (path === '/catalog/semesters') return Promise.resolve([{ id: 'sem-1', label: '1st Semester 2026-2027', isCurrent: true }]);
      if (path === '/admin/users') return Promise.resolve([{ id: 't1', name: 'Tess Teacher' }]);
      if (path === '/classes') return Promise.resolve([]);
      return Promise.resolve([]);
    });
  });

  it('allows creating a catalog course with 4.25 (and finer) decimal units', async () => {
    const { container, unmount } = render(<AdminCatalog />, '/admin/catalog?tab=courses');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });

    const newCourseBtn = [...container.querySelectorAll('button')].find((b) => b.textContent.includes('New course'));
    expect(newCourseBtn).toBeTruthy();
    act(() => newCourseBtn.click());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).toBeTruthy();
    const codeInput = dialog.querySelector('input[placeholder="e.g. IT 101"]');
    const titleInput = dialog.querySelector('input[placeholder="e.g. Introduction to Computing"]');
    const unitsInput = dialog.querySelector('input[type="number"]');
    expect(unitsInput.getAttribute('step')).toBe('any');

    act(() => {
      setNativeValue(codeInput, 'PHYS 101L');
      setNativeValue(titleInput, 'Physics with Lab');
      setNativeValue(unitsInput, '4.25');
    });
    expect(unitsInput.checkValidity()).toBe(true);

    act(() => {
      setNativeValue(unitsInput, '4.125');
    });
    expect(unitsInput.checkValidity()).toBe(true);

    act(() => {
      setNativeValue(unitsInput, '4.25');
    });
    const form = dialog.querySelector('form');
    act(() => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(mockPost).toHaveBeenCalledWith('/catalog/courses', expect.objectContaining({
      code: 'PHYS 101L',
      title: 'Physics with Lab',
      units: 4.25,
    }));
    unmount();
  });

  it('allows creating an inline new course with 4.25 units from New class dialog', async () => {
    const { container, unmount } = render(<Classes />, '/classes');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });

    const newClassBtn = [...container.querySelectorAll('button')].find((b) => b.textContent.includes('New class'));
    expect(newClassBtn).toBeTruthy();
    act(() => newClassBtn.click());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });

    const dialog = document.body.querySelector('[role="dialog"]');
    await chooseCourseOption(dialog, 'new');

    const codeInput = dialog.querySelector('input[placeholder="IT 102"]');
    const titleInput = dialog.querySelector('input[placeholder="Computer Programming 1"]');
    const unitsInput = dialog.querySelector('input[type="number"]');
    expect(unitsInput.getAttribute('step')).toBe('any');

    const teacherSelect = [...dialog.querySelectorAll('select')].find((el) => [...el.options].some((o) => o.value === 't1'));
    // One field at a time, each in its own act(): choosing "new" re-renders the dialog with the
    // new-course fields, and setting everything inside a single act() let that re-render drop the
    // values typed into the fields that the re-render recreated.
    for (const [el, value] of [[codeInput, 'CHEM 101'], [titleInput, 'General Chemistry'], [unitsInput, '4.25'], [teacherSelect, 't1']]) {
      await act(async () => {
        setNativeValue(el, value);
        await new Promise((r) => setTimeout(r, 5));
      });
    }
    expect(unitsInput.checkValidity()).toBe(true);

    // Choosing a teacher clears the course; select the inline new-course option again once the
    // dialog has stopped re-rendering.
    await chooseCourseOption(dialog, 'new');
    // The code/title fields are recreated by that choice, so fill them again from the live nodes.
    const codeInput2 = dialog.querySelector('input[placeholder="IT 102"]');
    const titleInput2 = dialog.querySelector('input[placeholder="Computer Programming 1"]');
    const unitsInput2 = dialog.querySelector('input[type="number"]');
    for (const [el, value] of [[codeInput2, 'CHEM 101'], [titleInput2, 'General Chemistry'], [unitsInput2, '4.25']]) {
      await act(async () => {
        setNativeValue(el, value);
        await new Promise((r) => setTimeout(r, 10));
      });
    }

    const form = dialog.querySelector('form#class-form');
    act(() => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    expect(mockPost).toHaveBeenCalledWith('/classes', expect.objectContaining({
      newCourse: { code: 'CHEM 101', title: 'General Chemistry', units: 4.25 },
    }));
    unmount();
  });
});

describe('the catalogue template and campuses', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockPost.mockReset();
    mockPost.mockResolvedValue({ id: 'created-1' });
    mockGet.mockImplementation((path) => {
      if (path === '/catalog/campuses') {
        return Promise.resolve([
          { id: 'c1', code: 'MAIN', name: 'ISPSC Main Campus', shortName: 'Main', isActive: true },
          { id: 'c2', code: 'SM', name: 'ISPSC Santa Maria Campus', shortName: 'Santa Maria', isActive: true },
        ]);
      }
      return Promise.resolve([]);
    });
  });

  it('offers the template download and upload beside the catalogue, and applies only after a dry run', async () => {
    const dry = {
      dryRun: true,
      school: { id: 's1', code: 'TEST', name: 'Test College' },
      counts: { create: 1, update: 0, skip: 0 },
      rows: [{ sheet: 'campuses', line: 2, action: 'create', name: 'MAIN — Main' }],
      problems: [],
      notes: [],
    };
    mockPost.mockResolvedValueOnce(dry);
    const { container, unmount } = render(<AdminCatalog />, '/admin/catalog?tab=terms');
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    expect(container.textContent).toContain('Fill in the catalogue as a spreadsheet');

    // Choosing a file asks the server what it would change; nothing is saved yet.
    const input = container.querySelector('input[type="file"]');
    expect(input).toBeTruthy();
    const file = new File(['# Sheet: Campuses\nCode,Campus name\nMAIN,Main\n'], 'catalogue.csv', { type: 'text/csv' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(mockPost).toHaveBeenCalledWith('/catalog/template/import', expect.objectContaining({ dryRun: true, csv: expect.stringContaining('Campuses') }));
    expect(container.textContent).toContain('Nothing has been saved yet');
    expect(container.textContent).toContain('MAIN — Main');

    // Saving sends the same file with dryRun: false.
    const saveBtn = [...container.querySelectorAll('button')].find((b) => b.textContent.includes('Save the catalogue'));
    expect(saveBtn).toBeTruthy();
    mockPost.mockResolvedValueOnce({ ...dry, dryRun: false, counts: { create: 1, update: 0, skip: 0 } });
    await act(async () => {
      saveBtn.click();
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(mockPost).toHaveBeenLastCalledWith('/catalog/template/import', expect.objectContaining({ dryRun: false }));
    unmount();
  });

  it('lists campuses as their own catalogue tab, and files a department under one', async () => {
    mockGet.mockImplementation((path) => {
      if (path === '/catalog/campuses') {
        return Promise.resolve([{ id: 'c1', code: 'MAIN', name: 'ISPSC Main Campus', shortName: 'Main', isActive: true, departmentCount: 0, sectionCount: 0 }]);
      }
      if (path === '/catalog/departments') return Promise.resolve([]);
      return Promise.resolve([]);
    });
    const { container, unmount } = render(<AdminCatalog />, '/admin/catalog?tab=campuses');
    await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    expect(container.textContent).toContain('ISPSC Main Campus');
    expect(container.textContent).toContain('Departments');

    const newBtn = [...container.querySelectorAll('button')].find((b) => b.textContent.includes('New campus'));
    act(() => newBtn.click());
    await act(async () => { await new Promise((r) => setTimeout(r, 15)); });
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog.textContent).toContain('Campus name');
    unmount();
  });
});

describe('choosing a campus when creating a class', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockPost.mockReset();
    mockPost.mockResolvedValue({ id: 'new-class' });
    mockGet.mockImplementation((path) => {
      if (path === '/catalog/campuses') {
        return Promise.resolve([
          { id: 'c1', code: 'MAIN', name: 'ISPSC Main Campus', isActive: true },
          { id: 'c2', code: 'SM', name: 'ISPSC Santa Maria Campus', isActive: true },
        ]);
      }
      if (path === '/catalog/sections') {
        return Promise.resolve([
          { id: 's1', name: 'BSIT 1A', campusId: 'c1', campus: { id: 'c1', name: 'ISPSC Main Campus' }, isActive: true },
          { id: 's2', name: 'BSEd 1A', campusId: 'c2', campus: { id: 'c2', name: 'ISPSC Santa Maria Campus' }, isActive: true },
        ]);
      }
      if (path === '/catalog/courses') return Promise.resolve([{ id: 'co1', code: 'IT 101', title: 'Intro', campusId: 'c2', units: 3, isActive: true }]);
      if (path === '/catalog/semesters') return Promise.resolve([{ id: 'sem-1', label: 'First Semester', isCurrent: true }]);
      if (path === '/admin/users') return Promise.resolve([{ id: 't1', name: 'Tess Teacher' }]);
      return Promise.resolve([]);
    });
  });

  it('shows only the sections of the campus the teacher picks, and sends it with the class', async () => {
    const { container, unmount } = render(<Classes />, '/classes');
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    act(() => [...container.querySelectorAll('button')].find((b) => b.textContent.includes('New class')).click());
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });

    const dialog = document.body.querySelector('[role="dialog"]');
    const campusSelect = [...dialog.querySelectorAll('select')].find((el) => [...el.options].some((o) => o.value === 'c2'));
    expect(campusSelect).toBeTruthy();
    const sectionSelect = () => dialog.querySelector('select[aria-label="Section"]');
    // With no campus chosen, both sections are offered.
    expect([...sectionSelect().options].map((o) => o.value)).toEqual(expect.arrayContaining(['s1', 's2']));

    await act(async () => {
      setNativeValue(campusSelect, 'c2');
      await new Promise((r) => setTimeout(r, 20));
    });
    // Now only Santa Maria's section is left.
    const offered = [...sectionSelect().options].map((o) => o.value);
    expect(offered).toContain('s2');
    expect(offered).not.toContain('s1');

    // Choose the section and the teacher, then submit.
    const teacherSelect = [...dialog.querySelectorAll('select')].find((el) => [...el.options].some((o) => o.value === 't1'));
    await act(async () => {
      setNativeValue(sectionSelect(), 's2');
      await new Promise((r) => setTimeout(r, 10));
      setNativeValue(teacherSelect, 't1');
      await new Promise((r) => setTimeout(r, 10));
    });
    await chooseCourseOption(dialog, 'co1');
    act(() => {
      dialog.querySelector('form#class-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(mockPost).toHaveBeenCalledWith('/classes', expect.objectContaining({ campusId: 'c2', sectionId: 's2' }));
    unmount();
  });
});
