// The teacher's private class order: what is saved, and how it is applied to a fresh list.
import { afterEach, describe, expect, it } from 'vitest';
import { applyClassOrder, classOrderKey, moveItem, readClassOrder, writeClassOrder } from './classOrder.js';

const classes = (...ids) => ids.map((id) => ({ id }));

afterEach(() => {
  window.localStorage.clear();
});

describe('the saved class order', () => {
  it('is kept per account, so two teachers do not share an arrangement', () => {
    expect(classOrderKey('user-a')).not.toBe(classOrderKey('user-b'));
    writeClassOrder('user-a', ['c3', 'c1', 'c2']);
    expect(readClassOrder('user-a')).toEqual(['c3', 'c1', 'c2']);
    expect(readClassOrder('user-b')).toEqual([]);
  });

  it('survives rubbish in storage and only keeps ids', () => {
    window.localStorage.setItem(classOrderKey('u'), 'not json');
    expect(readClassOrder('u')).toEqual([]);
    window.localStorage.setItem(classOrderKey('u'), JSON.stringify(['a', 2, null, 'b']));
    expect(readClassOrder('u')).toEqual(['a', 'b']);
    window.localStorage.setItem(classOrderKey('u'), JSON.stringify({ nope: true }));
    expect(readClassOrder('u')).toEqual([]);
  });

  it('puts arranged classes first, in their order, and leaves the rest where the server had them', () => {
    const list = classes('c1', 'c2', 'c3', 'c4');
    // c4 first, c2 second; nothing said about c1 and c3, so they keep their relative order.
    expect(applyClassOrder(list, ['c4', 'c2']).map((c) => c.id)).toEqual(['c4', 'c2', 'c1', 'c3']);
  });

  it('drops ids that are no longer in the list, and does nothing without a saved order', () => {
    expect(applyClassOrder(classes('c1', 'c2'), ['gone', 'c2']).map((c) => c.id)).toEqual(['c2', 'c1']);
    expect(applyClassOrder(classes('c1', 'c2'), []).map((c) => c.id)).toEqual(['c1', 'c2']);
  });

  it('moves one item to a new position, either way', () => {
    expect(moveItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveItem(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c']);
  });
});
