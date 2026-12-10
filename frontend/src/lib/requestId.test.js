import { describe, expect, it, vi } from 'vitest';
import { newRequestId } from './requestId.js';

describe('newRequestId', () => {
  it('uses crypto.randomUUID when the browser provides it', () => {
    const randomUUID = vi.fn(() => 'browser-generated-id');
    expect(newRequestId({ randomUUID })).toBe('browser-generated-id');
    expect(randomUUID).toHaveBeenCalledOnce();
  });

  it('creates an RFC 4122 version 4 id when randomUUID is unavailable', () => {
    const getRandomValues = vi.fn((bytes) => bytes.fill(0));
    expect(newRequestId({ getRandomValues })).toBe('00000000-0000-4000-8000-000000000000');
    expect(getRandomValues).toHaveBeenCalledOnce();
  });

  it('falls back safely if secure random bytes are unavailable', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    expect(newRequestId({ getRandomValues: () => { throw new Error('unavailable'); } })).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    vi.restoreAllMocks();
  });
});
