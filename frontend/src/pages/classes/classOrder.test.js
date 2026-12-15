// The teacher's own class order: where it is kept, what is saved, and how it is applied to a list.
import { afterEach, describe, expect, it } from 'vitest';
import { applyClassOrder, classOrderKey, forgetLegacyClassOrder, moveItem, readLegacyClassOrder, sameOrder, savedClassOrder, startingClassOrder } from './classOrder.js';

const classes = (...ids) => ids.map((id) => ({ id }));
const teacher = (classOrder) => ({ id: 'teacher-1', teacherProfile: { classOrder } });

afterEach(() => {
  window.localStorage.clear();
});

describe('the class order kept with the account', () => {
  it('is read from the teacher’s profile, so every device opens on the same order', () => {
    expect(savedClassOrder(teacher(['c3', 'c1', 'c2']))).toEqual(['c3', 'c1', 'c2']);
    // A teacher who has never arranged anything, a student, and an administrator have none.
    expect(savedClassOrder(teacher([]))).toEqual([]);
    expect(savedClassOrder({ id: 's1', studentProfile: {} })).toEqual([]);
    expect(savedClassOrder(null)).toEqual([]);
  });

  it('only keeps unique ids, whatever the account holds', () => {
    expect(savedClassOrder(teacher(['a', 2, null, 'b', 'a']))).toEqual(['a', 'b']);
    expect(savedClassOrder(teacher('nonsense'))).toEqual([]);
  });

  it('starts from the account, and from an older arrangement in this browser only when the account has none', () => {
    // The account wins: it is what the laptop and the phone both see.
    window.localStorage.setItem(classOrderKey('teacher-1'), JSON.stringify(['c1']));
    expect(startingClassOrder(teacher(['c3', 'c2']))).toEqual(['c3', 'c2']);
    // Nothing on the account yet: an arrangement made here before is carried over instead of lost.
    expect(startingClassOrder(teacher([]))).toEqual(['c1']);
    // Nothing anywhere: the order the server gives.
    window.localStorage.clear();
    expect(startingClassOrder(teacher([]))).toEqual([]);
  });
});

describe('the arrangement this browser kept before it was kept with the account', () => {
  it('is read per account, so two teachers do not share one', () => {
    expect(classOrderKey('user-a')).not.toBe(classOrderKey('user-b'));
    window.localStorage.setItem(classOrderKey('user-a'), JSON.stringify(['c3', 'c1', 'c2']));
    expect(readLegacyClassOrder('user-a')).toEqual(['c3', 'c1', 'c2']);
    expect(readLegacyClassOrder('user-b')).toEqual([]);
  });

  it('survives rubbish in storage and only keeps ids', () => {
    window.localStorage.setItem(classOrderKey('u'), 'not json');
    expect(readLegacyClassOrder('u')).toEqual([]);
    window.localStorage.setItem(classOrderKey('u'), JSON.stringify(['a', 2, null, 'b']));
    expect(readLegacyClassOrder('u')).toEqual(['a', 'b']);
    window.localStorage.setItem(classOrderKey('u'), JSON.stringify({ nope: true }));
    expect(readLegacyClassOrder('u')).toEqual([]);
  });

  it('is let go once the account has the arrangement', () => {
    window.localStorage.setItem(classOrderKey('u'), JSON.stringify(['c2', 'c1']));
    forgetLegacyClassOrder('u');
    expect(readLegacyClassOrder('u')).toEqual([]);
    expect(window.localStorage.getItem(classOrderKey('u'))).toBeNull();
  });
});

describe('applying the saved order', () => {
  it('puts arranged classes first, in their order, and leaves the rest where the server had them', () => {
    const list = classes('c1', 'c2', 'c3', 'c4');
    // c4 first, c2 second; nothing said about c1 and c3, so they keep their relative order.
    expect(applyClassOrder(list, ['c4', 'c2']).map((c) => c.id)).toEqual(['c4', 'c2', 'c1', 'c3']);
  });

  it('drops ids that are no longer in the list, keeps the first position for duplicates, and does nothing without a saved order', () => {
    expect(applyClassOrder(classes('c1', 'c2'), ['gone', 'c2']).map((c) => c.id)).toEqual(['c2', 'c1']);
    expect(applyClassOrder(classes('c1', 'c2', 'c3'), ['c3', 'c1', 'c3']).map((c) => c.id)).toEqual(['c3', 'c1', 'c2']);
    expect(applyClassOrder(classes('c1', 'c2'), []).map((c) => c.id)).toEqual(['c1', 'c2']);
  });

  it('moves one item to a new position, either way', () => {
    expect(moveItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveItem(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c']);
  });

  it('knows when two arrangements are the same list, so a repeat does not re-render the grid', () => {
    expect(sameOrder(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(sameOrder(['a', 'b'], ['b', 'a'])).toBe(false);
    expect(sameOrder(['a'], ['a', 'b'])).toBe(false);
    expect(sameOrder([], [])).toBe(true);
  });
});
