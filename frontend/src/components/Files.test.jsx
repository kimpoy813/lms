// The upload control: a file the server did not take stays on the page, and one button sends it
// again — the file chooser (and the folder it opened in) is never needed a second time.
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FileUpload } from './Files.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const upload = vi.hoisted(() => vi.fn());

vi.mock('../lib/api.js', () => ({
  api: { upload: (...args) => upload(...args) },
  fileUrl: (id) => `/api/files/${id}/view`,
}));

/** File whose name is set from the outside (a plain object is enough: nothing reads the bytes). */
const file = (name) => new File(['%PDF-1.4'], name, { type: 'application/pdf' });

let root;
let container;
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  upload.mockReset();
});

async function render(node) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(node));
}

/** Chooses files the way a phone does: through the hidden <input type="file">. */
async function choose(files) {
  const input = container.querySelector('input[type=file]');
  const list = files;
  Object.defineProperty(input, 'files', { configurable: true, value: list });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

describe('a file that did not upload', () => {
  it('is kept on the page, and "Try again" sends the same file again', async () => {
    upload.mockRejectedValueOnce(Object.assign(new Error('“homework.pdf” could not be uploaded. You are offline, so it was not sent.'), { saved: [], fileName: 'homework.pdf' }));
    upload.mockResolvedValueOnce([{ id: 'f1', name: 'homework.pdf', sizeBytes: 8 }]);

    function Host() {
      const [files, setFiles] = useState([]);
      return <FileUpload value={files} onChange={setFiles} max={5} label="Attach your files" />;
    }
    await render(<Host />);

    await choose([file('homework.pdf')]);
    expect(upload).toHaveBeenCalledTimes(1);
    // Nothing was attached, but the file was not lost: it is named, with a way to send it again.
    expect(container.querySelector('ul')).toBeNull();
    const kept = container.querySelector('[aria-label="Files that were not uploaded"]');
    expect(kept.textContent).toContain('“homework.pdf” was not uploaded');
    const retry = [...container.querySelectorAll('button')].find((b) => b.textContent.includes('Try again'));
    expect(retry).toBeTruthy();

    await act(async () => retry.click());
    expect(upload).toHaveBeenCalledTimes(2);
    // The second attempt carries the same file, chosen only once.
    expect(upload.mock.calls[1][0].map((f) => f.name)).toEqual(['homework.pdf']);
    expect(container.querySelector('[aria-label="Files that were not uploaded"]')).toBeNull();
    expect(container.querySelector('ul').textContent).toContain('homework.pdf');
  });

  it('keeps the files that were stored before the one that failed', async () => {
    upload.mockRejectedValueOnce(Object.assign(new Error('“two.pdf” could not be uploaded.'), {
      saved: [{ id: 'f0', name: 'one.pdf', sizeBytes: 8 }],
      fileName: 'two.pdf',
    }));

    function Host() {
      const [files, setFiles] = useState([]);
      return <FileUpload value={files} onChange={setFiles} max={5} />;
    }
    await render(<Host />);

    await choose([file('one.pdf'), file('two.pdf')]);
    expect(container.querySelector('ul').textContent).toContain('one.pdf');
    expect(container.querySelector('[aria-label="Files that were not uploaded"]').textContent).toContain('“two.pdf” was not uploaded');
  });

  it('can be dismissed without sending anything', async () => {
    upload.mockRejectedValueOnce(Object.assign(new Error('nope'), { saved: [], fileName: 'x.pdf' }));
    function Host() {
      const [files, setFiles] = useState([]);
      return <FileUpload value={files} onChange={setFiles} max={5} />;
    }
    await render(<Host />);
    await choose([file('x.pdf')]);
    const dismiss = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Dismiss');
    await act(async () => dismiss.click());
    expect(container.querySelector('[aria-label="Files that were not uploaded"]')).toBeNull();
    expect(upload).toHaveBeenCalledTimes(1);
  });
});
