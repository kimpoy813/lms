import { useCallback, useRef, useState } from 'react';
import { api } from '../../lib/api.js';

// The order a teacher arranges their own class cards in.
//
// The arrangement is theirs, not the class's: it follows the account, so the phone shows the same
// order as the laptop. It is saved on the teacher's profile (TeacherProfile.classOrder) and read
// back with the session, which is where the page starts from; it affects nobody else's list.
// Students and administrators have no arrangement, and only ids are stored — a class that was
// archived, deleted or reassigned simply drops out of the saved order when it no longer appears.
//
// The order used to live in this browser (localStorage, `discenda.classOrder.<user id>`). That key
// is still read, once, for a teacher whose account has no arrangement yet, so an arrangement made
// before this was saved to the account is carried over rather than lost.

/** The account's saved arrangement, or [] for an account with none. */
export function savedClassOrder(user) {
  const saved = user?.teacherProfile?.classOrder;
  return Array.isArray(saved) ? saved.filter((id) => typeof id === 'string') : [];
}

const PREFIX = 'discenda.classOrder';

export function classOrderKey(userId) {
  return `${PREFIX}.${userId || 'anon'}`;
}

/**
 * An arrangement made on this browser before it was kept with the account, if there is one. It is
 * offered once: saving the arrangement to the account is what replaces it.
 */
export function readLegacyClassOrder(userId) {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(classOrderKey(userId)) || '[]');
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : [];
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
 * order, so a newly joined class never jumps to the front of the list. Two identical arrangements
 * are the same list, so a repeat does not re-render the grid.
 */
export function applyClassOrder(classes, order) {
  if (!order?.length) return classes;
  const position = new Map(order.map((id, index) => [id, index]));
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
 * It starts from the account, so every device opens on the same order, and a change is saved to
 * the account straight away: a drag is rare and deliberate, so it is worth a request rather than a
 * timer that might never fire. The saved answer is also written back into the session, so the next
 * screen — or the same one on another device signed in to this account — reads it from there.
 *
 * `setSession` comes from the auth context. Without it (a page rendered outside one) `user` is the
 * session and a change simply lives until the next reload.
 */
export function useClassOrder(user, setSession) {
  const [order, setLocal] = useState(() => startingClassOrder(user));
  const saving = useRef(0);

  const save = useCallback(async (next) => {
    setLocal(next);
    const userId = user?.id;
    // Only a teacher has a profile to keep an arrangement on.
    if (!userId || !user?.teacherProfile) return;
    const attempt = (saving.current += 1);
    try {
      const updated = await api.patch('/auth/profile', { teacherProfile: { classOrder: next } });
      forgetLegacyClassOrder(userId);
      // An older drag may finish after a newer one; only the latest answer is kept.
      if (attempt === saving.current) setSession?.(updated);
    } catch {
      // The order stays on screen for this visit; the next drag saves again.
    }
  }, [user, setSession]);

  return [order, save];
}
