import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '../../components/toast.jsx';
import { api } from '../../lib/api.js';

// The order a teacher arranges their own class cards in.
//
// The arrangement is theirs, not the class's: it follows the account, so the phone shows the same
// order as the laptop. It is saved on the teacher's profile (TeacherProfile.classOrder) and read
// back with the session, which is where the page starts from; it affects nobody else's list.
// Students and administrators have no arrangement, and only ids are stored — a class that was
// archived, deleted or reassigned simply drops out of the saved order when it no longer appears.
//
// The order used to live in this browser (localStorage, `discenda.classOrder.<user id>`). When a
// teacher opens the list on a browser that still holds one while their account has none yet, we
// check the fresh session first (so a stale device never overwrites another device's order) and
// migrate it to the account automatically.

const ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

function isValidClassId(id) {
  return typeof id === 'string' && ID_PATTERN.test(id);
}

function uniqueStrings(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const id of list) {
    if (typeof id === 'string' && id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/** The account's saved arrangement, or [] for an account with none. */
export function savedClassOrder(user) {
  return uniqueStrings(user?.teacherProfile?.classOrder);
}

const PREFIX = 'discenda.classOrder';

export function classOrderKey(userId) {
  return `${PREFIX}.${userId || 'anon'}`;
}

/**
 * An arrangement made on this browser before it was kept with the account, if there is one. It is
 * migrated once the fresh account session confirms no arrangement is saved yet.
 */
export function readLegacyClassOrder(userId) {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    return uniqueStrings(JSON.parse(window.localStorage.getItem(classOrderKey(userId)) || '[]'));
  } catch {
    return [];
  }
}

/** The arrangement this browser used to keep, cleared once the account has one of its own. */
export function forgetLegacyClassOrder(userId) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(classOrderKey(userId));
  } catch {
    // Nothing to forget.
  }
}

/**
 * Where to start on this device: the account's arrangement, else one this browser kept from
 * before, else the order the server gives the classes in.
 */
export function startingClassOrder(user) {
  const saved = savedClassOrder(user);
  if (saved.length > 0) return saved;
  return readLegacyClassOrder(user?.id);
}

/**
 * `classes` in the saved order, with anything the teacher has not arranged yet left where the
 * server put it, after the arranged ones. Stable: classes with no saved position keep their relative
 * order, so a newly joined class never jumps to the front of the list. Duplicate ids in `order` keep
 * their first position.
 */
export function applyClassOrder(classes, order) {
  if (!order?.length) return classes;
  const position = new Map();
  for (const id of order) {
    if (typeof id === 'string' && !position.has(id)) position.set(id, position.size);
  }
  if (position.size === 0) return classes;
  const arranged = [];
  const rest = [];
  for (const cls of classes) (position.has(cls.id) ? arranged : rest).push(cls);
  arranged.sort((a, b) => position.get(a.id) - position.get(b.id));
  return [...arranged, ...rest];
}

/** The list moved from `from` to `to`, as a plain array (the shape a drag-and-drop library reports). */
export function moveItem(list, from, to) {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export const sameOrder = (a, b) => a.length === b.length && a.every((id, index) => id === b[index]);

/**
 * The teacher's arrangement of their class cards, and the way to change it.
 *
 * It starts from the account and stays in step whenever the session refreshes (for example, when
 * returning to the app on a phone after arranging classes on a laptop). A drag is saved to the
 * account straight away, written back into the session, and notified via `onSaved` so cached class
 * lists and the dashboard refresh immediately.
 *
 * `setSession` comes from the auth context. Without it (a page rendered outside one) `user` is the
 * session and a change simply lives until the next reload.
 */
export function useClassOrder(user, setSession, { onSaved } = {}) {
  const userId = user?.id ?? null;
  const role = user?.role ?? null;
  const savedKey = savedClassOrder(user).join('\0');
  const savedOrder = useMemo(() => (savedKey ? savedKey.split('\0') : []), [savedKey]);

  const [order, setLocal] = useState(() => startingClassOrder(user));
  const saving = useRef(0);
  const inFlight = useRef(0);
  const migratedFor = useRef(null);
  const prevRef = useRef({ userId, savedKey });
  const setSessionRef = useRef(setSession);
  setSessionRef.current = setSession;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  useEffect(() => {
    const prev = prevRef.current;
    if (prev.userId !== userId) {
      prevRef.current = { userId, savedKey };
      saving.current = 0;
      inFlight.current = 0;
      migratedFor.current = null;
      setLocal(savedOrder.length > 0 ? savedOrder : readLegacyClassOrder(userId));
      return;
    }
    if (prev.savedKey !== savedKey) {
      prevRef.current = { userId, savedKey };
      if (inFlight.current === 0) {
        setLocal((current) => (sameOrder(current, savedOrder) ? current : savedOrder));
      }
    }
  }, [userId, savedKey, savedOrder]);

  useEffect(() => {
    if (!userId || role !== 'TEACHER') return undefined;
    if (savedOrder.length > 0) {
      forgetLegacyClassOrder(userId);
      return undefined;
    }
    const legacy = readLegacyClassOrder(userId).filter(isValidClassId);
    if (legacy.length === 0 || migratedFor.current === userId) return undefined;

    migratedFor.current = userId;
    let cancelled = false;
    let finished = false;
    (async () => {
      try {
        // Check the server first so an older browser copy never overwrites an order saved elsewhere.
        const fresh = await api.get('/auth/session', { optional: 1 });
        if (cancelled) return;
        if (!fresh?.user || fresh.user.id !== userId) {
          finished = true;
          return;
        }
        const serverOrder = savedClassOrder(fresh.user);
        if (serverOrder.length > 0) {
          forgetLegacyClassOrder(userId);
          finished = true;
          if (inFlight.current === 0) {
            setLocal(serverOrder);
            setSessionRef.current?.(fresh.user);
          }
          return;
        }
        if (inFlight.current > 0) {
          finished = true;
          return;
        }
        const updated = await api.patch('/auth/profile', { teacherProfile: { classOrder: legacy } });
        forgetLegacyClassOrder(userId);
        finished = true;
        if (!cancelled && inFlight.current === 0) {
          setSessionRef.current?.(updated);
          onSavedRef.current?.(updated);
        }
      } catch {
        // Keep the browser copy so the next visit can retry.
        finished = true;
        migratedFor.current = null;
      }
    })();
    return () => {
      cancelled = true;
      if (!finished && migratedFor.current === userId) migratedFor.current = null;
    };
  }, [userId, role, savedOrder]);

  const save = useCallback(async (next) => {
    const clean = uniqueStrings(next).filter(isValidClassId);
    setLocal(clean);
    // Only a teacher has a profile to keep an arrangement on (the API creates the profile row if needed).
    if (!userId || role !== 'TEACHER') return;
    const attempt = (saving.current += 1);
    inFlight.current += 1;
    try {
      const updated = await api.patch('/auth/profile', { teacherProfile: { classOrder: clean } });
      forgetLegacyClassOrder(userId);
      // An older drag may finish after a newer one; only the latest answer is kept.
      if (attempt === saving.current) {
        setSessionRef.current?.(updated);
        onSavedRef.current?.(updated);
      }
    } catch {
      // Keep the order on screen for this visit, and let the teacher know it did not sync.
      toast.error('Could not save your class order to your account. Check your connection and try again.');
    } finally {
      inFlight.current = Math.max(0, inFlight.current - 1);
    }
  }, [userId, role]);

  return [order, save];
}
