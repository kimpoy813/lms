// Turning a page of the two-page book.
//
// A page turn has to show the page being left while the page being read is already underneath. The
// reader draws the whole book as one scrolling column box, so at any moment it can only be in one
// place: a turn that only scrolls it slides the words sideways instead of turning paper. So the turn
// is built the way a book works, as a leaf with two faces:
//
//   * the page being lifted, copied off the book, on the leaf's front;
//   * the page it will land on, on the leaf's back;
//   * the page revealed underneath on the other side, laid over the book for the turn.
//
// A face is a window onto a copy of the book's own flow — the same markup in the same column box at
// the same width — scrolled to the page it shows. The words, tables, highlights and type are the
// book's own, so the leaf cannot drift from the page it lifts, and the copy is only as much work as
// the book already is to draw.
//
// But a copy is the whole book: made on every turn, the layout would cost more than the turn is
// worth, and the leaf would arrive late — which reads as a stutter, not a page. So a copy is made
// once and kept: each face is a window onto a copy of the whole book, and turning the page only
// scrolls it. Three copies serve every turn of that spread, and they are thrown away when the book,
// the reader's page size or the theme changes.
//
// Nothing here is announced or reachable: the turn is a picture of the pages, and the real pages are
// under it the whole time.

export const BOOK_TURN_MS = 680;

// A book this large is not drawn twice for a turn. A real module is a few hundred nodes, and its
// three copies are a couple of frames' work; a hundred pages of dense prose is not, and a leaf that
// arrives late stutters rather than turns. Past this, the page simply arrives.
const TURN_NODE_LIMIT = 6000;

/**
 * The pages a turn needs.
 *
 * A spread is a left and a right page, so a turn replaces both halves with the pair beyond it, and
 * the page that is lifted is the one on the side the turn moves toward.
 */
export function bookTurnFaces(page, direction) {
  // `page` is the left page of the spread being read, so the spread is `page` and `page + 1`. Going on:
  // the right-hand leaf is lifted — page+1 on its front, page+2 on its back — and lands as the new left
  // page, uncovering page+3 on the right. Going back: this spread's left-hand leaf is lifted — page on
  // its front, page-1 on its back — and lands as the new right page, uncovering page-2 on the left.
  return direction === 'previous'
    ? { front: page, back: page - 1, reveal: page - 2, revealSide: 'left' }
    : { front: page + 1, back: page + 2, reveal: page + 3, revealSide: 'right' };
}

/**
 * One page of the book, drawn in a window the size of a page.
 *
 * The window holds the book itself — one copy of the flow, laid out at the spread's full width and
 * scrolled to the spread this page is on. The copy is scrolled by whole spreads, so a left-hand page
 * is its first column and a right-hand page its second: the book is shifted a column for the latter,
 * so the column holding this page is the one under the window.
 */
function pageWindow(page, geometry) {
  const { columnWidth, pageLeft } = geometry.columns;
  const side = page % 2 === 0 ? 'left' : 'right';
  const frame = document.createElement('div');
  frame.className = 'book-flip-page';
  frame.dataset.side = side;
  frame.dataset.page = String(page);
  frame.style.cssText = `left:${pageLeft[side]}px;width:${columnWidth}px;height:${geometry.height}px`;
  frame.setAttribute('aria-hidden', 'true');
  frame.hidden = !(page >= 0); // past the ends of the book: a blank leaf, as a book has.
  return frame;
}

/** A copy of the book's flow, laid as the reader's is, for one page to be drawn on. */
function pageCopy(page, geometry) {
  const { columnWidth, gap, flowWidth, flowHeight } = geometry.columns;
  const copy = geometry.flow.cloneNode(true);
  copy.classList.add('book-flip-flow');
  copy.removeAttribute('data-testid');
  for (const node of copy.querySelectorAll('[id]')) node.removeAttribute('id');
  for (const node of copy.querySelectorAll('[data-testid]')) node.removeAttribute('data-testid');
  // The copy is a picture of a page, not more pages of the book: it must not advertise itself as
  // one, or a reader's tools would find every page twice.
  for (const node of copy.querySelectorAll('[data-book-page]')) node.removeAttribute('data-book-page');
  for (const node of copy.querySelectorAll('[data-spread-side]')) node.removeAttribute('data-spread-side');
  copy.style.left = page % 2 === 0 ? '0px' : `-${columnWidth + gap}px`;
  copy.style.top = '0px';
  copy.style.width = `${flowWidth}px`;
  copy.style.height = `${flowHeight}px`;
  copy.setAttribute('aria-hidden', 'true');
  return copy;
}

/**
 * Build the layer that turns the spread whose left page is `page` to the next (or previous) one.
 *
 * The layer holds the page uncovered underneath and the two sides of the turning sheet. Each side of
 * the sheet is a page-sized plane hinged at the fold, one over the whole turn: the side facing the
 * reader turns away and, past the fold, shows its back — which is not drawn — while the other side,
 * already turned over, comes into view. That hand-over at the fold is what one sheet of paper does.
 *
 * Everything the layer draws is kept on it after a turn, so the next turn is three scrolls rather
 * than three copies of the book. Returns null when the turn cannot be drawn — the book is not laid
 * out, or it is too large to copy inside a turn — so the caller can arrive on the new spread instead.
 */
export function createBookTurn({ flow, spread, page, direction = 'next', columns }) {
  if (!flow || !spread || !(columns?.columnWidth > 0)) return null;
  const flowRect = flow.getBoundingClientRect();
  const spreadRect = spread.getBoundingClientRect();
  if (!(flowRect.width > 0) || !(flowRect.height > 0)) return null;
  if (flow.querySelectorAll('*').length > TURN_NODE_LIMIT) return null;

  const { columnWidth, gap } = columns;
  const stride = columnWidth + gap;
  const geometry = {
    flow,
    height: flowRect.height,
    columns: {
      columnWidth,
      gap,
      flowWidth: flowRect.width,
      flowHeight: flowRect.height,
      // The reader's two columns, where they really are in the flow: the left page starts at the
      // flow's edge, the right page one column and one gap further in.
      pageLeft: { left: 0, right: stride },
    },
  };
  const faces = bookTurnFaces(page, direction);

  const layer = document.createElement('div');
  layer.className = 'book-flip';
  layer.dataset.direction = direction;
  layer.style.cssText = [
    `left:${flowRect.left - spreadRect.left}px`,
    `top:${flowRect.top - spreadRect.top}px`,
    `width:${flowRect.width}px`,
    `height:${flowRect.height}px`,
    `--book-flip-ms:${BOOK_TURN_MS}ms`,
  ].join(';');
  layer.setAttribute('aria-hidden', 'true');
  // `inert` as an attribute as well as the property: a browser honours either, and a test DOM that
  // does not implement the property still describes an unreachable layer.
  layer.setAttribute('inert', '');
  layer.inert = true;

  const frame = (pageIndex, extra = []) => {
    const window = pageWindow(pageIndex, geometry);
    window.classList.add(...extra);
    if (!window.hidden) window.append(pageCopy(pageIndex, geometry));
    return window;
  };

  const reveal = frame(faces.reveal, ['book-flip-reveal']);
  const front = frame(faces.front, ['book-flip-face', 'book-flip-front']);
  const back = frame(faces.back, ['book-flip-face', 'book-flip-back']);
  layer.append(reveal, back, front);
  spread.append(layer);

  // The copies only scroll once they are in the page: put each one on its page now.
  for (const window of [reveal, front, back]) {
    const copy = window.querySelector('.book-flip-flow');
    const pageIndex = Number(window.dataset.page);
    if (!copy || !Number.isFinite(pageIndex)) continue;
    // Whole spreads: the even page of the pair the page is on.
    const scrollLeft = Math.max(0, pageIndex - (pageIndex % 2)) * stride;
    copy.scrollLeft = scrollLeft;
    window.dataset.scrollLeft = String(scrollLeft);
  }

  return { layer, front, back, faces };
}

export function removeBookTurn(turn) {
  turn?.layer?.remove();
}
