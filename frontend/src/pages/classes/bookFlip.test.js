import { describe, expect, it } from 'vitest';
import { bookTurnFaces } from './bookFlip.js';

// The two-page spread is pages 0 and 1, then 2 and 3, and so on: even pages are the left-hand page.
describe('the pages a turn needs', () => {
  it('lifts the right-hand page when going on, and lands it as the new left-hand page', () => {
    // Reading pages 4–5: the sheet that turns is page 5, and it comes down as page 6.
    expect(bookTurnFaces(4, 'next')).toEqual({
      front: 5,
      back: 6,
      reveal: 7,
      revealSide: 'right',
    });
  });

  it('lifts the left-hand page when going back, and lands it as the new right-hand page', () => {
    // Reading pages 4–5: going back, page 4 is lifted and lands as the right-hand page of 2–3, which
    // uncovers page 2 on the left.
    expect(bookTurnFaces(4, 'previous')).toEqual({
      front: 4,
      back: 3,
      reveal: 2,
      revealSide: 'left',
    });
  });

  it('never asks for a page that is already on screen to be uncovered', () => {
    // The page revealed is the one the turn ends on, and it is not one of the pages being read.
    for (const page of [0, 2, 4, 96]) {
      const next = bookTurnFaces(page, 'next');
      expect([next.front, next.reveal]).not.toContain(page);
      // Going back lifts the page being read and uncovers the spread before this one — never a page
      // that is already on screen next to it.
      const previous = bookTurnFaces(page, 'previous');
      expect(previous.reveal).not.toBe(page);
      expect(previous.reveal).not.toBe(page + 1);
      expect(previous.reveal).toBe(page - 2);
      // The sheet's front is on the side the turn moves toward, its back on the other.
      expect(next.front % 2).toBe(1);
      expect(next.back % 2).toBe(0);
      expect(next.reveal % 2).toBe(1);
      expect(next.back).toBe(page + 2);
      expect(next.reveal).toBe(page + 3);
    }
  });
});
