// Reading a lesson on a phone: a table that does not fit must be reachable.
//
// The reader squeezes a table into its page column when it can do so and still keep every column
// readable, and otherwise leaves the table at its natural width in a scroll region. Either way the
// student must be able to see every column: a table that is clipped is not "fitted", it is broken.
//
//   npm run db:seed
//   npm run test:e2e -- reading-tables
import { expect, test } from '@playwright/test';
import { apiAs, demoClass, signIn } from '../helpers.js';

/** The lesson in the demo class that holds a table wider than a phone. */
async function readingWithATable() {
  const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5173';
  const api = await apiAs('teacher', baseURL);
  const cls = await demoClass(api);
  const modules = await api.get(`/classes/${cls.id}/modules`);
  const module = modules.find((item) => item.title.includes('Introduction to Computers'));
  expect(module, 'the demo class includes its first reading module').toBeTruthy();
  const book = await api.get(`/modules/${module.id}/book`);
  const chapter = book.chapters.find((item) => (item.contentHtml ?? '').includes('<table'));
  expect(chapter, 'the first reading module holds a table').toBeTruthy();
  return { api, cls, module, chapter };
}

/**
 * Drag a finger across a point, the way a student swipes a table sideways. Touch is dispatched at
 * the protocol level because Playwright's mouse cannot express a touch drag with a real direction.
 */
async function swipe(page, { x, y, dx, steps = 12 }) {
  const client = await page.context().newCDPSession(page);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let step = 1; step <= steps; step += 1) {
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (dx * step) / steps, y }] });
    await page.waitForTimeout(12);
  }
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(400);
  await client.detach().catch(() => {});
}

async function openReading(page, cls, module, chapter, prefs) {
  await page.addInitScript((value) => localStorage.setItem('discenda.readerPrefs', JSON.stringify(value)), prefs);
  await signIn(page, 'teacher');
  await page.goto(`/classes/${cls.id}/modules/${module.id}?view=book&chapter=${chapter.id}`);
  await expect(page.locator('[data-book-reader]')).toBeVisible();
  await expect(page.locator('.rich-table-scroll').first()).toBeAttached();
  await page.waitForTimeout(900); // the book measures its pages (and their tables) on the next frames
}

/** Every table's state, measured the way the reader experiences it. */
function tableReport(page) {
  return page.evaluate(() => [...document.querySelectorAll('.rich-table-scroll')].map((wrapper) => {
    const table = wrapper.querySelector('table');
    const box = wrapper.getBoundingClientRect();
    const wide = wrapper.classList.contains('book-table-wide');
    const fitted = wrapper.classList.contains('book-table-fits');
    return {
      wide,
      fitted,
      overflowX: getComputedStyle(wrapper).overflowX,
      // How much table the reader cannot see without scrolling.
      hiddenBy: Math.round(Math.max(0, table.getBoundingClientRect().right - box.right)),
      canScroll: wrapper.scrollWidth > wrapper.clientWidth + 1,
      // A scroll region has to be one for everybody: reachable by swipe and by keyboard, and named.
      role: wrapper.getAttribute('role'),
      tabIndex: wrapper.getAttribute('tabindex'),
      label: wrapper.getAttribute('aria-label'),
      width: Math.round(box.width),
    };
  }));
}

test.describe('reading tables on a phone', () => {
  test.use({ viewport: { width: 393, height: 727 }, hasTouch: true, isMobile: true });

  for (const focus of [false, true]) {
    test(`a wide table in single-page ${focus ? 'immersive ' : ''}reading can be swiped to its last column`, async ({ page }) => {
      const { api, cls, module, chapter } = await readingWithATable();
      try {
        await openReading(page, cls, module, chapter, { font: 'serif', size: 'md', focus, layout: 'single' });
        const [report] = await tableReport(page);
        // Whatever the reader decided, it must not leave columns it cannot show or scroll to.
        if (report.canScroll) {
          expect(report.overflowX, 'a table with more columns than fit is a scroll region').toBe('auto');
          expect(report.role).toBe('region');
          expect(report.tabIndex).toBe('0');
          expect(report.label).toMatch(/^Scrollable table/);
        } else {
          expect(report.hiddenBy, 'a table that is not scrollable must show all of its columns').toBeLessThanOrEqual(1);
        }

        if (!report.canScroll) return;
        const wrapper = page.locator('.rich-table-scroll').first();
        await wrapper.scrollIntoViewIfNeeded();
        await page.waitForTimeout(300);
        const box = await wrapper.boundingBox();
        const before = await wrapper.evaluate((el) => ({ left: el.scrollLeft, pageY: window.scrollY }));
        // A thumb drags from the right of the table towards its left, drifting slightly, as thumbs do.
        await swipe(page, { x: box.x + box.width - 30, y: box.y + Math.min(box.height / 2, 40), dx: -(box.width - 60) });
        const after = await wrapper.evaluate((el) => ({ left: el.scrollLeft, pageY: window.scrollY }));

        expect(after.left, 'the table scrolled sideways under the finger').toBeGreaterThan(before.left + 20);
        expect(Math.abs(after.pageY - before.pageY), 'the page did not move under a sideways drag').toBeLessThanOrEqual(4);

        // And it keeps going: a student who swipes again reaches the last column, so nothing is
        // stranded off the end of the table.
        for (let attempt = 0; attempt < 6; attempt += 1) {
          const atEnd = await wrapper.evaluate((el) => el.scrollLeft + el.clientWidth >= el.scrollWidth - 2);
          if (atEnd) break;
          await swipe(page, { x: box.x + box.width - 30, y: box.y + Math.min(box.height / 2, 40), dx: -(box.width - 60) });
        }
        const reachedEnd = await wrapper.evaluate((el) => el.scrollLeft + el.clientWidth >= el.scrollWidth - 2);
        expect(reachedEnd, 'the far edge of the table can be reached').toBe(true);
      } finally {
        await api.dispose();
      }
    });
  }

  test('a table that fits is left alone, with no scroll region and nothing cut off', async ({ page }) => {
    const { api, cls, module, chapter } = await readingWithATable();
    try {
      // The wider phone: the same table fits with readable columns, so it must not become a scroller.
      await page.setViewportSize({ width: 480, height: 900 });
      await openReading(page, cls, module, chapter, { font: 'serif', size: 'md', focus: false, layout: 'single' });
      const [report] = await tableReport(page);
      expect(report.fitted).toBe(true);
      expect(report.hiddenBy).toBeLessThanOrEqual(1);
      expect(report.canScroll).toBe(false);
      expect(report.role).toBeNull();
      expect(report.tabIndex).toBeNull();
      expect(report.overflowX).toBe('hidden');
    } finally {
      await api.dispose();
    }
  });

  test('the text size setting never buys a table narrower columns', async ({ page }) => {
    const { api, cls, module, chapter } = await readingWithATable();
    try {
      // Small text scales the reader down. The words do not get shorter, so a table that needed to
      // scroll at the default size must not be squeezed into columns half the readable width instead.
      await openReading(page, cls, module, chapter, { font: 'serif', size: 'sm', focus: false, layout: 'single' });
      const [report] = await tableReport(page);
      const narrowest = await page.locator('.rich-table-scroll th, .rich-table-scroll td').first().evaluate((cell) => cell.getBoundingClientRect().width);
      if (report.canScroll) {
        expect(report.overflowX).toBe('auto');
        expect(report.role).toBe('region');
      }
      // Either way: every column is wide enough to hold a word, and none is out of reach.
      expect(Math.round(narrowest), 'columns stay readable at the smallest text size').toBeGreaterThanOrEqual(110);
      if (!report.canScroll) expect(report.hiddenBy).toBeLessThanOrEqual(1);
    } finally {
      await api.dispose();
    }
  });

  test('a swipe on the text still turns the page, beside a table that takes the sideways gesture', async ({ page }) => {
    const { api, cls, module, chapter } = await readingWithATable();
    try {
      await openReading(page, cls, module, chapter, { font: 'serif', size: 'md', focus: true, layout: 'single' });
      const flow = page.locator('[data-testid="book-page-flow"]');
      // Swipe leftwards over plain text, away from the table.
      const box = await flow.boundingBox();
      await swipe(page, { x: box.x + box.width - 40, y: box.y + 60, dx: -(box.width - 100) });
      await expect(page).toHaveURL(/[?&]page=/, { timeout: 5000 });
    } finally {
      await api.dispose();
    }
  });
});
