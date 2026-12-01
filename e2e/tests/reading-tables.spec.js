// Reading a lesson on a phone: a table that does not fit must be reachable.
//
// A phone reads a module in the Chapter view (see canReadAsBook in ModuleView: the paginated book
// needs room for a page, which a phone does not have once the app's header, tab bar and bottom
// navigation are on screen). So the table here lives in a lesson that scrolls normally, and the
// rule is the same one the book follows: a table the reader cannot see the end of must be a scroll
// region, with nothing stranded off the edge and no way to be mistaken for a page turn.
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
  await page.goto(`/classes/${cls.id}/modules/${module.id}?lesson=${chapter.id}`);
  await expect(page.locator('[data-lesson-reader]')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.rich-table-scroll').first()).toBeAttached();
  await page.waitForTimeout(600);
}

/** Every table's state, measured the way the reader experiences it. */
function tableReport(page) {
  return page.evaluate(() => [...document.querySelectorAll('.rich-table-scroll')].map((wrapper) => {
    const table = wrapper.querySelector('table');
    const box = wrapper.getBoundingClientRect();
    return {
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

  test('a wide table can be swiped to its last column', async ({ page }) => {
    const { api, cls, module, chapter } = await readingWithATable();
    try {
      await openReading(page, cls, module, chapter, { font: 'serif', size: 'md', focus: false, layout: 'single' });
      const [report] = await tableReport(page);
      // Whatever the reader decided, it must not leave columns it cannot show or scroll to.
      if (report.canScroll) {
        expect(report.role, 'a scrollable table is a region').toBe('region');
        expect(report.tabIndex, 'a scrollable table can be focused from the keyboard').toBe('0');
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

  test('a table that fits the page is left uncut, with nothing hidden past its edge', async ({ page }) => {
    const { api, cls, module, chapter } = await readingWithATable();
    try {
      // The widest phone-shaped page the reader is given: the same table fits with readable columns.
      await page.setViewportSize({ width: 768, height: 1024 });
      await openReading(page, cls, module, chapter, { font: 'serif', size: 'md', focus: false, layout: 'single' });
      const [report] = await tableReport(page);
      expect(report.canScroll, 'nothing has to be swiped to read the whole table').toBe(false);
      expect(report.hiddenBy, 'every column of the table is inside the page').toBeLessThanOrEqual(1);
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
        expect(report.role).toBe('region');
      }
      // Either way: every column is wide enough to hold a word, and none is out of reach.
      expect(Math.round(narrowest), 'columns stay readable at the smallest text size').toBeGreaterThanOrEqual(110);
      if (!report.canScroll) expect(report.hiddenBy).toBeLessThanOrEqual(1);
    } finally {
      await api.dispose();
    }
  });

  test('the lesson never slides sideways, however many chapters are opened', async ({ page }) => {
    const { api, cls, module, chapter } = await readingWithATable();
    try {
      // What a student does: read a chapter, open the next from the contents, scroll, open another.
      // Nothing on the way may push the lesson off the screen — that is a reader losing the page.
      const book = await api.get(`/modules/${module.id}/book`);
      await openReading(page, cls, module, chapter, { font: 'serif', size: 'md', focus: false, layout: 'single' });
      expect(await page.locator('[data-book-reader]').count(), 'a phone is not offered the paginated book').toBe(0);

      for (const next of book.chapters) {
        await page.goto(`/classes/${cls.id}/modules/${module.id}?lesson=${next.id}`);
        await expect(page.locator('[data-lesson-reader]')).toBeVisible({ timeout: 15_000 });
        await page.mouse.wheel(0, 700);
        await page.waitForTimeout(200);
        const state = await page.evaluate(() => {
          const reader = document.querySelector('[data-lesson-reader]');
          const box = reader.getBoundingClientRect();
          return {
            scrollX: window.scrollX,
            documentWidth: document.documentElement.scrollWidth,
            viewportWidth: window.innerWidth,
            readerLeft: Math.round(box.left),
            readerRight: Math.round(box.right),
          };
        });
        expect(state.scrollX, `the window did not scroll sideways reading “${next.title}”`).toBe(0);
        expect(state.documentWidth, 'the page is not wider than the screen').toBeLessThanOrEqual(state.viewportWidth);
        expect(state.readerLeft, 'the lesson starts at the left of the screen').toBeGreaterThanOrEqual(0);
        expect(state.readerRight, 'the lesson ends inside the screen').toBeLessThanOrEqual(state.viewportWidth);
      }
    } finally {
      await api.dispose();
    }
  });
});
