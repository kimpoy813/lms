// Uploads over a phone network: a dropped request is tried again, a refusal is not, and the error
// the person sees names the file that did not make it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, setCsrfToken } from './api.js';

const pdf = (name = 'homework.pdf') => new File(['%PDF-1.4 content'], name, { type: 'application/pdf' });
const stored = (name) => new Response(JSON.stringify({ data: [{ id: 'file-1', name, sizeBytes: 18 }] }), { status: 201, headers: { 'Content-Type': 'application/json' } });
const dropped = () => Promise.reject(new TypeError('Failed to fetch'));

describe('uploading a file', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setCsrfToken(null);
  });

  it('sends the file again when the connection drops, instead of making the person start over', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockImplementationOnce(dropped).mockResolvedValueOnce(stored('homework.pdf'));
    vi.stubGlobal('fetch', fetch);
    setCsrfToken('test-csrf');

    const sending = api.upload([pdf()]);
    await vi.advanceTimersByTimeAsync(1_500);
    const saved = await sending;

    expect(saved).toEqual([{ id: 'file-1', name: 'homework.pdf', sizeBytes: 18 }]);
    expect(fetch).toHaveBeenCalledTimes(2);
    // Every attempt carries the whole file: a half-sent upload is not resumed.
    for (const [, options] of fetch.mock.calls) expect(options.body.get('files').name).toBe('homework.pdf');
  });

  it('gives up after a few tries and says which file did not make it', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockImplementation(dropped);
    vi.stubGlobal('fetch', fetch);

    const sending = api.upload([pdf('chapter-2.pdf')]);
    const settled = sending.catch((err) => err);
    await vi.advanceTimersByTimeAsync(60_000);
    const err = await settled;

    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('NETWORK');
    expect(err.message).toContain('“chapter-2.pdf” could not be uploaded');
    expect(err.fileName).toBe('chapter-2.pdf');
    expect(err.saved).toEqual([]);
    // The first attempt plus four retries, and no more.
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it('does not retry an answer: a refused file stays refused', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { code: 'FILE_TYPE_REJECTED', message: 'homework.exe: Files of type ".exe" are not allowed.' } }), { status: 415, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetch);

    const err = await api.upload([pdf()]).catch((e) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(415);
    expect(err.message).toContain('not allowed');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not retry while the device knows it is offline, and says so', async () => {
    const fetch = vi.fn().mockImplementation(dropped);
    vi.stubGlobal('fetch', fetch);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

    const err = await api.upload([pdf('notes.pdf')]).catch((e) => e);

    expect(err.code).toBe('NETWORK');
    expect(err.message).toContain('You are offline');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps the files already stored when a later file fails', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn()
      .mockResolvedValueOnce(stored('one.pdf'))
      .mockImplementation(dropped);
    vi.stubGlobal('fetch', fetch);

    const sending = api.upload([pdf('one.pdf'), pdf('two.pdf')]);
    const settled = sending.catch((e) => e);
    await vi.advanceTimersByTimeAsync(60_000);
    const err = await settled;

    expect(err.saved).toEqual([{ id: 'file-1', name: 'one.pdf', sizeBytes: 18 }]);
    expect(err.fileName).toBe('two.pdf');
  });
});
