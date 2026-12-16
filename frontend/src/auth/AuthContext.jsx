// Who is signed in. The session lives in an HTTP-only cookie; this context only mirrors what
// GET /api/auth/session says about it.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, onAuthEvent, setCsrfToken, setPhotoReduction, setSchoolHeader, setUploadLimit } from '../lib/api.js';
import { setTimeZone } from '../lib/format.js';
import { queryClient } from '../lib/query.js';
import { connectSocket, disconnectSocket } from '../lib/socket.js';

const AuthContext = createContext(null);

/**
 * A platform administrator's choice of school travels as a header on every request (see
 * lib/api.js), so a school's own administrator is never asked and cannot choose another.
 */
function sendSchoolHeader(schoolId) {
  setSchoolHeader(schoolId ?? null);
}

// What the server can do. `realtime: false` means it cannot push updates (it runs as short-lived
// function invocations), so live screens refresh on a timer instead — see lib/live.js.
// `email: false` means it cannot send e-mail: nothing that would need a message is offered.
const DEFAULT_RUNTIME = { realtime: true, maxUploadBytes: null, reducePhotosOverBytes: 0, email: true };
const SIGNED_OUT = { user: null, permissions: [], settings: {}, runtime: DEFAULT_RUNTIME, school: null, schools: [], platform: false };

/** The school the chosen platform administrator picked earlier, if it is still open to them. */
const PICKED_SCHOOL_KEY = 'discenda.school';
const SESSION_RETRY_DELAYS = [1_000, 2_500];
const SESSION_TIMEOUT_MS = 20_000;
const RETRYABLE_SESSION_STATUS = new Set([0, 408, 502, 503, 504]);

const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function AuthProvider({ children, retryDelays = SESSION_RETRY_DELAYS, timeoutMs = SESSION_TIMEOUT_MS }) {
  const [state, setState] = useState({ status: 'loading', ...SIGNED_OUT });
  // Guards against a slow /auth/session response overwriting a newer login, logout, or profile save.
  const sessionEpoch = useRef(0);
  const refreshSeq = useRef(0);
  const activeController = useRef(null);
  const lastRefreshAt = useRef(0);
  const statusRef = useRef(state.status);
  const retryDelaysRef = useRef(retryDelays);
  const timeoutMsRef = useRef(timeoutMs);
  statusRef.current = state.status;
  retryDelaysRef.current = retryDelays;
  timeoutMsRef.current = timeoutMs;

  const accept = useCallback((payload) => {
    lastRefreshAt.current = Date.now();
    const runtime = { ...DEFAULT_RUNTIME, ...payload.runtime };
    setCsrfToken(payload.csrfToken);
    setUploadLimit(runtime.maxUploadBytes);
    setPhotoReduction(runtime.reducePhotosOverBytes);
    setTimeZone(payload.settings?.['institution.timezone']);
    // A platform administrator works in one school at a time; remember the choice across reloads.
    if (payload.platform) {
      const picked = localStorage.getItem(PICKED_SCHOOL_KEY);
      if (picked && payload.schools?.some((s) => s.id === picked)) sendSchoolHeader(picked);
      else sendSchoolHeader(null);
    } else {
      sendSchoolHeader(null);
      localStorage.removeItem(PICKED_SCHOOL_KEY);
    }
    setState({
      status: 'in', user: payload.user, permissions: payload.permissions ?? [], settings: payload.settings ?? {}, runtime,
      // The school this account works in, and — for a platform administrator — every school there is.
      school: payload.school ?? null,
      schools: payload.schools ?? [],
      platform: Boolean(payload.platform),
    });
    if (runtime.realtime) connectSocket();
    else disconnectSocket();
  }, []);

  const clear = useCallback(() => {
    sessionEpoch.current += 1;
    lastRefreshAt.current = Date.now();
    setCsrfToken(null);
    disconnectSocket();
    queryClient.clear();
    setState({ status: 'out', ...SIGNED_OUT });
  }, []);

  const refresh = useCallback(async ({ maxAgeMs = 0, retry = true } = {}) => {
    if (maxAgeMs > 0 && Date.now() - lastRefreshAt.current < maxAgeMs) return null;
    const epoch = sessionEpoch.current;
    const seq = ++refreshSeq.current;
    activeController.current?.abort();
    lastRefreshAt.current = Date.now();
    // Show immediate loading feedback when recovering from a startup error ("Try again" or reconnect).
    setState((s) => (s.status === 'error' ? { ...s, status: 'loading', error: null } : s));
    const delays = retry ? retryDelaysRef.current : [];
    const stale = () => epoch !== sessionEpoch.current || seq !== refreshSeq.current;

    for (let attempt = 0; ; attempt += 1) {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      activeController.current = controller;
      let timedOut = false;
      const limit = timeoutMsRef.current;
      const timer = controller && limit > 0 ? setTimeout(() => { timedOut = true; controller.abort(); }, limit) : null;
      try {
        // `optional` makes "not signed in" a normal answer (null) instead of a 401.
        const payload = await api.get('/auth/session', { optional: 1 }, controller ? { signal: controller.signal } : undefined);
        if (stale()) return null;
        if (payload) accept(payload);
        else clear();
        return payload;
      } catch (err) {
        if (stale()) return null;
        const normalized = timedOut && err?.name === 'AbortError'
          ? new ApiError(0, 'NETWORK', 'Could not reach the server. Check your connection and try again.')
          : err;
        if (normalized?.status === 401) {
          clear();
          return null;
        }
        const status = normalized?.status ?? 0;
        const delay = delays[attempt];
        if (isOnline() && RETRYABLE_SESSION_STATUS.has(status) && delay !== undefined) {
          await wait(delay);
          if (stale()) return null;
          lastRefreshAt.current = Date.now();
          continue;
        }
        setState((s) => (s.status === 'loading' || s.status === 'error' ? { ...s, status: 'error', error: normalized } : s));
        return null;
      } finally {
        if (timer) clearTimeout(timer);
        if (activeController.current === controller) activeController.current = null;
      }
    }
  }, [accept, clear]);

  useEffect(() => {
    refresh();
    // A request anywhere in the app found the session gone (expired, or signed out in another tab).
    onAuthEvent('unauthorized', clear);
    // Keep account preferences (such as a teacher's class order) current when returning to the app
    // on a phone or backgrounded tab, and retry automatically if startup failed while unreachable.
    const onReturn = () => {
      if (document.visibilityState !== 'visible') return;
      if (statusRef.current === 'in') refresh({ maxAgeMs: 5_000, retry: false });
      else if (statusRef.current === 'error' && isOnline()) refresh({ maxAgeMs: 3_000, retry: false });
    };
    const onOnline = () => {
      if (statusRef.current === 'error') refresh({ maxAgeMs: 0, retry: true });
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    window.addEventListener('online', onOnline);
    return () => {
      refreshSeq.current += 1;
      activeController.current?.abort();
      onAuthEvent('unauthorized', null);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
      window.removeEventListener('online', onOnline);
    };
  }, [refresh, clear]);

  const value = useMemo(
    () => ({
      ...state,
      isAdmin: state.user?.role === 'ADMIN',
      isTeacher: state.user?.role === 'TEACHER',
      isStudent: state.user?.role === 'STUDENT',
      /** Administrators can do everything; other roles need the permission switched on. */
      can: (key) => state.user?.role === 'ADMIN' || state.permissions.includes(key),
      async login(email, password) {
        sessionEpoch.current += 1;
        const payload = await api.post('/auth/login', { email, password });
        sessionEpoch.current += 1;
        queryClient.clear();
        accept(payload);
        return payload.user;
      },
      async logout() {
        sessionEpoch.current += 1;
        try {
          await api.post('/auth/logout');
        } finally {
          clear();
        }
      },
      /**
       * Updates the signed-in account from an answer the API has just given about it (a profile
       * save returns the whole account), so every screen reads the new value without a reload.
       */
      setSession(updated) {
        if (!updated?.id) return;
        sessionEpoch.current += 1;
        setState((current) => (current.status === 'in' && current.user?.id === updated.id ? { ...current, user: updated } : current));
      },
      /** Platform administrators: work in another school (null = the default one). */
      chooseSchool(schoolId) {
        sessionEpoch.current += 1;
        // setSchoolHeader remembers the choice, so a reload starts in the same school.
        sendSchoolHeader(schoolId ?? null);
        // Everything on screen belongs to the previous school: start again from the session.
        queryClient.clear();
        return refresh();
      },
      refresh,
    }),
    [state, accept, clear, refresh],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** Optional auth accessor for shared components (such as RichEditor) that may render in isolated tests. */
export function useOptionalAuth() {
  return useContext(AuthContext);
}
