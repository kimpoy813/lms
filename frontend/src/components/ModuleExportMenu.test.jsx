import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../lib/api.js', () => ({
  api: { download: vi.fn(), downloadPost: vi.fn() },
  errorMessage: (err) => err?.message || 'Error',
}));
vi.mock('./toast.jsx', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { api } from '../lib/api.js';
import ModuleExportMenu, { downloadModuleDocument, moduleExportFilename } from './ModuleExportMenu.jsx';
import { toast } from './toast.jsx';

describe('ModuleExportMenu and download helper', () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    api.download.mockReset();
    api.downloadPost.mockReset();
    toast.error.mockReset();
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
  });

  it('builds a clean filename for pdf and docx', () => {
    expect(moduleExportFilename('Module 3: Algorithms & Flowcharts!', 'pdf')).toBe('Module-3-Algorithms-Flowcharts.pdf');
    expect(moduleExportFilename('', 'docx')).toBe('module.docx');
  });

  it('uses GET for saved modules and POST for unsaved draft bodies, surfacing errors via toast', async () => {
    api.download.mockResolvedValueOnce('Week-1.pdf');
    expect(await downloadModuleDocument({ path: '/modules/m1/export', format: 'pdf', title: 'Week 1' })).toBe(true);
    expect(api.download).toHaveBeenCalledWith('/modules/m1/export', { format: 'pdf' }, 'Week-1.pdf');

    api.downloadPost.mockResolvedValueOnce('Draft.docx');
    expect(await downloadModuleDocument({ path: '/modules/m1/export', format: 'docx', title: 'Draft', body: { title: 'Draft' } })).toBe(true);
    expect(api.downloadPost).toHaveBeenCalledWith('/modules/m1/export', { title: 'Draft', format: 'docx' }, undefined, 'Draft.docx');

    api.download.mockResolvedValueOnce('Week-1-student.pdf');
    expect(await downloadModuleDocument({ path: '/modules/m1/export', format: 'pdf', title: 'Week 1', includeAnswers: false })).toBe(true);
    expect(api.download).toHaveBeenCalledWith('/modules/m1/export', { format: 'pdf', includeAnswers: false }, 'Week-1-student.pdf');

    api.download.mockRejectedValueOnce(new Error('Export failed'));
    expect(await downloadModuleDocument({ path: '/modules/m1/export', format: 'pdf', title: 'Week 1' })).toBe(false);
    expect(toast.error).toHaveBeenCalledWith('Export failed');
  });

  it('opens PDF and Word choices and shows preparing state while running', async () => {
    let finish;
    const onExport = vi.fn(() => new Promise((resolve) => { finish = resolve; }));

    await act(async () => {
      root.render(<ModuleExportMenu onExport={onExport} />);
    });

    const trigger = container.querySelector('button');
    expect(trigger.textContent).toContain('Download');

    await act(async () => { trigger.click(); });
    const items = [...document.body.querySelectorAll('[role="menuitem"]')];
    expect(items.map((el) => el.textContent)).toEqual(['Download as PDF (.pdf)', 'Download as Word (.docx)']);

    await act(async () => { items[1].click(); });
    expect(onExport).toHaveBeenCalledWith('docx');
    expect(trigger.textContent).toContain('Preparing Word');
    expect(trigger.disabled).toBe(true);

    await act(async () => {
      finish();
      await Promise.resolve();
    });
    expect(trigger.textContent).toContain('Download');
    expect(trigger.disabled).toBe(false);
  });

  it('offers student copies without answer keys when allowStudentCopy is enabled', async () => {
    const onExport = vi.fn().mockResolvedValue(true);
    await act(async () => { root.render(<ModuleExportMenu onExport={onExport} allowStudentCopy />); });
    await act(async () => { container.querySelector('button').click(); });
    const items = [...document.body.querySelectorAll('[role="menuitem"]')];
    expect(items).toHaveLength(4);
    await act(async () => { items[2].click(); });
    expect(onExport).toHaveBeenCalledWith('pdf', { includeAnswers: false });
  });
});
