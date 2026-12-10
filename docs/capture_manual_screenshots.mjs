// Capture genuine Discenda UI screenshots for the illustrated user manual.
// Start the seeded demo app first (npm run dev), then run with a local Chromium binary:
//   E2E_CHROMIUM_PATH=/path/to/chromium LD_LIBRARY_PATH=/path/to/chromium-libs node docs/capture_manual_screenshots.mjs
// Demo accounts are used only against the local demo database. No form is saved or posted.
import { mkdir } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const baseURL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:5173';
const executablePath = process.env.E2E_CHROMIUM_PATH;
if (!executablePath) throw new Error('Set E2E_CHROMIUM_PATH to your Chromium executable.');
const out = new URL('./manual-assets/', import.meta.url).pathname;
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  executablePath,
  env: process.env,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--no-zygote'],
});
const contextOptions = { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, locale: 'en-PH', timezoneId: 'Asia/Manila' };

async function login(role) {
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  await page.goto(`${baseURL}/login`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel('E-mail address').fill(`${role}@discenda.demo`);
  await page.getByLabel('Password', { exact: true }).fill('Demo-Pass-2026');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((url) => !url.pathname.endsWith('/login'));
  await page.waitForTimeout(900);
  return { context, page };
}

async function snap(page, name, route, { fullPage = false, after = null } = {}) {
  await page.goto(`${baseURL}${route}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
  await page.locator('h1').first().waitFor({ state: 'visible', timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(300);
  if (after) await after(page);
  const path = `${out}${name}.png`;
  await page.screenshot({ path, fullPage, animations: 'disabled' });
  const heading = await page.locator('h1').first().innerText().catch(() => '(no page heading)');
  console.log(`${name.padEnd(40)} ${route.padEnd(48)} ${heading}`);
  return path;
}

async function data(page, path) {
  return page.evaluate(async (url) => {
    const response = await fetch(url);
    const json = await response.json();
    if (!response.ok) throw new Error(`${url} → ${response.status}`);
    return json.data;
  }, `/api${path}`);
}

async function clickIfVisible(locator) {
  if (await locator.count() && await locator.first().isVisible()) await locator.first().click();
}

try {
  // Public account access, then student-facing pages and a class with rich seeded content.
  const loginContext = await browser.newContext(contextOptions);
  const loginPage = await loginContext.newPage();
  await loginPage.goto(`${baseURL}/login`, { waitUntil: 'domcontentloaded' });
  await loginPage.waitForTimeout(600);
  await loginPage.screenshot({ path: `${out}account-sign-in.png`, animations: 'disabled' });
  await loginContext.close();

  const student = await login('student');
  const classes = await data(student.page, '/classes?status=ACTIVE');
  const studentClass = classes.find((c) => c.course?.code === 'IT 101') ?? classes[0];
  if (!studentClass) throw new Error('No seeded student class found.');
  const sid = studentClass.id;

  await snap(student.page, 'student-classes-and-invitations', '/classes');
  await student.page.getByRole('button', { name: 'Join with a class code' }).click().catch(() => {});
  await student.page.waitForTimeout(250);
  if (await student.page.getByRole('dialog').count()) {
    await student.page.screenshot({ path: `${out}student-join-with-code.png`, animations: 'disabled' });
    console.log('student-join-with-code'.padEnd(40), 'My classes → Join with a class code');
  }
  await snap(student.page, 'student-class-overview', `/classes/${sid}`);
  await snap(student.page, 'student-lessons-and-modules', `/classes/${sid}/modules`);

  const moduleLinks = student.page.locator(`a[href^="/classes/${sid}/modules/"]`);
  const bookHref = await moduleLinks.first().getAttribute('href').catch(() => null);
  if (bookHref) await snap(student.page, 'student-book-reader', bookHref);
  await student.page.goto(`${baseURL}/classes/${sid}/modules`, { waitUntil: 'domcontentloaded' });
  await student.page.waitForTimeout(700);
  const lessonHref = await student.page.locator(`a[href^="/classes/${sid}/modules/"][href*="lesson="]`).last().getAttribute('href').catch(() => null);
  if (lessonHref) {
    await snap(student.page, 'student-reader-and-study-coach', lessonHref, { fullPage: true });
  }

  await snap(student.page, 'student-assignments', `/classes/${sid}/assignments`);
  const assignmentHref = await student.page.locator(`a[href^="/classes/${sid}/assignments/"]`).first().getAttribute('href').catch(() => null);
  if (assignmentHref) await snap(student.page, 'student-assignment-details', assignmentHref);
  await snap(student.page, 'student-quizzes', `/classes/${sid}/quizzes`);
  const quizHref = await student.page.locator(`a[href^="/classes/${sid}/quizzes/"]`).first().getAttribute('href').catch(() => null);
  if (quizHref) await snap(student.page, 'student-quiz-details', quizHref);
  await snap(student.page, 'student-check-in', '/attendance/scan', {
    after: async (p) => { await clickIfVisible(p.getByRole('tab', { name: /Type the code/i })); },
  });
  await snap(student.page, 'student-attendance-history', `/classes/${sid}/attendance`);
  await snap(student.page, 'student-grades', '/grades');
  await snap(student.page, 'student-discussions', `/classes/${sid}/discussions`);
  const threadHref = await student.page.locator(`a[href^="/classes/${sid}/discussions/"]`).first().getAttribute('href').catch(() => null);
  if (threadHref) await snap(student.page, 'student-discussion-thread', threadHref);
  await snap(student.page, 'student-resources', `/classes/${sid}/resources`);
  await snap(student.page, 'student-announcements', '/announcements');
  await snap(student.page, 'student-messages', '/messages');
  await snap(student.page, 'student-calendar', '/calendar');
  await snap(student.page, 'student-consultations', '/consultations');
  await snap(student.page, 'student-notifications', '/notifications');
  await snap(student.page, 'student-profile-security', '/profile');
  await snap(student.page, 'privacy-notice', '/privacy');
  await snap(student.page, 'student-coding-practice', '/programming');
  const problemHref = await student.page.locator('a[href^="/programming/"]').first().getAttribute('href').catch(() => null);
  if (problemHref) await snap(student.page, 'student-coding-problem', problemHref);
  await student.context.close();

  // Teacher authoring, roster, assessment, feedback and class insights.
  const teacher = await login('teacher');
  const teacherClasses = await data(teacher.page, '/classes?status=ACTIVE');
  const teacherClass = teacherClasses.find((c) => c.course?.code === 'IT 101') ?? teacherClasses[0];
  const tid = teacherClass.id;
  await snap(teacher.page, 'teacher-dashboard', '/');
  await snap(teacher.page, 'teacher-classes', '/classes');
  await snap(teacher.page, 'teacher-new-class-form', '/classes', {
    after: async (p) => { await clickIfVisible(p.getByRole('button', { name: 'New class' })); await p.waitForTimeout(300); },
  });
  await snap(teacher.page, 'teacher-people-roster', `/classes/${tid}/people`);
  await snap(teacher.page, 'teacher-class-settings', `/classes/${tid}/settings`);
  await snap(teacher.page, 'teacher-modules', `/classes/${tid}/modules`);
  const teacherModuleHref = await teacher.page.locator(`a[href^="/classes/${tid}/modules/"]`).first().getAttribute('href').catch(() => null);
  if (teacherModuleHref) {
    await snap(teacher.page, 'teacher-module-editor', teacherModuleHref.replace(/\?.*$/, '') + '?new=1');
    await snap(teacher.page, 'teacher-study-coach-preview', teacherModuleHref.replace(/\?.*$/, '') + '?view=book&end=1', { fullPage: true });
  }
  await snap(teacher.page, 'teacher-assignment-list', `/classes/${tid}/assignments`);
  await snap(teacher.page, 'teacher-assignment-builder', `/classes/${tid}/assignments?new=1`);
  const teacherAssignmentHref = await teacher.page.locator(`a[href^="/classes/${tid}/assignments/"]`).first().getAttribute('href').catch(() => null);
  if (teacherAssignmentHref) await snap(teacher.page, 'teacher-submissions-and-grading', `${teacherAssignmentHref}/submissions`);
  await snap(teacher.page, 'teacher-quizzes', `/classes/${tid}/quizzes`);
  await snap(teacher.page, 'teacher-new-quiz-form', `/classes/${tid}/quizzes`, {
    after: async (p) => { await clickIfVisible(p.getByRole('button', { name: 'New quiz' })); await p.waitForTimeout(300); },
  });
  const teacherQuizHref = await teacher.page.locator(`a[href^="/classes/${tid}/quizzes/"]`).first().getAttribute('href').catch(() => null);
  if (teacherQuizHref) {
    await snap(teacher.page, 'teacher-quiz-builder', teacherQuizHref);
    await snap(teacher.page, 'teacher-quiz-results', `${teacherQuizHref}/results`);
  }
  await snap(teacher.page, 'teacher-question-banks', '/question-banks');
  const bankHref = await teacher.page.locator('a[href^="/question-banks/"]').first().getAttribute('href').catch(() => null);
  if (bankHref) {
    await snap(teacher.page, 'teacher-question-bank-detail', bankHref);
    await snap(teacher.page, 'teacher-question-import', bankHref, {
      after: async (p) => { await clickIfVisible(p.getByRole('button', { name: 'Import questions' })); await p.waitForTimeout(350); },
    });
  }
  await snap(teacher.page, 'teacher-rubrics', '/rubrics');
  await snap(teacher.page, 'teacher-attendance-session', `/classes/${tid}/attendance`);
  await snap(teacher.page, 'teacher-attendance-open-session', `/classes/${tid}/attendance`, {
    after: async (p) => { await clickIfVisible(p.getByRole('button', { name: 'Take attendance' })); await p.waitForTimeout(350); },
  });
  await snap(teacher.page, 'teacher-gradebook', `/classes/${tid}/gradebook`);
  await snap(teacher.page, 'teacher-gradebook-setup', `/classes/${tid}/gradebook?tab=setup`);
  await snap(teacher.page, 'teacher-gradebook-ranking', `/classes/${tid}/gradebook?tab=ranking`);
  await snap(teacher.page, 'teacher-gradebook-appeals', `/classes/${tid}/gradebook?tab=appeals`);
  await snap(teacher.page, 'teacher-gradebook-release-log', `/classes/${tid}/gradebook?tab=log`);
  await snap(teacher.page, 'teacher-class-announcements', `/classes/${tid}/announcements`);
  await snap(teacher.page, 'teacher-announcement-composer', '/announcements', {
    after: async (p) => { await clickIfVisible(p.getByRole('button', { name: /New announcement/i })); await p.waitForTimeout(300); },
  });
  await snap(teacher.page, 'teacher-resources', `/classes/${tid}/resources`);
  await snap(teacher.page, 'teacher-discussions', `/classes/${tid}/discussions`);
  const teacherThreadHref = await teacher.page.locator(`a[href^="/classes/${tid}/discussions/"]`).first().getAttribute('href').catch(() => null);
  if (teacherThreadHref) await snap(teacher.page, 'teacher-discussion-moderation', teacherThreadHref);
  await snap(teacher.page, 'teacher-messages', '/messages');
  await snap(teacher.page, 'teacher-calendar', '/calendar');
  await snap(teacher.page, 'teacher-consultations', '/consultations');
  await snap(teacher.page, 'teacher-analytics', `/classes/${tid}/analytics`);
  await snap(teacher.page, 'teacher-ai-studio', '/ai');
  for (const [tool, name] of [
    ['questions', 'teacher-ai-quiz-draft'],
    ['assignment', 'teacher-ai-assignment-draft'],
    ['rubric', 'teacher-ai-rubric-draft'],
    ['programming', 'teacher-ai-coding-draft'],
    ['assistant', 'teacher-ai-writing-help'],
  ]) await snap(teacher.page, name, `/ai?tool=${tool}`);
  await snap(teacher.page, 'teacher-coding-problem-builder', '/programming', {
    after: async (p) => { await clickIfVisible(p.getByRole('button', { name: 'New problem' })); await p.waitForTimeout(300); },
  });
  await teacher.context.close();

  // Institution setup and governance.
  const admin = await login('admin');
  await snap(admin.page, 'admin-dashboard-setup', '/');
  await snap(admin.page, 'admin-users', '/admin/users');
  await snap(admin.page, 'admin-user-import', '/admin/users', {
    after: async (p) => { await clickIfVisible(p.getByRole('button', { name: 'Import' })); await p.waitForTimeout(350); },
  });
  await snap(admin.page, 'admin-academic-catalogue', '/admin/catalog');
  for (const [tab, name] of [
    ['departments', 'admin-catalogue-departments'],
    ['programs', 'admin-catalogue-programs'],
    ['courses', 'admin-catalogue-courses'],
    ['sections', 'admin-catalogue-sections'],
    ['scales', 'admin-catalogue-grading-scales'],
  ]) await snap(admin.page, name, `/admin/catalog?tab=${tab}`);
  await snap(admin.page, 'admin-enrolment', '/admin/enrollments');
  await snap(admin.page, 'admin-classes', '/classes');
  await snap(admin.page, 'admin-permissions', '/admin/permissions');
  await snap(admin.page, 'admin-settings-services', '/admin/settings');
  await snap(admin.page, 'admin-audit-log', '/admin/audit');
  await admin.context.close();
} finally {
  await browser.close();
}
