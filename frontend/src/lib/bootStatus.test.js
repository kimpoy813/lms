import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { dismissBootStatus } from './bootStatus.js';

// These files ship as-is in the built app, so the test reads the real ones. Resolve them from this
// file rather than from process.cwd(): the suite also runs from the repository root (CI does
// `vitest run --root frontend`), where `./public` is not the frontend's public folder.
const publicFile = (name) => path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', name);

describe('plain browser boot helpers', () => {
  it('supplies Array.prototype.at on an older browser before the app module runs', () => {
    const context = vm.createContext({});
    vm.runInContext('Array.prototype.at = undefined;', context);
    vm.runInContext(readFileSync(publicFile('compat.js'), 'utf8'), context);
    expect(vm.runInContext('[10, 20, 30].at(-1)', context)).toBe(30);
    expect(vm.runInContext('[10, 20, 30].at(-4)', context)).toBeUndefined();
  });

  it('hides the static startup message after React mounts and cancels the watchdog', () => {
    const handlers = {};
    const title = { textContent: 'Discenda is starting…' };
    const status = { hidden: false, querySelector: () => title };
    const retry = { addEventListener: vi.fn() };
    const timer = { callback: null, delay: null };
    const window = {
      addEventListener: (event, callback) => { handlers[event] = callback; },
      setTimeout: (callback, delay) => { timer.callback = callback; timer.delay = delay; return 123; },
      clearTimeout: vi.fn(),
      location: { reload: vi.fn() },
    };
    const document = { getElementById: (id) => ({ 'boot-status': status, 'boot-retry': retry })[id] };
    vm.runInNewContext(readFileSync(publicFile('boot-status.js'), 'utf8'), { window, document });

    expect(timer.delay).toBe(25_000);
    expect(retry.addEventListener).toHaveBeenCalledWith('click', expect.any(Function));
    handlers.error({ target: { tagName: 'SCRIPT' } });
    expect(title.textContent).toMatch(/could not load its app code/);
    window.discendaAppStarted();
    expect(status.hidden).toBe(true);
    expect(window.clearTimeout).toHaveBeenCalledWith(123);
    timer.callback();
    expect(title.textContent).toMatch(/could not load its app code/);
  });

  it('offers a reload when the app bundle does not start', () => {
    const handlers = {};
    const title = { textContent: '' };
    const status = { hidden: false, querySelector: () => title };
    const window = {
      addEventListener: (event, callback) => { handlers[event] = callback; },
      setTimeout: (callback) => callback,
      clearTimeout: vi.fn(),
      location: { reload: vi.fn() },
    };
    const retry = { addEventListener: (_event, callback) => { retry.click = callback; } };
    const document = { getElementById: (id) => ({ 'boot-status': status, 'boot-retry': retry })[id] };
    vm.runInNewContext(readFileSync(publicFile('boot-status.js'), 'utf8'), { window, document });
    retry.click();
    expect(window.location.reload).toHaveBeenCalledOnce();
    handlers.unhandledrejection();
    expect(title.textContent).toMatch(/startup error/);
  });

  it('dismisses and removes #boot-status even when boot-status.js never loaded', () => {
    delete window.discendaAppStarted;
    const node = document.createElement('div');
    node.id = 'boot-status';
    document.body.appendChild(node);

    dismissBootStatus();
    expect(node.hidden).toBe(true);
    expect(node.style.display).toBe('none');
    expect(document.getElementById('boot-status')).toBeNull();

    const started = vi.fn();
    window.discendaAppStarted = started;
    const again = document.createElement('div');
    again.id = 'boot-status';
    document.body.appendChild(again);
    dismissBootStatus();
    expect(started).toHaveBeenCalledOnce();
    expect(document.getElementById('boot-status')).toBeNull();
    delete window.discendaAppStarted;
  });
});
