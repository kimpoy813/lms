import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../lib/socket.js', () => ({ connectSocket: vi.fn(), disconnectSocket: vi.fn() }));
vi.mock('../lib/api.js', () => {
  class ApiError extends Error {
    constructor(status, code, message) {
      super(message);
      this.status = status;
      this.code = code;
    }
  }
  return {
    ApiError,
    api: { get: vi.fn(), post: vi.fn() },
    onAuthEvent: vi.fn(),
    setCsrfToken: vi.fn(),
    setPhotoReduction: vi.fn(),
    setSchoolHeader: vi.fn(),
    setUploadLimit: vi.fn(),
  };
});

import { api, ApiError } from '../lib/api.js';
import { AuthProvider, useAuth } from './AuthContext.jsx';

const sessionPayload = {
  csrfToken: 'tok',
  user: { id: 'u1', firstName: 'Maria', lastName: 'Santos', role: 'TEACHER', mustChangePassword: false },
  permissions: [],
  settings: {},
  runtime: { realtime: false },
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

describe('AuthProvider startup retry and reconnect recovery', () => {
  let container;
  let root;
  let originalOnLine;
  let latest;

  function Probe() {
    latest = useAuth();
    return <div data-status={latest.status}>{latest.error?.message ?? ''}</div>;
  }

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    originalOnLine = Object.getOwnPropertyDescriptor(navigator, 'onLine');
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    api.get.mockReset();
    latest = null;
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    if (originalOnLine) Object.defineProperty(navigator, 'onLine', originalOnLine);
    else delete navigator.onLine;
  });

  it('retries a transient network error automatically on startup and enters signed-in state', async () => {
    api.get
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Could not reach the server.'))
      .mockResolvedValueOnce(sessionPayload);

    await act(async () => {
      root.render(<AuthProvider retryDelays={[0, 0]} timeoutMs={0}><Probe /></AuthProvider>);
    });
    await vi.waitFor(async () => {
      await act(flush);
      expect(api.get).toHaveBeenCalledTimes(2);
      expect(latest.status).toBe('in');
    });
    expect(latest.user.id).toBe('u1');
  });

  it('transitions to error after retries exhaust and recovers automatically when back online', async () => {
    api.get
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Could not reach the server.'))
      .mockRejectedValueOnce(new ApiError(503, 'SERVER_UNAVAILABLE', 'Temporarily unavailable.'))
      .mockResolvedValueOnce(sessionPayload);

    await act(async () => {
      root.render(<AuthProvider retryDelays={[0]} timeoutMs={0}><Probe /></AuthProvider>);
    });
    await vi.waitFor(async () => {
      await act(flush);
      expect(latest.status).toBe('error');
    });
    expect(latest.error.message).toMatch(/Temporarily unavailable/);

    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await vi.waitFor(async () => {
      await act(flush);
      expect(api.get).toHaveBeenCalledTimes(3);
      expect(latest.status).toBe('in');
    });
  });

  it('does not spin on retries when offline and recovers on manual refresh', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    api.get.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'You are offline.'));

    await act(async () => {
      root.render(<AuthProvider retryDelays={[0, 0]} timeoutMs={0}><Probe /></AuthProvider>);
      await flush();
    });

    expect(api.get).toHaveBeenCalledTimes(1);
    expect(latest.status).toBe('error');

    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    let resolveNext;
    api.get.mockImplementationOnce(() => new Promise((resolve) => { resolveNext = resolve; }));

    let pending;
    await act(async () => {
      pending = latest.refresh();
    });
    expect(latest.status).toBe('loading');

    await act(async () => {
      resolveNext(null);
      await pending;
    });
    expect(latest.status).toBe('out');
  });
});
