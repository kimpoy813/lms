import { expect, test } from '@playwright/test';
import { apiAs, demoClass, signIn } from '../helpers.js';

const PAGE_TEXT = 'A well-designed reading sequence explains each idea clearly, connects it to the next concept, and gives learners enough context to apply it. '.repeat(3);
const WIDE_CELL = 'InterdepartmentalInformationAssuranceControl '.repeat(4);
const REPORTED_SUMMARY_TEXT = 'Every learner should understand how a careful security decision works, connect it to an appropriate control, and apply the result responsibly to information systems. '.repeat(3);
const REPORTED_SUMMARY_OBJECTIVES = [
  'I can recommend appropriate administrative, technical, and physical controls.',
  'I can distinguish authentication from authorization and explain least privilege.',
  'I can explain how defense in depth supports information protection.',
  'I can identify basic secure coding and database management practices.',
  'I can explain why backup verification, monitoring, and recovery planning contribute to information assurance.',
  'I can incorporate security and privacy considerations into a computer science capstone project.',
  'I can demonstrate responsible and ethical behavior when handling information and performing security-related activities.',
];
const REPORTED_SUMMARY_END = `<ul>${REPORTED_SUMMARY_OBJECTIVES.map((objective) => `<li>${objective}</li>`).join('')}</ul><h3>Final Learning Reflection</h3><p>Reflect on a software application that you have developed or frequently use. Identify the information it processes, explain how the CIA triad applies to it, discuss its potential security risks, and recommend improvements that would make it more trustworthy. Consider how your responsibilities as a computer science professional extend beyond delivering functional software.</p>`;

// The visible objectives/reflection come from the supplied screenshot; repeated notes only place
// that excerpt at the reported 155–156 spread because the complete module export is unavailable here.
function reportedSummaryFixtureContent(chapterNumber, paragraphCount) {
  const paragraphs = Array.from({ length: paragraphCount }, (_, index) => (
    `<p><strong>Security note ${chapterNumber}-${index + 1}.</strong> ${REPORTED_SUMMARY_TEXT}</p>`
  )).join('');
  return `${paragraphs}${chapterNumber === 9 ? REPORTED_SUMMARY_END : ''}`;
}

function longChapterContent(chapterNumber) {
  const paragraphs = Array.from({ length: 22 }, (_, index) => (
    `<p><strong>Reading note ${index + 1}.</strong> Chapter ${chapterNumber} explores a practical security decision. ${PAGE_TEXT}</p>`
  )).join('');
  // One column more than a page column can hold at the readable minimum cell width, so this table
  // must scroll rather than be crushed (see fitBookTables in ModuleView).
  const HEADINGS = ['Control area', 'Example', 'Purpose', 'Review cadence', 'Owner', 'Evidence', 'Last audited', 'Notes'];
  const table = chapterNumber === 9
    ? `<table><caption>Security control reference</caption><thead><tr>${HEADINGS.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody><tr>${HEADINGS.map(() => `<td>${WIDE_CELL}</td>`).join('')}</tr></tbody></table>`
    : '';
  return `<h3>Chapter ${chapterNumber} overview</h3>${table}${paragraphs}`;
}

async function visibleSpreadHasTextInBothPages(page) {
  return page.locator('[data-testid="book-page-flow"]').evaluate((flow) => {
    const box = flow.getBoundingClientRect();
    const center = box.left + box.width / 2;
    let left = false;
    let right = false;
    const walker = document.createTreeWalker(flow, NodeFilter.SHOW_TEXT);

    while (walker.nextNode() && !(left && right)) {
      const node = walker.currentNode;
      if (!node.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (rect.width < 2 || rect.height < 2
          || rect.bottom <= box.top + 2 || rect.top >= box.bottom - 2
          || rect.right <= box.left + 4 || rect.left >= box.right - 4) continue;
        const textCenter = (rect.left + rect.right) / 2;
        if (textCenter < center - 8) left = true;
        if (textCenter > center + 8) right = true;
        if (left && right) break;
      }
      range.detach?.();
    }
    return { left, right };
  });
}

async function visibleTextOnSpreadSide(page, text, side) {
  return page.locator('[data-testid="book-page-flow"]').evaluate((flow, { needle, targetSide }) => {
    const box = flow.getBoundingClientRect();
    const middle = box.left + box.width / 2;
    const walker = document.createTreeWalker(flow, NodeFilter.SHOW_TEXT);

    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.textContent?.includes(needle)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const visibleOnSide = [...range.getClientRects()].some((rect) => {
        if (rect.width < 2 || rect.height < 2
          || rect.bottom <= box.top + 2 || rect.top >= box.bottom - 2
          || rect.right <= box.left + 4 || rect.left >= box.right - 4) return false;
        const center = (rect.left + rect.right) / 2;
        return targetSide === 'left' ? center < middle - 8 : center > middle + 8;
      });
      range.detach?.();
      if (visibleOnSide) return true;
    }
    return false;
  }, { needle: text, targetSide: side });
}

test('two-page book spreads fill both sides, wrap tables, and keep settings out of the text', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page, 'teacher');

  const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5173';
  const api = await apiAs('teacher', baseURL);
  try {
    const cls = await demoClass(api);
    const modules = await api.get(`/classes/${cls.id}/modules`);
    const demoModule = modules.find((module) => module.title.includes('Introduction to Computers'));
    expect(demoModule, 'the demo class includes its first reading module').toBeTruthy();

    const [moduleSummary, book] = await Promise.all([
      api.get(`/modules/${demoModule.id}`),
      api.get(`/modules/${demoModule.id}/book`),
    ]);
    const baseChapter = book.chapters[0];
    const chapters = Array.from({ length: 10 }, (_, index) => {
      const chapterNumber = index + 1;
      return {
        ...baseChapter,
        id: `reader-qa-chapter-${chapterNumber}`,
        moduleId: demoModule.id,
        title: `Reader QA chapter ${chapterNumber}`,
        chapterNumber,
        kind: 'LESSON',
        status: 'PUBLISHED',
        estimatedMinutes: 6,
        objectives: [],
        contentHtml: longChapterContent(chapterNumber),
        resources: [],
        visual: null,
        selfCheck: null,
        completed: false,
        bookmarked: false,
        locked: false,
        lockedReason: null,
      };
    });
    const fixtureSummary = {
      ...moduleSummary,
      title: 'Two-page pagination regression fixture',
      description: 'Long chapters used to verify book spread flow.',
      status: 'PUBLISHED',
      locked: false,
      lessonCount: chapters.length,
      lessons: chapters.map((chapter, index) => ({ ...chapter, position: index })),
      objectives: [],
      resources: [],
    };
    const fixtureBook = {
      ...book,
      ...fixtureSummary,
      chapters,
      totalEstimatedMinutes: chapters.length * 6,
    };

    await page.route(`**/api/modules/${demoModule.id}`, (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: fixtureSummary }),
    }));
    await page.route(`**/api/modules/${demoModule.id}/book`, (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: fixtureBook }),
    }));

    await page.addInitScript(() => localStorage.setItem('discenda.readerPrefs', JSON.stringify({
      font: 'serif', size: 'md', focus: true, layout: 'two',
    })));
    await page.goto(`/classes/${cls.id}/modules/${demoModule.id}?view=book&chapter=${chapters[8].id}`);

    const reader = page.locator('[data-book-reader]');
    const spread = page.locator('[data-testid="book-page-spread"]');
    const toolbar = page.getByTestId('book-immersive-toolbar');
    await expect(reader).toBeVisible();
    await expect(reader).toHaveAttribute('data-reader-layout', 'two');
    await expect(spread).toHaveAttribute('data-page-count', '2');
    await expect(toolbar).toBeVisible();
    await expect(page.locator(`#chapter-${chapters[8].id}`)).toHaveAttribute('aria-hidden', 'false');
    await expect.poll(() => visibleSpreadHasTextInBothPages(page)).toEqual({ left: true, right: true });

    // The settings button does not move when the panel opens: it keeps its place in the header and
    // the panel grows underneath it.
    const settingsToggle = page.getByTestId('book-reader-settings-toggle');
    const before = await settingsToggle.boundingBox();
    await settingsToggle.click();
    const after = await settingsToggle.boundingBox();
    expect(after.x).toBeCloseTo(before.x, 0);
    expect(after.y).toBeCloseTo(before.y, 0);
    const settingsPanel = page.getByTestId('book-reader-settings-panel');
    await expect(settingsPanel).toBeVisible();
    const settingsDoNotCoverPages = await page.evaluate(() => {
      const panel = document.querySelector('.book-reader-settings-panel').getBoundingClientRect();
      const spreadRect = document.querySelector('[data-testid="book-page-spread"]').getBoundingClientRect();
      return panel.bottom <= spreadRect.top + 1;
    });
    expect(settingsDoNotCoverPages).toBe(true);
    // Opening the settings must not swallow the page it belongs to: in immersive reading it costs a
    // line or two of the reader, not half of it.
    const settingsCost = await page.evaluate(() => {
      const panel = document.querySelector('.book-reader-settings-panel').getBoundingClientRect();
      const spreadRect = document.querySelector('[data-testid="book-page-spread"]').getBoundingClientRect();
      return { added: panel.bottom - spreadRect.top, viewport: window.innerHeight };
    });
    expect(settingsCost.added).toBeLessThan(settingsCost.viewport * 0.3);

    // A table wider than a page column must scroll on a laptop, even in a two-page spread: it used to
    // be crushed to the page width with its overflow hidden, so wide columns were unreadable and
    // could not be reached at all.
    const table = page.locator(`#chapter-${chapters[8].id} .rich-table-scroll`);
    await expect.poll(() => table.getAttribute('data-scrollable')).toBe('true');
    const tableMetrics = await table.evaluate((wrapper) => {
      const element = wrapper.querySelector('table');
      const scrollBefore = wrapper.scrollLeft;
      wrapper.scrollLeft = wrapper.scrollWidth;
      const reachedEnd = wrapper.scrollLeft;
      wrapper.scrollLeft = scrollBefore;
      return {
        overflowX: getComputedStyle(wrapper).overflowX,
        role: wrapper.getAttribute('role'),
        tabIndex: wrapper.getAttribute('tabindex'),
        ariaLabel: wrapper.getAttribute('aria-label'),
        wrapperWidth: wrapper.clientWidth,
        tableScrollWidth: wrapper.scrollWidth,
        tableWidth: Math.round(element.getBoundingClientRect().width),
        didScroll: reachedEnd > scrollBefore,
      };
    });
    expect(tableMetrics.overflowX).toBe('auto');
    expect(tableMetrics.role).toBe('region');
    expect(tableMetrics.tabIndex).toBe('0');
    expect(tableMetrics.ariaLabel).toBe('Scrollable table: Security control reference');
    // There is genuinely more table than page, and the rest of it can be reached.
    expect(tableMetrics.tableScrollWidth).toBeGreaterThan(tableMetrics.wrapperWidth + 1);
    expect(tableMetrics.didScroll).toBe(true);

    // The chapter menu still lands the reader inside a chapter that is on screen. (Only that its
    // heading is visible is asserted: how much of a spread a chapter fills depends on the words, and
    // a wide table legitimately changes where a later chapter starts.)
    await settingsPanel.locator('select[aria-label="Jump to chapter"]').selectOption(chapters[9].id);
    await expect(page.locator(`#chapter-${chapters[9].id}`)).toHaveAttribute('aria-hidden', 'false');
    await expect
      .poll(() => page.evaluate((id) => {
        const flow = document.querySelector('[data-testid="book-page-flow"]');
        const heading = document.querySelector(`#chapter-${id} h2`);
        if (!flow || !heading) return false;
        const box = flow.getBoundingClientRect();
        const rect = heading.getBoundingClientRect();
        return rect.width > 2 && rect.height > 2
          && rect.bottom > box.top && rect.top < box.bottom
          && rect.right > box.left && rect.left < box.right;
      }, chapters[9].id), { timeout: 10_000 })
      .toBe(true);
  } finally {
    await api.dispose();
  }
});

test('keeps the initial two-page module-cover spread populated', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1228, height: 690 });
  await signIn(page, 'teacher');

  const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5173';
  const api = await apiAs('teacher', baseURL);
  try {
    const cls = await demoClass(api);
    const modules = await api.get(`/classes/${cls.id}/modules`);
    const demoModule = modules.find((module) => module.title.includes('Introduction to Computers'));
    expect(demoModule, 'the demo class includes its first reading module').toBeTruthy();

    const [moduleSummary, book] = await Promise.all([
      api.get(`/modules/${demoModule.id}`),
      api.get(`/modules/${demoModule.id}/book`),
    ]);
    const chapters = Array.from({ length: 10 }, (_, index) => ({
      ...book.chapters[0],
      id: `cover-spread-chapter-${index + 1}`,
      moduleId: demoModule.id,
      title: `Security chapter ${index + 1}`,
      chapterNumber: index + 1,
      kind: 'LESSON',
      status: 'DRAFT',
      estimatedMinutes: 48,
      objectives: [],
      contentHtml: `<h3>Chapter ${index + 1}</h3><p>${PAGE_TEXT.repeat(10)}</p>`,
      resources: [],
      visual: null,
      selfCheck: null,
      completed: false,
      bookmarked: false,
      locked: false,
      lockedReason: null,
    }));
    let fixtureSummary = {
      ...moduleSummary,
      title: 'Module 1: Introduction to Information Assurance and Security',
      description: 'A concise module overview for the opening spread.',
      status: 'DRAFT',
      locked: false,
      lessonCount: chapters.length,
      lessons: chapters.map((chapter, index) => ({ ...chapter, position: index })),
      objectives: [],
      resources: [],
    };
    let fixtureBook = { ...book, ...fixtureSummary, chapters, totalEstimatedMinutes: 480 };
    await page.route(`**/api/modules/${demoModule.id}`, (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: fixtureSummary }),
    }));
    await page.route(`**/api/modules/${demoModule.id}/book`, (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: fixtureBook }),
    }));
    await page.addInitScript(() => localStorage.setItem('discenda.readerPrefs', JSON.stringify({
      font: 'serif', size: 'md', focus: true, layout: 'two',
    })));

    await page.goto(`/classes/${cls.id}/modules/${demoModule.id}?view=book`);
    const spread = page.locator('[data-testid="book-page-spread"]');
    const navigation = page.getByRole('navigation', { name: 'Book page navigation' });
    await expect(page.locator('[data-book-reader]')).toHaveAttribute('data-reader-layout', 'two');
    await expect(navigation).toContainText('Module cover');
    await expect(navigation).toContainText('Pages 1–2 of');
    await expect.poll(() => visibleSpreadHasTextInBothPages(page)).toEqual({ left: true, right: true });
    await expect.poll(() => visibleTextOnSpreadSide(page, 'Chapters in this module', 'right')).toBe(true);

    // Match the cover copy visible in the user report as well: a long summary should continue
    // across the spread instead of leaving the facing page empty.
    fixtureSummary = {
      ...fixtureSummary,
      description: 'In an increasingly interconnected world, information has become one of the most valuable assets of individuals, organizations, and governments. However, the technologies that make information easier to collect, process, store, and exchange also expose it to numerous threats, including unauthorized access, data manipulation, system disruption, and cyberattacks. This module introduces the fundamental principles of Information Assurance and Security, emphasizing the confidentiality, integrity, and availability of information, the nature of common security threats, and the strategies used to protect computing environments. Through practical examples, realistic scenarios, and analytical activities, students will develop a security-oriented mindset that they can apply to software development, database management, networking, research, and professional computing practice. The module is designed for approximately 480 minutes or eight hours of structured learning, combining foundational concepts with applied activities and practical review.',
    };
    fixtureBook = { ...fixtureBook, ...fixtureSummary };
    await page.reload();
    await expect(spread).toHaveAttribute('data-page-count', '2');
    await expect.poll(() => visibleSpreadHasTextInBothPages(page)).toEqual({ left: true, right: true });
    await expect.poll(() => visibleTextOnSpreadSide(page, 'develop a security-oriented mindset', 'right')).toBe(true);
  } finally {
    await api.dispose();
  }
});

test('keeps long chapter text flowing across both pages of a two-page spread', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1228, height: 690 });
  await signIn(page, 'teacher');

  const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5173';
  const api = await apiAs('teacher', baseURL);
  try {
    const cls = await demoClass(api);
    const modules = await api.get(`/classes/${cls.id}/modules`);
    const demoModule = modules.find((module) => module.title.includes('Introduction to Computers'));
    expect(demoModule, 'the demo class includes its first reading module').toBeTruthy();
    const [moduleSummary, book] = await Promise.all([
      api.get(`/modules/${demoModule.id}`),
      api.get(`/modules/${demoModule.id}/book`),
    ]);
    const chapters = Array.from({ length: 10 }, (_, index) => {
      const chapterNumber = index + 1;
      const paragraphs = Array.from({ length: 48 }, (_, paragraphIndex) => (
        `<p><strong>Reading section ${paragraphIndex + 1}.</strong> Chapter ${chapterNumber} continuity marker. ${PAGE_TEXT}</p>`
      )).join('');
      return {
        ...book.chapters[0],
        id: `continuous-reader-chapter-${chapterNumber}`,
        moduleId: demoModule.id,
        title: `Continuous reading chapter ${chapterNumber}`,
        chapterNumber,
        kind: 'LESSON',
        status: 'PUBLISHED',
        estimatedMinutes: 48,
        objectives: [],
        contentHtml: `<h3>Chapter ${chapterNumber} overview</h3>${paragraphs}`,
        resources: [],
        visual: null,
        selfCheck: null,
        completed: false,
        bookmarked: false,
        locked: false,
        lockedReason: null,
      };
    });
    const fixtureSummary = {
      ...moduleSummary,
      title: 'Two-page continuity regression fixture',
      description: 'Long chapter text should continue across physical page columns.',
      status: 'PUBLISHED',
      locked: false,
      lessonCount: chapters.length,
      lessons: chapters.map((chapter, index) => ({ ...chapter, position: index })),
      objectives: [],
      resources: [],
    };
    const fixtureBook = { ...book, ...fixtureSummary, chapters, totalEstimatedMinutes: 480 };
    await page.route(`**/api/modules/${demoModule.id}`, (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: fixtureSummary }),
    }));
    await page.route(`**/api/modules/${demoModule.id}/book`, (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: fixtureBook }),
    }));
    await page.addInitScript(() => localStorage.setItem('discenda.readerPrefs', JSON.stringify({
      font: 'serif', size: 'md', focus: true, layout: 'two',
    })));

    await page.goto(`/classes/${cls.id}/modules/${demoModule.id}?view=book&chapter=${chapters[0].id}&page=3`);
    const spread = page.locator('[data-testid="book-page-spread"]');
    const navigation = page.getByRole('navigation', { name: 'Book page navigation' });
    await expect(page.locator('[data-book-reader]')).toHaveAttribute('data-reader-layout', 'two');
    await expect(spread).toHaveAttribute('data-page-count', '2');
    await expect(navigation).toContainText('Continuous reading chapter 1 (continued)');
    await expect.poll(() => visibleTextOnSpreadSide(page, 'Chapter 1 continuity marker', 'left')).toBe(true);
    await expect.poll(() => visibleTextOnSpreadSide(page, 'Chapter 1 continuity marker', 'right')).toBe(true);
  } finally {
    await api.dispose();
  }
});

// The page numbers below follow the book's own pagination. PR #77 took the Study Coach out of the
// column flow (it is now one module-level panel at the end of the book, not one panel per chapter),
// which shortened the book from 165 pages to 158: chapter 9's objectives and reflection now land on
// pages 149–150. The assertions that matter — both pages of the spread carrying text, and the
// reported objectives and reflection being the visible content — are unchanged.
test('keeps the screenshot-derived chapter 9 spread populated at the reported two-page boundary', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page, 'teacher');

  const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5173';
  const api = await apiAs('teacher', baseURL);
  try {
    const cls = await demoClass(api);
    const modules = await api.get(`/classes/${cls.id}/modules`);
    const demoModule = modules.find((module) => module.title.includes('Introduction to Computers'));
    expect(demoModule, 'the demo class includes its first reading module').toBeTruthy();

    const [moduleSummary, book] = await Promise.all([
      api.get(`/modules/${demoModule.id}`),
      api.get(`/modules/${demoModule.id}/book`),
    ]);
    const paragraphCounts = [45, 45, 45, 45, 45, 45, 49, 49, 131, 27];
    const chapters = paragraphCounts.map((paragraphCount, index) => {
      const chapterNumber = index + 1;
      return {
        ...book.chapters[0],
        id: `reported-summary-chapter-${chapterNumber}`,
        moduleId: demoModule.id,
        title: chapterNumber === 9
          ? 'Module Summary: Building a Security-Oriented Computing Mindset'
          : `Reader QA chapter ${chapterNumber}`,
        chapterNumber,
        kind: 'LESSON',
        status: 'PUBLISHED',
        estimatedMinutes: 6,
        objectives: [],
        contentHtml: reportedSummaryFixtureContent(chapterNumber, paragraphCount),
        resources: [],
        visual: null,
        selfCheck: null,
        completed: false,
        bookmarked: false,
        locked: false,
        lockedReason: null,
      };
    });
    const fixtureSummary = {
      ...moduleSummary,
      title: 'Module 1: Introduction to Information Assurance and Security',
      description: 'Screenshot-derived content at the reported two-page boundary.',
      status: 'PUBLISHED',
      locked: false,
      lessonCount: chapters.length,
      lessons: chapters.map((chapter, index) => ({ ...chapter, position: index })),
      objectives: [],
      resources: [],
    };
    const fixtureBook = {
      ...book,
      ...fixtureSummary,
      chapters,
      totalEstimatedMinutes: chapters.length * 6,
    };

    await page.route(`**/api/modules/${demoModule.id}`, (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: fixtureSummary }),
    }));
    await page.route(`**/api/modules/${demoModule.id}/book`, (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: fixtureBook }),
    }));

    await page.addInitScript(() => localStorage.setItem('discenda.readerPrefs', JSON.stringify({
      font: 'serif', size: 'md', focus: true, layout: 'two',
    })));
    await page.goto(`/classes/${cls.id}/modules/${demoModule.id}?view=book&chapter=${chapters[8].id}&page=39`);

    const reader = page.locator('[data-book-reader]');
    const spread = page.locator('[data-testid="book-page-spread"]');
    const navigation = page.getByRole('navigation', { name: 'Book page navigation' });
    await expect(reader).toBeVisible();
    await expect(reader).toHaveAttribute('data-reader-layout', 'two');
    await expect(spread).toHaveAttribute('data-page-count', '2');
    await expect(spread).toHaveAttribute('data-total-pages', '158');
    await expect(navigation).toContainText('Chapter 9 of 10: Module Summary: Building a Security-Oriented Computing Mindset (continued)');
    await expect(navigation).toContainText('Pages 149–150 of 158');
    await expect.poll(() => visibleSpreadHasTextInBothPages(page)).toEqual({ left: true, right: true });
    await expect.poll(() => visibleTextOnSpreadSide(page, 'Final Learning Reflection', 'left')).toBe(true);
    await expect.poll(() => visibleTextOnSpreadSide(page, 'Security note 10-1.', 'right')).toBe(true);
  } finally {
    await api.dispose();
  }
});

// A scaled Windows display or a page zoom lays the reader out at a fractional width (837.89px, not
// 838px). `clientWidth` rounds that up, so a column width taken from it no longer fits twice besides
// the gap: the browser then draws one column and the right page of every spread stays empty.
test('keeps both pages of a spread filled at a fractional reader width', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page, 'teacher');

  const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5173';
  const api = await apiAs('teacher', baseURL);
  try {
    const cls = await demoClass(api);
    const modules = await api.get(`/classes/${cls.id}/modules`);
    const demoModule = modules.find((module) => module.title.includes('Introduction to Computers'));
    expect(demoModule, 'the demo class includes its first reading module').toBeTruthy();
    const book = await api.get(`/modules/${demoModule.id}/book`);

    const chapters = Array.from({ length: 4 }, (_, index) => {
      const chapterNumber = index + 1;
      const paragraphs = Array.from({ length: 14 }, (_, paragraphIndex) => (
        `<p><strong>Reading note ${paragraphIndex + 1}.</strong> Chapter ${chapterNumber} continues the spread. ${PAGE_TEXT}</p>`
      )).join('');
      return {
        ...book.chapters[0],
        id: `fractional-reader-chapter-${chapterNumber}`,
        moduleId: demoModule.id,
        title: `Fractional reader chapter ${chapterNumber}`,
        chapterNumber,
        kind: 'LESSON',
        status: 'PUBLISHED',
        estimatedMinutes: 6,
        objectives: [],
        contentHtml: `<h3>Chapter ${chapterNumber} overview</h3>${paragraphs}`,
        resources: [],
        visual: null,
        selfCheck: null,
        completed: false,
        bookmarked: false,
        locked: false,
        lockedReason: null,
      };
    });
    const fixtureSummary = {
      ...demoModule,
      title: 'Fractional reader fixture',
      description: 'Chapter text should fill both pages of every spread.',
      status: 'PUBLISHED',
      locked: false,
      lessonCount: chapters.length,
      lessons: chapters.map((chapter, index) => ({ ...chapter, position: index })),
      objectives: [],
      resources: [],
    };
    const fixtureBook = { ...book, ...fixtureSummary, chapters, totalEstimatedMinutes: 24 };
    await page.route(`**/api/modules/${demoModule.id}`, (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: fixtureSummary }),
    }));
    await page.route(`**/api/modules/${demoModule.id}/book`, (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: fixtureBook }),
    }));

    await page.addInitScript(() => localStorage.setItem('discenda.readerPrefs', JSON.stringify({
      font: 'serif', size: 'md', focus: false, layout: 'two',
    })));
    await page.goto(`/classes/${cls.id}/modules/${demoModule.id}?view=book&chapter=${chapters[0].id}`);

    const reader = page.locator('[data-book-reader]');
    const spread = page.locator('[data-testid="book-page-spread"]');
    const flow = page.locator('[data-testid="book-page-flow"]');
    await expect(reader).toHaveAttribute('data-reader-layout', 'two');
    await expect(spread).toHaveAttribute('data-page-count', '2');

    // Widths that leave a fraction of a pixel, as a scaled display or a page zoom does.
    for (const width of [837.9, 836.9, 823.5, 899.35]) {
      await spread.evaluate((element, nextWidth) => { element.style.width = `${nextWidth}px`; }, width);
      await expect.poll(async () => (await visibleSpreadHasTextInBothPages(page))).toEqual({ left: true, right: true });
      const columns = await flow.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        const columnWidth = Number.parseFloat(element.style.columnWidth);
        const gap = Number.parseFloat(element.style.columnGap);
        const offsets = new Set();
        for (const article of element.querySelectorAll('[data-book-page]')) {
          const rect = article.getBoundingClientRect();
          if (rect.width > 0) offsets.add(Math.round((rect.left - bounds.left) / (columnWidth + gap)));
        }
        return { count: offsets.size, columnWidth, gap, width: bounds.width };
      });
      expect(columns.count, `a ${width}px reader must keep two columns (${JSON.stringify(columns)})`).toBeGreaterThanOrEqual(2);
      expect(columns.columnWidth * 2 + columns.gap).toBeLessThanOrEqual(columns.width + 0.01);
    }

    // Turning pages still moves one spread at a time at a fractional width.
    await spread.evaluate((element) => { element.style.width = '837.9px'; });
    const navigation = page.getByRole('navigation', { name: 'Book page navigation' }).first();
    const before = await navigation.textContent();
    await page.locator('[data-book-reader]').press('ArrowRight');
    await expect.poll(() => navigation.textContent()).not.toBe(before);
    await expect.poll(() => visibleSpreadHasTextInBothPages(page)).toEqual({ left: true, right: true });
  } finally {
    await api.dispose();
  }
});

// Two thin columns are hard to read on a tablet held upright, so the spread is offered on landscape
// screens only: a laptop, or a tablet turned sideways.
// Turning a page shows the next spread of the book: the flow moves to it, nothing is laid over the
// pages, and the trackpad gesture that triggers it must not scroll the window underneath.
test('turns the page and never scrolls the window underneath', async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, 'student');

  const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5173';
  const api = await apiAs('student', baseURL);
  try {
    const cls = await demoClass(api);
    const modules = await api.get(`/classes/${cls.id}/modules`);
    const demoModule = modules.find((module) => module.title.includes('Introduction to Computers'));

    await page.addInitScript(() => localStorage.setItem('discenda.readerPrefs', JSON.stringify({
      font: 'serif', size: 'md', focus: true, layout: 'two',
    })));
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto(`/classes/${cls.id}/modules/${demoModule.id}?view=book`);

    const reader = page.locator('[data-book-reader]');
    const spread = page.getByTestId('book-page-spread');
    await expect(reader).toBeVisible();
    await expect(spread).toHaveAttribute('data-page-count', '2');

    const scrollBefore = await page.evaluate(() => window.scrollY);
    const readFlow = () => page.evaluate(() => ({
      scrollLeft: document.querySelector('[data-testid="book-page-flow"]').scrollLeft,
      // Nothing is drawn over the pages: the spread is the book itself, where it has been moved to.
      // (`.book-flip` and the turn sheet were the removed turn layers: they must not come back.)
      overlay: document.querySelectorAll('.book-flip, [data-testid="book-turn-sheet"]').length,
    }));
    const landing = (await readFlow()).scrollLeft;

    // A move of the spread takes the book to the spread it is going to.
    await page.evaluate(() => document.querySelector('[data-book-reader]')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })));
    await expect.poll(async () => (await readFlow()).scrollLeft, { timeout: 4000 }).toBeGreaterThan(landing);
    const landed = await readFlow();
    expect(landed.overlay).toBe(0);
    // The spread it landed on is a spread of real pages, with both halves filled.
    await expect.poll(() => visibleSpreadHasTextInBothPages(page)).toEqual({ left: true, right: true });

    // And it never went backwards on the way: the reader used to follow a URL that had not caught up,
    // which jumped forward, snapped back and jumped forward again — a twitch.
    const backwards = await page.evaluate(async (from) => {
      const element = document.querySelector('[data-testid="book-page-flow"]');
      const samples = [];
      document.querySelector('[data-book-reader]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      await new Promise((resolve) => {
        const started = performance.now();
        const tick = () => {
          samples.push(element.scrollLeft);
          if (performance.now() - started < 2500) requestAnimationFrame(tick);
          else resolve();
        };
        requestAnimationFrame(tick);
      });
      return samples.filter((value, index) => index > 0 && value < samples[index - 1] - 2).length + (samples[0] < from ? 1 : 0);
    }, landed.scrollLeft);
    expect(backwards, 'turning the page must not jump backwards').toBe(0);

    // Nothing is laid over the pages, at any point.
    await expect(page.locator('.book-flip, [data-testid="book-turn-sheet"]')).toHaveCount(0);
    // The window did not scroll under the turn.
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - scrollBefore)).toBeLessThan(4);

    // Trackpad gesture: refused at the source, so the window cannot scroll while a page turns.
    const nav = page.getByRole('navigation', { name: 'Book page navigation' }).first();
    const label = () => nav.textContent();
    // Read the label only once it has stopped changing, so a comparison cannot be made against a
    // label the page has already moved on from.
    const settledLabel = async () => {
      let previous = await label();
      await expect
        .poll(async () => {
          await page.waitForTimeout(120);
          const current = await label();
          const stable = current === previous;
          previous = current;
          return stable;
        }, { timeout: 5000 })
        .toBe(true);
      return previous;
    };

    const before = await settledLabel();
    const refused = await page.locator('[data-book-reader]').evaluate((element) => {
      const event = new WheelEvent('wheel', { deltaX: 140, deltaY: 0, bubbles: true, cancelable: true });
      element.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(refused).toBe(true);
    await expect.poll(label, { timeout: 5000 }).not.toBe(before);

    // A vertical gesture is still a scroll, not a page turn.
    const afterTurns = await settledLabel();
    const verticalLeftAlone = await page.locator('[data-book-reader]').evaluate((element) => {
      const event = new WheelEvent('wheel', { deltaX: 0, deltaY: 180, bubbles: true, cancelable: true });
      element.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(verticalLeftAlone).toBe(false);
    expect(await settledLabel()).toBe(afterTurns);
  } finally {
    await api.dispose();
  }
});

test('offers a two-page spread on landscape screens only', async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page, 'teacher');

  const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5173';
  const api = await apiAs('teacher', baseURL);
  try {
    const cls = await demoClass(api);
    const modules = await api.get(`/classes/${cls.id}/modules`);
    const demoModule = modules.find((module) => module.title.includes('Introduction to Computers'));
    expect(demoModule, 'the demo class includes its first reading module').toBeTruthy();

    await page.addInitScript(() => localStorage.setItem('discenda.readerPrefs', JSON.stringify({
      font: 'serif', size: 'md', focus: false, layout: 'two',
    })));
    await page.goto(`/classes/${cls.id}/modules/${demoModule.id}?view=book`);

    const reader = page.locator('[data-book-reader]');
    const spread = page.locator('[data-testid="book-page-spread"]');
    const twoPages = page.locator('[role="radiogroup"][aria-label="Book page layout"] [role="radio"]')
      .filter({ hasText: 'Two pages' });
    await expect(reader).toBeVisible();

    // A tablet held upright: one page, and the spread choice explains why it is unavailable. The
    // choice is a reading setting, so the panel is opened the way a reader opens it.
    await page.setViewportSize({ width: 820, height: 1180 });
    await page.getByTestId('book-reader-settings-toggle').click();
    await expect(reader).toHaveAttribute('data-reader-layout', 'single');
    await expect(spread).toHaveAttribute('data-page-count', '1');
    await expect(twoPages).toBeDisabled();
    await expect(twoPages).toHaveAttribute('title', /landscape/);

    // Turned sideways (or on a laptop) the saved spread comes back by itself.
    await page.setViewportSize({ width: 1180, height: 820 });
    await expect(reader).toHaveAttribute('data-reader-layout', 'two');
    await expect(spread).toHaveAttribute('data-page-count', '2');
    await expect(twoPages).toBeEnabled();
    await expect.poll(() => visibleSpreadHasTextInBothPages(page)).toEqual({ left: true, right: true });

    // A laptop keeps its spread.
    await page.setViewportSize({ width: 1366, height: 768 });
    await expect(reader).toHaveAttribute('data-reader-layout', 'two');
    await expect(spread).toHaveAttribute('data-page-count', '2');

    // A phone has no room for a measured page, so it stops being a book at all rather than painting
    // four-line pages: the same link reads as chapters, scrolled normally.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(reader).toHaveCount(0);
    await expect(page.locator('[data-lesson-reader]')).toBeVisible();
    // Widening the window does not yank the reader back into the book they just left.
    await page.setViewportSize({ width: 1366, height: 768 });
    await expect(page.locator('[data-lesson-reader]')).toBeVisible();
    await expect(reader).toHaveCount(0);
  } finally {
    await api.dispose();
  }
});

test('fills the reading settings panel at every width, in both readers', async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page, 'teacher');

  const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5173';
  const api = await apiAs('teacher', baseURL);
  try {
    const cls = await demoClass(api);
    const modules = await api.get(`/classes/${cls.id}/modules`);
    const demoModule = modules.find((module) => module.title.includes('Introduction to Computers'));
    expect(demoModule, 'the demo class includes its first reading module').toBeTruthy();

    const reader = page.locator('[data-book-reader]');
    const toggle = page.getByTestId('book-reader-settings-toggle');

    // Both readers, because each places the panel differently: the immersive one shares its row with
    // the chapter jump, the normal one has the panel to itself.
    for (const focus of [true, false]) {
      await page.addInitScript((prefs) => localStorage.setItem('discenda.readerPrefs', JSON.stringify(prefs)), {
        font: 'serif', size: 'md', focus, layout: 'two',
      });
      await page.goto(`/classes/${cls.id}/modules/${demoModule.id}?view=book`);
      await expect(reader).toBeVisible();
      await toggle.click();
      await expect(page.getByTestId('book-reader-settings-panel')).toBeVisible();

      // Every width the book is offered at. A phone has the same settings, but it reads chapters, so
      // its panel is measured below in the Chapter view rather than being asked of a book it has not got.
      for (const width of [1568, 1366, 1024, 820, 768]) {
        await page.setViewportSize({ width, height: 900 });
        const measured = await page.evaluate(() => {
          const panel = document.querySelector('[data-testid="book-reader-settings-panel"]');
          const settings = panel.querySelector('.reading-settings');
          const row = panel.querySelector('.reading-settings-row');
          const actions = panel.querySelector('.reading-settings-actions');
          const box = (el) => el.getBoundingClientRect();
          const shown = (el) => box(el).width > 0 && box(el).height > 0;
          const p = box(panel);
          const buttons = [...actions.querySelectorAll('button')];
          const last = box(buttons.at(-1));
          const fields = [...row.children].filter(shown);
          // Fields sharing a line in the panel.
          const lines = new Map();
          for (const field of fields) {
            const top = Math.round(box(field).top);
            if (!lines.has(top)) lines.set(top, []);
            lines.get(top).push(field);
          }
          return {
            overflow: [...panel.querySelectorAll('*')]
              .filter(shown)
              .filter((el) => box(el).right > p.right + 2 || box(el).left < p.left - 2)
              .map((el) => el.className),
            gapRightOfButtons: Math.round(p.right - last.right),
            // A wrapped line must be the field strip's own; fields sharing a line must agree.
            wrappedFieldsFillTheirLine: Math.abs(last.top - box(row).top) < 8
              || Math.abs(box(row).right - box(settings).right) <= 14,
            lineHeights: [...lines].map(([, line]) => [...new Set(line.map((f) => Math.round(box(f).height)))]),
            lineLabelTops: [...lines].map(([, line]) => [...new Set(line.map((f) => Math.round(box(f.querySelector('.reading-field-label')).top)))]),
            clipped: [...panel.querySelectorAll('.reading-field-label, .reading-field-note')]
              .filter(shown)
              .filter((el) => el.scrollWidth > el.clientWidth + 1)
              .map((el) => el.textContent.trim()),
            scrolls: panel.scrollHeight > panel.clientHeight + 1,
          };
        });

        const where = `${focus ? 'immersive' : 'normal'} at ${width}px`;
        // Nothing sticks out of the panel, and nothing inside it is cut off or scrolled away.
        expect(measured.overflow, `content outside the panel, ${where}`).toEqual([]);
        expect(measured.clipped, `clipped text, ${where}`).toEqual([]);
        expect(measured.scrolls, `panel scrolls, ${where}`).toBe(false);
        // The line is filled: the buttons close it at the panel's end instead of leaving a hole.
        expect(measured.gapRightOfButtons, `gap beside the buttons, ${where}`).toBeLessThanOrEqual(14);
        expect(measured.wrappedFieldsFillTheirLine, `fields do not fill their line, ${where}`).toBe(true);
        // Fields on the same line line up — one height per line, and every name on the same row.
        for (const heights of measured.lineHeights) expect(heights, `field heights, ${where}`).toHaveLength(1);
        for (const tops of measured.lineLabelTops) expect(tops, `field names, ${where}`).toHaveLength(1);
      }
    }

    // The same settings on a phone, where the reader shows them above the chapter it is reading. The
    // panel must be just as complete there, even though the book itself is not offered.
    const book = await api.get(`/modules/${demoModule.id}/book`);
    const firstChapter = book.chapters[0];
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/classes/${cls.id}/modules/${demoModule.id}?lesson=${firstChapter.id}`);
    await expect(page.locator('[data-lesson-reader]')).toBeVisible();
    await toggle.click();
    await expect(page.getByTestId('book-reader-settings-panel')).toBeVisible();
    const phonePanel = await page.evaluate(() => {
      const panel = document.querySelector('[data-testid="book-reader-settings-panel"]');
      const p = panel.getBoundingClientRect();
      const shown = (el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
      return {
        overflow: [...panel.querySelectorAll('*')].filter(shown)
          .filter((el) => { const b = el.getBoundingClientRect(); return b.right > p.right + 2 || b.left < p.left - 2; })
          .map((el) => el.className),
        clipped: [...panel.querySelectorAll('.reading-field-label, .reading-field-note')].filter(shown)
          .filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent.trim()),
        scrolls: panel.scrollHeight > panel.clientHeight + 1,
        side: Math.round(p.left) >= 0 && Math.round(p.right) <= window.innerWidth,
      };
    });
    expect(phonePanel.overflow, 'content outside the phone panel').toEqual([]);
    expect(phonePanel.clipped, 'clipped text in the phone panel').toEqual([]);
    expect(phonePanel.scrolls, 'the phone panel scrolls').toBe(false);
    expect(phonePanel.side, 'the phone panel stays on the screen').toBe(true);
  } finally {
    await api.dispose();
  }
});
