// A teacher's personal class-card order, shared by every endpoint that returns their class list.
//
// Stored on TeacherProfile.classOrder as an array of class ids, first to last. Only string ids
// are kept (deduplicated, first occurrence wins); ids of classes the teacher no longer teaches
// simply drop out when applied.

/** Valid class ids saved on a teacher profile, deduplicated in first-seen order. */
export function savedClassOrder(user) {
  const saved = user?.teacherProfile?.classOrder;
  if (!Array.isArray(saved)) return [];
  const seen = new Set();
  const out = [];
  for (const id of saved) {
    if (typeof id === 'string' && id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/**
 * Return `classes` in `order`, with unarranged classes keeping their relative order after them.
 * Ids that are not present in `classes` are ignored.
 */
export function applyClassOrder(classes, order) {
  if (!Array.isArray(order) || order.length === 0 || classes.length < 2) return classes;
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
