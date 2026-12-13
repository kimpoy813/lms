// The order a teacher arranges their own class cards in — private to them, on their device.
//
// A teacher with a dozen classes wants the one they are teaching today at the front, and that is a
// personal arrangement, not a property of the class: it follows the account across tabs and reloads
// on this browser and affects nobody else's list. Only ids are stored, so a class that was archived,
// deleted or reassigned simply drops out of the saved order when it no longer appears.
const PREFIX = 'discenda.classOrder';

export function classOrderKey(userId) {
  return `${PREFIX}.${userId || 'anon'}`;
}

/** The saved order for this account: a list of class ids, oldest arrangement first. */
export function readClassOrder(userId) {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(classOrderKey(userId)) || '[]');
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function writeClassOrder(userId, ids) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(classOrderKey(userId), JSON.stringify(ids));
  } catch {
    // Private mode or a full store: the arrangement lasts for this visit only.
  }
}

/**
 * `classes` in the saved order, with anything the teacher has not arranged yet left where the
 * server put it, after the arranged ones. Stable: classes with no saved position keep their relative
 * order, so a newly joined class never jumps to the front of the list.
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
